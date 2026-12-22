package app.waffled.feature.calendar

import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import app.waffled.core.network.WaffledHttp
import app.waffled.core.sync.EventWrite
import app.waffled.core.sync.EventWriter
import app.waffled.core.sync.SyncedEvent
import app.waffled.core.testing.ApiTestHarness
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Where an event save or delete goes: the offline mirror when it can, the server otherwise. */
class EventSavesTest {

    private val denver: ZoneId = ZoneId.of("America/Denver")
    private val june16 = LocalDate.of(2026, 6, 16)
    private val harness = ApiTestHarness()
    private lateinit var api: CalendarApi

    private class FakeWriter(val accepts: Boolean = true) : EventWriter {
        val created = mutableListOf<EventWrite>()
        val updated = mutableListOf<Pair<String, EventWrite>>()
        val deleted = mutableListOf<String>()
        override suspend fun createEvent(event: EventWrite) = accepts.also { created += event }
        override suspend fun updateEvent(id: String, event: EventWrite) = accepts.also { updated += id to event }
        override suspend fun deleteEvent(id: String) = accepts.also { deleted += id }
    }

    @Before fun setUp() {
        harness.start()
        api = CalendarApi(WaffledHttp.client(harness.tokens, harness.serverAddress), harness.tokens)
    }

    @After fun tearDown() = harness.stop()

    private fun body() = Json.parseToJsonElement(harness.takeRequest().body.readUtf8()) as JsonObject

    private val single = SyncedEvent(
        id = "ev-1", householdId = "h", title = "Soccer", startsAt = "2026-06-16T17:00:00Z",
        endsAt = "2026-06-16T18:00:00Z", personId = "p1", participantIds = listOf("p1", "p2"),
    )
    private val occurrence = single.copy(id = "occ-1", seriesId = "series-1", originalStart = "2026-06-16T16:00:00Z")

    private val newDraft = EventDraft.seed(null, june16, denver)
        .copy(title = " Picnic ", location = "  ", personIds = listOf("p1"), isCountdown = true)

    @Test
    fun aPlainNewEventGoesToTheMirrorAndNeverTouchesTheServer() = runTest {
        val writer = FakeWriter()
        EventSaves(api, writer, denver).save(newDraft, scope = null, calendarId = "cal-1")
        assertEquals(
            EventWrite(
                title = "Picnic", startsAt = Instant.parse("2026-06-16T23:00:00Z"), endsAt = Instant.parse("2026-06-17T00:00:00Z"),
                location = null, personIds = listOf("p1"), isCountdown = true, calendarId = "cal-1", timezone = "America/Denver",
            ),
            writer.created.single(),
        )
        assertEquals(0, harness.server.requestCount)
    }

    @Test
    fun aMirrorThatCannotTakeTheWriteFallsBackToTheServer() = runTest {
        for (writer in listOf(null, FakeWriter(accepts = false))) {
            harness.enqueueJson("""{"event":{"id":"new"}}""", 201)
            EventSaves(api, writer, denver).save(newDraft, scope = null, calendarId = "cal-1")
            val sent = body()
            assertEquals(JsonPrimitive("Picnic"), sent["title"])
            assertEquals(JsonPrimitive("cal-1"), sent["calendarId"])
            assertFalse("location" in sent)
        }
    }

    @Test
    fun anEditOfAPlainEventGoesToTheMirrorWithEveryoneStillOnIt() = runTest {
        val writer = FakeWriter()
        EventSaves(api, writer, denver).save(EventDraft.seed(single, june16, denver).copy(title = "Football"), null, null)
        val (id, write) = writer.updated.single()
        assertEquals("ev-1", id)
        assertEquals("Football", write.title)
        assertEquals(listOf("p1", "p2"), write.personIds)
        assertEquals(0, harness.server.requestCount)
    }

    @Test
    fun aRepeatingOrLinkedCreateGoesToTheServerWithItsLinks() = runTest {
        val writer = FakeWriter()
        harness.enqueueJson("""{"event":{"id":"new"}}""", 201)
        EventSaves(api, writer, denver).save(
            newDraft.copy(
                repeat = RepeatState(freq = RepeatFreq.Daily), repeatEnd = RepeatEnd.On, untilDate = LocalDate.of(2026, 7, 1),
                goalId = "g1", goalStepId = "s1", rhythmId = "r1",
            ),
            null, null,
        )
        val sent = body()
        assertEquals(JsonPrimitive("FREQ=DAILY"), sent["rrule"])
        assertEquals(JsonPrimitive("2026-07-02T05:59:00Z"), sent["recurrenceEndAt"])
        assertEquals(JsonPrimitive("g1"), sent["goalId"])
        assertEquals(JsonPrimitive("s1"), sent["goalStepId"])
        assertEquals(JsonPrimitive("r1"), sent["rhythmId"])
        assertTrue(writer.created.isEmpty())
    }

    @Test
    fun unlinkingARhythmIsAnExplicitNullAndAnUntouchedOneIsNotSent() = runTest {
        val draft = EventDraft.seed(single.copy(rhythmId = "r1", goalId = "g1"), june16, denver)
        harness.enqueueNoContent()
        EventSaves(api, null, denver).save(draft, null, null)
        assertFalse("rhythmId" in body())

        harness.enqueueNoContent()
        EventSaves(api, null, denver).save(draft.copy(rhythmId = null), null, null)
        assertEquals(JsonNull, body()["rhythmId"])
    }

