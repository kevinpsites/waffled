package app.waffled.feature.calendar

import android.content.Context
import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.FormatListBulleted
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.outlined.Group
import androidx.compose.material.icons.outlined.ViewDay
import androidx.compose.material.icons.outlined.ViewWeek
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.AICaptureBar
import app.waffled.core.design.Avatar
import app.waffled.core.design.DismissibleErrorBanner
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledEmptyState
import app.waffled.core.design.colorFromHex
import app.waffled.core.model.Person
import app.waffled.core.model.WaffledDates
import app.waffled.core.sync.EventWriter
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

private typealias CalMode = PhoneCalendar.Mode

/** The Agenda's side margin. On each row, not the list, so the filter chips scroll edge to edge. */
private val GUTTER = 18.dp

/** Roughly how long a queued event takes to reach the server the countdown list is read from. */
private const val UPLOAD_GRACE_MS = 3_000L

private const val PREFS = "waffled.calendar"
private const val MODE_KEY = "waffled.calendarMode"

/**
 * The Calendar tab on a phone: Month is home and fills the screen, a tapped day drills into
 * Day, and the header's view menu (or a pinch) switches between Month, Week, Day and Agenda.
 * Twin of iOS `CalendarView`; the screens live in [EventMonthGrid], [PhoneWeekRail] and
 * [PhoneDayTimeline], their rules in [PhoneCalendar].
 *
 * Events arrive over PowerSync through [CalendarModel], already ordered and labelled; every
 * view reads the same person-filtered index. Countdowns are REST and draw as all-day items.
 */
