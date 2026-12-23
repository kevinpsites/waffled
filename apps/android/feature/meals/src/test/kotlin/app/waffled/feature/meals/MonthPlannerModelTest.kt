package app.waffled.feature.meals

import app.waffled.core.food.FoodApi
import app.waffled.core.model.HouseholdWeekStart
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
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The month planner, driven end to end against a fake server.
 *
 * September 2026 begins on a Tuesday, so the Sunday-cut grid starts on 2026-08-30 and the
 * leading two cells belong to August.
 */
class MonthPlannerModelTest {

    private val harness = ApiTestHarness()
    private lateinit var client: HttpClient
    private var firstDay: HouseholdWeekStart? = HouseholdWeekStart.Sunday
    private var today: LocalDate = LocalDate.parse("2026-09-15")
    private lateinit var model: MonthPlannerModel

    @Before
    fun setUp() {
        harness.start()
        client = WaffledHttp.client(harness.tokens, harness.serverAddress)
        model = MonthPlannerModel(
            api = MealsApi(client, harness.tokens),
            food = FoodApi(client, harness.tokens),
            firstDay = { firstDay },
            // Pinned so the fixture month can't rot as the real date moves on.
            today = { today },
        )
    }

    @After
    fun tearDown() {
        client.close()
        harness.stop()
    }

    private val month = """
        {"entries":[
          {"id":"a","date":"2026-09-02","mealType":"dinner","recipeId":"r1",
           "recipe":{"title":"Tacos","emoji":"🌮"}},
          {"id":"b","date":"2026-09-09","mealType":"dinner","recipeId":"r2",
           "recipe":{"title":"Curry","emoji":"🍛"}},
          {"id":"c","date":"2026-09-03","mealType":"lunch","title":"Sandwiches"}
        ]}
    """.trimIndent()

    private suspend fun loadMonth(): Int {
        harness.enqueueJson(month)
        model.load()
        return harness.requestCount
    }

    private fun dinner(date: String) =
        model.entries.value.firstOrNull { it.date == date }?.displayTitle

    /** The grid is a 42-day window off the SUNDAY before the 1st, dinners only. */
    @Test
    fun `the month loads a 42-day window and keeps only dinners`() = runTest {
        loadMonth()

        val req = harness.takeRequest()
        assertContains(req.path.orEmpty(), "start=2026-08-30")
        assertContains(req.path.orEmpty(), "days=42")
        // The lunch is dropped — this view is the web's dinner-only month.
        assertEquals(listOf("2026-09-02", "2026-09-09"), model.entries.value.map { it.date })
    }

    @Test
    fun `the layout covers the month, dropping a last row that is all next month`() = runTest {
        loadMonth()
        val layout = model.layout(model.entries.value)
        // Aug 30 to Oct 3 is five weeks; the 42-day window's sixth is all October.
        assertEquals(5, layout.weeks.size)
        val first = layout.weeks.first()
        assertEquals("2026-08-30", first.first().date)
        assertTrue(first.take(2).none { it.inMonth })
        assertEquals("Wed Sep 2", first[3].label)
        assertEquals("Tacos", first[3].night?.title)
        assertEquals("Tacos", first[3].cell?.title)
        assertTrue(layout.day("2026-09-15")!!.isToday)
        assertEquals("2026-09-15", layout.defaultSelection)
        assertEquals(listOf("SUN", "MON", "TUE", "WED", "THU", "FRI", "SAT"), layout.weekdays)
        assertEquals(listOf("S", "M", "T", "W", "T", "F", "S"), layout.weekdayInitials)
    }

    @Test
    fun `another month opens on its first`() = runTest {
        harness.enqueueJson("""{"entries":[]}""")
        model.step(1)
        assertEquals("2026-10-01", model.layout(emptyList()).defaultSelection)
    }

    /** The app can stay open across midnight; "this month" is the clock's, not the launch's. */
    @Test
    fun `the current month follows the household's clock`() {
        today = LocalDate.parse("2026-10-01")
        assertEquals("October 2026", model.monthYearLabel)
        assertTrue(model.isCurrentMonth)
    }

    /** The button always means this week's shopping, whatever month is on screen. */
    @Test
    fun `the grocery count is this week's`() = runTest {
        harness.enqueueJson("""{"entries":[],"grocery":{"weekStart":"2026-09-13","toBuy":4}}""")
        model.loadGrocery()
        val path = harness.takeRequest().path.orEmpty()
        assertContains(path, "start=2026-09-13")
        assertContains(path, "days=1")
        assertEquals(PlanGroceryLink("2026-09-13", 4, weekOffset = 0), model.grocery.value)
    }

