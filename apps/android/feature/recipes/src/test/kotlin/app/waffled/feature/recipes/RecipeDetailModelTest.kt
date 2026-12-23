package app.waffled.feature.recipes

import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * What the recipe detail derives and writes — the testable half of iOS
 * `RecipeDetailView`.
 *
 * The cases worth pinning: the chip ordering (the first three are what a reader sees
 * before "+N more"), the servings ratio (which must scale the grocery sheet too, or the
 * page and the sheet disagree about the same ingredient), and the optimistic favourite
 * that has to roll back.
 */
class RecipeDetailModelTest {

    private val harness = ApiTestHarness()
    private lateinit var api: RecipesApi

    @Before
    fun setUp() {
        harness.start()
        api = RecipesApi(WaffledHttp.client(harness.tokens, harness.serverAddress), harness.tokens)
    }

    @After
    fun tearDown() = harness.stop()

    private fun model(recipe: RecipeSummary) =
        RecipeDetailModel(api, recipe, baseUrl = harness.baseUrl())

    private val tacos = RecipeSummary(
        id = "r1",
        title = "Tacos",
        servings = 4,
        cuisine = "mexican",
        protein = "beef",
        effort = "easy",
        collection = "Weeknights",
        mealType = "main-dinner",
        vegetables = listOf("onion"),
        dietary = listOf("gluten-free"),
        tags = listOf("quick", "kid-friendly"),
    )

    // ---- derived ---------------------------------------------------------------

    /** The first four are what a reader sees before "+N more". The legacy meal type and folder are absent. */
    @Test
    fun ordersTheChipsMostMeaningfulFirst() {
        val chips = model(tacos.copy(course = "main")).chips.map { it.text }
        assertEquals(listOf("Main", "🆕 New", "mexican", "⏱️ easy", "🥬 onion", "🥩 beef", "gluten-free"), chips)
    }

    /** A cooked recipe loses the "New" chip; nothing else moves. */
    @Test
    fun aCookedRecipeIsNotNew() {
        val chips = model(tacos.copy(cookedCount = 3)).chips.map { it.text }
        assertEquals("mexican", chips.first())
    }

    /** Dietary flags are their own colour; free tags are the quiet line underneath. */
    @Test
    fun separatesDietaryChipsFromFreeHashtags() {
        val m = model(tacos)
        assertTrue(m.chips.any { it.text == "gluten-free" && it.style == TagStyle.Dietary })
        assertEquals(listOf("quick", "kid-friendly"), m.hashtags)
        assertFalse(m.chips.any { it.text == "quick" })
    }

    /**
     * The scaler covers the whole page AND the grocery sheet. Formatting the raw amount
     * in one of them showed two different numbers for the same ingredient — "2 cups
     * flour" on the page, "1 cup flour" in the sheet.
     */
    @Test
    fun scalesEveryAmountByTheServingsRatio() {
        val m = model(tacos)
        val flour = RecipeIngredientDTO(id = "i1", name = "flour", amount = 1.0, unit = "cup")
        assertEquals("1 cup", m.amountText(flour))
        m.setServings(8)
        assertEquals(2.0, m.ratio)
        assertEquals("2 cups", m.amountText(flour))
        assertEquals("475 ml", m.amountText(flour, MeasureSystem.Metric))
        m.setServings(6)
        assertEquals("1½ cups", m.amountText(flour))
    }

    /** A recipe with no servings of its own is assumed to serve four. */
    @Test
    fun assumesFourServingsWhenTheRecipeDoesNotSay() {
        val m = model(tacos.copy(servings = null))
        assertEquals(4, m.baseServings)
        assertEquals(1.0, m.ratio)
    }

    /** Servings never go below one — a zero ratio would blank every amount. */
    @Test
    fun refusesToScaleBelowOneServing() {
        val m = model(tacos)
        m.setServings(0)
        assertEquals(1, m.currentServings)
    }

