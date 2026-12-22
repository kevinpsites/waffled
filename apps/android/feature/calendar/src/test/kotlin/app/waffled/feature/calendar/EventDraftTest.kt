package app.waffled.feature.calendar

import app.waffled.core.sync.SyncedEvent
import org.junit.Test
import java.time.LocalDate
import java.time.LocalTime
import java.time.ZoneId
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * What the event editor holds while you type.
 *
 * These are the rules that decide what actually reaches the server, and every one of them
 * fails SILENTLY when it's wrong — the save succeeds, and the damage only shows the next
 * time somebody opens the event. That is exactly why they live in a testable value type
 * rather than inside the composable.
 */
class EventDraftTest {

    private val denver: ZoneId = ZoneId.of("America/Denver")
    private val june16 = LocalDate.of(2026, 6, 16)

    private fun event(
        startsAt: String? = "2026-06-16T17:00:00Z",
        endsAt: String? = null,
        allDay: Boolean = false,
    ) = SyncedEvent(
        id = "ev-1",
        householdId = "h",
        title = "Soccer practice",
        startsAt = startsAt,
        endsAt = endsAt,
        allDay = allDay,
        personId = "p1",
    )

    @Test
    fun aNewTimedEventDefaultsToAnHour() {
        val draft = EventDraft.seed(event = null, initialDate = june16, zone = denver)
        val start = draft.startInstant(denver)
        assertEquals(3600, draft.endInstant(denver)!!.epochSecond - start.epochSecond)
    }

    @Test
    fun editingAThreeHourEventKeepsItThreeHoursLong() {
        // The one-hour default is only right for a NEW event. Applying it on edit silently
        // truncates every longer event the moment somebody fixes a typo in its title — and
        // `endsAt` is sent explicitly, so there is no "missing key leaves it alone" rescue.
        val draft = EventDraft.seed(
            event = event(endsAt = "2026-06-16T20:00:00Z"),
            initialDate = june16,
            zone = denver,
        )
        val start = draft.startInstant(denver)
        assertEquals(3 * 3600, draft.endInstant(denver)!!.epochSecond - start.epochSecond)
    }

    @Test
    fun movingTheStartTimeCarriesTheDurationWithIt() {
        // Dragging a 90-minute event an hour later must keep it 90 minutes, not snap it to
        // its old absolute end (which would now be in the past).
        val draft = EventDraft.seed(
            event = event(startsAt = "2026-06-16T17:00:00Z", endsAt = "2026-06-16T18:30:00Z"),
            initialDate = june16,
            zone = denver,
        ).let { it.copy(startTime = it.startTime.plusHours(1)) }

        val start = draft.startInstant(denver)
        assertEquals(90 * 60, draft.endInstant(denver)!!.epochSecond - start.epochSecond)
    }

    @Test
    fun anAllDayEventEndsAtNoonTheDayAfterItsLastDay() {
        // The exclusive shape Google sends, so a made-here event spreads like a synced one.
        val draft = EventDraft.seed(event = event(allDay = true), initialDate = june16, zone = denver)
        assertTrue(draft.allDay)
        assertEquals(june16, draft.lastDay)
        assertEquals(
            LocalDate.of(2026, 6, 17).atTime(12, 0).atZone(denver).toInstant(),
            draft.endInstant(denver),
        )
    }

    @Test
    fun anAllDayStartIsNoonSoAZoneShiftCannotMoveItsDay() {
        val draft = EventDraft.seed(event = event(allDay = true), initialDate = june16, zone = denver)
        assertEquals(june16.atTime(12, 0).atZone(denver).toInstant(), draft.startInstant(denver))
    }

    @Test
    fun editingASyncedTripOpensOnItsLastDay() {
        val draft = EventDraft.seed(
            event = event(startsAt = "2026-07-27T06:00:00Z", endsAt = "2026-08-03T06:00:00Z", allDay = true),
            initialDate = june16,
            zone = denver,
        )
        assertEquals(LocalDate.of(2026, 7, 27), draft.date)
        assertEquals(LocalDate.of(2026, 8, 2), draft.lastDay)
    }