@Composable
fun CalendarScreen(
    model: CalendarModel,
    countdowns: CountdownsModel,
    api: CalendarApi,
    modifier: Modifier = Modifier,
    /** The Meals module flag: the Week cards close on tonight's dinner only when it is on. */
    mealsEnabled: Boolean = true,
    /**
     * An event to open on arrival — a tap on Today's event or countdown (iOS
     * `CalendarView(openEventId:)`). Retried as synced rows land, since the event may not
     * have arrived yet; [onOpenEventConsumed] fires once its detail is showing, so the host
     * clears the id and a later return to the tab doesn't reopen it.
     */
    openEventId: String? = null,
    onOpenEventConsumed: () -> Unit = {},
    /**
     * Extra bottom padding for the scrolling Agenda list, so its last row clears the raised
     * capture button. The host pads this screen down to the tab bar itself.
     */
    bottomClearance: Dp = 0.dp,
    /** Saves and deletes plain events offline; null always asks the server. */
    writer: EventWriter? = null,
    /** Opens AI capture from the Agenda's "Add an event…" bar; null hides the bar. */
    onCapture: (() -> Unit)? = null,
    /** Opens capture already listening. */
    onDictate: (() -> Unit)? = null,
) {
    val rows by model.rowsByDay.collectAsStateWithLifecycle()
    val members by model.members.collectAsStateWithLifecycle()
    val zone by model.zone.collectAsStateWithLifecycle()
    val weekStart by model.weekStart.collectAsStateWithLifecycle()
    val palette by model.palette.collectAsStateWithLifecycle()
    val loadError by model.loadError.collectAsStateWithLifecycle()
    val countdownItems by countdowns.byDateState.collectAsStateWithLifecycle()
    val sleeps by countdowns.sleepsState.collectAsStateWithLifecycle()

    val scope = rememberCoroutineScope()
    val prefs = LocalContext.current.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    // Remembered across launches, so your preferred view sticks. Day is a drill-in on top.
    var root by rememberSaveable {
        mutableStateOf(CalMode.restored(stored = CalMode.fromWire(prefs.getString(MODE_KEY, null)) ?: CalMode.Month, override = null))
    }
    var showsDay by rememberSaveable { mutableStateOf(false) }
    val mode = if (showsDay) CalMode.Day else root
    var filterPerson by rememberSaveable { mutableStateOf<String?>(null) }
    var monthAnchor by rememberSaveable { mutableStateOf(model.today()) }
    var selectedDay by rememberSaveable { mutableStateOf(monthAnchor) }
    var openedOn by rememberSaveable { mutableStateOf(monthAnchor) }

    var detailRow by remember { mutableStateOf<EventRow?>(null) }
    var editing by remember { mutableStateOf<EditTarget?>(null) }
    var editingCountdown by remember { mutableStateOf<CalendarApi.Countdown?>(null) }

    LaunchedEffect(Unit) {
        model.refresh(api)
        countdowns.load()
    }

    // The household's zone arrives after first composition, so "today" is only correct once
    // it lands — but never pull back someone who has already moved to another day.
    LaunchedEffect(zone) {
        val today = model.today()
        if (PhoneCalendar.followsToday(openedOn, monthAnchor, selectedDay)) {
            monthAnchor = today
            selectedDay = today
            openedOn = today
        }
    }

    LaunchedEffect(openEventId, rows) {
        val row = openEventId?.let { model.rowFor(it) } ?: return@LaunchedEffect
        detailRow = row
        onOpenEventConsumed()
    }

    // The root, not `mode`: remembering a tapped-open Day would reopen the tab on it.
    LaunchedEffect(root) { prefs.edit().putString(MODE_KEY, root.wire).apply() }

    // Month pages by `monthAnchor`, Week by `selectedDay`; switching carries the position
    // across so you land on the same stretch of time.
    fun show(target: CalMode) {
        if (target == CalMode.Day) {
            showsDay = true
            return
        }
        if (target == CalMode.Month && root != CalMode.Month) monthAnchor = selectedDay
        if (target == CalMode.Week && root == CalMode.Month && !showsDay) {
            selectedDay = PhoneCalendar.focusDay(selectedDay, monthAnchor, model.today())
        }
        if (showsDay) monthAnchor = selectedDay
        root = target
        showsDay = false
    }

    // Back from a Day you paged through lands on that day's month.
    BackHandler(enabled = showsDay) {
        showsDay = false
        monthAnchor = selectedDay
    }

    // Events arrive by sync, but the countdown list is REST: it must be asked again when an
    // event's "show a countdown" flag may have moved, and once more after a queued write lands.
    fun reloadCountdowns() {
        scope.launch {
            countdowns.load()
            if (writer != null) {
                delay(UPLOAD_GRACE_MS)
                countdowns.load()
            }
        }
    }

    val visible = remember(rows, filterPerson) { model.filtered(filterPerson, rows) }
    val today = remember(zone) { model.today() }
    val openCountdown: (CalendarApi.Countdown) -> Unit = {
        open(it, rows, { c -> editingCountdown = c }, { r -> detailRow = r })
    }
    val onAdd = { editing = EditTarget.New(if (mode == CalMode.Agenda) model.today() else selectedDay) }

    val menu: @Composable () -> Unit = {
        ViewMenu(
            mode = mode,
            members = members,
            filterPerson = filterPerson,
            onShow = ::show,
            onFilter = { filterPerson = it },
        )
    }

    Column(
        modifier
            .fillMaxSize()
            .background(WF.colors.canvas)
            .statusBarsPadding(),
    ) {
        loadError?.let {
            Box(Modifier.padding(horizontal = 18.dp, vertical = 4.dp)) {
                DismissibleErrorBanner(message = it, onDismiss = model::clearLoadError)
            }
        }

        when {
            showsDay -> Column(Modifier.fillMaxSize().calendarPinchZoom { show(mode.zoomed(it)) }) {
                DayTopBar(
                    backLabel = WaffledDates.format(selectedDay.atStartOfDay(zone).toInstant(), "MMMM", zone),
                    onBack = {
                        showsDay = false
                        monthAnchor = selectedDay
                    },
                    menu = menu,
                    onAdd = onAdd,
                )
                PhoneDayTimeline(
                    day = selectedDay,
                    zone = zone,
                    rows = visible[selectedDay].orEmpty(),
                    countdowns = countdownItems[selectedDay.toString()].orEmpty(),
                    isToday = selectedDay == today,
                    style = palette.style,
                    onTapEvent = { detailRow = it },
                    onTapCountdown = openCountdown,
                    onAddAt = { hour -> editing = EditTarget.New(selectedDay, LocalTime.of(minOf(hour, 23), 0)) },
                    onSwipeDay = { selectedDay = selectedDay.plusDays(it.toLong()) },
                    modifier = Modifier.weight(1f),
                )
            }

            root == CalMode.Week -> Column(Modifier.fillMaxSize().calendarPinchZoom { show(mode.zoomed(it)) }) {
                val days = remember(selectedDay, weekStart) { PhoneCalendar.weekDays(selectedDay, weekStart) }
                CalendarHeader(menu = menu, onAdd = onAdd) {
                    Text(
                        text = PhoneCalendar.weekTitle(days),
                        style = TextStyle(fontSize = 20.sp, fontWeight = FontWeight.Bold),
                        color = WF.colors.ink,
                        maxLines = 1,
                    )
                }
                PhoneWeekRail(
                    selectedDay = selectedDay,
                    onSelect = { selectedDay = it },
                    weekStart = weekStart,
                    zone = zone,
                    today = today,
                    byDay = visible,
                    countdownsByDate = countdownItems,
                    style = palette.style,
                    mealsEnabled = mealsEnabled,
                    onEditEvent = { editing = EditTarget.Edit(it) },
                    onTapCountdown = openCountdown,
                    modifier = Modifier.weight(1f),
                )
            }

            root == CalMode.Agenda -> {
                CalendarHeader(menu = menu, onAdd = onAdd) {
                    Text(
                        text = WaffledDates.format(Instant.now(), "MMMM", zone),
                        style = WF.type.serif(30.sp),
                        color = WF.colors.ink,
                        maxLines = 1,
                    )
                }
                // One clock read per data change, not one per row.
                val now = remember(visible) { Instant.now() }
                LazyColumn(
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(top = 4.dp, bottom = 8.dp + bottomClearance),
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    if (onCapture != null) {
                        item(key = "capture") {
                            AICaptureBar(
                                modifier = Modifier.padding(horizontal = GUTTER),
                                placeholder = "Add an event…",
                                onTap = onCapture,
                                onMic = onDictate ?: onCapture,
                            )
                        }
                    }
                    item(key = "people") {
                        PersonFilterRow(members = members, selected = filterPerson, onSelect = { filterPerson = it })
                    }
                    agendaContent(
                        groups = Agenda.upcoming(visible, today),
                        countdownsByDate = countdownItems,
                        today = today,
                        zone = zone,
                        now = now,
                        sleeps = sleeps,
                        onOpenEvent = { detailRow = it },
                        onOpenCountdown = openCountdown,
                    )
                }
            }

            else -> Column(Modifier.fillMaxSize().calendarPinchZoom { show(mode.zoomed(it)) }) {
                CalendarHeader(menu = menu, onAdd = onAdd) {
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        Text(
                            text = WaffledDates.format(monthAnchor.atStartOfDay(zone).toInstant(), "MMMM", zone),
                            modifier = Modifier.alignByBaseline(),
                            style = WF.type.serif(25.sp),
                            color = WF.colors.ink,
                            maxLines = 1,
                        )
                        Text(
                            text = "${monthAnchor.year}",
                            modifier = Modifier.alignByBaseline(),
                            style = WF.type.serif(25.sp, FontWeight.Normal),
                            color = WF.colors.ink3,
                            maxLines = 1,
                        )
                    }
                }
                val monthRows = remember(monthAnchor, weekStart) { PhoneCalendar.monthRows(monthAnchor, weekStart) }
                EventMonthGrid(
                    rows = monthRows,
                    weekStart = weekStart,
                    zone = zone,
                    byDay = visible,
                    countdownsByDate = countdownItems,
                    style = palette.style,
                    today = today,
                    selectedDay = selectedDay,
                    onPick = {
                        selectedDay = it
                        show(CalMode.Day)
                    },
                    modifier = Modifier
                        .weight(1f)
                        .calendarFlick { monthAnchor = monthAnchor.plusMonths(it.toLong()) },
                )
            }
        }
    }

    detailRow?.let { row ->
        EventDetailSheet(
            api = api,
            row = row,
            zone = zone,
            onDismiss = { detailRow = null },
            onEdit = {
                editing = EditTarget.Edit(row)
                detailRow = null
            },
            members = members,
            sameDay = rows[row.day].orEmpty(),
            writer = writer,
            onDeleted = {
                detailRow = null
                reloadCountdowns()
            },
        )
    }

    editing?.let { target ->
        EventEditSheet(
            api = api,
            zone = zone,
            members = members,
            event = (target as? EditTarget.Edit)?.row?.event,
            initialDate = when (target) {
                is EditTarget.New -> target.day
                is EditTarget.Edit -> target.row.day
            },
            initialTime = (target as? EditTarget.New)?.time,
            onDismiss = { editing = null },
            onSaved = {
                editing = null
                reloadCountdowns()
            },
            writer = writer,
        )
    }

    editingCountdown?.let { countdown ->
        EditCountdownSheet(
            countdown = countdown,
            onDismiss = { editingCountdown = null },
            onSave = { title, date, emoji -> countdowns.update(countdown, title, date, emoji) },
            onRemove = { countdowns.remove(countdown) },
        )
    }
}