    @Test
    fun readsTheNameWithItsPrepNote() {
        val m = model(tacos)
        assertEquals(
            "onion, finely diced",
            m.nameText(RecipeIngredientDTO(id = "i1", name = "onion", prepNote = "finely diced")),
        )
        assertEquals("onion", m.nameText(RecipeIngredientDTO(id = "i1", name = "onion")))
    }

    /** A user's step-note override outranks the source's own. */
    @Test
    fun theUsersStepNoteOutranksTheSources() = runTest {
        val m = model(tacos.copy(overrides = RecipeOverrides(stepNotes = mapOf("1" to "mine"))))
        harness.enqueueJson(
            """{"recipe":{"id":"r1","title":"Tacos","overrides":{"stepNotes":{"1":"mine"}}},
                "ingredients":[],
                "steps":[{"stepNumber":1,"instruction":"Brown","note":"theirs"},
                         {"stepNumber":2,"instruction":"Fold","note":"theirs too"}]}""",
        )
        m.load()
        assertEquals("mine", m.noteFor(1))
        assertEquals("theirs too", m.noteFor(2))
        assertNull(m.noteFor(9))
    }

    /** A substitution is keyed on the lowercased name, and a cleared one shows nothing. */
    @Test
    fun readsTheSubstitutionInForce() {
        val m = model(tacos.copy(overrides = RecipeOverrides(subs = mapOf("milk" to "oat milk"))))
        assertEquals("oat milk", m.subFor(RecipeIngredientDTO(id = "i1", name = " Milk ")))
        assertNull(m.subFor(RecipeIngredientDTO(id = "i2", name = "flour")))

        val cleared = model(tacos.copy(overrides = RecipeOverrides(subs = mapOf("milk" to ""))))
        assertNull(cleared.subFor(RecipeIngredientDTO(id = "i1", name = "milk")))
    }

    // ---- loading ---------------------------------------------------------------

    @Test
    fun loadsTheDetailAndItsPantryCounts() = runTest {
        val m = model(tacos)
        harness.enqueueJson(
            """{"recipe":{"id":"r1","title":"Tacos","servings":4},
                "ingredients":[{"id":"i1","name":"beef","isStaple":false}],
                "steps":[{"stepNumber":1,"instruction":"Brown"}],
                "onHand":{"have":1,"total":3},"toBuy":2,"toBuyNames":["beef","lime"]}""",
        )
        m.load()
        val s = m.state.value
        assertFalse(s.loading)
        assertFalse(s.error)
        assertEquals(1, s.ingredients.size)
        assertEquals(1, s.onHand?.have)
        assertEquals("1 of 3", m.banner().lead)
        assertEquals(" on hand — need beef, lime", m.banner().tail)
    }

    /**
     * A failed load must not blank the header the caller already handed us — the summary
     * that opened this screen is still true.
     */
    @Test
    fun aFailedLoadKeepsTheSummaryItOpenedWith() = runTest {
        val m = model(tacos)
        harness.enqueueError(503, "Unavailable")
        m.load()
        assertTrue(m.state.value.error)
        assertEquals("Tacos", m.recipe.title)
    }

    /** Editing needs the real rows: an editor seeded without them would save the recipe empty. */
    @Test
    fun aRecipeIsEditableOnlyOnceItHasLoaded() = runTest {
        val m = model(tacos)
        assertNull(m.state.value.editable)
        harness.enqueueError(400, "BadRequest")
        m.load()
        assertNull(m.state.value.editable)
        // A recipe can really have no rows.
        harness.enqueueJson("""{"recipe":{"id":"r1","title":"Tacos"},"ingredients":[],"steps":[]}""")
        m.load()
        assertEquals("r1", m.state.value.editable?.recipe?.id)
        harness.enqueueError(400, "BadRequest")
        m.load()
        assertEquals("r1", m.state.value.editable?.recipe?.id)
    }