    @Test
    fun anAllDayEndDoesNotSeedATimedDuration() {
        // A three-day trip's end is not a 72-hour length; toggling it to timed starts at an hour.
        val draft = EventDraft.seed(
            event = event(startsAt = "2026-07-27T06:00:00Z", endsAt = "2026-07-30T06:00:00Z", allDay = true),
            initialDate = june16,
            zone = denver,
        ).copy(allDay = false)
        assertEquals(3600, draft.endInstant(denver)!!.epochSecond - draft.startInstant(denver).epochSecond)
    }

    @Test
    fun movingTheStartDayCarriesTheAllDaySpan() {
        val draft = EventDraft.seed(event = null, initialDate = june16, zone = denver)
            .copy(allDay = true)
            .withLastDay(LocalDate.of(2026, 6, 18))
            .withDate(LocalDate.of(2026, 6, 20))
        assertEquals(LocalDate.of(2026, 6, 22), draft.lastDay)
    }

    @Test
    fun theLastDayCannotFallBeforeTheStart() {
        val draft = EventDraft.seed(event = null, initialDate = june16, zone = denver)
            .withLastDay(LocalDate.of(2026, 6, 10))
        assertEquals(june16, draft.lastDay)
    }

    @Test
    fun aTimedEndCanLandOnALaterDayAndKeepsTheLengthWhenTheStartMoves() {
        val draft = EventDraft.seed(event = null, initialDate = june16, zone = denver)
            .copy(startTime = LocalTime.of(20, 0))
            .withTimedEnd(LocalDate.of(2026, 6, 17), LocalTime.of(1, 30), denver)
        assertEquals(330 * 60L, draft.durationSeconds)
        val moved = draft.withDate(LocalDate.of(2026, 6, 18))
        assertEquals(330 * 60L, moved.endInstant(denver)!!.epochSecond - moved.startInstant(denver).epochSecond)
    }

    @Test
    fun aTimedEndBeforeTheStartFloorsAtFifteenMinutes() {
        val draft = EventDraft.seed(event = null, initialDate = june16, zone = denver)
            .withTimedEnd(june16, LocalTime.of(8, 0), denver)
        assertEquals(15 * 60L, draft.durationSeconds)
    }

    @Test
    fun aSlightlyShortEventRoundsRatherThanTruncates() {
        val draft = EventDraft.seed(
            event = event(startsAt = "2026-06-16T17:00:00Z", endsAt = "2026-06-16T17:59:36Z"),
            initialDate = june16,
            zone = denver,
        )
        assertEquals(3600L, draft.durationSeconds)
    }

    @Test
    fun theOccurrenceKeyIsTheORIGINALStartNotTheEditedOne() {
        // The server identifies WHICH occurrence to override by its original start. Sending
        // the edited start makes it match no occurrence, so a "just this one" edit lands
        // nowhere — and reports success.
        val draft = EventDraft.seed(event = event(), initialDate = june16, zone = denver)
        val moved = draft.copy(startTime = LocalTime.of(6, 0))

        assertEquals("2026-06-16T17:00:00Z", moved.occurrenceStartIso)
        assertTrue(moved.startInstant(denver).toString() != moved.occurrenceStartIso)
    }

    @Test
    fun aBrandNewEventHasNoOccurrenceKey() {
        assertNull(EventDraft.seed(event = null, initialDate = june16, zone = denver).occurrenceStartIso)
    }

    @Test
    fun seedsTheDateAndTimeFromTheEventInTheHouseholdZone() {
        // 17:00 UTC is 11:00 in Denver. Seeding in the device zone would open the editor on
        // a different clock time than the agenda row the user just tapped.
        val draft = EventDraft.seed(event = event(), initialDate = june16, zone = denver)
        assertEquals(june16, draft.date)
        assertEquals(LocalTime.of(11, 0), draft.startTime)
    }

    // ---- the series-edit rules -------------------------------------------------

    /** The series master as REST returns it. */
    private fun detail(
        rrule: String? = "FREQ=WEEKLY;BYDAY=TU",
        recurrenceEndAt: String? = null,
        personId: String? = "p1",
        participants: List<String> = listOf("p1"),
    ) = CalendarApi.EventDetail(
        id = "series-1",
        rrule = rrule,
        recurrenceEndAt = recurrenceEndAt,
        personId = personId,
        participants = participants.map { CalendarApi.EventDetail.Participant(it, it) },
    )

    private fun loaded(d: CalendarApi.EventDetail = detail()) =
        EventDraft.seed(event = occurrence(), initialDate = june16, zone = denver).withDetail(d, denver)

