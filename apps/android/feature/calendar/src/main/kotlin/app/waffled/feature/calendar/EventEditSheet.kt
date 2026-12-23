package app.waffled.feature.calendar

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TimePicker
import androidx.compose.material3.TimePickerDefaults
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.material3.rememberTimePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.AvatarFromHex
import app.waffled.core.design.LockNote
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledPrimaryCTA
import app.waffled.core.design.WaffledSwitch
import app.waffled.core.design.WaffledTextField
import app.waffled.core.design.colorFromHex
import app.waffled.core.design.wfChip
import app.waffled.core.model.Person
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.WaffledApiException
import app.waffled.core.sync.EventWriter
import app.waffled.core.sync.SyncedEvent
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

/** Long enough for the sheet to finish opening before the keyboard joins it. */
private const val FOCUS_DELAY_MS = 350L

/**
 * Create or edit a calendar event.
 *
 * ⚠️ The READ-ONLY GATE lives here, on the sheet, and not on the screens that present it.
 * The detail view is only one route in, and gating each call site is only ever as complete
 * as whoever enumerated them — that is exactly how a feed event stayed editable on iOS.
 *
 * [EventSaves] decides whether a write goes to the offline mirror or the server.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun EventEditSheet(
    api: CalendarApi,
    zone: ZoneId,
    members: List<Person>,
    /** The event being edited, or null to create one. */
    event: SyncedEvent?,
    /** The day a create starts on — the tapped cell, or today. */
    initialDate: LocalDate,
    onDismiss: () -> Unit,
    onSaved: () -> Unit,
    /** A create's start time — the tapped hour on the Day grid; the editor's default otherwise. */
    initialTime: LocalTime? = null,
    /** A create's title — e.g. a Weekly Planning note turned into an event. Ignored on edit. */
    initialTitle: String? = null,
    /** A create's people — Planning's Connection puts the pair on the event. Ignored on edit. */
    initialParticipantIds: List<String> = emptyList(),
    /** A create's exact start, read in [zone]; wins over [initialDate] + [initialTime]. Ignored on edit. */
    initialStart: Instant? = null,
    /** A create's goal — "Plan time on the calendar" from a goal. Ignored on edit. */
    initialGoalId: String? = null,
    /** Saves a plain event offline; null always asks the server. */
    writer: EventWriter? = null,
    /** Tells goals to re-read after a change to an event that counts toward one. */
    refreshBus: RefreshBus? = null,
    /** After a delete, for a host whose page behind the sheet is about this event. */
    onDeleted: () -> Unit = onSaved,
) {
    val scope = rememberCoroutineScope()
    val saves = remember(api, writer, zone, refreshBus) { EventSaves(api, writer, zone, refreshBus) }
    val enabled = !EventOrigin.blocksEditing(event)

    var draft by remember {
        mutableStateOf(
            EventDraft.seed(
                event, initialDate, zone,
                initialTime = initialTime,
                prefillTitle = initialTitle,
                prefillParticipantIds = initialParticipantIds,
                prefillStart = initialStart,
                prefillGoalId = initialGoalId,
            ),
        )
    }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var picking by remember { mutableStateOf<WhenPick?>(null) }
    var askingScope by remember { mutableStateOf<ScopeQuestion?>(null) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var goals by remember { mutableStateOf<List<CalendarApi.GoalOption>>(emptyList()) }
    var rhythms by remember { mutableStateOf<List<CalendarApi.RhythmOption>>(emptyList()) }
    var calendars by remember { mutableStateOf<List<CalendarApi.CalendarLink>>(emptyList()) }
    var pickedCalendar by remember { mutableStateOf<String?>(null) }

    // A repeating event's rule lives only on the server, so its save waits for this: saving
    // without it could rewrite the series. A single event has everything it needs already.
    LaunchedEffect(event?.id) {
        val id = draft.editId ?: return@LaunchedEffect
        if (!enabled || draft.readyToSave) return@LaunchedEffect
        runCatching { api.eventDetail(id) }
            .onSuccess { draft = draft.withDetail(it, zone) }
            .onFailure {
                loadError = (it as? WaffledApiException)?.userMessage
                    ?: "Couldn’t load this event’s repeat settings, so it can’t be edited right now."
            }
    }
    // Each picker simply stays away when its list can't be read.
    LaunchedEffect(Unit) { goals = runCatching { api.goalOptions() }.getOrDefault(emptyList()) }
    LaunchedEffect(Unit) { rhythms = runCatching { api.linkableRhythms() }.getOrDefault(emptyList()) }
    LaunchedEffect(Unit) {
        if (event == null) calendars = runCatching { api.calendarLinks() }.getOrDefault(emptyList())
    }

    // Series fields wait for the series: its load replaces them and sets the baseline that
    // decides whether "just this one" is offered.
    val seriesEnabled = enabled && draft.readyToSave

    fun run(failure: String, done: () -> Unit, action: suspend () -> Unit) {
        busy = true
        error = null
        scope.launch {
            runCatching { action() }
                .onSuccess { done() }
                .onFailure {
                    error = (it as? WaffledApiException)?.userMessage ?: failure
                    busy = false
                }
        }
    }

    val calendar = if (event == null) EventLinks.chosenCalendar(calendars, draft.personIds, pickedCalendar) else null

    fun save(editScope: EditScope?) = run("Couldn’t save this event. Check your connection and try again.", onSaved) {
        saves.save(draft, editScope, calendar?.id)
    }

    fun delete(editScope: EditScope?) {
        if (event == null) return
        run("Couldn’t delete this event. Check your connection and try again.", onDeleted) {
            saves.delete(event, editScope)
            // Started here and now: the sheet, and its scope, close next.
            scope.launch(start = CoroutineStart.UNDISPATCHED) { saves.refreshGoalsAfterUpload(event) }
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = WF.colors.canvas,
    ) {
        // Read in here: the sheet is its own window, with its own keyboard.
        val titleFocus = remember { FocusRequester() }
        val keyboard = LocalSoftwareKeyboardController.current
        LaunchedEffect(Unit) {
            if (event != null) return@LaunchedEffect
            delay(FOCUS_DELAY_MS)
            runCatching { titleFocus.requestFocus() }
            keyboard?.show()
        }

        Column(Modifier.fillMaxHeight().imePadding()) {
            EventSheetBar(title = if (event == null) "New event" else "Edit event", leading = "Cancel", onLeading = onDismiss)
            Column(
                Modifier.weight(1f).verticalScroll(rememberScrollState()).padding(18.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                (error ?: loadError)?.let { SheetError(it) }

                EditorGroup("Title") {
                    WaffledTextField(
                        value = draft.title,
                        onValueChange = { draft = draft.copy(title = it) },
                        modifier = Modifier.focusRequester(titleFocus),
                        placeholder = "Soccer practice",
                        enabled = enabled,
                        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                    )
                }

                WhenCard(draft, zone, seriesEnabled, picking, onChange = { draft = it }, onPick = { picking = it })

                EditorGroup(null) {
                    ToggleRow(
                        label = "⏳ Show a countdown",
                        sub = "Build anticipation with “N days until…”",
                        checked = draft.isCountdown,
                        enabled = seriesEnabled,
                        onChange = { draft = draft.copy(isCountdown = it) },
                    )
                }

                RepeatField(draft, seriesEnabled, onChange = { draft = it })

                if (members.isNotEmpty()) {
                    EditorGroup("Who") {
                        FlowRow(
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            verticalArrangement = Arrangement.spacedBy(8.dp),
                        ) {
                            for (member in members) {
                                val on = member.id in draft.personIds
                                PersonChip(member, on, seriesEnabled) {
                                    val people = if (on) draft.personIds - member.id else draft.personIds + member.id
                                    draft = draft.copy(personIds = people)
                                    // Only on a change of people: opening an event must not
                                    // drop a goal that was linked by hand.
                                    if (EventLinks.isOrphan(draft.goalId, goals, people)) {
                                        draft = draft.copy(goalId = null, goalStepId = null)
                                    }
                                }
                            }
                        }
                    }
                }

                GoalField(api, draft, goals, isNew = event == null, enabled = seriesEnabled) { goalId, stepId ->
                    draft = draft.copy(goalId = goalId, goalStepId = stepId)
                }

                if (rhythms.isNotEmpty()) {
                    EditorGroup("Keeps a rhythm · optional") {
                        MenuField(
                            value = rhythms.firstOrNull { it.id == draft.rhythmId }?.label
                                ?: if (draft.rhythmId == null) "No rhythm" else "Linked rhythm",
                            options = listOf<Pair<String, String?>>("No rhythm" to null) + rhythms.map { it.label to it.id },
                            onPick = { draft = draft.copy(rhythmId = it) },
                            enabled = seriesEnabled,
                            isPlaceholder = draft.rhythmId == null,
                        )
                    }
                }

                if (calendar != null) {
                    EditorGroup("Calendar") {
                        MenuField(
                            value = calendar.label,
                            options = EventLinks.ownerCalendars(calendars, draft.personIds).map { it.label to it.id },
                            onPick = { pickedCalendar = it },
                            enabled = enabled,
                        )
                    }
                }

                EditorGroup("Location · optional") {
                    WaffledTextField(
                        value = draft.location,
                        onValueChange = { draft = draft.copy(location = it) },
                        placeholder = "Field 3",
                        enabled = enabled,
                    )
                }

                if (!enabled) {
                    LockNote(text = EventOrigin.READ_ONLY_NOTE)
                } else {
                    Row(
                        Modifier.padding(top = 6.dp, bottom = 12.dp),
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (event != null) {
                            TextButton(
                                onClick = {
                                    when {
                                        draft.isRecurring -> askingScope = ScopeQuestion.Delete
                                        confirmingDelete -> delete(null)
                                        else -> confirmingDelete = true
                                    }
                                },
                                enabled = !busy,
                            ) {
                                Text(
                                    if (confirmingDelete) "Tap again" else "Delete",
                                    style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
                                    color = WF.colors.primary,
                                )
                            }
                        }
                        WaffledPrimaryCTA(
                            label = if (event == null) "Add event" else "Save",
                            onClick = { if (draft.isRecurring) askingScope = ScopeQuestion.Save else save(null) },
                            modifier = Modifier.weight(1f),
                            isBusy = busy,
                            isDisabled = !draft.canSave || !draft.readyToSave,
                        )
                    }
                }
            }
        }
    }

    WhenPickers(draft, zone, picking, onChange = { draft = it }, onDone = { picking = null })

    askingScope?.let { question ->
        ScopeDialog(
            // A per-occurrence override can only carry title/start/end/location, so once a
            // series field moved, "just this one" is not on the menu — offering it would
            // appear to save and then quietly not apply.
            allowSingle = question == ScopeQuestion.Delete || draft.seriesUnchanged(),
            deleting = question == ScopeQuestion.Delete,
            onDismiss = { askingScope = null },
            onPick = {
                askingScope = null
                if (question == ScopeQuestion.Delete) delete(it) else save(it)
            },
        )
    }
}

/** Which action the "which occurrences?" dialog is scoping. */
private enum class ScopeQuestion { Save, Delete }

/** Which When pill has its picker open. */
private enum class WhenPick { StartDay, StartTime, EndDay, EndTime }

// ---- when ------------------------------------------------------------------------------

@Composable
private fun WhenCard(
    draft: EventDraft,
    zone: ZoneId,
    enabled: Boolean,
    picking: WhenPick?,
    onChange: (EventDraft) -> Unit,
    onPick: (WhenPick) -> Unit,
) {
    val end = draft.timedEnd(zone)

    @Composable
    fun pill(which: WhenPick, name: String, text: String) =
        WhenPill(text, name, isOpen = picking == which, enabled = enabled) { onPick(which) }

    EditorGroup(null) {
        ToggleRow("All day", draft.allDay, enabled, onChange = { onChange(draft.copy(allDay = it)) })
        HorizontalDivider(color = WF.colors.hair)
        WhenRow("Starts") {
            pill(WhenPick.StartDay, "Start date", EventEnd.dayLabel(draft.date))
            if (!draft.allDay) pill(WhenPick.StartTime, "Start time", EventEnd.timeLabel(draft.startTime))
        }
        WhenRow("Ends") {
            pill(WhenPick.EndDay, "End date", EventEnd.dayLabel(if (draft.allDay) draft.lastDay else end.toLocalDate()))
            if (!draft.allDay) pill(WhenPick.EndTime, "End time", EventEnd.timeLabel(end.toLocalTime()))
        }
    }
}

@Composable
private fun WhenPickers(
    draft: EventDraft,
    zone: ZoneId,
    picking: WhenPick?,
    onChange: (EventDraft) -> Unit,
    onDone: () -> Unit,
) {
    val end = draft.timedEnd(zone)
    fun done(next: EventDraft) {
        onChange(next)
        onDone()
    }
    when (picking) {
        WhenPick.StartDay -> WaffledDatePickerDialog(draft.date, onDone, onPick = { done(draft.withDate(it)) })
        WhenPick.StartTime -> TimePickerDialog(draft.startTime, onDone, onPick = { done(draft.copy(startTime = it)) })
        WhenPick.EndDay -> WaffledDatePickerDialog(
            initial = if (draft.allDay) draft.lastDay else end.toLocalDate(),
            onDismiss = onDone,
            onPick = { done(if (draft.allDay) draft.withLastDay(it) else draft.withTimedEnd(it, end.toLocalTime(), zone)) },
            minDate = draft.date,
        )
        WhenPick.EndTime -> TimePickerDialog(
            initial = end.toLocalTime(),
            onDismiss = onDone,
            onPick = { done(draft.withTimedEnd(end.toLocalDate(), it, zone)) },
        )
        null -> Unit
    }
}

@Composable
private fun WhenRow(label: String, pills: @Composable RowScope.() -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label, style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink2)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), content = pills)
    }
}

