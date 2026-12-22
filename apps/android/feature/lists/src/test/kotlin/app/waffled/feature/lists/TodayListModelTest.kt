package app.waffled.feature.lists

import java.util.concurrent.TimeUnit
import java.util.concurrent.CountDownLatch
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import io.ktor.client.HttpClient
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Before
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The Today "Lists" card — which list it pins, and what it will and won't claim. */
class TodayListModelTest {

    private val harness = ApiTestHarness()
    private lateinit var client: HttpClient
    private lateinit var api: ListsApi

    private class FakePin(private var value: String? = null) : TodayListModel.PinStore {
        override fun pinnedListId(): String? = value
        override fun setPinnedListId(id: String) {
            value = id
        }
    }

    @Before
    fun setUp() {
        harness.start()
        client = WaffledHttp.client(harness.tokens, harness.serverAddress)
        api = ListsApi(client, harness.tokens)
    }

    @After
    fun tearDown() {
        client.close()
        harness.stop()
    }

    private val index = """
        {"lists":[
          {"id":"grocery","name":"Groceries","listType":"grocery","itemCount":12},
          {"id":"l2","name":"Camping gear","emoji":"⛺","listType":"custom","itemCount":3},
          {"id":"l3","name":"Hardware run","emoji":"🔩","listType":"custom","itemCount":2}
        ]}
    """.trimIndent()

    private val items = """
        {"items":[
          {"id":"i1","name":"Tent pegs","quantity":"8","checked":false},
          {"id":"i2","name":"Sunscreen","checked":true}
        ]}
    """.trimIndent()