/** What the editor sheet is creating or editing. */
private sealed interface EditTarget {
    data class New(val day: LocalDate, val time: LocalTime? = null) : EditTarget
    data class Edit(val row: EventRow) : EditTarget
}

/**
 * Route a tapped countdown: standalone → the inline editor; an event-sourced one (whose id
 * IS the event's) → that event's detail; a birthday → nowhere, it is managed on the
 * person's profile.
 */
private fun open(
    countdown: CalendarApi.Countdown,
    rows: Map<LocalDate, List<EventRow>>,
    edit: (CalendarApi.Countdown) -> Unit,
    show: (EventRow) -> Unit,
) {
    when (countdown.source) {
        "standalone" -> edit(countdown)
        "event" -> rows.values.asSequence().flatten().firstOrNull { it.id == countdown.id }?.let(show)
        else -> Unit
    }
}

// ---------------------------------------------------------------------------
// Header, view menu, add
// ---------------------------------------------------------------------------

@Composable
private fun CalendarHeader(
    menu: @Composable () -> Unit,
    onAdd: () -> Unit,
    title: @Composable RowScope.() -> Unit,
) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(52.dp)
            .padding(horizontal = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(Modifier.weight(1f), content = title)
        menu()
        AddButton(onAdd)
    }
}

/** The pushed Day's bar: back to the month by name ("‹ September"), then the same actions. */
@Composable
private fun DayTopBar(backLabel: String, onBack: () -> Unit, menu: @Composable () -> Unit, onAdd: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .height(52.dp)
            .padding(start = 6.dp, end = 16.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier
                .clip(RoundedCornerShape(WF.radius.sm))
                .clickable(onClick = onBack)
                .padding(end = 8.dp, top = 6.dp, bottom = 6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.ChevronLeft, contentDescription = null, tint = WF.colors.primary, modifier = Modifier.size(28.dp))
            Text(text = backLabel, style = TextStyle(fontSize = 17.sp), color = WF.colors.primary)
        }
        Spacer(Modifier.weight(1f))
        menu()
        AddButton(onAdd)
    }
}