    /** A page behind another is rebuilt on Back, with a new model. */
    @Test
    fun servingsAndTicksCarryOverToARebuiltPage() {
        val m = model(tacos)
        m.setServings(6)
        m.toggleChecked("i1")
        m.toggleChecked("i2")
        val back = model(tacos)
        back.restoreProgress(m.progress())
        assertEquals(6, back.currentServings)
        assertEquals(setOf("i1", "i2"), back.state.value.checked)

        val untouched = model(tacos)
        untouched.restoreProgress(model(tacos).progress())
        assertNull(untouched.state.value.servings)
        assertTrue(untouched.state.value.checked.isEmpty())
    }

    @Test
    fun anUntouchedNotesDraftFollowsTheRecipe() {
        val opened = NotesDraft.of("old")
        assertEquals(NotesDraft.of("new"), opened.synced("new"))
        assertEquals(NotesDraft.of(""), opened.synced(null))
        assertEquals(NotesDraft.of("loaded"), NotesDraft.of(null).synced("loaded"))
    }

    @Test
    fun aTypedNotesDraftIsKeptUntilItIsSaved() {
        val typed = NotesDraft.of("old").copy(text = "mine")
        assertEquals(typed, typed.synced("new"))
        val saved = typed.synced("mine")
        assertEquals("later", saved.synced("later").text)
        val cleared = NotesDraft.of("old").copy(text = "")
        assertEquals("", cleared.synced("new").text)
    }

    /** Recording a view can never surface as an error on the recipe being read. */
    @Test
    fun recordingAViewSwallowsFailure() = runTest {
        harness.enqueueError(500, "boom")
        model(tacos).recordView()
    }

    // ---- writes ----------------------------------------------------------------

    @Test
    fun favouritingPaintsImmediatelyAndKeepsTheServersAnswer() = runTest {
        val m = model(tacos)
        harness.enqueueJson("""{"recipe":{"id":"r1","title":"Tacos","isFavorite":true,"cookedCount":2}}""")
        m.toggleFavorite()
        assertTrue(m.recipe.isFavorite)
        assertEquals(2, m.recipe.cookedCount)
    }

    /** A refused PATCH rolls the optimistic paint back rather than lying on screen. */
    @Test
    fun aRefusedFavouriteRollsBack() = runTest {
        val m = model(tacos)
        harness.enqueueError(500, "boom")
        harness.enqueueError(500, "boom")
        m.toggleFavorite()
        assertFalse(m.recipe.isFavorite)
    }

    // ---- the cook log ----

    private val today = LocalDate.now()
    private fun ymdBody(day: LocalDate) = CookDraft(day, note = "Good.").createBody(today)
    private val logged = """{"recipe":{"id":"r1","title":"Tacos","cookedCount":1,"ratings":{"taste":4}},
        "cook":{"id":"k1","cookedOn":"$today"}}"""
    private val oneCook = """{"cooks":[{"id":"k1","cookedOn":"2025-11-18","note":"Good.","taste":4}]}"""
    private val detail = """{"recipe":{"id":"r1","title":"Tacos","cookedCount":7,"collectionIds":[]},"ingredients":[],"steps":[]}"""

    private fun sent() = harness.takeRequest().let { "${it.method} ${it.path} ${it.body.readUtf8()}".trim() }

