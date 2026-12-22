package app.waffled.feature.recipes

import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The editor's form rules: section runs, AI suggestions, the photo link and step picks. */
class RecipeEditorFormTest {

    private fun ing(uid: String, section: String = "", name: String = uid) =
        EditIngredient(uid = uid, name = name, section = section)

    private val rows = listOf(ing("a"), ing("b", "Sauce"), ing("c", "Sauce"), ing("d", "Slaw"))

    // ---- section runs ----------------------------------------------------------

    @Test
    fun consecutiveRowsShareOneRun() {
        val runs = IngredientSections.runs(rows, null)
        assertEquals(listOf("", "Sauce", "Slaw"), runs.map { it.section })
        assertEquals(listOf(listOf("a"), listOf("b", "c"), listOf("d")), runs.map { it.uids })
        assertEquals(listOf(false, true, true), runs.map { it.hasHeader })
    }

    /** The same name further down is a separate run: list order is the grouping. */
    @Test
    fun aRepeatedNameLaterOnIsItsOwnRun() {
        val runs = IngredientSections.runs(rows + ing("e", "Sauce"), null)
        assertEquals(4, runs.size)
    }

    @Test
    fun aJustAddedSectionKeepsItsOwnHeaderWhileItsNameIsBlank() {
        val runs = IngredientSections.runs(listOf(ing("a"), ing("b")), SectionPin("b"))
        assertEquals(listOf(listOf("a"), listOf("b")), runs.map { it.uids })
        assertEquals(listOf(false, true), runs.map { it.hasHeader })
    }

    @Test
    fun aHeadingBeingRetypedKeepsItsRowsWhateverItsTextIsMeanwhile() {
        val pin = SectionPin(first = "b", next = "d")
        val sauce = IngredientSections.runs(rows, null)[1]
        for (typed in listOf("", "Slaw")) {
            val runs = IngredientSections.runs(IngredientSections.rename(rows, sauce, typed), pin)
            assertEquals(listOf(listOf("a"), listOf("b", "c"), listOf("d")), runs.map { it.uids }, typed)
            assertEquals(listOf(false, true, true), runs.map { it.hasHeader }, typed)
        }
    }

    /** a | b, c (Sauce) | d (Slaw), with Sauce's heading pinned. */
    @Test
    fun movingARowKeepsAPinnedSectionWhole() {
        fun after(uid: String, delta: Int): List<List<String>> {
            val runs = IngredientSections.runs(rows, SectionPin("b", "d"))
            val moved = IngredientSections.moved(rows, uid, delta)
            return IngredientSections.runs(moved, SectionPin("b", "d").moved(uid, delta, runs, moved)).map { it.uids }
        }
        assertEquals(listOf(listOf("a"), listOf("c", "b"), listOf("d")), after("c", -1))
        assertEquals(listOf(listOf("a"), listOf("c", "b"), listOf("d")), after("b", 1))
        assertEquals(listOf(listOf("b", "a"), listOf("c"), listOf("d")), after("b", -1))
        assertEquals(listOf(listOf("b", "a", "c"), listOf("d")), after("a", 1))
        assertEquals(listOf(listOf("a"), listOf("b"), listOf("d", "c")), after("c", 1))
    }

    @Test
    fun deletingTheFirstRowOfAnUnnamedSectionKeepsItsHeading() {
        val run = IngredientRun("", listOf("b", "c"), hasHeader = true)
        assertEquals(SectionPin("c", "d"), SectionPin("b", "d").without("b", run))
        assertEquals(SectionPin("b", null), SectionPin("b", "d").without("d", run))
        assertNull(SectionPin("b", null).without("b", run.copy(uids = listOf("b"))))
    }

    @Test
    fun renamingARunRenamesOnlyItsRows() {
        val run = IngredientSections.runs(rows, null)[1]
        assertEquals(
            listOf("", "Glaze", "Glaze", "Slaw"),
            IngredientSections.rename(rows, run, "Glaze").map { it.section },
        )
    }

    @Test
    fun aNewRowJoinsTheLastSection() {
        assertEquals("Slaw", IngredientSections.added(rows, "z").last().section)
        assertEquals("", IngredientSections.added(emptyList(), "z").single().section)
    }

    @Test
    fun movingInsideARunKeepsTheSection() {
        val moved = IngredientSections.moved(rows, "b", 1)
        assertEquals(listOf("a", "c", "b", "d"), moved.map { it.uid })
        assertEquals("Sauce", moved[2].section)
    }

