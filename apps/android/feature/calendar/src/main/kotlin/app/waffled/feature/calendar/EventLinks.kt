package app.waffled.feature.calendar

/** What the event editor offers to link to, given who is on the event. */
internal object EventLinks {

    private val COUNTABLE = setOf("total", "count", "habit", "checklist")
    private const val MIN_TITLE = 3

    /** Goals that count calendar events and have everyone on the event. Nobody picked matches none. */
    fun eligibleGoals(goals: List<CalendarApi.GoalOption>, personIds: List<String>): List<CalendarApi.GoalOption> {
        if (personIds.isEmpty()) return emptyList()
        return goals.filter { g ->
            g.autoFromCalendar && g.goalType in COUNTABLE && g.participants.map { it.personId }.containsAll(personIds)
        }
    }

    /** The chosen goal no longer fits the people. False until goals load, so a load can't wipe a link. */
    fun isOrphan(goalId: String?, goals: List<CalendarApi.GoalOption>, personIds: List<String>): Boolean =
        goalId != null && goals.isNotEmpty() && eligibleGoals(goals, personIds).none { it.id == goalId }

    fun shouldSuggest(title: String, personIds: List<String>, goalId: String?, touched: Boolean): Boolean =
        goalId == null && !touched && personIds.isNotEmpty() && title.trim().length >= MIN_TITLE

    /** The owner — the first person on the event — decides whose calendars are offered. */
    fun ownerCalendars(calendars: List<CalendarApi.CalendarLink>, personIds: List<String>): List<CalendarApi.CalendarLink> {
        val owner = personIds.firstOrNull() ?: return emptyList()
        return calendars.filter { it.isWritable && it.personId == owner && (it.selected || it.isWriteTarget) }
    }

    /** The calendar to save to, or null when there is no choice to make. */
    fun chosenCalendar(
        calendars: List<CalendarApi.CalendarLink>,
        personIds: List<String>,
        picked: String?,
    ): CalendarApi.CalendarLink? {
        val offered = ownerCalendars(calendars, personIds).takeIf { it.size > 1 } ?: return null
        return offered.firstOrNull { it.id == picked } ?: offered.firstOrNull { it.isWriteTarget } ?: offered.first()
    }
}
