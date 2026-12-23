package app.waffled.feature.recipes

import app.waffled.core.network.WaffledJson
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Course, collections, source, To try and dragging, mirroring iOS `RecipeEditorLogicTests`. */
class RecipeEditorLogicTest {

    private var n = 0
    private val uid = { "u${n++}" }

    private fun loaded(
        course: String? = null,
        mealType: String? = null,
        collectionIds: List<String>? = listOf("c1", "c2"),
        source: String? = "NYT Cooking",
        toTry: Boolean? = false,
        keepOnSave: Boolean = false,
    ) = RecipeEditorDraft.edit(
        RecipeDetailDTO(
            RecipeSummary(
                id = "r1", title = "Rice", course = course, mealType = mealType, collection = "Old",
                collectionIds = collectionIds, sourceName = source, toTry = toTry,
            ),
        ),
        uid,
        keepOnSave,
    )

    private fun JsonObject.ids() = this["collectionIds"]?.jsonArray?.map { it.jsonPrimitive.content }

    // ---- course ----------------------------------------------------------------

    @Test
    fun aMealTypeThatNamesACourseMapsToIt() {
        assertEquals("side", RecipeCourses.fromMealType("side"))
        assertEquals("dessert", RecipeCourses.fromMealType("Dessert"))
        assertEquals("snack", RecipeCourses.fromMealType("snack"))
        assertEquals("main", RecipeCourses.fromMealType("full-meal"))
        assertEquals("main", RecipeCourses.fromMealType(" main "))
        for (none in listOf("dinner", null, "")) assertNull(RecipeCourses.fromMealType(none))
    }

    @Test
    fun theEditorStartsFromTheSavedCourseElseMain() {
        assertEquals("side", loaded(course = "side", mealType = "full-meal").course)
        assertEquals("dessert", loaded(mealType = "dessert").course)
        assertEquals("main", loaded().course)
        assertEquals("main", loaded(course = "appetizer").course)
        assertEquals("main", RecipeEditorDraft.create(uid).course)
    }

    /** Meal type and the free-text collection hold what an import said; an edit must not clear them. */
    @Test
    fun theBodySendsCourseAndNeverTheLegacyFields() {
        val body = loaded(course = "side", mealType = "dinner").copy(meta = mapOf("cuisine" to "Thai", "base" to " ")).body()
        assertEquals(JsonPrimitive("side"), body["course"])
        assertEquals(JsonPrimitive("Thai"), body["cuisine"])
        assertEquals(JsonNull, body["base"])
        assertFalse("mealType" in body)
        assertFalse("collection" in body)
    }

    /** The server drops an override when its column is sent, so the editor never sends the overlay. */
    @Test
    fun theBodyLeavesOverridesToTheServer() {
        assertFalse("overrides" in loaded().body())
    }

    // ---- collections -----------------------------------------------------------

    @Test
    fun aNewRecipeAlwaysSendsItsCollections() {
        val d = RecipeEditorDraft.create(uid)
        assertEquals(emptyList(), d.body().ids())
        assertEquals(listOf("c1"), d.copy(collectionIds = listOf("c1")).body().ids())
    }

    /** The recipe page changes membership on its own, so an untouched edit leaves it alone. */
    @Test
    fun anEditSendsCollectionsOnlyWhenChanged() {
        assertNull(loaded().body().ids())
        assertNull(loaded().copy(collectionIds = listOf("c2", "c1")).body().ids())
        assertEquals(listOf("c1"), loaded().copy(collectionIds = listOf("c1")).body().ids())
        assertEquals(emptyList(), loaded().copy(collectionIds = emptyList()).body().ids())
    }

    /** Unknown is not "none": sending an empty list would take the recipe out of every collection. */
    @Test
    fun collectionsThatNeverLoadedAreNotSent() {
        assertNull(loaded(collectionIds = null).body().ids())
    }

    // ---- source ----------------------------------------------------------------

