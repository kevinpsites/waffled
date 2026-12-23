package app.waffled.feature.recipes

import androidx.compose.ui.unit.dp
import app.waffled.core.food.CookbookFilterOptions
import app.waffled.core.food.PlanEntryKind
import app.waffled.core.food.PlanSlotPick
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The pure half of `apps/ios/Tests/CookbookTests.swift` (the hero is `CookbookHeroTest`). */
class CookbookLogicTest {
    private val none = CookbookFilters()

    // ---- requests -----------------------------------------------------------------

    @Test
    fun homeCarriesEveryFilterAndNothingElse() {
        assertEquals(emptyList(), CookbookRequest.home(none))
        val f = CookbookFilters(CookbookFilters.Kind.Recipes, "side", "mexican", "Green veg", 4)
        assertEquals(
            listOf("type" to "recipes", "course" to "side", "cuisine" to "mexican", "tag" to "Green veg", "minTaste" to "4"),
            CookbookRequest.home(f),
        )
    }

    @Test
    fun browseCarriesSetSearchSortAndFilters() {
        val f = CookbookFilters(type = CookbookFilters.Kind.Meals)
        assertEquals(
            listOf("set" to "collection:c1", "q" to "rice", "sort" to "cooked", "type" to "meals"),
            CookbookRequest.browse(CookbookSet.Collection("c1"), " rice ", CookbookSort.Cooked, f),
        )
    }

    /** No sort until the user picks one: a shelf keeps its server order. */
    @Test
    fun browseOmitsAnUnchosenSortAndABlankSearch() {
        assertEquals(
            listOf("set" to "shelf:recently_viewed"),
            CookbookRequest.browse(CookbookSet.Shelf("recently_viewed"), "  ", null, none),
        )
    }

    @Test
    fun filtersReportWhetherAnyIsActive() {
        assertFalse(none.isActive)
        assertTrue(CookbookFilters(minTaste = 3).isActive)
    }

    @Test
    fun filtersSurviveBeingSaved() {
        val f = CookbookFilters(CookbookFilters.Kind.Meals, null, "thai", "a, b", 2)
        assertEquals(f, CookbookFilters.restore(f.saved()))
        assertEquals(none, CookbookFilters.restore(none.saved()))
    }

    // ---- sets ---------------------------------------------------------------------

    /** Row keys are not browse sets: shelves are bare on the home but prefixed in browse. */
    @Test
    fun mapsEachRowKindToItsBrowseSet() {
        assertEquals(CookbookSet.Shelf("recently_viewed"), CookbookSet.forRow("recently_viewed", "shelf"))
        assertEquals(CookbookSet.Meals, CookbookSet.forRow("meals", "meals"))
        assertEquals(CookbookSet.Collection("c1"), CookbookSet.forRow("collection:c1", "collection"))
        assertNull(CookbookSet.forRow("mystery", "other"))
    }

    @Test
    fun roundTripsTheQueryValue() {
        listOf(CookbookSet.Recipes, CookbookSet.Meals, CookbookSet.All, CookbookSet.Shelf("to_try"), CookbookSet.Collection("c9"))
            .forEach { assertEquals(it, CookbookSet.parse(it.queryValue)) }
        assertNull(CookbookSet.parse("nonsense"))
        assertNull(CookbookSet.parse("shelf:"))
    }

    @Test
    fun browseAllFollowsTheTypeFilter() {
        assertEquals(CookbookSet.All, none.browseAllSet)
        assertEquals(CookbookSet.Recipes, none.copy(type = CookbookFilters.Kind.Recipes).browseAllSet)
        assertEquals(CookbookSet.Meals, none.copy(type = CookbookFilters.Kind.Meals).browseAllSet)
    }

    @Test
    fun defaultSortFollowsTheSet() {
        assertEquals("A to Z", CookbookSet.All.defaultSortLabel)
        assertEquals("Shelf order", CookbookSet.Shelf("not_lately").defaultSortLabel)
        assertEquals("Collection order", CookbookSet.Collection("c").defaultSortLabel)
    }

    // ---- browse menu --------------------------------------------------------------

    private val options = listOf(
        rowOption("recently_viewed", "Recently viewed"),
        rowOption("meals", "Your meals", "meals"),
        rowOption("to_try", "To try"),
        rowOption("collection:c1", "Rice dishes", "collection", hidden = true),
        rowOption("not_lately", "Haven't made lately"),
    )

    /** A hidden row is hidden on the home only; the menu still reaches it. */
    @Test
    fun listsAllRecipesMealsEveryShelfAndEveryCollection() {
        val s = CookbookBrowseMenu.sections(options, emptyMap())
        assertEquals(listOf(null, "Smart shelves", "Your collections"), s.map { it.title })
        assertEquals(listOf(CookbookSet.All, CookbookSet.Recipes, CookbookSet.Meals), s[0].items.map { it.set })
        assertEquals("Recipes and meals", s[0].items.first().title)
        assertEquals(listOf("Recently viewed", "To try", "Haven't made lately"), s[1].items.map { it.title })
        assertEquals(listOf<CookbookSet>(CookbookSet.Collection("c1")), s[2].items.map { it.set })
    }

