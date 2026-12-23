package app.waffled.feature.recipes

import app.waffled.core.food.FoodApi
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.async
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.test.runTest
import okhttp3.mockwebserver.Dispatcher
import okhttp3.mockwebserver.MockResponse
import okhttp3.mockwebserver.RecordedRequest

class CookbookModelTest {
    private val harness = ApiTestHarness()
    private val bus = RefreshBus()
    private lateinit var api: FoodApi
    private lateinit var model: CookbookModel

    @BeforeTest
    fun setUp() {
        harness.start()
        api = FoodApi(WaffledHttp.client(harness.tokens, harness.serverAddress), harness.tokens)
        model = CookbookModel(api, bus)
    }

    @AfterTest
    fun tearDown() = harness.stop()

    private fun sent() = harness.takeRequest().let { "${it.method} ${it.path} ${it.body.readUtf8()}".trim() }

    private fun home(rowCount: Int = 6, title: String = "To try") = """
        {"today":"2026-12-02","hero":{"kind":"suggestion","recipe":$RECIPE_CARD_JSON},
         "week":[{"id":"e1","date":"2026-12-01","mealType":"dinner","title":"Tacos","kind":"recipe","recipeId":"r1"}],
         "rows":[{"key":"to_try","kind":"shelf","title":"$title","count":$rowCount,"items":[$RECIPE_CARD_JSON]}],
         "rowOptions":[{"key":"to_try","title":"To try","kind":"shelf","hidden":false},
                       {"key":"never_cooked","title":"Never cooked","kind":"shelf","hidden":true}],
         "filterOptions":{"courses":["main"],"cuisines":["thai"],"tags":[]}}"""

    @Test
    fun aLoadDerivesTheHeroCountsAndFacetsOnce() = runTest {
        harness.enqueueJson(home())
        model.load()
        val s = model.state.value
        assertEquals("GET /api/cookbook/home", sent())
        assertEquals(listOf("e1", "suggestion"), s.heroes.map { it.id })
        assertEquals(1, s.heroStart)
        assertEquals(mapOf("to_try" to 6), s.counts)
        assertEquals(listOf("thai"), s.facets.cuisines)
        assertEquals(listOf("Never cooked"), s.hiddenRowTitles)
        assertFalse(s.loading || s.error)
    }

    /** A filtered count would mislead the browse menu. */
    @Test
    fun aFilteredLoadKeepsTheUnfilteredCounts() = runTest {
        harness.enqueueJson(home(6))
        model.load()
        model.setFilters(CookbookFilters(course = "side"))
        harness.enqueueJson(home(1))
        model.load()
        assertEquals(6, model.state.value.counts["to_try"])
        sent()
        assertEquals("GET /api/cookbook/home?course=side", sent())
    }

    /** A filter tapped while a load is in flight has its own load coming. */
    @Test
    fun aResponseForOldFiltersIsDropped() = runBlocking {
        harness.server.dispatcher = object : Dispatcher() {
            override fun dispatch(request: RecordedRequest): MockResponse {
                model.setFilters(CookbookFilters(course = "side"))
                return MockResponse().setHeader("Content-Type", "application/json").setBody(home())
            }
        }
        model.load()
        assertNull(model.state.value.home)
        assertTrue(model.state.value.loading)
    }

    @Test
    fun onlyAFirstLoadThatFailsIsAnError() = runTest {
        harness.enqueueError(500)
        model.load()
        assertTrue(model.state.value.error)
        assertFalse(model.state.value.loading)
        harness.enqueueJson(home())
        model.load()
        harness.enqueueError(500)
        model.load()
        assertFalse(model.state.value.error)
        assertEquals("To try", model.state.value.rows.single().title)
    }

    @Test
    fun theLibraryCountWaitsForTheLibrary() {
        model.libraryLoaded(RecipesModel.State())
        assertNull(model.state.value.counts["recipes"])
        model.libraryLoaded(RecipesModel.State(recipes = listOf(libRecipe("r1", "Tacos")), loading = false))
        assertEquals(1, model.state.value.counts["recipes"])
    }

    @Test
    fun rerollReloadsAndTellsTheRestOfTheApp() = runTest {
        harness.enqueueJson("""{"entry":{"id":"e1","date":"2026-12-02","mealType":"dinner"}}""")
        harness.enqueueJson(home())
        assertTrue(model.reroll("e1"))
        assertEquals("POST /api/meals/entries/e1/reroll {}", sent())
        assertEquals("GET /api/cookbook/home", sent())
        assertEquals(1, bus.revisionOf(RefreshDomain.Meals))

        harness.enqueueError(500)
        assertFalse(model.reroll("e1"))
        assertEquals(1, bus.revisionOf(RefreshDomain.Meals))
    }