    /**
     * Grocery has its own Today card; offering it here too would be two cards fighting
     * over one list. Templates aren't lists you shop from.
     */
    @Test
    fun `grocery and templates are not pickable`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)

        val m = TodayListModel(api, FakePin())
        m.load()

        assertEquals(listOf("l2", "l3"), m.pickable.map { it.id })
    }

    @Test
    fun `with no pin it falls back to the first pickable list`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)

        val m = TodayListModel(api, FakePin())
        m.load()

        assertEquals("l2", m.active?.id)
    }

    /** A pinned list that has since been deleted must not leave the card blank and stuck. */
    @Test
    fun `a pin pointing at a deleted list falls back`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)

        val m = TodayListModel(api, FakePin("gone"))
        m.load()

        assertEquals("l2", m.active?.id)
    }

    @Test
    fun `a valid pin wins`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)

        val m = TodayListModel(api, FakePin("l3"))
        m.load()

        assertEquals("l3", m.active?.id)
    }

    @Test
    fun `only unfinished rows are shown`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)

        val m = TodayListModel(api, FakePin())
        m.load()

        assertEquals(listOf("i1"), m.open.map { it.id })
    }

    /**
     * "No lists yet" is a claim about the household. When the fetch simply failed we
     * don't know, and the card must say so instead.
     */
    @Test
    fun `a failed fetch is flagged rather than reported as an empty household`() = runTest {
        harness.enqueueError(500, "ServerError")

        val m = TodayListModel(api, FakePin())
        m.load()

        assertTrue(m.failedState.value)
        assertTrue(m.pickable.isEmpty())
        assertTrue(m.loadedState.value)
    }

    @Test
    fun `a genuinely empty household is not flagged as failed`() = runTest {
        harness.enqueueJson("""{"lists":[]}""")

        val m = TodayListModel(api, FakePin())
        m.load()

        assertFalse(m.failedState.value)
        assertTrue(m.pickable.isEmpty())
        assertNull(m.active)
    }

    /** Ticking a row makes it leave at once — the card only ever shows unfinished items. */
    @Test
    fun `checking a row removes it immediately`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)
        val m = TodayListModel(api, FakePin())
        m.load()

        harness.enqueueJson("", status = 204)
        assertTrue(m.check(m.open.first()))

        assertTrue(m.open.isEmpty())
    }

    @Test
    fun `a failed check puts the row back`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)
        val m = TodayListModel(api, FakePin())
        m.load()

        harness.enqueueError(500, "ServerError")
        assertFalse(m.check(m.open.first()))

        assertEquals(listOf("i1"), m.open.map { it.id })
    }

    @Test
    fun `picking another list persists the choice and reloads its items`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)
        val pin = FakePin()
        val m = TodayListModel(api, pin)
        m.load()

        harness.enqueueJson("""{"items":[{"id":"i9","name":"Wood screws","checked":false}]}""")
        m.pick("l3")

        assertEquals("l3", pin.pinnedListId())
        assertEquals("l3", m.active?.id)
        assertEquals(listOf("i9"), m.open.map { it.id })
    }

    /**
     * The card restarts its load whenever its refresh key moves. The abandoned load must
     * leave no verdict behind: an empty list marked as loaded reads as "All done here".
     */
    @Test
    fun `a load cancelled halfway claims nothing`() = runBlocking {
        val asked = CompletableDeferred<Unit>()
        harness.server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.path == "/api/lists") {
                    return MockResponse().setHeader("Content-Type", "application/json").setBody(index)
                }
                asked.complete(Unit)
                return MockResponse().setSocketPolicy(okhttp3.mockwebserver.SocketPolicy.NO_RESPONSE)
            }
        }
        val m = TodayListModel(api, FakePin())
        val job = launch { m.load() }
        asked.await()
        job.cancelAndJoin()

        assertFalse(m.loadedState.value)
        assertFalse(m.failedState.value)
    }

    @Test
    fun `items that could not be read are a failure, not a finished list`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueError(500, "ServerError")

        val m = TodayListModel(api, FakePin())
        m.load()

        assertTrue(m.failedState.value)
    }

    @Test
    fun `a failed refresh keeps the rows already on the card`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)
        val m = TodayListModel(api, FakePin())
        m.load()

        harness.enqueueJson(index)
        harness.enqueueError(500, "ServerError")
        m.load()

        assertEquals(listOf("i1"), m.open.map { it.id })
    }

    @Test
    fun `a tick tells the other list screens`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)
        val bus = RefreshBus()
        val m = TodayListModel(api, FakePin(), bus)
        m.load()

        harness.enqueueJson("", status = 204)
        m.check(m.open.first())

        assertEquals(1, bus.state.value[RefreshDomain.Lists] ?: 0)
    }

    /** The bump above reloads this card too; the ticked row must not flash back meanwhile. */
    @Test
    fun `a ticked row stays gone while the card reloads`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)
        val m = TodayListModel(api, FakePin())
        m.load()
        harness.enqueueJson("", status = 204)
        m.check(m.open.first())

        var whileLoading: List<String>? = null
        harness.server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val isIndex = request.path == "/api/lists"
                if (!isIndex) whileLoading = m.open.map { it.id }
                return MockResponse().setHeader("Content-Type", "application/json")
                    .setBody(if (isIndex) index else """{"items":[{"id":"i1","name":"Tent pegs","checked":true}]}""")
            }
        }
        m.load()

        assertEquals(emptyList(), whileLoading)
        assertTrue(m.open.isEmpty())
    }

    /** A reload can land between two quick ticks; the one still saving must not reappear. */
    @Test
    fun `a reload keeps a tick whose save has not finished`() = runTest {
        harness.enqueueJson(index)
        harness.enqueueJson(items)
        val m = TodayListModel(api, FakePin())
        m.load()
        val row = m.open.first()

        val saving = CompletableDeferred<Unit>()
        val slow = harness.server
        val release = CountDownLatch(1)
        slow.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                if (request.method == "PATCH") {
                    saving.complete(Unit)
                    release.await(5, TimeUnit.SECONDS)
                    return MockResponse().setResponseCode(204)
                }
                return MockResponse().setHeader("Content-Type", "application/json")
                    .setBody(if (request.path == "/api/lists") index else items)
            }
        }
        val tick = launch { m.check(row) }
        saving.await()
        m.load()
        val afterReload = m.open.map { it.id }
        release.countDown()
        tick.join()

        assertFalse(row.id in afterReload)
    }
}
