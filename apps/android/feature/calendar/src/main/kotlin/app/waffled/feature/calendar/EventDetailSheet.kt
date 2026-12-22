package app.waffled.feature.calendar

import app.waffled.core.model.RhythmMark
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.TrackChanges
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.AvatarFromHex
import app.waffled.core.design.FamilyColor
import app.waffled.core.design.LockNote
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledIcons
import app.waffled.core.design.WaffledStatusBadge
import app.waffled.core.design.colorFromHex
import app.waffled.core.design.wfField
import app.waffled.core.model.Person
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RestFetch
import app.waffled.core.network.WaffledApiException
import app.waffled.core.sync.EventWriter
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import java.time.LocalDate
import java.time.ZoneId

/** Wide enough for the tablet's two columns; a phone never reaches it. */
private val SheetMaxWidth = 860.dp
private val TwoColumnWidth = 700.dp

/**
 * One event in full — the port of iOS `EventDetailView`: a coloured hero, the linked goal,
 * the details, notes, the AI prep card, and where the event falls in its day.
 *
 * It opens at once on the synced row and fills in as the REST detail lands, so it works
 * offline. The read-only gate follows the same rule, and is repeated on the edit sheet,
 * which is the one that actually protects the write.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EventDetailSheet(
    api: CalendarApi,
    /** The row that was tapped. */
    opened: EventRow,
    zone: ZoneId,
    onDismiss: () -> Unit,
    /** The household, for naming the people on the event. */
    members: List<Person> = emptyList(),
    /** The whole calendar, whoever it belongs to: the event as it is now, and the day around it. */
    rows: Map<LocalDate, List<EventRow>>,
    /** Deletes a plain event offline; null always asks the server. */
    writer: EventWriter? = null,
    refreshBus: RefreshBus? = null,
    /** After an edit or a delete lands, for lists the server works out from events. */
    onChanged: () -> Unit = {},
) {
    // An edit can take the event out of the calendar for a moment; its last row stays up.
    var row by remember(opened.id, opened.day) { mutableStateOf(opened) }
    LaunchedEffect(rows) { EventDetailFacts.current(row, rows)?.let { row = it } }
    val event = row.event
    var editing by remember { mutableStateOf(false) }
    var edits by remember { mutableIntStateOf(0) }
    val scope = rememberCoroutineScope()
    var detail by remember(row.id) { mutableStateOf<CalendarApi.EventDetail?>(null) }
    var goal by remember(row.id) { mutableStateOf<CalendarApi.GoalLink?>(null) }
    var insight by remember(row.id) { mutableStateOf<CalendarApi.EventInsight?>(null) }
    var thinking by remember(row.id) { mutableStateOf(true) }
    var deleting by remember { mutableStateOf(false) }
    var askingScope by remember { mutableStateOf(false) }
    var deleteError by remember { mutableStateOf<String?>(null) }

    // An occurrence's own id is unknown to the API, which wants the series.
    LaunchedEffect(row.id, edits) {
        suspend fun read() = RestFetch.result { api.eventDetail(event.editableId) }.onSuccess { detail = it }
        read()
        if (edits > 0) {
            // The edit may still have been on its way up.
            delay(UPLOAD_GRACE_MS)
            read()
        }
    }
    LaunchedEffect(row.id, edits) {
        RestFetch.result { api.eventInsight(event.editableId) }.onSuccess { insight = it }
        thinking = false
    }
    val goalId = if (detail != null) detail?.goalId else event.goalId
    LaunchedEffect(goalId) { goal = goalId?.let { id -> runCatching { api.goalLink(id) }.getOrNull() } }

    val readOnly = EventOrigin.isReadOnly(detailOrigin = detail?.origin, mirrorOrigin = event.origin)
    val repeats = event.isOccurrence || !event.rrule.isNullOrEmpty()
    val tint = colorFromHex(row.colorHex ?: detail?.personColor) ?: WF.colors.ink3

    fun delete(editScope: EditScope?) {
        deleting = true
        deleteError = null
        scope.launch {
            val saves = EventSaves(api, writer, zone, refreshBus)
            runCatching { saves.delete(event, editScope) }
                .onSuccess {
                    onChanged()
                    onDismiss()
                    saves.refreshGoalsAfterUpload(event)
                }
                .onFailure {
                    deleting = false
                    deleteError = (it as? WaffledApiException)?.userMessage
                        ?: "Couldn’t delete this event. Check your connection and try again."
                }
        }
    }

    val facts: @Composable ColumnScope.() -> Unit = {
        if (!goalId.isNullOrEmpty()) GoalChip(goal?.label ?: "Linked goal")
        DetailsCard(row, detail, EventDetailFacts.people(row, detail, members), tint)
        (detail?.description ?: event.description)?.takeIf { it.isNotBlank() }?.let { NotesCard(it) }
    }
    val context: @Composable ColumnScope.() -> Unit = {
        InsightCard(insight, thinking)
        TimelineCard(row, rows[row.day].orEmpty())
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetMaxWidth = SheetMaxWidth,
        containerColor = WF.colors.canvas,
    ) {
        Column(Modifier.fillMaxHeight()) {
            EventSheetBar(
                title = "Event",
                leading = "Close",
                onLeading = onDismiss,
                trailing = if (readOnly) null else "Edit",
                onTrailing = { editing = true },
            )
            BoxWithConstraints(Modifier.weight(1f)) {
                val twoColumns = maxWidth >= TwoColumnWidth
                Column(
                    Modifier
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = 18.dp)
                        .padding(top = 10.dp, bottom = 40.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                ) {
                    Hero(row, zone, tint, owner = members.firstOrNull { it.id == event.personId }, detail = detail)
                    if (twoColumns) {
                        Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(14.dp), content = facts)
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(14.dp), content = context)
                        }
                    } else {
                        facts()
                        context()
                    }
                    deleteError?.let { SheetError(it) }
                    if (readOnly) {
                        LockNote(text = EventOrigin.READ_ONLY_NOTE)
                    } else {
                        DeleteControl(repeats, enabled = !deleting, onAskScope = { askingScope = true }, onDelete = { delete(null) })
                    }
                }
            }
        }
    }

    // Over this sheet, so leaving the editor comes back to the event.
    if (editing) {
        EventEditSheet(
            api = api,
            zone = zone,
            members = members,
            event = event,
            initialDate = row.day,
            writer = writer,
            refreshBus = refreshBus,
            onDismiss = { editing = false },
            onSaved = {
                editing = false
                edits++
                onChanged()
            },
            onDeleted = {
                onChanged()
                onDismiss()
            },
        )
    }

    if (askingScope) {
        ScopeDialog(
            deleting = true,
            onDismiss = { askingScope = false },
            onPick = {
                askingScope = false
                delete(it)
            },
        )
    }
}