    @Test
    fun aSeriesEditCarriesItsEndAndASingleOccurrenceCarriesNeither() = runTest {
        val detail = CalendarApi.EventDetail(id = "series-1", rrule = "FREQ=DAILY", recurrenceEndAt = "2026-08-11T16:59:59.999Z", personId = "p1")
        val draft = EventDraft.seed(occurrence, june16, denver).withDetail(detail, denver)
        harness.enqueueNoContent()
        EventSaves(api, FakeWriter(), denver).save(draft.copy(repeatEnd = RepeatEnd.Never), EditScope.Following, null)
        val series = body()
        assertEquals(JsonNull, series["recurrenceEndAt"])
        assertEquals(JsonPrimitive("following"), series["scope"])
        assertEquals(JsonPrimitive("2026-06-16T16:00:00Z"), series["occurrenceStart"])

        harness.enqueueNoContent()
        EventSaves(api, FakeWriter(), denver).save(draft, EditScope.This, null)
        val one = body()
        assertFalse("recurrenceEndAt" in one)
        assertFalse("rrule" in one)
    }

    @Test
    fun aPlainDeleteWorksOfflineAndFallsBackWhenTheMirrorHasNoRow() = runTest {
        val writer = FakeWriter()
        EventSaves(api, writer, denver).delete(single, scope = null)
        assertEquals(listOf("ev-1"), writer.deleted)
        assertEquals(0, harness.server.requestCount)

        harness.enqueueNoContent()
        EventSaves(api, FakeWriter(accepts = false), denver).delete(single, scope = null)
        assertEquals("/api/events/ev-1", harness.takeRequest().path)
    }

    @Test
    fun aRepeatingDeleteIsScopedOnTheServerAndNeverUnscoped() = runTest {
        val writer = FakeWriter()
        val saves = EventSaves(api, writer, denver)
        harness.enqueueNoContent()
        saves.delete(occurrence, EditScope.This)
        val url = harness.takeRequest().requestUrl!!
        assertEquals("/api/events/series-1", url.encodedPath)
        assertEquals("this", url.queryParameter("scope"))
        assertEquals("2026-06-16T16:00:00Z", url.queryParameter("occurrenceStart"))

        assertFailsWith<IllegalArgumentException> { saves.delete(occurrence, scope = null) }
        assertFailsWith<IllegalArgumentException> { saves.delete(occurrence, EditScope.All) }
        assertTrue(writer.deleted.isEmpty())
        assertNull(harness.server.takeRequest(50, java.util.concurrent.TimeUnit.MILLISECONDS))
    }

    @Test
    fun deletingARepeatNeverOffersTheWholeSeries() {
        assertEquals(listOf(EditScope.This, EditScope.Following), EditScope.choices(deleting = true, allowSingle = true))
        assertEquals(EditScope.entries, EditScope.choices(deleting = false, allowSingle = true))
        assertEquals(listOf(EditScope.Following, EditScope.All), EditScope.choices(deleting = false, allowSingle = false))
    }

    // ---- goals re-read after an event that counts toward one ----

    private suspend fun goalBumps(work: suspend (EventSaves) -> Unit): Int {
        val bus = RefreshBus()
        work(EventSaves(api, FakeWriter(), denver, bus))
        return bus.revisionOf(RefreshDomain.Goals)
    }

    @Test
    fun savingAGoalLinkedOrRepeatingEventRefreshesGoals() = runTest {
        val linked = EventDraft.seed(single.copy(goalId = "g1"), june16, denver)
        harness.enqueueNoContent()
        assertEquals(1, goalBumps { it.save(linked, null, null) })
        harness.enqueueNoContent()
        assertEquals(1, goalBumps { it.save(linked.copy(goalId = null), null, null) }, "unlinking changes the goal too")
        harness.enqueueJson("""{"event":{"id":"new"}}""", 201)
        assertEquals(1, goalBumps { it.save(newDraft.copy(goalId = "g1"), null, null) })
        assertEquals(0, goalBumps { it.save(newDraft, null, null) })
        assertEquals(0, goalBumps { it.save(EventDraft.seed(single, june16, denver), null, null) })
    }

    @Test
    fun aFailedSaveLeavesGoalsAlone() = runTest {
        harness.enqueueJson("""{"error":"nope"}""", 500)
        val bus = RefreshBus()
        val draft = EventDraft.seed(single.copy(goalId = "g1"), june16, denver)
        runCatching { EventSaves(api, null, denver, bus).save(draft, null, null) }
        assertEquals(0, bus.revisionOf(RefreshDomain.Goals))
    }

    @Test
    fun deletingAnOccurrenceRefreshesGoals() = runTest {
        harness.enqueueNoContent()
        assertEquals(1, goalBumps { it.delete(occurrence, EditScope.This) })
    }

    /** The mirror's delete is still uploading when it returns, so goals are read again after it. */
    @Test
    fun deletingALinkedEventRefreshesGoalsOnceTheUploadHasHadTime() = runTest {
        assertEquals(2, goalBumps { it.delete(single.copy(goalId = "g1"), null); it.refreshGoalsAfterUpload(single.copy(goalId = "g1")) })
        assertEquals(0, goalBumps { it.delete(single, null); it.refreshGoalsAfterUpload(single) })
    }
}