    @Test
    fun anEditSendsTheSourceOnlyWhenChanged() {
        assertFalse("sourceName" in loaded().body())
        assertFalse("sourceName" in loaded(source = null).body())
        assertEquals(JsonPrimitive("Grandma"), loaded().copy(source = " Grandma ").body()["sourceName"])
        assertEquals(JsonNull, loaded().copy(source = "").body()["sourceName"])
    }

    @Test
    fun aNewRecipeSendsASourceOnlyWhenItHasOne() {
        val d = RecipeEditorDraft.create(uid)
        assertFalse("sourceName" in d.body())
        assertEquals(JsonPrimitive("Grandma"), d.copy(source = "Grandma").body()["sourceName"])
    }

    // ---- To try ----------------------------------------------------------------

    @Test
    fun aNewRecipeStartsOnTheToTryShelfAndAlwaysSaysSo() {
        val d = RecipeEditorDraft.create(uid)
        assertTrue(d.saveToTry)
        assertEquals(JsonPrimitive(true), d.body()["toTry"])
        assertEquals(JsonPrimitive(false), d.copy(saveToTry = false).body()["toTry"])
    }

    /** Only when the switch moved, so the recipe page's Keep isn't undone. */
    @Test
    fun anEditSendsToTryOnlyWhenChanged() {
        assertTrue(loaded(toTry = true).saveToTry)
        assertFalse("toTry" in loaded(toTry = true).body())
        assertFalse("toTry" in loaded(toTry = null).body())
        assertEquals(JsonPrimitive(true), loaded(toTry = false).copy(saveToTry = true).body()["toTry"])
        assertEquals(JsonPrimitive(false), loaded(toTry = true).copy(saveToTry = false).body()["toTry"])
    }

    @Test
    fun editThenKeepStartsOffAndAlwaysSendsIt() {
        val d = loaded(toTry = true, keepOnSave = true)
        assertFalse(d.saveToTry)
        assertEquals(JsonPrimitive(false), d.body()["toTry"])
        assertEquals(JsonPrimitive(false), loaded(toTry = false, keepOnSave = true).body()["toTry"])
    }

    // ---- AI and imports --------------------------------------------------------

    @Test
    fun aSuggestedMealTypeIsOfferedAsACourseUntilOneIsPicked() {
        val s = RecipeSuggestions(RecipeMetadataSuggestion(mealType = "dessert"))
        val d = RecipeEditorDraft.create(uid)
        assertEquals("dessert", s.course(d))
        assertTrue(s.any(d))
        assertNull(s.course(d.withCourse("side")))
        assertNull(s.course(d.copy(course = "dessert")))
        assertNull(s.dismiss("course").course(d))
        assertNull(RecipeSuggestions(RecipeMetadataSuggestion(mealType = "dinner")).course(d))
        assertNull(s.course(loaded()))
        val kept = s.keepAll(d)
        assertEquals("dessert", kept.course)
        assertTrue(kept.courseTouched)
    }

    @Test
    fun anImportSetsTheCourseAndTheSource() {
        val base = RecipeEditorDraft.create(uid).copy(source = "Grandma")
        val parsed = ParsedRecipe(ParsedRecipe.Meta(title = "Flan", mealType = "dessert", sourceName = "NYT Cooking"))
        val d = RecipeEditorDraft.hydrated(base, parsed, uid)
        assertEquals("dessert", d.course)
        assertEquals("NYT Cooking", d.source)
        assertFalse("mealType" in d.meta)
        val silent = RecipeEditorDraft.hydrated(base, ParsedRecipe(ParsedRecipe.Meta(title = "Flan", mealType = "dinner", sourceName = "")), uid)
        assertEquals("main", silent.course)
        assertEquals("Grandma", silent.source)
    }

    /** Pasted markdown and photos carry the same step timers the server found in the text. */
    @Test
    fun anImportKeepsItsStepTimers() {
        val parsed = WaffledJson.decodeFromString<ParsedRecipe>(
            """{"recipe":{"title":"Flan"},"steps":[{"instruction":"Bake","ingredients":[],"timerSeconds":600},
                {"instruction":"Cool","ingredients":[],"timerSeconds":null}]}""",
        )
        assertEquals(listOf(600, null), RecipeEditorDraft.hydrated(RecipeEditorDraft.create(uid), parsed, uid).steps.map { it.timerSeconds })
    }

