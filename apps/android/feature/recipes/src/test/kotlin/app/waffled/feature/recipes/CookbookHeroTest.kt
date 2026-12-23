package app.waffled.feature.recipes

import app.waffled.core.food.CookbookHero
import app.waffled.core.food.NightDish
import app.waffled.core.food.WeekEntryDTO
import app.waffled.core.food.WeekMealSlot
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** `CookbookHeroTests` on iOS. Today, 2026-12-02, is a Wednesday. */
class CookbookHeroTest {
    private val today = "2026-12-02"

    private fun entry(
        kind: String?,
        dishes: List<NightDish>?,
        mealId: String? = "m7",
        recipeId: String? = null,
        detail: String? = null,
    ) = WeekEntryDTO(
        id = "e1", date = today, mealType = "dinner", title = if (kind == "leftovers") "Leftovers" else null,
        recipeId = recipeId, mealId = mealId, meal = mealId?.let { WeekMealSlot(it, "Honey Walnut Shrimp night", 4) },
        kind = kind, detail = detail, dishes = dishes,
    )

    private fun dish(id: String, title: String, source: String, role: String = "side") =
        NightDish(id, title, role = role, source = source, slotId = "s1".takeIf { source == "pick" }, locked = false)

    private val shrimpNight = entry(
        "meal",
        listOf(dish("r2", "Honey walnut shrimp", "fixed", "main"), dish("r5", "Bok choy with garlic", "pick")),
    )

    private fun tonight(e: WeekEntryDTO) = CookbookHeroContent.of(CookbookHero.Tonight(e))

    @Test
    fun aMealNightWithPicksCanCookAndReroll() {
        val hero = tonight(shrimpNight)
        assertEquals("Tonight · from your plan", hero.eyebrow)
        assertEquals("Honey Walnut Shrimp night", hero.title)
        assertEquals("Honey walnut shrimp · Bok choy with garlic", hero.dishLine)
        assertEquals("Serves 4", hero.meta)
        assertTrue(hero.canCook)
        assertTrue(hero.canReroll)
        assertEquals(CookbookHeroContent.Open.Meal("m7"), hero.open)
    }

    /** Cook Mode for a meal night cooks the NIGHT's dishes (fixed + picks). */
    @Test
    fun aMealNightCooksItsNightPlate() {
        val plate = assertIs<CookbookHeroContent.CookTarget.Plate>(tonight(shrimpNight).cookTarget).meal
        assertEquals("m7", plate.id)
        assertEquals(listOf("r2", "r5"), plate.recipes.map { it.recipeId })
        assertEquals(listOf("main", "side"), plate.recipes.map { it.role })
    }

    /** An older server omits `dishes`: go by id. */
    @Test
    fun anOlderServersNightCooksById() {
        assertEquals(CookbookHeroContent.CookTarget.Meal("m7"), tonight(entry(null, null)).cookTarget)
        assertEquals(
            CookbookHeroContent.CookTarget.Recipe("r1"),
            tonight(entry(null, null, mealId = null, recipeId = "r1")).cookTarget,
        )
        assertFalse(tonight(entry(null, null, mealId = null)).canCook)
    }

    @Test
    fun aNightWithoutUnlockedPicksHasNoReroll() {
        assertFalse(tonight(entry("meal", listOf(dish("r2", "Shrimp", "fixed")))).canReroll)
        assertFalse(tonight(entry("meal", listOf(dish("r2", "Shrimp", "pick").copy(locked = true)))).canReroll)
    }

    @Test
    fun aLeftoversNightHasNothingToCookOrOpen() {
        val hero = tonight(entry("leftovers", emptyList(), mealId = null, detail = "From Mon dinner"))
        assertEquals("Leftovers", hero.title)
        assertEquals("From Mon dinner", hero.dishLine)
        assertNull(hero.cookTarget)
        assertFalse(hero.canReroll)
        assertNull(hero.open)
    }

    @Test
    fun aRecipeNightOpensTheRecipe() {
        val hero = tonight(entry("recipe", listOf(dish("r1", "Tacos", "recipe")), mealId = null, recipeId = "r1"))
        assertEquals(CookbookHeroContent.Open.Recipe("r1"), hero.open)
        assertEquals(CookbookHeroContent.CookTarget.Recipe("r1"), hero.cookTarget)
    }