private fun CalMode.icon(): ImageVector = when (this) {
    CalMode.Month -> Icons.Outlined.CalendarMonth
    CalMode.Week -> Icons.Outlined.ViewWeek
    CalMode.Day -> Icons.Outlined.ViewDay
    CalMode.Agenda -> Icons.AutoMirrored.Outlined.FormatListBulleted
}

/**
 * The view switcher: its icon names the current view, and the menu also holds the
 * per-person filter, marked by a dot while one is on. A Material `DropdownMenu` stands in
 * for the iOS inline-picker `Menu`.
 */
@Composable
private fun ViewMenu(
    mode: CalMode,
    members: List<Person>,
    filterPerson: String?,
    onShow: (CalMode) -> Unit,
    onFilter: (String?) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier
                .size(32.dp)
                .clip(CircleShape)
                .background(WF.colors.card, CircleShape)
                .border(1.dp, WF.colors.hair, CircleShape)
                .clickable { open = true }
                .semantics {
                    contentDescription = "${mode.label} view"
                    stateDescription = if (filterPerson == null) "Everyone" else "Filtered to one person"
                },
            contentAlignment = Alignment.Center,
        ) {
            Icon(mode.icon(), contentDescription = null, tint = WF.colors.ink2, modifier = Modifier.size(17.dp))
        }
        if (filterPerson != null) {
            Box(
                Modifier
                    .align(Alignment.TopEnd)
                    .offset(x = 1.dp, y = (-1).dp)
                    .size(9.dp)
                    .background(WF.colors.canvas, CircleShape)
                    .padding(1.5.dp)
                    .background(WF.colors.primary, CircleShape),
            )
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = WF.colors.card) {
            MenuSection("View")
            for (m in CalMode.entries) {
                DropdownMenuItem(
                    text = { Text(m.label) },
                    leadingIcon = { Icon(m.icon(), contentDescription = null, tint = WF.colors.primary) },
                    trailingIcon = { if (m == mode) Icon(Icons.Filled.Check, contentDescription = "Selected") },
                    onClick = {
                        open = false
                        onShow(m)
                    },
                )
            }
            HorizontalDivider(color = WF.colors.hair)
            MenuSection("Show")
            DropdownMenuItem(
                text = { Text("Everyone") },
                leadingIcon = { Icon(Icons.Outlined.Group, contentDescription = null, tint = WF.colors.primary) },
                trailingIcon = { if (filterPerson == null) Icon(Icons.Filled.Check, contentDescription = "Selected") },
                onClick = {
                    open = false
                    onFilter(null)
                },
            )
            for (member in members) {
                DropdownMenuItem(
                    text = { Text(member.name) },
                    // Holds the icon column, so names line up under the labels above.
                    leadingIcon = { Spacer(Modifier.size(24.dp)) },
                    trailingIcon = {
                        if (filterPerson == member.id) Icon(Icons.Filled.Check, contentDescription = "Selected")
                    },
                    onClick = {
                        open = false
                        onFilter(member.id)
                    },
                )
            }
        }
    }
}