/** A tappable date or time, tinted while its picker is open. */
@Composable
internal fun WhenPill(text: String, name: String, isOpen: Boolean, enabled: Boolean, onClick: () -> Unit) {
    Text(
        text = text,
        modifier = Modifier
            .wfChip(selected = isOpen)
            .clickable(enabled = enabled, onClick = onClick)
            .semantics { contentDescription = "$name, $text" }
            .padding(horizontal = 12.dp, vertical = 7.dp),
        style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold, fontFeatureSettings = "tnum"),
        color = if (isOpen) WF.colors.primary else WF.colors.ink,
        maxLines = 1,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TimePickerDialog(initial: LocalTime, onDismiss: () -> Unit, onPick: (LocalTime) -> Unit) {
    val state = rememberTimePickerState(initialHour = initial.hour, initialMinute = initial.minute)
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = WF.colors.card,
        confirmButton = {
            TextButton(onClick = { onPick(LocalTime.of(state.hour, state.minute)) }) { Text("OK", color = WF.colors.primary) }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = WF.colors.ink2) } },
        text = {
            TimePicker(
                state = state,
                colors = TimePickerDefaults.colors(
                    clockDialColor = WF.colors.panel,
                    clockDialSelectedContentColor = Color.White,
                    clockDialUnselectedContentColor = WF.colors.ink,
                    selectorColor = WF.colors.primary,
                    periodSelectorBorderColor = WF.colors.hair,
                    periodSelectorSelectedContainerColor = WF.colors.primary.copy(alpha = 0.12f),
                    periodSelectorSelectedContentColor = WF.colors.primary,
                    periodSelectorUnselectedContentColor = WF.colors.ink2,
                    timeSelectorSelectedContainerColor = WF.colors.primary.copy(alpha = 0.12f),
                    timeSelectorSelectedContentColor = WF.colors.primary,
                    timeSelectorUnselectedContainerColor = WF.colors.panel,
                    timeSelectorUnselectedContentColor = WF.colors.ink,
                ),
            )
        },
    )
}

// ---- rows ------------------------------------------------------------------------------

@Composable
private fun ToggleRow(label: String, checked: Boolean, enabled: Boolean, sub: String? = null, onChange: (Boolean) -> Unit) {
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(label, style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink)
            if (sub != null) Text(sub, style = TextStyle(fontSize = 12.sp), color = WF.colors.ink3)
        }
        WaffledSwitch(checked = checked, onCheckedChange = onChange, enabled = enabled)
    }
}

@Composable
private fun PersonChip(person: Person, selected: Boolean, enabled: Boolean, onToggle: () -> Unit) {
    Row(
        modifier = Modifier
            .wfChip(selected = selected, tint = colorFromHex(person.colorHex) ?: WF.colors.ink3)
            .clickable(enabled = enabled, onClick = onToggle)
            .padding(start = 6.dp, end = 12.dp, top = 6.dp, bottom = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AvatarFromHex(person.colorHex, person.displayEmoji, size = 24.dp)
        Text(
            text = person.name,
            style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
            color = if (selected) WF.colors.ink else WF.colors.ink2,
        )
    }
}