    @Test
    fun dropsAnEmptyCollectionsSection() {
        assertEquals(listOf(null, "Smart shelves"), CookbookBrowseMenu.sections(options.take(3), emptyMap()).map { it.title })
    }

    @Test
    fun carriesKnownCounts() {
        val shelves = CookbookBrowseMenu.sections(options, mapOf("to_try" to 6))[1].items
        assertEquals(6, shelves.first { it.title == "To try" }.count)
        assertNull(shelves.first { it.title == "Recently viewed" }.count)
    }

    @Test
    fun aRecipesOnlyMenuOffersNoMealSets() {
        val s = CookbookBrowseMenu.sections(options, emptyMap(), recipesOnly = true)
        assertEquals(listOf<CookbookSet>(CookbookSet.Recipes), s[0].items.map { it.set })
    }

    @Test
    fun theCollectionBeingFilledIsNotASetToPullFrom() {
        val more = options + rowOption("collection:c2", "Noodles", "collection")
        val s = CookbookBrowseMenu.sections(more, emptyMap(), hiding = "c1")
        assertEquals(listOf<CookbookSet>(CookbookSet.Collection("c2")), s.last().items.map { it.set })
    }

    // ---- pickers ------------------------------------------------------------------

    @Test
    fun aRecipesOnlyPickerNeverOpensAMealSet() {
        assertEquals(CookbookSet.Recipes, CookbookSet.Meals.limited(true))
        assertEquals(CookbookSet.Recipes, CookbookSet.All.limited(true))
        assertEquals(CookbookSet.Shelf("to_try"), CookbookSet.Shelf("to_try").limited(true))
        assertEquals(CookbookSet.Meals, CookbookSet.Meals.limited(false))
    }

    /** Clear keeps the lock, and the lock alone is not a filter to clear. */
    @Test
    fun clearKeepsARecipesOnlyLock() {
        val lock = CookbookFilters.Kind.Recipes
        val f = CookbookFilters(type = lock)
        assertFalse(f.isNarrowed(lock))
        assertTrue(f.isNarrowed(null))
        assertTrue(f.copy(course = "side").isNarrowed(lock))
        assertEquals(CookbookFilters(type = lock), f.copy(course = "side").cleared(lock))
        assertEquals(none, f.cleared(null))
    }

    /** The Cookbook has no breakfast or lunch facet; a snack slot opens filtered to snacks. */
    @Test
    fun aSnackSlotOpensOnSnacks() {
        assertEquals("snack", CookbookFilters.forSlot("snack", recipesOnly = false).course)
        assertEquals(none, CookbookFilters.forSlot("dinner", recipesOnly = false))
        assertEquals(CookbookFilters(type = CookbookFilters.Kind.Recipes), CookbookFilters.forSlot("dinner", recipesOnly = true))
    }

    @Test
    fun aCardPicksItsRecipeOrItsMeal() {
        assertEquals(PlanSlotPick.Choice.Recipe("r1"), PlanSlotPick.Choice.of(recipeCard))
        assertEquals(PlanSlotPick.Choice.Meal("m1"), PlanSlotPick.Choice.of(mealCard))
    }

    /** A no-recipe night asks for its line, Name it yourself for the name; a card writes now. */
    @Test
    fun aPickerAsksBeforeWritingANightWithNoRecipe() {
        val current = PlanSlotPick.Current(PlanEntryKind.EatingOut, "Monk’s Café")
        assertEquals(
            PlanPickQuestion.Line(PlanEntryKind.EatingOut, "Monk’s Café"),
            PlanPickQuestion.of(PlanSlotPick.Choice.Placeholder(PlanEntryKind.EatingOut, null), current),
        )
        assertEquals(
            PlanPickQuestion.Line(PlanEntryKind.TryNew, ""),
            PlanPickQuestion.of(PlanSlotPick.Choice.Placeholder(PlanEntryKind.TryNew, null), current),
        )
        assertEquals(PlanPickQuestion.Name, PlanPickQuestion.of(PlanSlotPick.Choice.Typed(" "), null))
        assertNull(PlanPickQuestion.of(PlanSlotPick.Choice.Recipe("r1"), current))
        assertNull(PlanPickQuestion.of(PlanSlotPick.Choice.Typed("Tacos"), null))
    }