@Composable
private fun MenuSection(title: String) {
    Text(
        text = title,
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
        style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
        color = WF.colors.ink3,
    )
}

@Composable
private fun AddButton(onAdd: () -> Unit) {
    Box(
        Modifier
            .size(34.dp)
            .clip(CircleShape)
            .background(WF.colors.primary, CircleShape)
            .clickable(onClick = onAdd)
            .semantics { contentDescription = "New event" },
        contentAlignment = Alignment.Center,
    ) {
        // White on the saturated coral fill, which stays coral in both themes.
        Icon(Icons.Filled.Add, contentDescription = null, tint = Color.White, modifier = Modifier.size(20.dp))
    }
}

@Composable
private fun PersonFilterRow(
    members: List<Person>,
    selected: String?,
    onSelect: (String?) -> Unit,
) {
    if (members.isEmpty()) return
    LazyRow(
        modifier = Modifier.fillMaxWidth(),
        contentPadding = PaddingValues(horizontal = GUTTER, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item {
            FilterChip(label = "Everyone", selected = selected == null, onClick = { onSelect(null) }) {
                Icon(
                    imageVector = Icons.Filled.Group,
                    contentDescription = null,
                    tint = if (selected == null) WF.colors.onInk else WF.colors.ink2,
                    modifier = Modifier
                        .size(24.dp)
                        .background(
                            if (selected == null) WF.colors.onInk.copy(alpha = 0.22f) else WF.colors.panel,
                            CircleShape,
                        )
                        .padding(6.dp),
                )
            }
        }
        items(members, key = { it.id }) { member ->
            FilterChip(
                label = member.name,
                selected = selected == member.id,
                onClick = { onSelect(if (selected == member.id) null else member.id) },
            ) {
                Avatar(
                    emoji = member.displayEmoji,
                    tint = colorFromHex(member.colorHex)?.copy(alpha = 0.16f) ?: WF.colors.panel,
                    size = 24.dp,
                )
            }
        }
    }
}

/**
 * A filter pill: a glyph plus a name, filling with `ink` when on.
 *
 * Hand-rolled rather than reusing `Modifier.wfChip`, which tints at 12% and keeps ink text —
 * correct for a multi-select picker chip, but too quiet for a single-select filter that has
 * to announce "you are looking at one person". The `onInk` label is required here: the fill
 * IS `ink`, so a literal white would vanish in dark mode.
 */
@Composable
private fun FilterChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    leading: @Composable () -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.pill)
    Row(
        modifier = Modifier
            .background(if (selected) WF.colors.ink else WF.colors.card, shape)
            .then(if (selected) Modifier else Modifier.border(1.dp, WF.colors.hair, shape))
            .clip(shape)
            .clickable(onClick = onClick)
            .padding(start = 6.dp, end = 14.dp, top = 7.dp, bottom = 7.dp),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        leading()
        Text(
            text = label,
            style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold),
            color = if (selected) WF.colors.onInk else WF.colors.ink2,
        )
    }
}