    @Test
    fun aSuggestionOffersTheRecipe() {
        val hero = CookbookHeroContent.of(CookbookHero.Suggestion(recipeCard))
        assertEquals("Nothing planned tonight · how about", hero.eyebrow)
        assertEquals("Miso glazed salmon", hero.title)
        assertEquals("Japanese", hero.dishLine)
        assertTrue(hero.canCook)
        assertFalse(hero.canReroll)
        assertEquals(CookbookHeroContent.Open.Recipe("r1"), hero.open)
    }

    // ---- the week carousel ----------------------------------------------------------

    private fun night(id: String, date: String, status: String = "planned") = WeekEntryDTO(
        id = id, date = date, mealType = "dinner", mealId = "m7", meal = WeekMealSlot("m7", "Shrimp night", 4),
        kind = "meal", status = status,
        dishes = listOf(dish("r2", "Shrimp", "fixed", "main"), dish("r5", "Bok choy", "pick")),
    )

    private fun card(date: String, status: String = "planned") = CookbookHeroContent.night(night("x", date, status), today)

    @Test
    fun eachNightIsNamedByItsDay() {
        assertEquals("Mon · cooked ✓", card("2026-11-30", "cooked").eyebrow)
        assertEquals("Tue · not cooked", card("2026-12-01").eyebrow)
        assertEquals("Tonight · from your plan", card(today).eyebrow)
        assertEquals("Tomorrow", card("2026-12-03").eyebrow)
        assertEquals("Fri · from your plan", card("2026-12-04").eyebrow)
        assertEquals("Tomorrow", card("2026-12-03").dayLabel)
    }

    @Test
    fun onlyTonightCooksAndPastNightsDontReroll() {
        assertTrue(card(today).canCook)
        assertFalse(card("2026-12-03").canCook)
        assertTrue(card("2026-12-03").canReroll)
        assertFalse(card("2026-12-01").canReroll)
        assertEquals(CookbookHeroContent.Open.Meal("m7"), card("2026-12-03").open)
    }

    @Test
    fun theCarouselStartsOnTonight() {
        val week = listOf(night("b", "2026-12-01"), night("c", today), night("d", "2026-12-03"))
        val (slides, start) = CookbookHeroContent.slides(CookbookHero.Tonight(week[1]), week, today)
        assertEquals(listOf("b", "c", "d"), slides.map { it.id })
        assertEquals(1, start)
    }

    @Test
    fun theSuggestionTakesTonightsPlaceWhenNothingIsPlanned() {
        val week = listOf(night("b", "2026-12-01"), night("d", "2026-12-03"))
        val (slides, start) = CookbookHeroContent.slides(CookbookHero.Suggestion(recipeCard), week, today)
        assertEquals(listOf("b", "suggestion", "d"), slides.map { it.id })
        assertEquals(1, start)
    }

    @Test
    fun anEmptyWeekIsTheSingleHero() {
        val (slides, start) = CookbookHeroContent.slides(CookbookHero.Tonight(night("c", today)), emptyList(), today)
        assertEquals(listOf("c"), slides.map { it.id })
        assertEquals(0, start)
    }

    @Test
    fun withNothingTonightItStartsOnTheNextNightElseTheLast() {
        val week = listOf(night("a", "2026-11-30"), night("b", "2026-12-01"), night("d", "2026-12-03"))
        assertEquals(2, CookbookHeroContent.slides(null, week, today).second)
        assertEquals(1, CookbookHeroContent.slides(null, week.take(2), today).second)
    }

    /** A reload keeps the card on screen; a week without it falls back to the start card. */
    @Test
    fun aReloadKeepsTheCardOnScreen() {
        assertEquals(2, CookbookHeroContent.page(listOf("b", "c", "d"), shown = "d", start = 1))
        assertEquals(1, CookbookHeroContent.page(listOf("b", "c", "d"), shown = "gone", start = 1))
        assertEquals(1, CookbookHeroContent.page(listOf("b", "c"), shown = null, start = 1))
        assertEquals(0, CookbookHeroContent.page(listOf("b"), shown = null, start = 4))
    }
}