    // ---- the photo -------------------------------------------------------------

    private fun withPhoto(url: String?) = RecipeEditorDraft.edit(
        RecipeDetailDTO(RecipeSummary(id = "r1", title = "Rice", imageUrl = url)), uid,
    )

    /** The server shows an uploaded photo over a link, so a new link has to drop the upload. */
    @Test
    fun aNewImageLinkDropsTheUploadedPhoto() {
        val body = withPhoto("/media/k").withImageLink(" https://example.com/a.jpg ").body()
        assertEquals(JsonPrimitive("https://example.com/a.jpg"), body["imageUrl"])
        assertEquals(JsonNull, body["storageKey"])
        assertEquals(JsonNull, body["contentType"])
        assertTrue("storageKey" in withPhoto(null).withImageLink("https://example.com/a.jpg").body())
    }

    @Test
    fun anUnchangedPhotoKeepsItsUpload() {
        val d = withPhoto("/media/k")
        for (same in listOf(d, d.withImageLink("https://x").withImageLink("/media/k"))) {
            assertFalse("storageKey" in same.body())
            assertFalse("contentType" in same.body())
        }
    }

    // ---- amounts ---------------------------------------------------------------

    @Test
    fun anAmountReadsTheWayACookTypesIt() {
        val typed = mapOf(
            "2" to 2.0, "1.5" to 1.5, ".5" to 0.5, "0,5" to 0.5, "1,25" to 1.25, "0,125" to 0.125,
            "1/2" to 0.5, "1 1/2" to 1.5, "1⁄2" to 0.5, "½" to 0.5, "1½" to 1.5, "1 ½" to 1.5, " 3 " to 3.0,
        )
        for ((text, amount) in typed) assertEquals(amount, RecipeAmount.parse(text), text)
    }

    /** "1,250" is a thousand to one cook and one and a quarter to another. */
    @Test
    fun anAmountThatIsNoOneNumberIsNotGuessed() {
        for (text in listOf("", "a few", "2-3", "1/0", "1/", "1f", "NaN", "-1", "1,250", "1.2.3")) assertNull(RecipeAmount.parse(text), text)
    }

    @Test
    fun aTypedFractionIsSavedAsItsAmount() {
        val d = RecipeEditorDraft.create(uid).copy(ingredients = listOf(EditIngredient("a", "1 1/2", "cup", "rice")))
        val row = d.body()["ingredients"]!!.jsonArray.single() as JsonObject
        assertEquals(JsonPrimitive(1.5), row["amount"])
        assertNull(d.unreadableAmount)
    }

    /** Saving it would drop what was typed. A row with no name isn't saved at all. */
    @Test
    fun theFirstAmountThatCannotBeReadIsNamed() {
        val rows = listOf(
            EditIngredient("a", "lots", name = " "),
            EditIngredient("b", " ", name = "salt"),
            EditIngredient("c", "a few", name = "limes"),
        )
        assertEquals("c", RecipeEditorDraft.create(uid).copy(ingredients = rows).unreadableAmount?.uid)
    }

    // ---- surviving a rotation --------------------------------------------------

    @Test
    fun aDraftSurvivesBeingSavedWithItsRowIdsAndUnknownCollections() {
        val step = EditStep("s", "Mix", listOf(StepPick("a", "1 cup")), listOf("salt"), 90)
        val d = loaded(collectionIds = null, toTry = true, keepOnSave = true)
            .copy(ingredients = listOf(EditIngredient("a", "1", "cup", "rice", "", "Base")), steps = listOf(step), storageKey = "k")
        assertEquals(d, RecipeEditorDraft.restore(d.saved()))
        val fresh = RecipeEditorDraft.create(uid)
        assertEquals(fresh, RecipeEditorDraft.restore(fresh.saved()))
    }

    // ---- dragging --------------------------------------------------------------

