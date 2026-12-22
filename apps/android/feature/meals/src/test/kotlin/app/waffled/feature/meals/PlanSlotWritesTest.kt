package app.waffled.feature.meals

import app.waffled.core.food.FoodApi
import app.waffled.core.food.PlanSlotPick
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import io.ktor.client.HttpClient
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.Job
import kotlinx.coroutines.joinAll
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.TestScope
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.LocalDate
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.TimeUnit
import kotlin.test.assertEquals
import kotlin.test.assertNotNull

/** Writes that overlap, against a server that keeps a plan, so a lost meal shows as one. */
class PlanSlotWritesTest {

    private val harness = ApiTestHarness()
    private lateinit var client: HttpClient
    private lateinit var model: WeekPlannerModel

    /** Dinner by date, as the server has it: a recipe id each. */
    private val plan = ConcurrentHashMap(mapOf(A to "tacos", D to "curry"))

    /** Dates whose next write is refused. */
    private val refused = ConcurrentHashMap.newKeySet<String>()

    @Before
    fun setUp() {
        harness.server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                val url = request.requestUrl!!
                if (request.method == "GET") {
                    val rows = plan.entries.joinToString(",") { (date, id) ->
                        """{"id":"e$date","date":"$date","mealType":"dinner","recipeId":"$id","recipe":{"title":"$id"}}"""
                    }
                    return json("""{"entries":[$rows]}""")
                }
                val body = request.body.readUtf8().takeIf { it.isNotEmpty() }?.let { Json.parseToJsonElement(it).jsonObject }
                val date = url.queryParameter("date") ?: body!!.getValue("date").jsonPrimitive.content
                if (refused.remove(date)) return json("{}").setResponseCode(500)
                if (request.method == "DELETE") plan.remove(date)
                else plan[date] = (body!!["recipeId"] ?: body["title"] ?: JsonPrimitive("plate")).jsonPrimitive.content
                return json("{}")
            }

            private fun json(body: String) = MockResponse().setHeader("Content-Type", "application/json").setBody(body)
                .setHeadersDelay(80, TimeUnit.MILLISECONDS)
        }
        harness.start()
        client = WaffledHttp.client(harness.tokens, harness.serverAddress)
        model = WeekPlannerModel(
            api = MealsApi(client, harness.tokens), food = FoodApi(client, harness.tokens),
            firstDay = { HouseholdWeekStart.Sunday }, today = { LocalDate.parse("2026-07-15") },
        )
    }

    @After
    fun tearDown() {
        client.close()
        harness.stop()
    }

    private fun TestScope.move(from: String, to: String): Job =
        launch(start = CoroutineStart.UNDISPATCHED) { model.move(from, "dinner", to, "dinner") }

    private fun TestScope.pick(date: String, recipe: String): Job =
        launch(start = CoroutineStart.UNDISPATCHED) { model.plan(date, "dinner", PlanSlotPick.Choice.Recipe(recipe)) }

    private fun assertPlan(vararg nights: Pair<String, String>) {
        assertEquals(nights.toMap(), plan.toMap())
        assertEquals(nights.toMap(), model.entries.value.associate { it.date to it.displayTitle }, "on screen")
    }

    @Test
    fun `a second move onto the night the first is leaving keeps both meals`() = runTest {
        model.load()
        joinAll(move(A, B), move(D, A))
        assertPlan(B to "tacos", A to "curry")
    }

    @Test
    fun `a pick on the night a move is leaving survives it`() = runTest {
        model.load()
        joinAll(move(A, B), pick(A, "ramen"))
        assertPlan(A to "ramen", B to "tacos", D to "curry")
    }

    /** A move outlives the planner screen, so other screens' writes meet it too. */
    @Test
    fun `a leftover or a saved meal planned onto the night a move is leaving survives it`() = runTest {
        model.load()
        val leftovers = PlanLeftoverModel(model.api, "Chili")
        joinAll(
            move(A, B),
            launch(start = CoroutineStart.UNDISPATCHED) { leftovers.plan(LocalDate.parse(A), "dinner") },
        )
        assertEquals(mapOf(A to "Chili", B to "tacos", D to "curry"), plan.toMap())

        model.load()
        val detail = MealDetailModel(model.api, MealDTO.placeholder("m1", "Plate"))
        joinAll(
            move(D, "2026-07-17"),
            launch(start = CoroutineStart.UNDISPATCHED) { detail.schedule(D, "dinner") },
        )
        assertEquals("plate", plan[D])
        assertEquals("curry", plan["2026-07-17"])
    }

    /** What waits behind a failed move was aimed at a plan that never happened. */
    @Test
    fun `a write waiting on a move that fails doesn't replace the meal it left behind`() = runTest {
        model.load()
        refused += B
        joinAll(move(A, B), move(D, A))
        assertPlan(A to "tacos", D to "curry")

        refused += B
        joinAll(move(A, B), pick(A, "ramen"))
        assertPlan(A to "tacos", D to "curry")
        assertNotNull(model.message.value)

        // The reload brought the truth back, so the next try goes through.
        pick(A, "ramen").join()
        assertPlan(A to "ramen", D to "curry")
    }

    @Test
    fun `dragging a night whose new pick is still saving doesn't clear the pick`() = runTest {
        model.load()
        joinAll(pick(A, "ramen"), move(A, B))
        assertPlan(A to "ramen", D to "curry")
    }

    private companion object {
        const val A = "2026-07-13"
        const val B = "2026-07-14"
        const val D = "2026-07-16"
    }
}