    @Test
    fun `a successful swap writes the moved dinner into the target first`() = runTest {
        loadMonth()
        harness.takeRequest()
        harness.enqueueJson("""{"entry":{"id":"a"}}""")
        harness.enqueueJson("""{"entry":{"id":"b"}}""")
        harness.enqueueError(500, "ServerError") // the settle reload; what's shown stays

        model.move("2026-09-02", "2026-09-09")

        val first = harness.takeRequest().body.readUtf8()
        assertContains(first, """"date":"2026-09-09"""")
        assertContains(first, """"recipeId":"r1"""")
        val second = harness.takeRequest().body.readUtf8()
        assertContains(second, """"date":"2026-09-02"""")
        assertContains(second, """"recipeId":"r2"""")

        assertEquals("Tacos", dinner("2026-09-09"))
        assertEquals("Curry", dinner("2026-09-02"))
        assertNull(model.message.value)
    }

    @Test
    fun `a first-write failure rolls the entries back locally`() = runTest {
        val baseline = loadMonth()
        harness.takeRequest()
        harness.enqueueError(500, "ServerError")

        model.move("2026-09-02", "2026-09-09")

        assertEquals("Tacos", dinner("2026-09-02"))
        assertEquals("Curry", dinner("2026-09-09"))
        assertNotNull(model.message.value)
        // One attempted write and no reload — the server was never touched.
        assertEquals(baseline + 1, harness.requestCount)
    }

    /**
     * The second write failing leaves the dinner in both nights — recoverable — and the
     * compensation restores the target. What must never happen is the dinner vanishing.
     */
    @Test
    fun `a second-write failure compensates instead of losing the dinner`() = runTest {
        loadMonth()
        harness.takeRequest()
        harness.enqueueJson("""{"entry":{"id":"a"}}""")
        harness.enqueueError(500, "ServerError")
        harness.enqueueJson("""{"entry":{"id":"b"}}""")
        harness.enqueueJson(month)

        model.move("2026-09-02", "2026-09-09")

        harness.takeRequest()
        harness.takeRequest()
        val compensation = harness.takeRequest().body.readUtf8()
        assertContains(compensation, """"date":"2026-09-09"""")
        assertContains(compensation, """"recipeId":"r2"""")
        assertNotNull(model.message.value)
    }

    @Test
    fun `a no-op move issues nothing`() = runTest {
        val baseline = loadMonth()
        harness.takeRequest()
        model.move("2026-09-02", "2026-09-02")
        model.move("2026-09-04", "2026-09-05") // empty source
        assertEquals(baseline, harness.requestCount)
    }

    /**
     * Only in-month nights are offered: the grid's leading and trailing cells belong to the
     * neighbouring months, and moving a dinner onto one would put it somewhere the user
     * cannot see it from here.
     */
    @Test
    fun `move targets stay inside the month and name their occupants`() = runTest {
        loadMonth()
        harness.takeRequest()

        val targets = model.moveTargets("2026-09-02")
        assertEquals(29, targets.size) // 30 September days, minus the source
        assertTrue(targets.none { it.date.startsWith("2026-08") || it.date.startsWith("2026-10") })
        assertTrue(targets.none { it.date == "2026-09-02" })
        assertEquals("Curry", targets.first { it.date == "2026-09-09" }.occupantTitle)
        assertTrue(targets.all { it.mealType == "dinner" })
    }

    @Test
    fun `stepping months moves the window and the label`() = runTest {
        loadMonth()
        harness.takeRequest()
        harness.enqueueJson("""{"entries":[]}""")

        model.step(1)

        assertEquals("October 2026", model.monthYearLabel)
        assertEquals("October", model.monthLabel)
        assertTrue(!model.isCurrentMonth)
        // October 2026 begins on a Thursday, so the grid opens on Sunday 2026-09-27.
        assertContains(harness.takeRequest().path.orEmpty(), "start=2026-09-27")

        harness.enqueueJson(month)
        model.jumpToThisMonth()
        assertTrue(model.isCurrentMonth)
    }

    @Test
    fun `a failed reload keeps the month that is already shown`() = runTest {
        loadMonth()
        harness.takeRequest()
        harness.enqueueError(500, "ServerError")

        model.load()

        assertEquals("Tacos", dinner("2026-09-02"))
    }

    @Test
    fun `a monday household's month grid and headings start on monday`() = runTest {
        firstDay = HouseholdWeekStart.Monday
        loadMonth()
        assertContains(harness.takeRequest().path.orEmpty(), "start=2026-08-31")
        val layout = model.layout(model.entries.value)
        assertEquals("2026-08-31", layout.weeks.first().first().date)
        assertEquals("MON", layout.weekdays.first())
    }
}