    /** a | b, c (Sauce) | d (Slaw) */
    private val rows = listOf(
        EditIngredient("a", name = "a"),
        EditIngredient("b", name = "b", section = "Sauce"),
        EditIngredient("c", name = "c", section = "Sauce"),
        EditIngredient("d", name = "d", section = "Slaw"),
    )

    private fun drag(uid: String, over: String, header: Boolean = false, pin: SectionPin? = null, from: List<EditIngredient> = rows): Pair<String, SectionPin?> {
        val (moved, nextPin) = IngredientSections.dragged(from, pin, uid, over, header)
        val text = IngredientSections.runs(moved, nextPin).joinToString(" | ") { r ->
            (if (r.hasHeader) "[${r.section}] " else "") + r.uids.joinToString(" ")
        }
        return text to nextPin
    }

    @Test
    fun draggingPastARowInTheSameSectionSwapsThem() {
        assertEquals("a | [Sauce] c b | [Slaw] d", drag("b", "c").first)
        assertEquals("a | [Sauce] c b | [Slaw] d", drag("c", "b").first)
    }

    @Test
    fun draggingDownPastAHeadingLandsFirstInThatSection() {
        assertEquals("[Sauce] a b c | [Slaw] d", drag("a", "b", header = true).first)
        assertEquals("a | [Sauce] b | [Slaw] c d", drag("c", "d", header = true).first)
    }

    @Test
    fun draggingUpPastAHeadingLandsLastInTheSectionAbove() {
        assertEquals("a b | [Sauce] c | [Slaw] d", drag("b", "b", header = true).first)
        assertEquals("a | [Sauce] b c d", drag("d", "d", header = true).first)
    }

    @Test
    fun draggingPastARowInAnotherSectionJoinsIt() {
        assertEquals("a | [Sauce] b | [Slaw] d c", drag("c", "d").first)
        assertEquals("a | [Sauce] d b c", drag("d", "b").first)
    }

    @Test
    fun thereIsNothingAboveTheFirstHeading() {
        val headed = rows.drop(1)
        assertEquals("[Sauce] b c | [Slaw] d", drag("b", "b", header = true, from = headed).first)
    }

    /** Sauce is mid-rename, so its rows would merge with their neighbours without the pin. */
    @Test
    fun draggingKeepsASectionBeingNamed() {
        val typing = rows.map { if (it.section == "Sauce") it.copy(section = "") else it }
        val pin = SectionPin("b", "d")
        assertEquals("a | [] c b | [Slaw] d" to SectionPin("c", "d"), drag("b", "c", pin = pin, from = typing))
        assertEquals("a b | [] c | [Slaw] d" to SectionPin("c", "d"), drag("b", "b", header = true, pin = pin, from = typing))
        assertEquals("[] a b c | [Slaw] d" to SectionPin("a", "d"), drag("a", "b", header = true, pin = pin, from = typing))
        assertEquals("a | [] b | [Slaw] c d" to SectionPin("b", "c"), drag("c", "d", header = true, pin = pin, from = typing))
    }

    @Test
    fun draggingTheOnlyRowOutTakesTheHeadingWithIt() {
        assertEquals("a | [Sauce] b d c", drag("d", "c").first)
        val typing = listOf(rows[0], EditIngredient("z"))
        assertEquals("a z" to null, drag("z", "z", header = true, pin = SectionPin("z"), from = typing))
    }

    @Test
    fun draggingARowThatIsGoneChangesNothing() {
        assertEquals(rows, IngredientSections.dragged(rows, null, "gone", "a", false).first)
        assertEquals(rows, IngredientSections.dragged(rows, null, "a", "gone", false).first)
    }

    @Test
    fun aDraggedStepTakesThePlaceOfTheOneItPassed() {
        val steps = listOf("1", "2", "3").map { EditStep(it) }
        assertEquals(listOf("2", "3", "1"), steps.dragged("1", "3").map { it.uid })
        assertEquals(listOf("3", "1", "2"), steps.dragged("3", "1").map { it.uid })
        assertEquals(steps, steps.dragged("1", "gone"))
    }
}
