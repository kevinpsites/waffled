package app.waffled.feature.recipes

import app.waffled.core.network.RefreshBus
import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import org.junit.After
import org.junit.Before
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The page or a sheet closes while a request is out, which cancels whoever asked for it. */
class RecipeDetailLeavingTest {

    private val harness = ApiTestHarness()
    private lateinit var api: RecipesApi
    private lateinit var library: RecipesModel
    private lateinit var model: RecipeDetailModel

    @Before
    fun setUp() {
        harness.start()
        api = RecipesApi(WaffledHttp.client(harness.tokens, harness.serverAddress), harness.tokens)
        library = RecipesModel(api, harness.baseUrl())
        model = RecipeDetailModel(api, RecipeSummary(id = "r1", title = "Tacos", toTry = true), harness.baseUrl(), RefreshBus(), library)
    }

    @After
    fun tearDown() = harness.stop()

    /** True when [work] went on to tell its caller, which has gone. */
    private fun leaveDuring(work: suspend () -> Unit, vararg answers: String): Boolean = runBlocking {
        var told = false
        val job = launch(Dispatchers.Default) { work(); told = true }
        harness.takeRequest()
        job.cancel()
        answers.forEach { if (it.isEmpty()) harness.enqueueNoContent() else harness.enqueueJson(it) }
        job.join()
        told
    }

    private fun recipe(extra: String) = """{"recipe":{"id":"r1","title":"Tacos",$extra}}"""

    @Test
    fun aLoadThatWasLeftIsNotAFailure() {
        leaveDuring({ model.load() }, """{"recipe":{"id":"r1","title":"Tacos"},"ingredients":[],"steps":[]}""")
        assertFalse(model.state.value.error)
    }

    @Test
    fun everyWriteLandsAfterThePageIsLeft() {
        leaveDuring({ model.toggleFavorite() }, recipe(""""isFavorite":true,"cookedCount":5"""))
        assertEquals(5, model.recipe.cookedCount)
        leaveDuring({ model.keep() }, recipe(""""toTry":false"""))
        assertEquals(false, model.recipe.toTry)
        leaveDuring({ model.saveNotes("nice") }, recipe(""""userNotes":"nice""""))
        assertEquals("nice", model.recipe.userNotes)
        leaveDuring({ model.saveStepNote(1, "low") }, recipe(""""overrides":{"stepNotes":{"1":"low"}}"""))
        assertEquals("low", model.noteFor(1))
        leaveDuring({ model.saveSub("milk", "oat") }, recipe(""""overrides":{"subs":{"milk":"oat"}}"""))
        assertEquals("oat", model.recipe.overrides?.subs?.get("milk"))
        leaveDuring({ model.addToGrocery(listOf("i1")) }, """{"added":1}""")
        assertEquals("Added 1 to your grocery list.", model.state.value.message)
        assertFalse(model.state.value.busy)
        leaveDuring({ model.schedule("2026-07-22", "dinner") }, "{}")
        assertEquals("Scheduled for Wednesday dinner.", model.state.value.message)
    }

    /** Its next step is to close a sheet or the page, and by now that may be a different one. */
    @Test
    fun aCallerThatHasGoneIsNotTold() {
        assertFalse(leaveDuring({ model.saveNotes("nice") }, recipe(""""userNotes":"nice"""")))
        assertFalse(leaveDuring({ model.delete() }, ""))
    }

    private fun showOneCook() = runBlocking {
        harness.enqueueJson("""{"cooks":[{"id":"k1","cookedOn":"2025-11-18"}]}""")
        model.loadCooks()
        harness.takeRequest()
    }

    @Test
    fun deletingACookFinishesItsReloadAfterTheSheetCloses() {
        showOneCook()
        leaveDuring({ model.deleteCook("k1") }, "", """{"recipe":{"id":"r1","title":"Tacos","cookedCount":7},"ingredients":[],"steps":[]}""")
        assertEquals(emptyList(), model.state.value.cooks)
        assertEquals(7, model.recipe.cookedCount)
        assertFalse(model.state.value.error)
    }

    /** The row holds its own sheet open, so it goes only once the reload is in. */
    @Test
    fun theDeletedCookLeavesTheLogLast() {
        showOneCook()
        val job = Thread { runBlocking { model.deleteCook("k1") } }.apply { start() }
        harness.takeRequest()
        harness.enqueueNoContent()
        harness.takeRequest()
        assertEquals(1, model.state.value.cooks?.size)
        harness.enqueueJson("""{"recipe":{"id":"r1","title":"Tacos","cookedCount":7},"ingredients":[],"steps":[]}""")
        job.join()
        assertEquals(emptyList(), model.state.value.cooks)
    }

    /** The recipe on hand still counts the deleted cook, so the library must not be given it. */
    @Test
    fun aFailedReloadLeavesTheLibraryAlone() = runBlocking {
        // Asked for at once, so either may be answered first.
        repeat(2) { harness.enqueueJson("""{"recipes":[{"id":"r1","title":"Tacos","cookedCount":3}],"meals":[]}""") }
        library.load()
        val before = library.recipes
        harness.enqueueNoContent()
        repeat(3) { harness.enqueueError(500, "boom") }
        assertTrue(model.deleteCook("k1"))
        assertEquals(before, library.recipes)
    }
}
