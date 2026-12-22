package app.waffled.feature.recipes

import app.waffled.core.food.CookbookBrowseResult
import app.waffled.core.food.CookbookCard
import app.waffled.core.food.CookbookHero
import app.waffled.core.food.CookbookHome
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.CookbookRow
import app.waffled.core.food.WeekEntryDTO
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** `CookbookDecodingTests` on iOS, minus the cases `FoodApiTest` already pins. */
class CookbookDecodingTest {
    @Test
    fun aRecipeCardKeepsItsRatingsAndBadge() {
        val r = recipeCard
        assertEquals("recipe:r1", r.key)
        assertEquals(listOf("Seafood", "Main"), r.tags)
        assertEquals(4, r.ratings?.taste)
        assertEquals("Keep it?", r.badgeText)
        assertTrue(r.toTry)
    }

    @Test
    fun aMealCardKeepsItsPools() {
        val m = mealCard
        assertEquals("meal:m1", m.key)
        assertEquals(2, m.dishes.size)
        assertEquals("Green veg", m.pools.first().label)
    }

    @Test
    fun aSparseRecipeCardStillDecodes() {
        val r = decode<CookbookCard>(
            """{"type":"recipe","id":"r9","title":"Toast","cookedCount":0,"toTry":false,"isFavorite":false}""",
        )
        assertIs<CookbookRecipeCard>(r)
        assertTrue(r.tags.isEmpty())
        assertNull(r.totalMinutes)
        assertNull(r.badgeText)
    }

    @Test
    fun anUnknownCardTypeDropsOnlyThatItem() {
        val row = decode<CookbookRow>(
            """{"key":"to_try","kind":"shelf","title":"To try","rule":"Captured","collectionId":null,"count":3,
               "items":[$RECIPE_CARD_JSON,{"type":"video","id":"v1"},$MEAL_CARD_JSON]}""",
        )
        assertEquals(listOf("recipe:r1", "meal:m1"), row.items.map { it.key })
        assertEquals(3, row.count)
    }

    @Test
    fun aSuggestionHeroAndANullHero() {
        val suggested = decode<CookbookHome>(
            """{"today":"2026-12-02","hero":{"kind":"suggestion","recipe":$RECIPE_CARD_JSON},"rows":[],"rowOptions":[]}""",
        )
        assertEquals("r1", assertIs<CookbookHero.Suggestion>(suggested.hero).recipe.id)
        val none = decode<CookbookHome>("""{"today":"2026-12-02","hero":null,"rows":[],"rowOptions":[]}""")
        assertNull(none.hero)
        assertTrue(none.week.isEmpty())
        assertNull(none.filterOptions)
    }

    @Test
    fun browseCarriesTheServersFilterOptions() {
        val b = decode<CookbookBrowseResult>(
            """{"set":"shelf:not_lately","label":"Smart shelf","title":"Haven't made lately","rule":"r","count":1,
               "items":[$RECIPE_CARD_JSON],"filterOptions":{"courses":["main"],"cuisines":["Italian"],"tags":["Rice"]}}""",
        )
        assertEquals(CookbookSet.Shelf("not_lately"), CookbookSet.parse(b.set))
        assertEquals(listOf("Rice"), b.filterOptions?.tags)
    }

    @Test
    fun aWeekEntryWithoutTheNewFieldsStillDecodes() {
        val e = decode<WeekEntryDTO>(
            """{"id":"e2","date":"2026-12-02","mealType":"dinner","title":"Tacos","recipeId":"r1","recipe":null,"cook":null}""",
        )
        assertNull(e.kind)
        assertNull(e.dishes)
    }
}
