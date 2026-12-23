package app.waffled.feature.calendar

import app.waffled.core.model.Person
import app.waffled.core.model.WaffledDates
import java.time.Duration
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.temporal.ChronoUnit
import java.util.Locale
import kotlin.math.abs

/**
 * What the event detail says, worked out from the synced row and the REST detail.
 *
 * Title, time and place always come from the ROW: a detail is read by series id, so for an
 * occurrence it carries the series' first date, and it can lag an edit still uploading.
 */
internal object EventDetailFacts {

    const val OVERLAPS = "Heads up — this overlaps another event."
    const val CLEAR = "No conflicts — you’re clear right before & after."
    private const val WAFFLED_ONLY = "Waffled only"

    /**
     * [shown] as the calendar holds it now: the same day's row if it is still there, else the
     * nearest one. Null once the event is gone. An occurrence's id follows its start, so a
     * series given new hours is found again by its series.
     */
    fun current(shown: EventRow, rows: Map<LocalDate, List<EventRow>>): EventRow? {
        val today = rows[shown.day].orEmpty()
        return today.firstOrNull { it.id == shown.id }
            ?: rows.values.mapNotNull { day -> day.firstOrNull { it.id == shown.id } }
                .minByOrNull { abs(ChronoUnit.DAYS.between(shown.day, it.day)) }
            ?: today.firstOrNull { it.event.isOccurrence && it.event.editableId == shown.event.editableId }
    }

    /** "Tuesday, December 22 · 1 hr 30 min", or a trip's first and last day. */
    fun dateLine(row: EventRow, zone: ZoneId): String {
        fun label(day: LocalDate) = WaffledDates.format(day.atStartOfDay(zone).toInstant(), "EEEE, MMMM d", zone)
        val first = row.startDay ?: row.day
        val last = row.exclusiveEndDay?.minusDays(1)
        if (last != null && last.isAfter(first)) return "${label(first)} – ${label(last)}"
        val minutes = lengthMinutes(row)
        return if (minutes > 0) "${label(first)} · ${duration(minutes)}" else label(first)
    }

    private fun lengthMinutes(row: EventRow): Long {
        val start = row.startsAt
        val end = row.endsAt
        return if (row.allDay || start == null || end == null) 0 else Duration.between(start, end).toMinutes()
    }

    private fun duration(minutes: Long): String {
        val h = minutes / 60
        val m = minutes % 60
        return when {
            h == 0L -> "$m min"
            m == 0L -> "$h hr"
            else -> "$h hr $m min"
        }
    }

    /** The day around the event, all-day items first; [row] is always in it. */
    fun timeline(row: EventRow, sameDay: List<EventRow>): List<EventRow> =
        (sameDay.filter { it.id != row.id } + row)
            .sortedWith(compareBy<EventRow> { !it.allDay }.thenBy { it.startsAt ?: Instant.MAX })

    /** "1 hr later" / "30 min before", from this event's start to [other]'s. */
    fun gapLabel(row: EventRow, other: EventRow): String? {
        if (row.allDay || other.allDay) return null
        val from = row.startsAt ?: return null
        val to = other.startsAt ?: return null
        val minutes = Duration.between(from, to).toMinutes()
        if (minutes == 0L) return null
        val size = abs(minutes)
        val text = when {
            size < 60 -> "$size min"
            size % 60 == 0L -> "${size / 60} hr"
            else -> String.format(Locale.US, "%.1f hr", size / 60.0)
        }
        return if (minutes < 0) "$text before" else "$text later"
    }

    /** Does another timed event overlap this one? Null for an all-day event, which nothing clashes with. */
    fun footer(row: EventRow, sameDay: List<EventRow>): String? {
        if (row.allDay) return null
        val start = row.startsAt ?: return null
        val end = row.endsAt ?: start
        val clash = sameDay.any { other ->
            val from = other.startsAt
            other.id != row.id && !other.allDay && from != null && from < end && (other.endsAt ?: from) > start
        }
        return if (clash) OVERLAPS else CLEAR
    }

    /** Null while a linked event's calendar isn't known yet. */
    fun calendarStatus(detail: CalendarApi.EventDetail?, linked: Boolean): String? {
        if (detail == null) return if (linked) null else WAFFLED_ONLY
        val name = detail.calendarName?.takeIf { it.isNotBlank() } ?: return WAFFLED_ONLY
        return when (detail.syncState) {
            "synced" -> "$name · synced from Google"
            "pending_push" -> "$name · pending sync"
            "push_failed" -> "$name · sync failed"
            else -> name
        }
    }

    /** Everyone on the event, owner first — from the mirror, so it works offline. */
    fun people(row: EventRow, detail: CalendarApi.EventDetail?, members: List<Person>): List<Person> {
        val ids = (listOfNotNull(row.event.personId) + row.event.participantIds).distinct()
        return ids.mapNotNull { id -> members.firstOrNull { it.id == id } }.ifEmpty {
            detail?.participants.orEmpty()
                .map { Person(id = it.id, name = it.name, colorHex = it.colorHex, avatarEmoji = it.avatarEmoji) }
        }
    }
}