    @Test
    fun anUntouchedRecurringEventCanStillBeSavedForOneOccurrence() {
        assertTrue(loaded().seriesUnchanged())
        assertTrue(loaded(detail(rrule = "FREQ=WEEKLY;COUNT=10;BYDAY=TU")).seriesUnchanged())
        assertTrue(loaded(detail(recurrenceEndAt = "2026-09-01T05:59:00.000Z")).seriesUnchanged())
    }

    @Test
    fun movingOneOccurrenceToAnotherDayIsNotASeriesChange() {
        val draft = loaded(detail(rrule = "FREQ=MONTHLY;BYDAY=3TU")).withDate(june16.plusDays(1))
        assertTrue(draft.seriesUnchanged())
    }

    @Test
    fun changingWhoIsOnItTakesSingleOccurrenceOffTheMenu() {
        // A per-occurrence override can only carry title/start/end/location, so offering
        // "just this one" after a participant change would appear to save and then not.
        assertFalse(loaded().copy(personIds = listOf("p1", "p2")).seriesUnchanged())
    }

    @Test
    fun changingTheRuleOrItsEndTakesSingleOccurrenceOffTheMenu() {
        assertFalse(loaded().let { it.copy(repeat = it.repeat.withFreq(RepeatFreq.Daily)) }.seriesUnchanged())
        assertFalse(loaded().copy(repeatEnd = RepeatEnd.After).seriesUnchanged())
        assertFalse(loaded().copy(repeatEnd = RepeatEnd.On).seriesUnchanged())
        assertFalse(loaded().copy(rhythmId = "r1").seriesUnchanged())
    }

    @Test
    fun aRecurringEventNeedsItsSeriesLoadedBeforeItCanBeSaved() {
        assertFalse(EventDraft.seed(event = occurrence(), initialDate = june16, zone = denver).readyToSave)
        assertTrue(loaded().readyToSave)
        assertTrue(EventDraft.seed(event = event(), initialDate = june16, zone = denver).readyToSave)
    }

    @Test
    fun theOwnerStaysFirstWhateverOrderTheServerListsPeopleIn() {
        val draft = loaded(detail(personId = "p2", participants = listOf("p1", "p2")))
        assertEquals(listOf("p2", "p1"), draft.personIds)
    }

    // ---- when a repeat ends ----------------------------------------------------

    @Test
    fun aCountRidesInTheRuleAndReadsBack() {
        val new = EventDraft.seed(null, june16, denver)
            .copy(repeat = RepeatState(freq = RepeatFreq.Weekly), repeatEnd = RepeatEnd.After, occurrenceCount = 6)
        assertEquals("FREQ=WEEKLY;BYDAY=TU;COUNT=6", new.seriesRrule(null))
        assertNull(new.seriesEndAt(null, denver))

        val back = loaded(detail(rrule = "FREQ=WEEKLY;BYDAY=TU;COUNT=6"))
        assertEquals(RepeatEnd.After, back.repeatEnd)
        assertEquals(6, back.occurrenceCount)
        assertEquals(RepeatFreq.Weekly, back.repeat.freq)
    }

    @Test
    fun anEndDateIsTheLastMinuteOfThatDayInTheHousehold() {
        val draft = EventDraft.seed(null, june16, denver)
            .copy(repeat = RepeatState(freq = RepeatFreq.Daily), repeatEnd = RepeatEnd.On, untilDate = LocalDate.of(2026, 7, 1))
        assertEquals("FREQ=DAILY", draft.seriesRrule(null))
        assertEquals("2026-07-02T05:59:00Z", draft.seriesEndAt(null, denver))
        assertNull(draft.copy(repeat = RepeatState.NONE).seriesEndAt(null, denver))
        assertNull(draft.seriesEndAt(EditScope.This, denver))
    }

    @Test
    fun anUntouchedEndGoesBackExactlyAsItCame() {
        // "This and following" caps a series mid-day; rounding that up to the end of the day
        // would bring the deleted occurrence back.
        val draft = loaded(detail(recurrenceEndAt = "2026-08-11T16:59:59.999Z"))
        assertEquals(RepeatEnd.On, draft.repeatEnd)
        assertEquals("2026-08-11T16:59:59.999Z", draft.seriesEndAt(EditScope.All, denver))
        assertFalse(draft.clearsEnd(EditScope.All, denver))
    }