    @Test
    fun movingAcrossABoundaryAdoptsTheNeighboursSection() {
        val down = IngredientSections.moved(rows, "c", 1)
        assertEquals(listOf("a", "b", "d", "c"), down.map { it.uid })
        assertEquals("Slaw", down.last().section)
        assertEquals("", IngredientSections.moved(rows, "b", -1).first().section)
    }

    @Test
    fun movingPastEitherEndDoesNothing() {
        assertEquals(rows, IngredientSections.moved(rows, "a", -1))
        assertEquals(rows, IngredientSections.moved(rows, "d", 1))
    }

    @Test
    fun sectionNamesMatchWhatIsTypedAndDropCaseDuplicates() {
        val names = IngredientSections.names(listOf("produce", " For the slaw "))
        assertEquals(1, names.count { it.equals("produce", ignoreCase = true) })
        assertTrue("For the slaw" in names)
        assertEquals(listOf("For the slaw"), IngredientSections.matches(names, "SLAW"))
        assertEquals(12, IngredientSections.matches(names, "").size)
    }

    // ---- suggestions -----------------------------------------------------------

    private val suggested = RecipeMetadataSuggestion(
        cuisine = "Thai",
        protein = "tofu",
        dietary = listOf("Vegan", "gluten-free"),
        tags = listOf("quick"),
    )
    private val draft = RecipeEditorDraft(meta = mapOf("protein" to "beef"), dietary = listOf("vegan"))

    @Test
    fun aSuggestionShowsOnlyWhereTheFieldIsStillEmpty() {
        val s = RecipeSuggestions(suggested)
        assertEquals("Thai", s.scalar(draft, "cuisine"))
        assertNull(s.scalar(draft, "protein"))
        assertEquals(listOf("gluten-free"), s.dietary(draft))
        assertTrue(s.any(draft))
    }

    @Test
    fun aDismissedSuggestionStaysGone() {
        val s = RecipeSuggestions(suggested).dismiss("cuisine").dismiss("dietary:Gluten-Free").dismiss("tag:quick")
        assertNull(s.scalar(draft, "cuisine"))
        assertEquals(emptyList(), s.dietary(draft))
        assertFalse(s.any(draft))
    }

    @Test
    fun aDismissedSuggestionStaysGoneWhenTheAiAnswersAgain() {
        val s = RecipeSuggestions(suggested).dismiss("cuisine").refreshed(suggested.copy(protein = "egg"))
        assertNull(s.scalar(draft, "cuisine"))
        assertEquals("egg", s.scalar(RecipeEditorDraft(), "protein"))
    }

    @Test
    fun keepAllTakesEveryVisibleSuggestionAndNothingElse() {
        val kept = RecipeSuggestions(suggested).dismiss("tag:quick").keepAll(draft)
        assertEquals(mapOf("protein" to "beef", "cuisine" to "Thai"), kept.meta)
        assertEquals(listOf("vegan", "gluten-free"), kept.dietary)
        assertEquals(emptyList(), kept.tags)
    }

    // ---- photo link ------------------------------------------------------------

    /** An uploaded photo wins over the link in the body, so typing a link has to drop it. */
    @Test
    fun typingAnImageLinkReplacesAnUploadedPhoto() {
        val body = RecipeEditorDraft(title = "x", storageKey = "k", contentType = "image/jpeg", imageUrl = "/m/k")
            .withImageLink("https://example.com/a.jpg").body()
        assertEquals("\"https://example.com/a.jpg\"", body["imageUrl"].toString())
        assertFalse("storageKey" in body)
    }

    // ---- steps -----------------------------------------------------------------

    @Test
    fun taggingAnIngredientStartsFromItsOwnAmount() {
        val soy = EditIngredient("s", amount = "2", unit = "tbsp", name = "soy")
        val tagged = EditStep("1").toggled(soy)
        assertEquals(listOf(StepPick("s", "2 tbsp")), tagged.picks)
        assertEquals(emptyList(), tagged.toggled(soy).picks)
    }

    @Test
    fun timerMinutesAndSecondsEditIndependently() {
        val s = EditStep("1", timerSeconds = 90)
        assertEquals(330, s.withTimerMinutes(5).timerSeconds)
        assertEquals(119, s.withTimerSeconds(75).timerSeconds)
    }

    @Test
    fun aTimerAtZeroStaysOpenForItsSecondsButIsNotSaved() {
        val zero = EditStep("1", instruction = "Rest", timerSeconds = 60).withTimerMinutes(0)
        assertEquals(0, zero.timerSeconds)
        assertEquals(30, zero.withTimerSeconds(30).timerSeconds)
        val step = RecipeEditorDraft(title = "x", steps = listOf(zero)).body()["steps"]!!.jsonArray.single().jsonObject
        assertEquals("null", step["timerSeconds"].toString())
    }
}
