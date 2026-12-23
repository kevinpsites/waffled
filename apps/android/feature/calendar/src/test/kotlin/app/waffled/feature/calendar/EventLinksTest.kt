package app.waffled.feature.calendar

import org.junit.Test
import java.time.LocalDate
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What the editor offers to link an event to: goals, and the owner's calendars. */
class EventLinksTest {

    private fun goal(id: String, vararg people: String, type: String = "count", auto: Boolean = true) =
        CalendarApi.GoalOption(
            id = id, title = id, goalType = type, autoFromCalendar = auto,
            participants = people.map { CalendarApi.GoalOption.Member(it) },
        )

    @Test
    fun aGoalIsOfferedOnlyWhenEveryoneOnTheEventIsOnIt() {
        val goals = listOf(goal("both", "a", "b"), goal("onlyA", "a"), goal("manual", "a", "b", auto = false), goal("odd", "a", "b", type = "other"))
        assertEquals(listOf("both"), EventLinks.eligibleGoals(goals, listOf("a", "b")).map { it.id })
        assertEquals(listOf("both", "onlyA"), EventLinks.eligibleGoals(goals, listOf("a")).map { it.id })
    }

    @Test
    fun nobodyPickedMatchesNoGoal() {
        assertTrue(EventLinks.eligibleGoals(listOf(goal("g", "a")), emptyList()).isEmpty())
    }

    @Test
    fun aGoalThatNoLongerFitsIsDroppedButOnlyOnceGoalsHaveLoaded() {
        val goals = listOf(goal("both", "a", "b"), goal("onlyA", "a"))
        assertTrue(EventLinks.isOrphan("onlyA", goals, listOf("a", "b")))
        assertFalse(EventLinks.isOrphan("both", goals, listOf("a", "b")))
        assertFalse(EventLinks.isOrphan("onlyA", emptyList(), listOf("a", "b")))
        assertFalse(EventLinks.isOrphan(null, goals, listOf("a")))
    }

    @Test
    fun aSuggestionWaitsForPeopleAndARealTitle() {
        assertTrue(EventLinks.shouldSuggest("Hike", listOf("a"), goalId = null, touched = false))
        assertFalse(EventLinks.shouldSuggest(" Hi ", listOf("a"), goalId = null, touched = false))
        assertFalse(EventLinks.shouldSuggest("Hike", emptyList(), goalId = null, touched = false))
        assertFalse(EventLinks.shouldSuggest("Hike", listOf("a"), goalId = "g", touched = false))
        assertFalse(EventLinks.shouldSuggest("Hike", listOf("a"), goalId = null, touched = true))
    }

    private fun calendar(id: String, person: String?, role: String = "owner", selected: Boolean = true, target: Boolean = false) =
        CalendarApi.CalendarLink(id = id, summary = id, accessRole = role, selected = selected, isWriteTarget = target, personId = person)

    private val calendars = listOf(
        calendar("home", "a"), calendar("work", "a", role = "writer", target = true),
        calendar("holidays", "a", role = "reader"), calendar("off", "a", selected = false), calendar("b-cal", "b"),
    )

    @Test
    fun theCalendarsOfferedAreTheOwnersWritableOnes() {
        assertEquals(listOf("home", "work"), EventLinks.ownerCalendars(calendars, listOf("a", "b")).map { it.id })
        assertTrue(EventLinks.ownerCalendars(calendars, emptyList()).isEmpty())
    }

    @Test
    fun theStarredCalendarIsTheDefaultAndAPickSticksOnlyWhileItsOwnerDoes() {
        assertEquals("work", EventLinks.chosenCalendar(calendars, listOf("a"), picked = null)?.id)
        assertEquals("home", EventLinks.chosenCalendar(calendars, listOf("a"), picked = "home")?.id)
        // One calendar is no choice: the server routes it.
        assertNull(EventLinks.chosenCalendar(calendars, listOf("b"), picked = "home"))
    }

    // ---- the repeat builder ----------------------------------------------------

    private val tuesday = LocalDate.of(2026, 6, 16)

    @Test
    fun aWeekdayTogglesFromTheEventsOwnDayAndTheLastOneStays() {
        val weekly = RepeatState(freq = RepeatFreq.Weekly)
        val both = weekly.toggleWeekday("MO", tuesday)
        assertEquals(listOf("MO", "TU"), both.byday)
        assertEquals(listOf("MO"), both.toggleWeekday("TU", tuesday).byday)
        assertEquals(listOf("TU"), weekly.toggleWeekday("TU", tuesday).weekdaysOn(tuesday))
    }

    @Test
    fun changingTheFrequencyDropsWhatNoLongerApplies() {
        val raw = RepeatState(freq = RepeatFreq.Custom, custom = "FREQ=YEARLY;BYMONTH=6", byday = listOf("MO"))
        assertEquals("FREQ=DAILY", Recurrence.buildRrule(raw.withFreq(RepeatFreq.Daily), tuesday))
        assertTrue(raw.withFreq(RepeatFreq.Monthly).byday.isEmpty())
        // Picking Custom again keeps an imported rule; touching the builder replaces it.
        assertEquals("FREQ=YEARLY;BYMONTH=6", Recurrence.buildRrule(raw.withFreq(RepeatFreq.Custom), tuesday))
        assertEquals("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO", Recurrence.buildRrule(raw.built { it.copy(interval = 2) }, tuesday))
    }
}
