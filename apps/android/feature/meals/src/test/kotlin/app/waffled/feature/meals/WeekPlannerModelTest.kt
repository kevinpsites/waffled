package app.waffled.feature.meals

import app.waffled.core.food.FoodApi
import app.waffled.core.food.PlanEntryKind
import app.waffled.core.food.PlanSlotPick
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import io.ktor.client.HttpClient
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.cancelAndJoin
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import okhttp3.mockwebserver.MockResponse
import org.junit.After
import org.junit.Before
import org.junit.Test
import java.time.LocalDate
import java.util.concurrent.TimeUnit
import kotlin.test.assertContains
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The week planner's move, driven end to end against a fake server.
 *
 * The pure math is pinned in [MealPlanSwapWritesTest]; what this adds is that the model
 * actually ISSUES those writes in that order, and that a failure lands the user in the
 * right state rather than a plausible-looking wrong one.
 */
class WeekPlannerModelTest {

    private val harness = ApiTestHarness()
    private lateinit var client: HttpClient
    private var firstDay: HouseholdWeekStart? = HouseholdWeekStart.Sunday
    private var today: LocalDate = LocalDate.parse("2026-07-15")
    private lateinit var model: WeekPlannerModel

    @Before
    fun setUp() {
        harness.start()
        client = WaffledHttp.client(harness.tokens, harness.serverAddress)
        model = WeekPlannerModel(
            api = MealsApi(client, harness.tokens),
            food = FoodApi(client, harness.tokens),
            firstDay = { firstDay },
            // Pinned so the fixture week can't rot as the real date moves on. A Sunday
            // household, so this is the week of Sun 2026-07-12.
            today = { today },
        )
    }

    @After
    fun tearDown() {
        client.close()
        harness.stop()
    }

    private val week = """
        {"entries":[
          {"id":"a","date":"2026-07-13","mealType":"dinner","recipeId":"r1",
           "recipe":{"title":"Tacos","emoji":"🌮"}},
          {"id":"b","date":"2026-07-16","mealType":"dinner","recipeId":"r2",
           "recipe":{"title":"Curry","emoji":"🍛"}}
        ]}
    """.trimIndent()

    /** Load the fixture week and return the request count to measure writes against. */
    private suspend fun loadWeek(): Int {
        harness.enqueueJson(week)
        model.load()
        harness.takeRequest()
        return harness.requestCount
    }

    private fun planned(date: String) =
        model.entries.value.firstOrNull { it.date == date && it.mealType == "dinner" }?.displayTitle