    @Test
    fun removingTheEndClearsItOnTheSeries() {
        val draft = loaded(detail(recurrenceEndAt = "2026-08-11T16:59:59.999Z")).copy(repeatEnd = RepeatEnd.Never)
        assertNull(draft.seriesEndAt(EditScope.All, denver))
        assertTrue(draft.clearsEnd(EditScope.All, denver))
        assertFalse(draft.clearsEnd(EditScope.This, denver))
    }

    @Test
    fun aRuleTheBuilderCannotSpellSurvivesAnUnrelatedEdit() {
        val rule = "FREQ=WEEKLY;WKST=SU;UNTIL=20261231T235959Z;BYDAY=TU"
        val draft = loaded(detail(rrule = rule)).copy(title = "Renamed")
        assertEquals(rule, draft.seriesRrule(EditScope.All))
        assertEquals(RepeatEnd.On, draft.repeatEnd)
        assertEquals(LocalDate.of(2026, 12, 31), draft.untilDate)
        assertNull(draft.seriesEndAt(EditScope.All, denver))

        val changed = draft.copy(untilDate = LocalDate.of(2026, 7, 1))
        assertEquals("FREQ=WEEKLY;BYDAY=TU", changed.seriesRrule(EditScope.All))
        assertEquals("2026-07-02T05:59:00Z", changed.seriesEndAt(EditScope.All, denver))
    }

    @Test
    fun theEndDateNeverFallsBeforeTheStart() {
        val draft = EventDraft.seed(null, june16, denver).withDate(june16.plusYears(1))
        assertFalse(draft.untilDate.isBefore(draft.date))
    }

    // ---- what the mirror knows, and where a save goes --------------------------

    @Test
    fun aSingleEventOpensWithEveryoneOnIt() {
        // The people come from the mirror, owner first, so it can be edited offline
        // without stripping anyone.
        val draft = EventDraft.seed(
            event = event().copy(personId = "p2", participantIds = listOf("p1", "p2")),
            initialDate = june16,
            zone = denver,
        )
        assertEquals(listOf("p2", "p1"), draft.personIds)
    }

    @Test
    fun onlyAPlainEventCanBeSavedOffline() {
        val new = EventDraft.seed(null, june16, denver)
        val plain = EventDraft.seed(event(), june16, denver)
        assertTrue(new.savesLocally)
        assertTrue(plain.savesLocally)
        assertFalse(new.copy(repeat = RepeatState(freq = RepeatFreq.Daily)).savesLocally)
        assertFalse(new.copy(goalId = "g1").savesLocally)
        assertFalse(new.copy(rhythmId = "r1").savesLocally)
        assertFalse(loaded().savesLocally)
        // Unlinking needs the server too: the local write never names the goal or the rhythm.
        assertFalse(EventDraft.seed(event().copy(goalId = "g1"), june16, denver).copy(goalId = null).savesLocally)
        val rhythm = EventDraft.seed(event().copy(rhythmId = "r1"), june16, denver)
        assertTrue(rhythm.savesLocally)
        assertFalse(rhythm.copy(rhythmId = null).savesLocally)
    }

    @Test
    fun aNewEventStartsAtFive() {
        assertEquals(LocalTime.of(17, 0), EventDraft.seed(null, june16, denver).startTime)
    }

    // ---- recurring occurrences -------------------------------------------------

    private fun occurrence() = SyncedEvent(
        id = "occ-row-7",
        householdId = "h",
        title = "Soccer practice",
        // An override moved this one; the server still knows it by its original slot.
        startsAt = "2026-06-16T18:00:00Z",
        endsAt = "2026-06-16T19:00:00Z",
        personId = "p1",
        seriesId = "series-1",
        originalStart = "2026-06-16T17:00:00Z",
    )

    @Test
    fun anOccurrenceIsEditedThroughItsSeriesId() {
        // The occurrence row's own id is not an event the API knows: GET/PATCH/DELETE on it 404.
        val draft = EventDraft.seed(event = occurrence(), initialDate = june16, zone = denver)
        assertEquals("series-1", draft.editId)
    }

    @Test
    fun aPlainEventIsEditedThroughItsOwnId() {
        assertEquals("ev-1", EventDraft.seed(event = event(), initialDate = june16, zone = denver).editId)
        assertNull(EventDraft.seed(event = null, initialDate = june16, zone = denver).editId)
    }