/** A single event asks for a second tap; a repeating one asks which occurrences. */
@Composable
private fun DeleteControl(repeats: Boolean, enabled: Boolean, onAskScope: () -> Unit, onDelete: () -> Unit) {
    var armed by remember { mutableStateOf(false) }
    TextButton(
        onClick = {
            when {
                repeats -> onAskScope()
                armed -> onDelete()
                else -> armed = true
            }
        },
        enabled = enabled,
        modifier = Modifier.fillMaxWidth(),
    ) {
        Text(
            text = if (armed) "Tap again to delete this event" else "Delete event",
            style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
            color = WF.colors.primary,
        )
    }
}

// ---- hero ------------------------------------------------------------------------------

/** White text throughout: the fill is always the event's own colour, in both themes. */
@Composable
private fun Hero(row: EventRow, zone: ZoneId, tint: Color, owner: Person?, detail: CalendarApi.EventDetail?) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(WF.radius.lg))
            .background(WF.colors.canvas)
            .background(Brush.linearGradient(listOf(tint, tint.copy(alpha = 0.78f))))
            .padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        val name = owner?.name ?: detail?.personName
        if (name != null) HeroPill(owner?.avatarEmoji ?: detail?.personEmoji ?: "🙂", name)
        if (row.event.isRhythm) HeroPill(RhythmMark.GLYPH, RhythmMark.DETAIL_LINE)
        Text(row.title, style = WF.type.serif(28.sp), color = Color.White)
        Text(row.timeLabel, style = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.ExtraBold), color = Color.White)
        Text(
            text = EventDetailFacts.dateLine(row, zone),
            style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
            color = Color.White.copy(alpha = 0.9f),
        )
    }
}

