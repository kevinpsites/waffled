package app.waffled.feature.goals

import kotlinx.coroutines.test.UnconfinedTestDispatcher
import kotlinx.coroutines.launch
import kotlinx.coroutines.ExperimentalCoroutinesApi
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import io.ktor.client.HttpClient
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.LocalDate
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertTrue

/**
 * The self-contained log host Today opens from its hero's Log button (iOS `GoalHeroCard`
 * logs in place rather than opening the goal). It is handed only an id, so it loads the
 * goal's detail itself and hands the sheet the same goal the detail screen would.
 */
class GoalLogHostModelTest {

    private val harness = ApiTestHarness()
    private lateinit var client: HttpClient
    private lateinit var api: GoalsApi
    private lateinit var bus: RefreshBus

    @Before
    fun setUp() {
        harness.start()
        client = WaffledHttp.client(harness.tokens, harness.serverAddress)
        api = GoalsApi(client, harness.tokens)
        bus = RefreshBus()
    }

    @After
    fun tearDown() {
        client.close()
        harness.stop()
    }

    private val detail = """
        {"goal":{"id":"g1","title":"Read","goalType":"habit","unit":"days","habitPeriod":"week",
          "habitTargetPerPeriod":5,"participantMode":"split","trackingMode":"each_tracks",
          "periodDone":2,"loggedTodayBy":["p1"],"streakDays":4,"category":"health","goalListId":"l1",
          "participants":[{"personId":"p1","name":"Kevin","progress":2},{"personId":"p2","name":"Ana","progress":1}]}}
    """.trimIndent()

    @Test
    fun `loading builds the sheet's goal from the detail`() = runTest {
        harness.server.dispatcher = PathDispatcher()
            .on("/api/goals/g1", detail)
            .on("/api/goals/g1/note-suggestions", """{"suggestions":["Before bed"]}""")
            .on("/api/goals/g1/activity", """{"startDate":"2026-01-01","today":"2026-10-06","days":[]}""")

        val m = GoalLogHostModel(api, "g1", bus)
        m.load(meId = "p1")

        val g = assertNotNull(m.current.goal)
        assertEquals("Read", g.title)
        assertEquals("habit", g.goalType)
        assertEquals("split", g.participantMode)
        assertEquals("each_tracks", g.trackingMode)
        assertEquals(5, g.habitTargetPerPeriod)
        assertEquals(2.0, g.periodDone)
        assertEquals(listOf("p1"), g.loggedTodayBy)
        assertEquals(4, g.streakDays)
        assertEquals("health", g.category)
        assertEquals("l1", g.goalListId)
        assertEquals(listOf("p1", "p2"), g.participants.map { it.personId })
        assertEquals(listOf("Before bed"), m.current.noteSuggestions)
        assertEquals(LocalDate.of(2026, 10, 6), m.current.today, "the household's today, not the device's")
        assertFalse(m.current.error)
    }

    @Test
    fun `picking one person reloads their own note chips`() = runTest {
        harness.server.dispatcher = PathDispatcher()
            .on("/api/goals/g1", detail)
            .on("/api/goals/g1/note-suggestions", """{"suggestions":["Creek hike"]}""")
            .on("/api/goals/g1/activity", """{"startDate":"2026-01-01","today":"2026-10-06","days":[]}""")

        val m = GoalLogHostModel(api, "g1", bus)
        m.load(meId = "p1")
        m.loadNotes("p2")
        assertEquals(listOf("Creek hike"), m.current.noteSuggestions)

        // A failed read keeps the chips already there.
        harness.server.dispatcher = PathDispatcher()
        m.loadNotes("p1")
        assertEquals(listOf("Creek hike"), m.current.noteSuggestions)
    }

    @Test
    fun `a failed detail read is an error, not an empty sheet`() = runTest {
        harness.server.dispatcher = PathDispatcher().onError("/api/goals/g1", 500)

        val m = GoalLogHostModel(api, "g1", bus)
        m.load(meId = null)

        assertTrue(m.current.error)
        assertEquals(null, m.current.goal)
    }

