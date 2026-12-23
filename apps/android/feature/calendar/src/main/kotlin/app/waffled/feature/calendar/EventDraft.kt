package app.waffled.feature.calendar

import app.waffled.core.model.WaffledDates
import app.waffled.core.sync.SyncedEvent
import java.time.Instant
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId

/** A brand-new timed event runs an hour, matching the web and iOS editors. */
private const val DEFAULT_DURATION_SECONDS = 3600L

/** Where the editor starts a new event when it has no better idea. */
private val DEFAULT_START_TIME: LocalTime = LocalTime.of(17, 0)

/** How far out "On a date" starts, before anyone picks one. */
private const val DEFAULT_UNTIL_DAYS = 90L

/** How a repeat ends: never, on a day, or after a number of times. */
internal enum class RepeatEnd(val label: String) { Never("Never"), On("On a date"), After("After N times") }

/** The series rule as the server holds it, kept so an untouched one goes back verbatim. */
internal data class LoadedRule(
    val rrule: String?,
    val recurrenceEndAt: String?,
    /** What the picker made of it, on the day the editor opened. */
    val asBuilt: String?,
    val end: LocalDate?,
    val date: LocalDate,
)

/**
 * Everything the event editor holds while you are typing.
 *
 * A value type rather than a pile of `mutableStateOf`s inside the composable, because these
 * rules decide what actually reaches the server and every one of them fails SILENTLY when
 * it's wrong: the save returns 200 and the damage only surfaces the next time somebody
 * opens the event. They need tests, so they need to be reachable from one.
 */