@Composable
private fun HeroPill(emoji: String, text: String) {
    Row(
        Modifier
            .background(Color.White.copy(alpha = 0.22f), CircleShape)
            .padding(horizontal = 10.dp, vertical = 5.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(emoji, style = TextStyle(fontSize = 13.sp))
        Text(text, style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold), color = Color.White)
    }
}

// ---- cards -----------------------------------------------------------------------------

@Composable
private fun GoalChip(label: String) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.ai.copy(alpha = 0.08f), shape)
            .border(1.dp, WF.colors.ai.copy(alpha = 0.25f), shape)
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.TrackChanges, contentDescription = null, tint = WF.colors.ai, modifier = Modifier.size(18.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                "Counts toward this goal",
                style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.3.sp),
                color = WF.colors.ai,
            )
            Text(
                label,
                style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = WF.colors.ai, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun DetailsCard(row: EventRow, detail: CalendarApi.EventDetail?, people: List<Person>, tint: Color) {
    val context = LocalContext.current
    val facts = buildList<@Composable () -> Unit> {
        (row.location ?: detail?.location)?.takeIf { it.isNotBlank() }?.let { place ->
            add {
                DetailLine("📍", "Location", place) {
                    Text(
                        text = "Directions",
                        modifier = Modifier
                            .clip(CircleShape)
                            .border(1.dp, WF.colors.primary.copy(alpha = 0.5f), CircleShape)
                            .clickable { openDirections(context, place) }
                            .padding(horizontal = 11.dp, vertical = 6.dp),
                        style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Bold),
                        color = WF.colors.primary,
                    )
                }
            }
        }
        EventDetailFacts.calendarStatus(detail, linked = row.event.calendarId != null)?.let { status ->
            add {
                DetailLine("📅", "Calendar", status) {
                    if (detail?.syncState == "synced") Box(Modifier.size(8.dp).background(tint, CircleShape))
                }
            }
        }
        detail?.rrule?.takeIf { it.isNotEmpty() }?.let { rule ->
            add { DetailLine("🔁", "Repeats", Recurrence.describeRrule(rule, row.startDay ?: row.day)) }
        }
        if (people.isNotEmpty()) {
            add {
                DetailLine("👥", "With", people.joinToString(" · ") { it.name }) {
                    Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                        for (p in people.take(4)) AvatarFromHex(p.colorHex, p.displayEmoji, size = 26.dp)
                    }
                }
            }
        }
    }
    if (facts.isEmpty()) return
    Column(Modifier.fillMaxWidth().wfField().padding(horizontal = 14.dp)) {
        facts.forEachIndexed { i, line ->
            if (i > 0) HorizontalDivider(color = WF.colors.hair)
            line()
        }
    }
}

@Composable
private fun DetailLine(icon: String, label: String, value: String, trailing: @Composable RowScope.() -> Unit = {}) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 13.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(icon, Modifier.width(26.dp), style = TextStyle(fontSize = 16.sp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text(
                label,
                style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.4.sp),
                color = WF.colors.ink3,
            )
            Text(value, style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink)
        }
        trailing()
    }
}