    @Test
    fun `saving posts the log and tells the other screens`() = runTest {
        harness.server.dispatcher = PathDispatcher()
            .on("/api/goals/g1", detail)
            .on("/api/goals/g1/note-suggestions", """{"suggestions":[]}""")
            .on("/api/goals/g1/activity", """{"startDate":"2026-01-01","today":"2026-10-06","days":[]}""")
            .onNoContent("/api/goals/g1/log")

        val m = GoalLogHostModel(api, "g1", bus)
        m.load(meId = null)
        val ok = m.save(amount = 1.0, hours = null, minutes = null, personIds = listOf("p1"), note = "", loggedOn = null)

        assertTrue(ok)
        assertEquals(1, bus.revisionOf(RefreshDomain.Goals))
        val paths = generateSequence { harness.server.takeRequest(0, java.util.concurrent.TimeUnit.SECONDS) }
            .map { it.path.orEmpty() }.toList()
        assertContains(paths, "/api/goals/g1/log")
    }

    @Test
    fun `a refused save keeps the sheet open and changes nothing`() = runTest {
        harness.server.dispatcher = PathDispatcher()
            .on("/api/goals/g1", detail)
            .on("/api/goals/g1/note-suggestions", """{"suggestions":[]}""")
            .on("/api/goals/g1/activity", """{"startDate":"2026-01-01","today":"2026-10-06","days":[]}""")
            .onError("/api/goals/g1/log", 400, "BadRequest", "amount must be a number")

        val m = GoalLogHostModel(api, "g1", bus)
        m.load(meId = null)
        val ok = m.save(amount = 1.0, hours = null, minutes = null, personIds = emptyList(), note = "", loggedOn = null)

        assertFalse(ok)
        assertTrue(m.current.error)
        assertEquals(0, bus.revisionOf(RefreshDomain.Goals))
    }

    private val checklist = """
        {"goal":{"id":"g1","title":"Garden","goalType":"checklist","trackingMode":"shared_total",
          "steps":[{"id":"s1","label":"Dig"},{"id":"s2","label":"Plant"}]}}
    """.trimIndent()

    private fun checklistServer() = PathDispatcher()
        .on("/api/goals/g1", checklist)
        .on("/api/goals/g1/note-suggestions", """{"suggestions":[]}""")
        .on("/api/goals/g1/activity", """{"startDate":"2026-01-01","today":"2026-10-06","days":[]}""")

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `a step ticks at once, and goes back when the server refuses it`() = runTest {
        val server = checklistServer()
        harness.server.dispatcher = server
        val m = GoalLogHostModel(api, "g1", bus)
        m.load(meId = null)

        // No route for the tick, so the server refuses it.
        val tick = launch(UnconfinedTestDispatcher(testScheduler)) { m.tickStep("s1", done = true, meId = null) }
        assertEquals(listOf(true, false), m.current.detail?.steps?.map { it.done })
        tick.join()

        assertEquals(listOf(false, false), m.current.detail?.steps?.map { it.done })
        assertTrue(m.current.error)
        assertEquals(0, bus.revisionOf(RefreshDomain.Goals))
    }

    @OptIn(ExperimentalCoroutinesApi::class)
    @Test
    fun `the reload after one step does not un-tick the next one`() = runTest {
        val inner = checklistServer()
        val second = java.util.concurrent.CountDownLatch(1)
        harness.server.dispatcher = object : okhttp3.mockwebserver.Dispatcher() {
            override fun dispatch(request: okhttp3.mockwebserver.RecordedRequest): okhttp3.mockwebserver.MockResponse {
                if (request.method == "GET") return inner.dispatch(request)
                if ("s2" in request.path.orEmpty()) second.await(5, java.util.concurrent.TimeUnit.SECONDS)
                return okhttp3.mockwebserver.MockResponse().setResponseCode(204)
            }
        }
        val m = GoalLogHostModel(api, "g1", bus)
        m.load(meId = null)

        val slow = launch(UnconfinedTestDispatcher(testScheduler)) { m.tickStep("s2", done = true, meId = null) }
        m.tickStep("s1", done = true, meId = null)

        // The server still says neither is done, and only s2 is unanswered.
        assertEquals(listOf(false, true), m.current.detail?.steps?.map { it.done })
        second.countDown()
        slow.join()
    }
}