    /** A blank answer plans the night without a line rather than with an empty one. */
    @Test
    fun anAnswerBecomesTheChoice() {
        val line = PlanPickQuestion.Line(PlanEntryKind.Leftovers, "")
        assertEquals(PlanSlotPick.Choice.Placeholder(PlanEntryKind.Leftovers, null), line.answer("   "))
        assertEquals(PlanSlotPick.Choice.Placeholder(PlanEntryKind.Leftovers, "Chili"), line.answer(" Chili "))
        assertEquals(PlanSlotPick.Choice.Typed("Tacos at Mom’s"), PlanPickQuestion.Name.answer("  Tacos at Mom’s "))
        assertNull(PlanPickQuestion.Name.answer("  "))
    }

    // ---- edit rows ----------------------------------------------------------------

    private val editor = CookbookRowEditor(
        listOf(
            rowOption("recently_viewed", "Recently viewed"),
            rowOption("meals", "Your meals", "meals"),
            rowOption("never_cooked", "Never cooked", hidden = true),
        ),
    )

    @Test
    fun draggingPutsTheRowWhereTheOneItPassedWas() {
        assertEquals(listOf("never_cooked", "recently_viewed", "meals"), editor.moved("never_cooked", "recently_viewed").rows.map { it.key })
        assertEquals(listOf("meals", "never_cooked", "recently_viewed"), editor.moved("recently_viewed", "never_cooked").rows.map { it.key })
        assertEquals(editor, editor.moved("nope", "meals"))
    }

    @Test
    fun aRowMovesOneStepFromItsMenu() {
        assertEquals(listOf("meals", "recently_viewed", "never_cooked"), editor.nudged("meals", -1).rows.map { it.key })
        assertEquals(editor, editor.nudged("recently_viewed", -1))
        assertEquals(editor, editor.nudged("never_cooked", 1))
    }

    @Test
    fun togglingHidesAndShows() {
        val e = editor.moved("never_cooked", "recently_viewed").toggled("meals")
        assertEquals(listOf(true, false, true), e.rows.map { it.hidden })
        assertEquals(e, CookbookRowEditor.restore(e.saved()))
    }

    // ---- copy and layout ----------------------------------------------------------

    @Test
    fun minutesReadLikeTheMock() {
        assertEquals("35 min", CookbookFormat.minutes(35))
        assertEquals("1 hr", CookbookFormat.minutes(60))
        assertEquals("1 hr 10", CookbookFormat.minutes(70))
        assertNull(CookbookFormat.minutes(null))
    }

    @Test
    fun recipeMetaLine() {
        assertEquals("30 min · Not cooked yet", CookbookFormat.meta(30, 0))
        assertEquals("Cooked 12×", CookbookFormat.meta(null, 12))
    }

    @Test
    fun mealSubtitleNamesDishesThenPools() {
        assertEquals("Shrimp · White rice · shuffled green veg", CookbookFormat.mealLine(listOf("Shrimp", "White rice"), listOf("Green veg")))
        assertEquals("No dishes yet", CookbookFormat.mealLine(emptyList(), emptyList()))
    }

    @Test
    fun everyWordIsCapitalized() {
        assertEquals("Middle Eastern", CookbookFormat.capitalized("middle eastern"))
        assertEquals("Gluten-Free", CookbookFormat.capitalized("gluten-free"))
        assertEquals("Kid’s Lunch", CookbookFormat.capitalized("kid’s lunch"))
    }

    /** The server's distinct is case-sensitive, and both spellings would render the same. */
    @Test
    fun facetsComeFromTheServerUniquedAndSorted() {
        val f = CookbookFacets.of(
            CookbookFilterOptions(listOf("main", "dessert"), listOf("mexican", "Italian", "italian", " "), listOf("Rice", "Main", "rice", "Seafood")),
        )
        assertEquals(listOf("main", "dessert"), f.courses)
        assertEquals(listOf("Italian", "mexican"), f.cuisines)
        assertEquals(listOf("Main", "Rice", "Seafood"), f.tags)
    }

    @Test
    fun withoutServerOptionsCoursesFallBackToTheFixedList() {
        val f = CookbookFacets.of(null)
        assertEquals(CookbookFilters.COURSES, f.courses)
        assertTrue(f.cuisines.isEmpty() && f.tags.isEmpty())
    }

    @Test
    fun gridColumnsByWidth() {
        assertEquals(5, CookbookLayout.gridColumns(1100.dp))
        assertEquals(4, CookbookLayout.gridColumns(740.dp))
        assertEquals(3, CookbookLayout.gridColumns(600.dp))
        assertEquals(2, CookbookLayout.gridColumns(390.dp))
    }

    /** The cut-off third card says "scroll". */
    @Test
    fun phoneRowsShowAboutTwoAndAThirdCards() {
        val visible = (390.dp - CookbookLayout.edge(390.dp)) / (CookbookLayout.recipeCardWidth(390.dp) + CookbookLayout.gap)
        assertTrue(visible > 2.1f && visible < 2.5f)
        listOf(390.dp, 1100.dp).forEach { assertTrue(CookbookLayout.mealCardWidth(it) > CookbookLayout.recipeCardWidth(it)) }
    }
}