internal data class EventDraft(
    val title: String = "",
    val date: LocalDate,
    val startTime: LocalTime = DEFAULT_START_TIME,
    val allDay: Boolean = false,
    val location: String = "",
    val personIds: List<String> = emptyList(),
    val isCountdown: Boolean = false,
    val repeat: RepeatState = RepeatState.NONE,
    val originalRrule: String? = null,
    val repeatEnd: RepeatEnd = RepeatEnd.Never,
    /** The last day it repeats, when [repeatEnd] is a day. */
    val untilDate: LocalDate = date.plusDays(DEFAULT_UNTIL_DAYS),
    /** How many times it runs, when [repeatEnd] is a count. */
    val occurrenceCount: Int = 10,
    val loadedRule: LoadedRule? = null,
    val isRecurring: Boolean = false,
    val goalId: String? = null,
    val goalStepId: String? = null,
    val originalGoalId: String? = null,
    val rhythmId: String? = null,
    val originalRhythmId: String? = null,
    /**
     * How long the event runs, carried across a start-time change.
     *
     * ⚠️ Seeded from the event's own end. Falling back to the one-hour default on EDIT would
     * truncate every longer event the moment somebody fixed a typo in its title — and
     * `endsAt` is sent EXPLICITLY in the update body, so there is no "missing key leaves it
     * alone" rescue.
     */
    val durationSeconds: Long = DEFAULT_DURATION_SECONDS,
    /**
     * The event's start as it was when the editor opened, verbatim.
     *
     * This is what the server matches an occurrence override against — so it must be the
     * ORIGINAL start, not the edited one. Sending the edited value makes the override match
     * no occurrence at all, and the write reports success while landing nowhere.
     */
    val occurrenceStartIso: String? = null,
    val original: RecurringEventSeriesFields? = null,
    /**
     * The id the API accepts for this event: the series for a recurring occurrence (whose
     * own row id 404s on every route), else the event itself. Null for a new event.
     */
    val editId: String? = null,
    /** The last day an all-day event covers (inclusive); saved as the exclusive end. */
    val lastDay: LocalDate = date,
) {

    val canSave: Boolean get() = title.isNotBlank()

    /** A repeating event can't be saved until its series is loaded: the mirror has no rule. */
    val readyToSave: Boolean get() = !isRecurring || original != null

    val rhythmLinkChanged: Boolean get() = rhythmId != originalRhythmId

    /**
     * Can this save go through the offline mirror? A rule needs the server to expand it, and
     * the mirror write never names a goal or a rhythm.
     */
    val savesLocally: Boolean
        get() = !isRecurring && repeat.freq == RepeatFreq.None && goalId == null && originalGoalId == null && !rhythmLinkChanged

    /** Can this save change what a goal counts? A repeating event may count toward one it doesn't name here. */
    val movesGoals: Boolean
        get() = goalId != null || originalGoalId != null || (editId != null && (isRecurring || repeat.freq != RepeatFreq.None || rhythmLinkChanged))

    /** The rule to send: none for "just this one", which an override cannot carry. */
    fun seriesRrule(scope: EditScope?): String? = when {
        scope == EditScope.This -> null
        ruleUntouched -> loadedRule?.rrule
        else -> builtRule(date)
    }

    /** Only an explicit "was recurring, now isn't" on the series clears the rule. */
    fun clearsRrule(scope: EditScope?): Boolean =
        scope != EditScope.This && seriesRrule(scope) == null && originalRrule != null

    /** The instant the series stops: the last minute of [untilDate] in the household. */
    fun seriesEndAt(scope: EditScope?, zone: ZoneId): String? = when {
        scope == EditScope.This -> null
        ruleUntouched -> loadedRule?.recurrenceEndAt
        endDay == null -> null
        // A series capped by "this and following" stops mid-day; keep that exact moment.
        endDay == loadedRule?.end && loadedRule?.recurrenceEndAt != null -> loadedRule.recurrenceEndAt
        else -> endDay?.atTime(23, 59)?.atZone(zone)?.toInstant()?.toString()
    }

    fun clearsEnd(scope: EditScope?, zone: ZoneId): Boolean =
        scope != EditScope.This && loadedRule?.recurrenceEndAt != null && seriesEndAt(scope, zone) == null

    private val endDay: LocalDate? get() = untilDate.takeIf { repeat.freq != RepeatFreq.None && repeatEnd == RepeatEnd.On }

    private val ruleUntouched: Boolean
        get() = loadedRule != null && builtRule(date) == loadedRule.asBuilt && endDay == loadedRule.end

    private fun builtRule(on: LocalDate): String? {
        val base = Recurrence.buildRrule(repeat, on) ?: return null
        return if (repeatEnd == RepeatEnd.After) "$base;COUNT=$occurrenceCount" else base
    }

    /** "Every week on Tue, until Sep 1, 2026" under the picker. */
    fun repeatSummary(): String {
        val base = Recurrence.describeRrule(builtRule(date), date)
        return endDay?.let { "$base, until ${EventEnd.dayLabel(it)}" } ?: base
    }

    /** All-day starts at noon, like iOS, so a device/household zone gap can't shift its day. */
    fun startInstant(zone: ZoneId): Instant =
        date.atTime(if (allDay) LocalTime.NOON else startTime).atZone(zone).toInstant()

    /**
     * All-day: noon the day after [lastDay] (exclusive, the shape Google sends). Timed: the
     * start plus the carried duration, so moving the start keeps the length.
     */
    fun endInstant(zone: ZoneId): Instant? =
        if (allDay) EventEnd.allDayExclusiveEnd(lastDay, zone) else startInstant(zone).plusSeconds(durationSeconds)

    /** Move the start day; an all-day span moves with it. */
    fun withDate(newDate: LocalDate): EventDraft {
        val span = java.time.temporal.ChronoUnit.DAYS.between(date, lastDay).coerceAtLeast(0)
        return copy(date = newDate, lastDay = newDate.plusDays(span), untilDate = maxOf(untilDate, newDate))
    }

    /** The all-day Ends date; never before the start day. */
    fun withLastDay(day: LocalDate): EventDraft = copy(lastDay = maxOf(date, day))

    /** The timed Ends date and time, stored as a length (floored at 15 minutes). */
    fun withTimedEnd(day: LocalDate, time: LocalTime, zone: ZoneId): EventDraft {
        val start = date.atTime(startTime).atZone(zone).toInstant()
        val end = day.atTime(time).atZone(zone).toInstant()
        return copy(durationSeconds = EventEnd.minutes(start, end) * 60)
    }

    /** Where the timed Ends pills read from. */
    fun timedEnd(zone: ZoneId): java.time.LocalDateTime =
        date.atTime(startTime).atZone(zone).plusSeconds(durationSeconds).toLocalDateTime()

    /**
     * Adopt a series' REST detail — its rule, end, people and goal — and take the result as
     * the baseline [seriesUnchanged] compares against.
     */
    fun withDetail(detail: CalendarApi.EventDetail, zone: ZoneId): EventDraft {
        val count = Recurrence.count(detail.rrule)
        val end = WaffledDates.parseInstant(detail.recurrenceEndAt, zone)?.let { WaffledDates.localDay(it, zone) }
            ?: Recurrence.until(detail.rrule, zone)
        // The first person is the owner, and the server lists people in household order.
        val people = (listOfNotNull(detail.personId) + detail.participants.map { it.id }).distinct()
        val loaded = copy(
            personIds = people,
            repeat = Recurrence.parseRepeat(Recurrence.withoutEnd(detail.rrule)),
            originalRrule = detail.rrule,
            repeatEnd = if (count != null) RepeatEnd.After else if (end != null) RepeatEnd.On else RepeatEnd.Never,
            occurrenceCount = count ?: occurrenceCount,
            untilDate = end ?: untilDate,
            goalId = detail.goalId,
            goalStepId = detail.goalStepId,
            originalGoalId = detail.goalId,
        )
        return loaded.copy(
            loadedRule = LoadedRule(detail.rrule, detail.recurrenceEndAt, loaded.builtRule(date), loaded.endDay, date),
            original = loaded.seriesFields(date),
        )
    }

    /**
     * Has anything a per-occurrence override CANNOT represent changed?
     *
     * With no baseline loaded the answer is "nothing has", which is the safe default: it
     * only ever widens the choice offered, and the server still rejects an impossible one.
     */
    fun seriesUnchanged(): Boolean {
        val before = original ?: return true
        if (rhythmLinkChanged) return false // the link lives on the series
        // Spelled on the opening day: moving one occurrence re-derives "third Tuesday", but
        // that isn't a change to the series.
        return RecurringEventEditPolicy.canApplyToSingleOccurrence(before, seriesFields(loadedRule?.date ?: date))
    }

    private fun seriesFields(on: LocalDate) = RecurringEventSeriesFields(
        allDay = allDay,
        isCountdown = isCountdown,
        participantIds = personIds,
        goalId = goalId,
        goalStepId = goalStepId,
        rrule = builtRule(on),
        recurrenceEndAt = endDay?.toString(),
    )

    companion object {

        /**
         * The prefills apply to a NEW event only (iOS `EventEditSheet.init`): surfaces that
         * already know what the event is — Weekly Planning's "Make an event" — pass the
         * note's words, the people, and the start. [prefillStart] is an instant read on the
         * household clock and wins over [initialTime], a tapped hour.
         */
        fun seed(
            event: SyncedEvent?,
            initialDate: LocalDate,
            zone: ZoneId,
            initialTime: LocalTime? = null,
            prefillTitle: String? = null,
            prefillParticipantIds: List<String> = emptyList(),
            prefillStart: Instant? = null,
            prefillGoalId: String? = null,
        ): EventDraft {
            if (event == null) {
                val start = prefillStart?.atZone(zone)
                val date = start?.toLocalDate() ?: initialDate
                return EventDraft(
                    title = prefillTitle.orEmpty(),
                    date = date,
                    lastDay = date,
                    startTime = start?.toLocalTime()?.withNano(0) ?: initialTime ?: DEFAULT_START_TIME,
                    personIds = prefillParticipantIds,
                    goalId = prefillGoalId,
                )
            }

            // Seeded in the HOUSEHOLD's zone, not the device's: otherwise the editor opens
            // on a different clock time than the agenda row the user just tapped.
            val start = WaffledDates.parseInstant(event.startsAt, zone)
            val local = start?.atZone(zone)
            val end = WaffledDates.parseInstant(event.endsAt, zone)
            val date = local?.toLocalDate() ?: initialDate

            return EventDraft(
                title = event.title,
                date = date,
                lastDay = if (event.allDay && start != null) EventEnd.allDayLastDay(start, end, zone) else date,
                startTime = local?.toLocalTime() ?: DEFAULT_START_TIME,
                allDay = event.allDay,
                location = event.location.orEmpty(),
                personIds = (listOfNotNull(event.personId) + event.participantIds).distinct(),
                isCountdown = event.isCountdown,
                goalId = event.goalId,
                goalStepId = event.goalStepId,
                originalGoalId = event.goalId,
                rhythmId = event.rhythmId,
                originalRhythmId = event.rhythmId,
                repeat = Recurrence.parseRepeat(event.rrule),
                originalRrule = event.rrule,
                isRecurring = event.isOccurrence || !event.rrule.isNullOrEmpty(),
                // An all-day end is a day boundary, not a length.
                durationSeconds = if (event.allDay) DEFAULT_DURATION_SECONDS else durationOf(start, end),
                // An override may have moved the start; the server keys the slot by the original.
                occurrenceStartIso = event.originalStart ?: event.startsAt,
                editId = event.editableId,
            )
        }

        /** Rounded through [EventEnd.minutes], the same way the Ends picker writes it back. */
        private fun durationOf(start: Instant?, end: Instant?): Long {
            if (start == null || end == null) return DEFAULT_DURATION_SECONDS
            // A non-positive span is malformed data, not a zero-length event.
            if (end.epochSecond <= start.epochSecond) return DEFAULT_DURATION_SECONDS
            return EventEnd.minutes(start, end) * 60
        }
    }
}