    @Test
    fun aLoggedCookShowsAtOnceAndHoldsThePantryUntilTheSheetCloses() = runTest {
        val m = model(tacos)
        harness.enqueueJson(logged)
        harness.enqueueJson(oneCook)
        harness.enqueueJson("""{"matches":[{"id":"p1","name":"Beef","suggested":"used_up"}]}""")
        assertTrue(m.logCook(ymdBody(today)))

        assertEquals("""POST /api/recipes/r1/cooked {"note":"Good."}""", sent())
        assertEquals("GET /api/recipes/r1/cooks", sent())
        assertEquals("GET /api/pantry/for-recipe/r1", sent())
        assertEquals(1, m.recipe.cookedCount)
        assertEquals("Logged — nice work.", m.state.value.message)
        assertEquals(CookLogRow("k1", "Nov 18, 2025 · Good.", "Taste 4"), m.state.value.cooks?.single()?.row)

        assertTrue(m.pantryReconcile.value.isEmpty())
        m.cookSheetClosed()
        assertEquals(1, m.pantryReconcile.value.size)
        m.clearPantryReconcile()
        m.cookSheetClosed()
        assertTrue(m.pantryReconcile.value.isEmpty())
    }

    @Test
    fun aBackdatedCookLeavesThePantryAlone() = runTest {
        val m = model(tacos)
        harness.enqueueJson(logged)
        harness.enqueueJson(oneCook)
        assertTrue(m.logCook(ymdBody(today.minusDays(3))))
        m.cookSheetClosed()
        assertEquals(2, harness.requestCount)
        assertTrue(m.pantryReconcile.value.isEmpty())
    }

    @Test
    fun aCookThatDidNotSaveSaysSoAndLogsNothing() = runTest {
        val m = model(tacos)
        harness.enqueueError(400, "BadRequest")
        assertFalse(m.logCook(ymdBody(today)))
        assertNull(m.state.value.message)
        assertEquals(0, m.recipe.cookedCount)
    }

    /** An edit can move the shown rating and last-cooked date, so the recipe is read again. */
    @Test
    fun editingACookRefreshesTheLogAndTheRecipe() = runTest {
        val m = model(tacos)
        harness.enqueueJson("""{"cook":{"id":"k1","cookedOn":"2025-11-18"}}""")
        harness.enqueueJson(oneCook)
        harness.enqueueJson(detail)
        assertTrue(m.editCook("k1", CookDraft(LocalDate.of(2025, 11, 18)).editBody()))
        assertEquals(
            """PATCH /api/recipes/r1/cooks/k1 {"date":"2025-11-18","note":null,"taste":null,"filling":null,"cost":null}""",
            sent(),
        )
        assertEquals("Taste 4", m.state.value.cooks?.single()?.row?.ratings)
        assertEquals(7, m.recipe.cookedCount)
    }

    @Test
    fun deletingACookTakesItOffTheLog() = runTest {
        val m = model(tacos)
        harness.enqueueJson(oneCook)
        harness.enqueueJson("""{"pairings":[],"suggestions":[]}""")
        m.loadCooks()
        m.loadPairings()
        harness.enqueueNoContent()
        harness.enqueueJson(detail)
        assertTrue(m.deleteCook("k1"))
        assertEquals(emptyList(), m.state.value.cooks)
        assertEquals(7, m.recipe.cookedCount)
    }

    /** A server without the cook log or pairings hides those sections rather than erroring. */
    @Test
    fun missingExtrasStayNull() = runTest {
        val m = model(tacos)
        harness.enqueueError(404, "NotFound")
        harness.enqueueError(404, "NotFound")
        m.loadCooks()
        m.loadPairings()
        assertNull(m.state.value.cooks)
        assertNull(m.state.value.pairings)
        assertFalse(m.state.value.error)
    }

    @Test
    fun keepingATryOutTakesItOffTheShelf() = runTest {
        val m = model(tacos.copy(toTry = true, collectionIds = listOf("c1")))
        harness.enqueueJson("""{"recipe":{"id":"r1","title":"Tacos","toTry":false}}""")
        m.keep()
        assertEquals("""PATCH /api/recipes/r1 {"toTry":false}""", sent())
        assertEquals(false, m.recipe.toTry)
        assertEquals(listOf("c1"), m.recipe.collectionIds)
    }

