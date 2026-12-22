package app.waffled.feature.recipes

import app.waffled.core.food.FoodApi
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.test.runTest

class ToTryModelTest {
    private val harness = ApiTestHarness()
    private val bus = RefreshBus()
    private lateinit var model: ToTryModel
    private lateinit var library: RecipesModel

    @BeforeTest
    fun setUp() {
        harness.start()
        val client = WaffledHttp.client(harness.tokens, harness.serverAddress)
        val recipes = RecipesApi(client, harness.tokens)
        library = RecipesModel(recipes, harness.baseUrl())
        model = ToTryModel(
            FoodApi(client, harness.tokens), recipes, bus, library,
            zone = ZoneId.of("UTC"), today = { LocalDate.of(2026, 12, 2) },
        )
    }

    @AfterTest
    fun tearDown() = harness.stop()

    private fun sent() = harness.takeRequest().let { "${it.method} ${it.path} ${it.body.readUtf8()}".trim() }

    private suspend fun loaded() {
        harness.enqueueJson(
            """{"set":"shelf:to_try","title":"To try","count":3,"items":[$RECIPE_CARD_JSON,$MEAL_CARD_JSON,
               {"type":"recipe","id":"r2","title":"Birria","totalMinutes":90,"badge":"planned","plannedOn":"2026-12-04"}]}""",
        )
        model.load()
        assertEquals("GET /api/cookbook/browse?set=shelf%3Ato_try", sent())
    }

    @Test
    fun rowsCarryTheirLines() = runTest {
        loaded()
        val s = model.state.value
        assertEquals("Cooked Nov 20 · Taste 4", s.decide.single().line)
        assertEquals("1 hr 30 · Not cooked yet", s.notCooked.single().line)
        assertEquals("Planned Fri", s.notCooked.single().planned)
    }

    @Test
    fun keepClearsTheFlagAndDropsTheRow() = runTest {
        loaded()
        harness.enqueueJson("""{"recipe":{"id":"r1","title":"Miso","toTry":false}}""")
        model.keep("r1")
        assertEquals("""PATCH /api/recipes/r1 {"toTry":false}""", sent())
        assertTrue(model.state.value.decide.isEmpty())
        assertEquals(1, bus.revisionOf(RefreshDomain.Meals))
        assertNull(model.state.value.busy)
    }

    @Test
    fun aFailedKeepLeavesTheRowAndSaysSo() = runTest {
        loaded()
        harness.enqueueError(500)
        model.keep("r1")
        assertEquals("Couldn't keep that. Try again.", model.state.value.message)
        assertEquals(1, model.state.value.decide.size)
        assertEquals(0, bus.revisionOf(RefreshDomain.Meals))
    }

    @Test
    fun discardDeletesTheRecipe() = runTest {
        loaded()
        harness.enqueueNoContent()
        model.discard("r1")
        assertEquals("DELETE /api/recipes/r1", sent())
        assertTrue(model.state.value.decide.isEmpty())
    }

    /** The Cookbook behind the page counts and opens recipes from the library. */
    @Test
    fun theLibraryKeepsUp() = runTest {
        // The library asks for recipes and meals at once, in either order.
        repeat(2) {
            harness.enqueueJson("""{"recipes":[{"id":"r1","title":"Miso","toTry":true},{"id":"r2","title":"Birria"}],"meals":[]}""")
        }
        library.load()
        harness.enqueueJson("""{"recipe":{"id":"r1","title":"Miso","toTry":false}}""")
        model.keep("r1")
        assertEquals(false, library.recipes.first { it.id == "r1" }.toTry)
        harness.enqueueNoContent()
        model.discard("r1")
        assertEquals(listOf("r2"), library.recipes.map { it.id })
    }

    @Test
    fun editFetchesTheRecipeFirst() = runTest {
        loaded()
        harness.enqueueJson("""{"recipe":{"id":"r1","title":"Miso"},"ingredients":[],"steps":[]}""")
        assertNotNull(model.detail("r1"))
        harness.enqueueError(500)
        assertNull(model.detail("r1"))
        assertEquals("Couldn't open that recipe. Try again.", model.state.value.message)
    }

    @Test
    fun aFailedReloadKeepsTheRows() = runTest {
        loaded()
        harness.enqueueError(500)
        model.load()
        assertTrue(model.state.value.failed)
        assertEquals(1, model.state.value.decide.size)
    }
}