@Composable
private fun CardHeading(text: String) {
    Text(
        text,
        style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.ExtraBold, letterSpacing = 0.5.sp),
        color = WF.colors.ink3,
    )
}

@Composable
private fun NotesCard(note: String) {
    Column(Modifier.fillMaxWidth().wfField().padding(14.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        CardHeading("NOTES")
        Text(note, style = TextStyle(fontSize = 14.sp), color = WF.colors.ink)
    }
}

@Composable
private fun InsightCard(insight: CalendarApi.EventInsight?, thinking: Boolean) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.ai.copy(alpha = 0.05f), shape)
            .border(1.dp, WF.colors.ai.copy(alpha = 0.18f), shape)
            .padding(14.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(Modifier.size(34.dp).background(WF.colors.ai.copy(alpha = 0.12f), CircleShape), contentAlignment = Alignment.Center) {
            Icon(WaffledIcons.Sparkles, contentDescription = null, tint = WF.colors.ai, modifier = Modifier.size(19.dp))
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            if (insight != null) {
                Text(insight.headline, style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.ExtraBold), color = WF.colors.ink)
                Text(insight.body, style = TextStyle(fontSize = 13.sp), color = WF.colors.ink2)
                insight.leaveBy?.takeIf { it.isNotBlank() }?.let {
                    WaffledStatusBadge("🚗 Leave by $it", WF.colors.primary, Modifier.padding(top = 2.dp), size = 12.sp)
                }
            } else if (thinking) {
                Text("Thinking…", style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink3)
                CircularProgressIndicator(Modifier.size(16.dp), color = WF.colors.ai, strokeWidth = 2.dp)
            } else {
                Text("No insight available.", style = TextStyle(fontSize = 13.sp), color = WF.colors.ink3)
            }
        }
    }
}

// ---- "where it falls today" ------------------------------------------------------------

@Composable
private fun TimelineCard(row: EventRow, sameDay: List<EventRow>) {
    val timeline = remember(row, sameDay) { EventDetailFacts.timeline(row, sameDay) }
    Column(Modifier.fillMaxWidth().wfField().padding(14.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        CardHeading("WHERE IT FALLS TODAY")
        for (item in timeline) TimelineLine(item, isThis = item.id == row.id, gap = EventDetailFacts.gapLabel(row, item))
        EventDetailFacts.footer(row, timeline)?.let {
            Text(
                it,
                Modifier.padding(top = 2.dp),
                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Medium),
                color = WF.colors.ink3,
            )
        }
    }
}

@Composable
private fun TimelineLine(item: EventRow, isThis: Boolean, gap: String?) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            text = if (item.allDay) "all day" else item.timeLabel,
            modifier = Modifier.width(66.dp),
            style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Bold),
            color = WF.colors.ink3,
            maxLines = 1,
        )
        Box(
            Modifier
                .width(4.dp)
                .height(22.dp)
                .background(colorFromHex(item.colorHex) ?: WF.colors.ink3, RoundedCornerShape(2.dp)),
        )
        Text(
            text = RhythmMark.prefixed(item.title, item.event.isRhythm),
            modifier = Modifier.weight(1f),
            style = TextStyle(fontSize = 14.sp, fontWeight = if (isThis) FontWeight.Bold else FontWeight.SemiBold),
            color = if (isThis) WF.colors.ink else WF.colors.ink2,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        if (isThis) {
            WaffledStatusBadge("this event", FamilyColor.Person3.solid, size = 10.sp, weight = FontWeight.ExtraBold)
        } else if (gap != null) {
            Text(gap, style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink3)
        }
    }
}

/** Any maps app takes a `geo:` search; without one, the browser does. */
private fun openDirections(context: Context, place: String) {
    val query = Uri.encode(place)
    for (uri in listOf("geo:0,0?q=$query", "https://www.google.com/maps/search/?api=1&query=$query")) {
        try {
            context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(uri)))
            return
        } catch (_: ActivityNotFoundException) {
            continue
        }
    }
}