    @Test
    fun addingToTheGroceryListReportsWhatLanded() = runTest {
        val m = model(tacos)
        harness.enqueueJson("""{"added":3}""")
        m.addToGrocery(listOf("i1", "i2", "i3"))
        assertEquals("Added 3 to your grocery list.", m.state.value.message)
        assertFalse(m.state.value.busy)
    }

    /** Nothing new to add is a real outcome, not a failure — say which it was. */
    @Test
    fun addingNothingNewSaysSoRatherThanClaimingSuccess() = runTest {
        val m = model(tacos)
        harness.enqueueJson("""{"added":0}""")
        m.addToGrocery(listOf("i1"))
        assertEquals("Everything’s already on the list or on hand.", m.state.value.message)
    }

    @Test
    fun anUnreachableGroceryListSaysSo() = runTest {
        val m = model(tacos)
        harness.enqueueError(503, "Unavailable")
        m.addToGrocery(listOf("i1"))
        assertEquals("Couldn’t reach the grocery list — try again.", m.state.value.message)
    }

    /** An empty pick is a no-op — never a request that adds the whole recipe. */
    @Test
    fun addingAnEmptyPickWritesNothing() = runTest {
        val m = model(tacos)
        m.addToGrocery(emptyList())
        assertEquals(0, harness.requestCount)
    }

    @Test
    fun deletingReportsWhetherTheScreenShouldPop() = runTest {
        val m = model(tacos)
        harness.enqueueNoContent()
        assertTrue(m.delete())

        harness.enqueueError(409, "Conflict")
        assertFalse(m.delete())
        assertEquals("Couldn’t delete the recipe. Try again.", m.state.value.message)
    }

    @Test
    fun checkingOffAnIngredientIsLocalAndReversible() {
        val m = model(tacos)
        m.toggleChecked("i1")
        assertEquals(setOf("i1"), m.state.value.checked)
        m.toggleChecked("i1")
        assertTrue(m.state.value.checked.isEmpty())
        assertEquals(0, harness.requestCount)
    }

    /** The step-note editor writes the whole overrides blob, minus its empty keys. */
    @Test
    fun savingAStepNoteReplacesTheWholeOverrideBlob() = runTest {
        val m = model(tacos)
        harness.enqueueJson("""{"recipe":{"id":"r1","title":"Tacos"}}""")
        m.saveStepNote(2, "low heat")
        val body = harness.takeRequest().body.readUtf8()
        assertTrue(body.contains("\"stepNotes\":{\"2\":\"low heat\"}"), body)
        assertFalse(body.contains("subs"), body)
    }

    // ---- failed saves ----------------------------------------------------------

    @Test
    fun clearingTheOnlySubstitutionStillSendsTheOverrides() = runTest {
        harness.enqueueJson("""{"recipe":{"id":"r1","title":"Tacos"}}""")
        model(tacos.copy(overrides = RecipeOverrides(subs = mapOf("milk" to "oat")))).saveSub("milk", "")
        assertEquals("""{"overrides":{}}""", harness.takeRequest().body.readUtf8())
    }

    @Test
    fun aFailedOverrideSaveSaysSoAndKeepsTheRecipe() = runTest {
        harness.enqueueError(500, "boom")
        val m = model(tacos.copy(overrides = RecipeOverrides(stepNotes = mapOf("1" to "salt"))))
        assertFalse(m.saveStepNote(1, "pepper"))
        assertEquals("salt", m.noteFor(1))
    }

    @Test
    fun aFailedNotesSaveSaysSo() = runTest {
        harness.enqueueError(500, "boom")
        val m = model(tacos)
        assertFalse(m.saveNotes("nice"))
        assertNull(m.recipe.userNotes)
    }

    @Test
    fun schedulingNamesTheNightItLandedOn() = runTest {
        harness.enqueueJson("{}")
        val m = model(tacos)
        assertTrue(m.schedule("2026-07-22", "dinner"))
        assertEquals("Scheduled for Wednesday dinner.", m.state.value.message)
    }
}
