package app.waffled.feature.calendar

import app.waffled.core.model.Person
import app.waffled.core.sync.SyncedEvent
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.assertEquals
import kotlin.test.assertNull

class EventDetailFactsTest {

    private val denver: ZoneId = ZoneId.of("America/Denver")
    private val dec22 = LocalDate.of(2026, 12, 22)

    private fun row(id: String, start: String?, end: String? = null, allDay: Boolean = false): EventRow =
        SyncedEvent(id = id, householdId = "h", title = id, startsAt = start, endsAt = end, allDay = allDay).let { e ->
            Agenda.buildRows(mapOf(dec22 to listOf(e)), denver).getValue(dec22).single()
        }

    private val hangout = row("hangout", "2026-12-22T15:00:00Z", "2026-12-22T16:30:00Z")

    @Test
    fun theDateLineCarriesTheLength() {
        assertEquals("Tuesday, December 22 · 1 hr 30 min", EventDetailFacts.dateLine(hangout, denver))
        assertEquals("Tuesday, December 22 · 45 min", EventDetailFacts.dateLine(row("a", "2026-12-22T15:00:00Z", "2026-12-22T15:45:00Z"), denver))
        assertEquals("Tuesday, December 22 · 2 hr", EventDetailFacts.dateLine(row("a", "2026-12-22T15:00:00Z", "2026-12-22T17:00:00Z"), denver))
        assertEquals("Tuesday, December 22", EventDetailFacts.dateLine(row("a", "2026-12-22T15:00:00Z"), denver))
    }

    @Test
    fun anAllDayTripNamesItsFirstAndLastDay() {
        assertEquals("Tuesday, December 22", EventDetailFacts.dateLine(row("a", "2026-12-22T19:00:00Z", "2026-12-23T19:00:00Z", allDay = true), denver))
        assertEquals(
            "Tuesday, December 22 – Thursday, December 24",
            EventDetailFacts.dateLine(row("a", "2026-12-22T19:00:00Z", "2026-12-25T19:00:00Z", allDay = true), denver),
        )
    }

    @Test
    fun gapsCountFromThisEventsStart() {
        fun gap(start: String) = EventDetailFacts.gapLabel(hangout, row("o", start))
        assertEquals("1 hr later", gap("2026-12-22T16:00:00Z"))
        assertEquals("7.5 hr later", gap("2026-12-22T22:30:00Z"))
        assertEquals("30 min before", gap("2026-12-22T14:30:00Z"))
        assertNull(gap("2026-12-22T15:00:00Z"))
        assertNull(EventDetailFacts.gapLabel(hangout, row("o", "2026-12-22T19:00:00Z", allDay = true)))
    }

    @Test
    fun theFooterWarnsOnlyAboutARealOverlap() {
        val overlapping = row("pool", "2026-12-22T16:00:00Z", "2026-12-22T17:00:00Z")
        val backToBack = row("next", "2026-12-22T16:30:00Z", "2026-12-22T17:00:00Z")
        val allDay = row("trip", "2026-12-22T15:10:00Z", allDay = true)
        assertEquals(EventDetailFacts.OVERLAPS, EventDetailFacts.footer(hangout, listOf(hangout, overlapping)))
        assertEquals(EventDetailFacts.CLEAR, EventDetailFacts.footer(hangout, listOf(hangout, backToBack, allDay)))
        assertNull(EventDetailFacts.footer(allDay, listOf(allDay, hangout)))
    }

    @Test
    fun theTimelineAlwaysHoldsTheEventItself() {
        val pool = row("pool", "2026-12-22T14:00:00Z")
        assertEquals(listOf("pool", "hangout"), EventDetailFacts.timeline(hangout, listOf(hangout, pool)).map { it.id })
        assertEquals(listOf("pool", "hangout"), EventDetailFacts.timeline(hangout, listOf(pool)).map { it.id })
    }

    @Test
    fun theCalendarLineSaysWhereItSyncs() {
        fun status(name: String?, state: String?) =
            EventDetailFacts.calendarStatus(CalendarApi.EventDetail(id = "e", calendarName = name, syncState = state), linked = true)
        assertEquals("Waffled only", status(null, "local_only"))
        assertEquals("Family · synced from Google", status("Family", "synced"))
        assertEquals("Family · pending sync", status("Family", "pending_push"))
        assertEquals("Family · sync failed", status("Family", "push_failed"))
        assertEquals("Family", status("Family", null))
        // Before the detail lands, only an event with no calendar can be named honestly.
        assertEquals("Waffled only", EventDetailFacts.calendarStatus(null, linked = false))
        assertNull(EventDetailFacts.calendarStatus(null, linked = true))
    }

    @Test
    fun thePeopleComeFromTheMirrorSoTheyShowOffline() {
        val event = hangout.copy(event = hangout.event.copy(personId = "p2", participantIds = listOf("p1", "p2")))
        val members = listOf(Person(id = "p1", name = "Jerry"), Person(id = "p2", name = "Elaine", avatarEmoji = "💃"))
        assertEquals(listOf("Elaine", "Jerry"), EventDetailFacts.people(event, null, members).map { it.name })
        val detail = CalendarApi.EventDetail(id = "e", participants = listOf(CalendarApi.EventDetail.Participant("p9", "Newman")))
        assertEquals(listOf("Newman"), EventDetailFacts.people(hangout, detail, members).map { it.name })
    }

    // ---- the row to show after an edit ----

    private fun onDay(day: LocalDate, id: String, title: String, series: String? = null): EventRow =
        hangout.copy(day = day, event = hangout.event.copy(id = id, title = title, seriesId = series))

    @Test
    fun theDetailFollowsItsEventAsTheEditLands() {
        val shown = onDay(dec22, "e", "Old")
        val renamed = onDay(dec22, "e", "New")
        assertEquals("New", EventDetailFacts.current(shown, mapOf(dec22 to listOf(renamed)))?.title)
        val moved = onDay(dec22.plusDays(3), "e", "Moved")
        assertEquals(dec22.plusDays(3), EventDetailFacts.current(shown, mapOf(dec22.plusDays(3) to listOf(moved)))?.day)
        // A trip has a row a day; the one that was tapped stays.
        val trip = mapOf(dec22.minusDays(1) to listOf(onDay(dec22.minusDays(1), "e", "New")), dec22 to listOf(renamed))
        assertEquals(dec22, EventDetailFacts.current(shown, trip)?.day)
    }

    @Test
    fun aSeriesThatChangedItsHoursIsFoundOnTheSameDay() {
        val shown = onDay(dec22, "occ-1", "Yoga", series = "s1")
        val rebuilt = onDay(dec22, "occ-9", "Yoga at 6", series = "s1")
        assertEquals("Yoga at 6", EventDetailFacts.current(shown, mapOf(dec22 to listOf(rebuilt)))?.title)
        assertNull(EventDetailFacts.current(shown, mapOf(dec22 to listOf(onDay(dec22, "z", "Other", series = "s2")))))
        // One event made to repeat becomes a series of its own id.
        val single = onDay(dec22, "s1", "Yoga")
        assertEquals("occ-9", EventDetailFacts.current(single, mapOf(dec22 to listOf(rebuilt)))?.id)
    }
}