    @Test
    fun savingRowsSendsThemAllAndThrowsWhenItFails() = runTest {
        val editor = CookbookRowEditor(listOf(rowOption("meals", "Your meals", "meals"), rowOption("to_try", "To try", hidden = true)))
        harness.enqueueJson("{}")
        harness.enqueueJson(home())
        model.saveRows(editor)
        assertEquals("""PUT /api/cookbook/rows {"rows":[{"key":"meals","hidden":false},{"key":"to_try","hidden":true}]}""", sent())
        harness.enqueueError(500)
        assertFailsWith<Exception> { model.saveRows(editor) }
    }

    @Test
    fun aNewCollectionComesBackToOpen() = runTest {
        harness.enqueueJson("""{"collection":{"id":"c1","name":"Rice"}}""")
        harness.enqueueJson(home())
        assertEquals("c1", model.createCollection("Rice").id)
        assertEquals("""POST /api/collections {"name":"Rice"}""", sent())
    }

    @Test
    fun aCardIsAddedToACollection() = runTest {
        harness.enqueueJson("{}")
        harness.enqueueJson(home())
        model.add(mealId = "m1", collectionId = "c1")
        assertEquals("""POST /api/collections/c1/items {"recipeIds":[],"mealIds":["m1"]}""", sent())
    }

    // ---- browse -------------------------------------------------------------------------

    private fun browse(title: String, items: String = RECIPE_CARD_JSON) =
        """{"set":"recipes","label":"Browse","title":"$title","rule":null,"count":1,"items":[$items]}"""

    @Test
    fun browseStartsFromTheHomesFiltersAndTheRecipesLock() = runTest {
        model.setFilters(CookbookFilters(tag = "rice"))
        val b = CookbookBrowseModel(api, model, CookbookSet.All, query = "miso", recipesOnly = true)
        harness.enqueueJson(browse("All recipes"))
        b.load()
        assertEquals("GET /api/cookbook/browse?set=recipes&q=miso&tag=rice", sent())
        assertEquals("All recipes", b.state.value.title)
        assertEquals("1 recipe", b.state.value.countLine)
        assertEquals(1, b.state.value.items.size)
    }

    @Test
    fun switchingSetsStartsOverAndHidesTheOldCards() = runTest {
        val b = CookbookBrowseModel(api, model, CookbookSet.Recipes)
        harness.enqueueJson(browse("All recipes"))
        b.setSort(CookbookSort.Cooked)
        b.load()
        b.switchTo(CookbookSet.Shelf("to_try"))
        val s = b.state.value
        assertTrue(s.items.isEmpty() && s.loading)
        assertNull(s.request.sort)
        assertEquals("", s.request.query)
        assertEquals("Smart shelf", s.eyebrow)
        assertEquals("Cookbook", s.title)
    }

    @Test
    fun aGridComingBackFromADetailHasItsCardsAtOnce() = runTest {
        val first = CookbookBrowseModel(api, model, CookbookSet.Recipes)
        harness.enqueueJson(browse("All recipes"))
        first.load()
        assertEquals(1, CookbookBrowseModel(api, model, CookbookSet.Recipes).state.value.items.size)
        assertTrue(CookbookBrowseModel(api, model, CookbookSet.Meals).state.value.items.isEmpty())
    }

    @Test
    fun aFailedBrowseSaysSo() = runTest {
        val b = CookbookBrowseModel(api, model, CookbookSet.Recipes)
        harness.enqueueError(500)
        b.load()
        assertTrue(b.state.value.failed)
        assertFalse(b.state.value.loading)
    }

    @Test
    fun aBrowseRequestSurvivesBeingSaved() {
        val r = CookbookBrowseRequest(CookbookSet.Collection("c1"), "miso", CookbookSort.Quick, CookbookFilters(course = "side"))
        assertEquals(r, CookbookBrowseRequest.restore(r.saved()))
        val bare = CookbookBrowseRequest(CookbookSet.All)
        assertEquals(bare, CookbookBrowseRequest.restore(bare.saved()))
    }

    // ---- the bus -----------------------------------------------------------------------

    /** Its own writes already reloaded the home; someone else's have not. */
    @Test
    fun onlyOtherWritesAskForAReload() = runTest {
        var asked = 0
        val job = backgroundScope.async { model.changes.collect { asked++ } }
        testScheduler.runCurrent()
        assertEquals(0, asked)
        bus.bump(RefreshDomain.Meals)
        testScheduler.runCurrent()
        assertEquals(1, asked)
        bus.bump(RefreshDomain.Lists)
        testScheduler.runCurrent()
        assertEquals(1, asked)
        harness.enqueueJson("{}")
        harness.enqueueJson(home())
        model.add(recipeId = "r1", collectionId = "c1")
        testScheduler.runCurrent()
        assertEquals(1, asked)
        assertEquals(2, bus.revisionOf(RefreshDomain.Meals))
        job.cancel()
    }
}