    @Test
    fun anOccurrenceIsKeyedByItsOriginalSlotEvenAfterAnOverrideMovedIt() {
        val draft = EventDraft.seed(event = occurrence(), initialDate = june16, zone = denver)
        assertEquals("2026-06-16T17:00:00Z", draft.occurrenceStartIso)
    }

    @Test
    fun anOccurrenceIsRecurringThoughItsRowCarriesNoRule() {
        // Occurrence rows have no rrule (the master does), so the rule alone would skip the
        // "which occurrences?" question and write to the whole series.
        assertTrue(EventDraft.seed(event = occurrence(), initialDate = june16, zone = denver).isRecurring)
        assertFalse(EventDraft.seed(event = event(), initialDate = june16, zone = denver).isRecurring)
    }

    @Test
    fun justThisOneSendsNoSeriesRule() {
        val draft = EventDraft.seed(event = occurrence(), initialDate = june16, zone = denver)
            .copy(repeat = RepeatState(freq = RepeatFreq.Weekly), originalRrule = "FREQ=WEEKLY")
        assertNull(draft.seriesRrule(EditScope.This))
        assertFalse(draft.clearsRrule(EditScope.This))
        assertTrue(draft.seriesRrule(EditScope.All) != null)
    }

    @Test
    fun stoppingTheRepeatClearsTheRuleOnlyForTheSeries() {
        val draft = EventDraft.seed(event = occurrence(), initialDate = june16, zone = denver)
            .copy(repeat = RepeatState.NONE, originalRrule = "FREQ=WEEKLY")
        assertTrue(draft.clearsRrule(EditScope.All))
        assertTrue(draft.clearsRrule(null))
        assertFalse(draft.clearsRrule(EditScope.This))
    }

    // ---- a prefilled NEW event (Weekly Planning's "Make an event") ----

    @Test
    fun aNewEventTakesThePrefilledTitleAndPeople() {
        val draft = EventDraft.seed(
            null, june16, denver,
            prefillTitle = "Call the plumber",
            prefillParticipantIds = listOf("p1", "p2"),
        )
        assertEquals("Call the plumber", draft.title)
        assertEquals(listOf("p1", "p2"), draft.personIds)
        assertEquals(june16, draft.date)
    }

    @Test
    fun aPrefilledStartInstantIsReadOnTheHouseholdClock() {
        // 01:30Z on the 17th is still 19:30 on the 16th in Denver.
        val draft = EventDraft.seed(
            null, june16.plusDays(5), denver,
            prefillStart = java.time.Instant.parse("2026-06-17T01:30:00Z"),
        )
        assertEquals(june16, draft.date)
        assertEquals(LocalTime.of(19, 30), draft.startTime)
        assertEquals(june16, draft.lastDay)
    }

    @Test
    fun aPrefilledStartBeatsTheTappedHour() {
        val draft = EventDraft.seed(
            null, june16, denver,
            initialTime = LocalTime.of(8, 0),
            prefillStart = java.time.Instant.parse("2026-06-16T20:00:00Z"),
        )
        assertEquals(LocalTime.of(14, 0), draft.startTime)
    }

    @Test
    fun theTappedHourStillSeedsANewEventWithoutAPrefill() {
        val draft = EventDraft.seed(null, june16, denver, initialTime = LocalTime.of(8, 0))
        assertEquals(LocalTime.of(8, 0), draft.startTime)
    }

    @Test
    fun aNewEventCanStartLinkedToAGoalAndAnExistingOneKeepsItsOwn() {
        assertEquals("g1", EventDraft.seed(null, june16, denver, prefillGoalId = "g1").goalId)
        assertEquals(event().goalId, EventDraft.seed(event(), june16, denver, prefillGoalId = "g1").goalId)
    }

    @Test
    fun prefillsNeverOverwriteAnExistingEvent() {
        val draft = EventDraft.seed(
            event(), june16, denver,
            prefillTitle = "Other",
            prefillParticipantIds = listOf("p9"),
            prefillStart = java.time.Instant.parse("2026-06-20T20:00:00Z"),
        )
        assertEquals("Soccer practice", draft.title)
        assertEquals(listOf("p1"), draft.personIds)
        assertEquals(june16, draft.date)
    }
}
