package app.waffled.feature.calendar

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.model.EmojiInput
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledTextField
import app.waffled.core.network.WaffledApiException
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

private const val SAVED_BUT_STALE =
    "Saved, but this screen couldn't refresh. It will catch up on the next successful refresh."

/**
 * Add a standalone countdown — "what are you counting down to", an optional emoji, a date.
 *
 * Birthdays and flagged events become countdowns at their own source, so this sheet only
 * ever creates the standalone kind.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddCountdownSheet(
    onDismiss: () -> Unit,
    onAdd: suspend (title: String, date: String, emoji: String?) -> CountdownsModel.MutationOutcome,
) {
    CountdownSheet(
        heading = "Add countdown",
        confirmLabel = "Add",
        busyLabel = "Adding…",
        initial = CountdownDraft(date = LocalDate.now()),
        errorHeading = "Couldn’t add this countdown. Check your connection and try again.",
        onDismiss = onDismiss,
        onConfirm = { draft -> onAdd(draft.title.trim(), draft.date.toString(), draft.emojiOrNull()) },
        // A countdown to a past date has nothing left to count, and the server drops past
        // items from the list — so it would vanish the moment it was created.
        minDate = LocalDate.now(),
    )
}

/**
 * Rename / move / remove a standalone countdown.
 *
 * Seeded from the tapped row. Unlike the add sheet the date has no floor — an existing
 * countdown may legitimately be edited on or after its own day.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EditCountdownSheet(
    countdown: CalendarApi.Countdown,
    onDismiss: () -> Unit,
    onSave: suspend (title: String, date: String, emoji: String?) -> CountdownsModel.MutationOutcome,
    onRemove: suspend () -> Unit,
) {
    CountdownSheet(
        heading = "Edit countdown",
        confirmLabel = "Save",
        busyLabel = "Saving…",
        initial = CountdownDraft(
            title = countdown.title,
            date = CountdownFormat.parse(countdown.date) ?: LocalDate.now(),
            emoji = countdown.emoji.orEmpty(),
        ),
        errorHeading = "Couldn’t save this countdown. Check your connection and try again.",
        onDismiss = onDismiss,
        onConfirm = { draft -> onSave(draft.title.trim(), draft.date.toString(), draft.emojiOrNull()) },
        onRemove = onRemove,
    )
}

/** The editable state both countdown sheets share. */
private data class CountdownDraft(
    val title: String = "",
    val date: LocalDate = LocalDate.now(),
    val emoji: String = "",
) {
    val canSave: Boolean get() = title.trim().isNotEmpty()

    fun emojiOrNull(): String? = emoji.trim().takeIf { it.isNotEmpty() }
}

/**
 * One sheet body for add and edit.
 *
 * The two differ only in their labels, their seed and whether they offer Remove — so they
 * share a body rather than being two near-identical 120-line composables that drift.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CountdownSheet(
    heading: String,
    confirmLabel: String,
    busyLabel: String,
    initial: CountdownDraft,
    errorHeading: String,
    onDismiss: () -> Unit,
    onConfirm: suspend (CountdownDraft) -> CountdownsModel.MutationOutcome,
    onRemove: (suspend () -> Unit)? = null,
    /** Earliest day the picker offers, or null when any day is legitimate. */
    minDate: LocalDate? = null,
) {
    val scope = rememberCoroutineScope()
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)

    var draft by remember { mutableStateOf(initial) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var pickingDate by remember { mutableStateOf(false) }
    var savedNotice by remember { mutableStateOf<String?>(null) }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = WF.colors.canvas,
    ) {
        fun attempt(failure: String, action: suspend () -> CountdownsModel.MutationOutcome) {
            busy = true
            error = null
            scope.launch {
                runCatching { action() }
                    .onSuccess { outcome ->
                        if (outcome == CountdownsModel.MutationOutcome.Refreshed) onDismiss() else savedNotice = SAVED_BUT_STALE
                    }
                    .onFailure { error = (it as? WaffledApiException)?.userMessage ?: failure }
                busy = false
            }
        }

        // Once saved, the only safe action left is to close, never to resend.
        val saved = savedNotice != null
        EventSheetBar(
            title = heading,
            leading = if (saved) "Done" else "Cancel",
            onLeading = onDismiss,
            trailing = if (saved) null else if (busy) busyLabel else confirmLabel,
            onTrailing = { attempt(errorHeading) { onConfirm(draft) } },
            trailingEnabled = draft.canSave && !busy,
        )
        Column(
            Modifier.verticalScroll(rememberScrollState()).imePadding().padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            (error ?: savedNotice)?.let { SheetError(it) }

            LabelledField("What are you counting down to?") {
                WaffledTextField(
                    value = draft.title,
                    onValueChange = { draft = draft.copy(title = it) },
                    placeholder = "e.g. Beach trip",
                    keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Sentences),
                )
            }

            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                LabelledField("Emoji", Modifier.width(96.dp)) {
                    WaffledTextField(
                        value = draft.emoji,
                        onValueChange = { draft = draft.copy(emoji = EmojiInput.clamp(it)) },
                        placeholder = "🏖️",
                    )
                }
                LabelledField("Date", Modifier.weight(1f)) {
                    WhenPill(EventEnd.dayLabel(draft.date), "Date", isOpen = pickingDate, enabled = true) { pickingDate = true }
                }
            }

            if (onRemove != null && !saved) {
                Row(
                    Modifier
                        .clickable(enabled = !busy) {
                            attempt("Couldn’t remove this countdown. Check your connection and try again.") {
                                onRemove()
                                CountdownsModel.MutationOutcome.Refreshed
                            }
                        }
                        .padding(vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Outlined.Delete, contentDescription = null, tint = WF.colors.danger, modifier = Modifier.height(18.dp))
                    Text(
                        text = "Remove countdown",
                        style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
                        color = WF.colors.danger,
                    )
                }
            }
        }
    }

    if (pickingDate) {
        WaffledDatePickerDialog(
            initial = draft.date,
            onDismiss = { pickingDate = false },
            onPick = {
                draft = draft.copy(date = it)
                pickingDate = false
            },
            minDate = minDate,
        )
    }
}

@Composable
private fun LabelledField(label: String, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(9.dp)) {
        SectionLabel(label)
        content()
    }
}

/**
 * The Material3 date picker, wrapped so every calendar surface gets the same dialog.
 *
 * Material3's picker speaks epoch millis in **UTC**; a naive `Instant.ofEpochMilli(…)
 * .atZone(systemDefault())` shifts the chosen day by one west of Greenwich. Converting
 * through [ZoneOffset.UTC] is what keeps "the 15th" the 15th.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WaffledDatePickerDialog(
    initial: LocalDate,
    onDismiss: () -> Unit,
    onPick: (LocalDate) -> Unit,
    /** Earliest selectable day, or null for no floor. Also in UTC — see above. */
    minDate: LocalDate? = null,
) {
    val floor = minDate?.atStartOfDay(ZoneOffset.UTC)?.toInstant()?.toEpochMilli()
    val state = rememberDatePickerState(
        initialSelectedDateMillis = initial.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        selectableDates = object : SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long): Boolean =
                floor == null || utcTimeMillis >= floor

            // Year-level too, or the year picker still offers years with no selectable day.
            override fun isSelectableYear(year: Int): Boolean =
                minDate == null || year >= minDate.year
        },
    )
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(
                onClick = {
                    state.selectedDateMillis?.let {
                        onPick(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate())
                    } ?: onDismiss()
                },
            ) { Text("OK") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    ) {
        DatePicker(state = state)
    }
}