// ---------------------------------------------------------------------------
// Agenda
// ---------------------------------------------------------------------------

private fun androidx.compose.foundation.lazy.LazyListScope.agendaContent(
    groups: List<DayGroup>,
    countdownsByDate: Map<String, List<CalendarApi.Countdown>>,
    today: LocalDate,
    zone: ZoneId,
    now: Instant,
    sleeps: Boolean,
    onOpenEvent: (EventRow) -> Unit,
    onOpenCountdown: (CalendarApi.Countdown) -> Unit,
) {
    // Agenda days = event days ∪ countdown days from today forward, so a day carrying only
    // a countdown still appears. Countdowns behave like all-day events across every view.
    val eventDays = groups.associateBy { it.day }
    val countdownDays = countdownsByDate.keys.mapNotNull(CountdownFormat::parse)
        .filter { !it.isBefore(today) }
    val days = (eventDays.keys + countdownDays).sorted()

    if (days.isEmpty()) {
        item {
            WaffledEmptyState(
                emoji = "📅",
                title = "Nothing coming up",
                message = "Add an event and it'll show here, on every screen in the house.",
            )
        }
        return
    }

    for (day in days) {
        item(key = "heading-$day") {
            DayHeading(day = day, today = today, zone = zone)
        }
        items(eventDays[day]?.items.orEmpty(), key = { "event-${it.id}-$day" }) { row ->
            EventCard(
                row = row,
                isPast = Agenda.isPast(row, zone, now),
                onClick = { onOpenEvent(row) },
                modifier = Modifier.padding(horizontal = GUTTER),
            )
        }
        items(
            countdownsByDate[day.toString()].orEmpty(),
            key = { "countdown-${it.id}-$day" },
        ) { countdown ->
            CountdownCard(
                countdown = countdown,
                sleeps = sleeps,
                onClick = { onOpenCountdown(countdown) },
                modifier = Modifier.padding(horizontal = GUTTER),
            )
        }
    }
}

/** A day heading: a serif relative label ("Today") plus the grey date ("Sat · May 31"). */
@Composable
private fun DayHeading(day: LocalDate, today: LocalDate, zone: ZoneId) {
    val relative = when (day) {
        today -> "Today"
        today.plusDays(1) -> "Tomorrow"
        else -> WaffledDates.format(day.atStartOfDay(zone).toInstant(), "EEEE", zone)
    }
    Row(
        modifier = Modifier.padding(start = GUTTER, end = GUTTER, top = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Text(text = relative, modifier = Modifier.alignByBaseline(), style = WF.type.sectionTitle, color = WF.colors.ink)
        Text(
            text = WaffledDates.format(day.atStartOfDay(zone).toInstant(), "EEE · MMM d", zone),
            modifier = Modifier.alignByBaseline(),
            style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
            color = WF.colors.ink3,
        )
    }
}