    @Test
    fun `a successful swap writes the moved meal into the target first`() = runTest {
        loadWeek()
        harness.enqueueJson("""{"entry":{"id":"a"}}""") // write 1
        harness.enqueueJson("""{"entry":{"id":"b"}}""") // write 2
        // The settle reload: entry ids belong to the slot, so the moved rows need the server's.
        harness.enqueueJson(SWAPPED)

        model.move("2026-07-13", "dinner", "2026-07-16", "dinner")

        // Write 1 targets the DESTINATION with the dragged meal — its own row untouched,
        // so a failure here leaves the server unchanged.
        val first = harness.takeRequest().body.readUtf8()
        assertContains(first, """"date":"2026-07-16"""")
        assertContains(first, """"recipeId":"r1"""")
        // Only then is the source slot rewritten with the displaced meal.
        val second = harness.takeRequest().body.readUtf8()
        assertContains(second, """"date":"2026-07-13"""")
        assertContains(second, """"recipeId":"r2"""")

        assertEquals("Tacos", planned("2026-07-16"))
        assertEquals("Curry", planned("2026-07-13"))
        assertEquals("b", model.entries.value.first { it.date == "2026-07-16" }.id)
        assertNull(model.message.value)
    }

    /** A move onto an empty night clears the source rather than rewriting it. */
    @Test
    fun `a move to an empty night clears the source slot`() = runTest {
        loadWeek()
        harness.enqueueJson("""{"entry":{"id":"a"}}""")
        harness.enqueueJson("", status = 204)
        harness.enqueueError(500, "ServerError") // the settle reload; what's shown stays

        model.move("2026-07-13", "dinner", "2026-07-15", "dinner")

        harness.takeRequest()
        assertEquals("DELETE", harness.takeRequest().method)
        assertEquals("Tacos", planned("2026-07-15"))
        assertNull(planned("2026-07-13"))
    }

    /**
     * The first write failing means the server never changed, so the snapshot rollback is
     * a TRUE rollback and no reload is needed.
     */
    @Test
    fun `a first-write failure rolls the entries back locally`() = runTest {
        val baseline = loadWeek()
        harness.enqueueError(500, "ServerError")

        model.move("2026-07-13", "dinner", "2026-07-16", "dinner")

        assertEquals("Tacos", planned("2026-07-13"))
        assertEquals("Curry", planned("2026-07-16"))
        assertNotNull(model.message.value)
        // One attempted write, and no reload — the server was never touched.
        assertEquals(baseline + 1, harness.requestCount)
    }

    /**
     * The SECOND write failing leaves the meal in both slots. That is recoverable and the
     * compensation is attempted; what must never happen is the meal vanishing.
     */
    @Test
    fun `a second-write failure compensates instead of losing the meal`() = runTest {
        loadWeek()
        harness.enqueueJson("""{"entry":{"id":"a"}}""") // write 1 lands
        harness.enqueueError(500, "ServerError") // write 2 fails
        harness.enqueueJson("""{"entry":{"id":"b"}}""") // compensation
        harness.enqueueJson(week) // half-committed, so the server's truth is fetched

        model.move("2026-07-13", "dinner", "2026-07-16", "dinner")

        harness.takeRequest()
        harness.takeRequest()
        // The compensating write restores the TARGET slot to its pre-move content.
        val compensation = harness.takeRequest().body.readUtf8()
        assertContains(compensation, """"date":"2026-07-16"""")
        assertContains(compensation, """"recipeId":"r2"""")
        assertNotNull(model.message.value)
    }

    @Test
    fun `a no-op move issues nothing`() = runTest {
        val baseline = loadWeek()
        model.move("2026-07-13", "dinner", "2026-07-13", "dinner")
        model.move("2026-07-14", "dinner", "2026-07-15", "dinner") // empty source
        assertEquals(baseline, harness.requestCount)
    }

    /** A failed fetch keeps the week on screen rather than blanking it. */
    @Test
    fun `a failed reload keeps the week that is already shown`() = runTest {
        loadWeek()
        harness.enqueueError(500, "ServerError")

        model.load()

        assertEquals("Tacos", planned("2026-07-13"))
    }

    // ---- derived view state ------------------------------------------------------

    @Test
    fun `the layout is precomputed for the week on screen`() = runTest {
        loadWeek()
        val layout = model.layout(model.entries.value, emptySet())
        assertEquals("Jul 12 to 18", layout.range)
        assertEquals("1 dinner to cook · 3 open nights", layout.summary)
        assertEquals(listOf("dinner"), layout.rows)
        assertEquals(7, layout.days.size)
        val monday = layout.days[1]
        assertEquals("Mon 13", monday.title)
        assertEquals("Tacos", monday.night("dinner")?.title)
        assertNull(monday.night("lunch"))
        assertEquals(PlanDayState.Past, monday.state)
        assertEquals("No unlocked picks left this week", layout.rerollBlocker)
    }

    @Test
    fun `move targets exclude the source and name their occupants`() = runTest {
        loadWeek()
        val targets = model.moveTargets("2026-07-13", "dinner")
        assertTrue(targets.none { it.date == "2026-07-13" && it.mealType == "dinner" })
        assertEquals("Curry", targets.first { it.date == "2026-07-16" && it.mealType == "dinner" }.occupantTitle)
    }

    @Test
    fun `a monday household's week is cut on monday, whatever the device says`() {
        firstDay = HouseholdWeekStart.Monday
        assertEquals(LocalDate.parse("2026-07-13"), model.weekStart)
        assertEquals(LocalDate.parse("2026-07-19"), model.weekDays.last())
    }

    @Test
    fun `an unsynced household falls back to a sunday week`() {
        firstDay = null
        assertEquals(LocalDate.parse("2026-07-12"), model.weekStart)
    }

    // ---- loading -----------------------------------------------------------------

    @Test
    fun `the week carries the grocery count and how far it is from this week`() = runTest {
        harness.enqueueJson("""{"entries":[],"grocery":{"weekStart":"2026-07-19","toBuy":14}}""")
        model.step(1)
        assertContains(harness.takeRequest().path.orEmpty(), "grocery=1")
        assertEquals(PlanGroceryLink("2026-07-19", 14, weekOffset = 1), model.grocery.value)
    }

    @Test
    fun `only a first load that fails says so`() = runTest {
        harness.enqueueError(500, "ServerError")
        model.load()
        assertEquals("Couldn't load this week. Pull down to try again.", model.message.value)
        model.dismissMessage()

        loadWeek()
        harness.enqueueError(500, "ServerError")
        model.load()
        assertNull(model.message.value)
    }

    @Test
    fun `a slow answer for a week paged away from is dropped`() = runTest {
        loadWeek()
        harness.enqueueDelayedJson("""{"entries":[],"grocery":{"weekStart":"2026-07-12","toBuy":3}}""", millis = 400)
        val slow = launch(start = CoroutineStart.UNDISPATCHED) { model.load() }
        harness.takeRequest()
        harness.enqueueJson("""{"entries":[],"grocery":{"weekStart":"2026-07-19","toBuy":14}}""")
        model.step(1)
        slow.join()
        assertEquals("2026-07-19", model.grocery.value?.weekStart)
    }

    @Test
    fun `a row put up from the bar lasts until the week changes`() = runTest {
        loadWeek()
        model.addRow("lunch")
        assertEquals(setOf("lunch"), model.extraRows.value)
        harness.enqueueJson(week)
        model.step(1)
        assertTrue(model.extraRows.value.isEmpty())
    }

    // ---- a night's writes --------------------------------------------------------

    private val pick = PlanPick("s3", 0, "r3", "Bok choy", "side", locked = false)
    private fun night(title: String) =
        """{"entry":{"id":"a","date":"2026-07-13","mealType":"dinner","recipeId":"r1","recipe":{"title":"$title"}}}"""
    private fun entryA() = model.entries.value.first { it.id == "a" }

    @Test
    fun `a rerolled pick lands in place and refetches the grocery count`() = runTest {
        loadWeek()
        harness.enqueueJson(night("Fresh"))
        harness.enqueueError(500, "ServerError")
        model.reroll(entryA(), pick)
        assertEquals("/api/meals/entries/a/reroll", harness.takeRequest().path)
        assertContains(harness.takeRequest().path.orEmpty(), "/api/meals/week")
        assertEquals("Fresh", planned("2026-07-13"))
        assertNull(model.busyPick.value)
    }

    @Test
    fun `a refused pick write says which one failed`() = runTest {
        loadWeek()
        repeat(3) { harness.enqueueError(500, "ServerError") }
        model.reroll(entryA(), pick)
        assertEquals("Couldn't reroll that. Try again.", model.message.value)
        model.toggleLock(entryA(), pick)
        assertEquals("Couldn't change that lock. Try again.", model.message.value)
        model.swapOnce("a", pick.id, "r7")
        assertEquals("Couldn't swap that. Try again.", model.message.value)
        assertEquals("Tacos", planned("2026-07-13"))
    }

    @Test
    fun `locking sends the pick's opposite state`() = runTest {
        loadWeek()
        harness.enqueueJson(night("Tacos"))
        harness.enqueueJson(week)
        model.toggleLock(entryA(), pick)
        assertContains(harness.takeRequest().body.readUtf8(), """"locked":true""")
    }

    @Test
    fun `mark cooked puts the answered night in place, and reports a refusal`() = runTest {
        loadWeek()
        harness.enqueueJson("""{"entry":{"id":"a","date":"2026-07-13","mealType":"dinner","recipeId":"r1","status":"cooked"}}""")
        harness.enqueueError(500, "ServerError")
        assertTrue(model.markCooked("a", JsonObject(emptyMap())))
        assertEquals("cooked", entryA().status)

        harness.enqueueError(500, "ServerError")
        assertFalse(model.markCooked("a", JsonObject(emptyMap())))
    }

    @Test
    fun `reroll unlocked sends today on`() = runTest {
        loadWeek()
        harness.enqueueJson("{}")
        harness.enqueueJson(week)
        model.rerollUnlocked()
        assertEquals("""{"start":"2026-07-15","days":4}""", harness.takeRequest().body.readUtf8())
        assertFalse(model.rerolling.value)
    }

    @Test
    fun `a finished week has nothing to reroll`() = runTest {
        val baseline = loadWeek()
        today = LocalDate.parse("2026-07-15")
        harness.enqueueJson(week)
        model.step(-1)
        model.rerollUnlocked()
        assertEquals(baseline + 1, harness.requestCount)
    }

    @Test
    fun `a picked night is written with its kind and a refusal shows`() = runTest {
        loadWeek()
        harness.enqueueJson("{}")
        harness.enqueueJson(week)
        model.plan("2026-07-14", "dinner", PlanSlotPick.Choice.Placeholder(PlanEntryKind.EatingOut, "Monk’s"))
        assertContains(harness.takeRequest().body.readUtf8(), """"kind":"eating_out"""")
        harness.takeRequest()

        harness.enqueueError(500, "ServerError")
        harness.enqueueJson(week)
        model.plan("2026-07-14", "dinner", PlanSlotPick.Choice.Recipe("r1"))
        assertEquals("Couldn't save that meal. Try again.", model.message.value)
    }

    // ---- the window moving under the screen ----------------------------------------

    @Test
    fun `the week rolling over reloads once`() = runTest {
        val baseline = loadWeek()
        model.reloadIfStale(model::reloadIfAllowed)
        assertEquals(baseline, harness.requestCount, "nothing moved")

        today = LocalDate.parse("2026-07-19")
        harness.enqueueJson(week)
        model.reloadIfStale(model::reloadIfAllowed)
        assertEquals(baseline + 1, harness.requestCount)
        assertContains(harness.takeRequest().path.orEmpty(), "start=2026-07-19")
        assertEquals("2026-07-19", model.day.value)

        model.reloadIfStale(model::reloadIfAllowed)
        assertEquals(baseline + 1, harness.requestCount)
    }

    @Test
    fun `a rollover that couldn't load is tried again`() = runTest {
        val baseline = loadWeek()
        today = LocalDate.parse("2026-07-19")
        harness.enqueueError(500, "ServerError")
        model.reloadIfStale(model::reloadIfAllowed)
        harness.enqueueJson(week)
        model.reloadIfStale(model::reloadIfAllowed)
        assertEquals(baseline + 2, harness.requestCount)
    }

    @Test
    fun `a household week start that arrives late reloads its week`() = runTest {
        firstDay = null
        val baseline = loadWeek()
        firstDay = HouseholdWeekStart.Monday
        harness.enqueueJson(week)
        model.reloadIfStale(model::reloadIfAllowed)
        assertEquals(baseline + 1, harness.requestCount)
        assertContains(harness.takeRequest().path.orEmpty(), "start=2026-07-13")
        assertEquals(baseline + 1, harness.requestCount)
    }

    @Test
    fun `paging loads its own week, so there is nothing stale to reload`() = runTest {
        loadWeek()
        harness.enqueueJson(week)
        model.step(1)
        val after = harness.requestCount
        model.reloadIfStale(model::reloadIfAllowed)
        assertEquals(after, harness.requestCount)
    }

    // ---- a move in flight --------------------------------------------------------

    /**
     * The screen that started the move can go away between its two writes (the Cookbook half,
     * another tab). Stopping there would leave the dinner planned twice.
     */
    @Test
    fun `leaving the screen mid-move still finishes both writes`() = runTest {
        loadWeek()
        harness.enqueueDelayedJson("{}", millis = 300)
        harness.enqueueJson("{}")
        harness.enqueueJson(SWAPPED)
        val move = launch(start = CoroutineStart.UNDISPATCHED) { model.move("2026-07-13", "dinner", "2026-07-16", "dinner") }
        harness.takeRequest()
        move.cancelAndJoin()
        assertContains(harness.takeRequest().body.readUtf8(), """"date":"2026-07-13"""")
        assertEquals("Curry", planned("2026-07-13"))
    }

    /** Ids belong to slots, so mid-move the id on a card is another night's on the server. */
    @Test
    fun `picks can't be written while a move is in flight`() = runTest {
        loadWeek()
        harness.enqueueDelayedJson("{}", millis = 300)
        harness.enqueueJson("{}")
        harness.enqueueJson(SWAPPED)
        val move = launch(start = CoroutineStart.UNDISPATCHED) { model.move("2026-07-13", "dinner", "2026-07-16", "dinner") }
        harness.takeRequest()
        val during = harness.requestCount
        model.reroll(entryA(), pick)
        assertFalse(model.markCooked("a", JsonObject(emptyMap())))
        assertEquals(during, harness.requestCount)
        move.join()
    }

    /** A fetch that was already out when the move began still describes the week before it. */
    @Test
    fun `a load answered mid-move doesn't undo the move on screen`() = runTest {
        loadWeek()
        harness.enqueueDelayedJson(week, millis = 200)
        val stale = launch(start = CoroutineStart.UNDISPATCHED) { model.load() }
        harness.takeRequest()
        harness.enqueueDelayedJson("{}", millis = 500)
        harness.enqueueJson("{}")
        harness.enqueueJson(SWAPPED)
        val move = launch(start = CoroutineStart.UNDISPATCHED) { model.move("2026-07-13", "dinner", "2026-07-16", "dinner") }
        stale.join()
        assertEquals("Tacos", planned("2026-07-16"))
        move.join()
        assertEquals("Tacos", planned("2026-07-16"))
    }

    private companion object {
        /** The fixture week once its two dinners have traded nights: ids stay with the slot. */
        const val SWAPPED = """{"entries":[
          {"id":"a","date":"2026-07-13","mealType":"dinner","recipeId":"r2","recipe":{"title":"Curry"}},
          {"id":"b","date":"2026-07-16","mealType":"dinner","recipeId":"r1","recipe":{"title":"Tacos"}}]}"""
    }
}

internal fun ApiTestHarness.enqueueDelayedJson(body: String, millis: Long) {
    server.enqueue(
        MockResponse().setHeader("Content-Type", "application/json").setBody(body)
            .setHeadersDelay(millis, TimeUnit.MILLISECONDS),
    )
}
