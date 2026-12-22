package app.waffled.feature.lists

import app.waffled.core.network.WaffledJson
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** The twin of `GroceryProvenanceTests` in `apps/ios/Tests/ToTryAndGroceryTests.swift`. */
class GroceryProvenanceTest {
    private fun src(id: String, title: String, meal: String? = null, pick: Boolean = false) =
        ListItemDTO.Source(recipeId = id, title = title, mealTitle = meal, pick = pick)

    @Test
    fun aHandAddedItemSaysNothing() {
        assertNull(GroceryProvenance.line(emptyList(), emptyMap()))
        assertNull(GroceryProvenance.line(null, emptyMap()))
    }

    @Test
    fun oneSourceNamesTheRecipe() {
        assertEquals(
            GroceryProvenance.Line("Honey walnut shrimp", null),
            GroceryProvenance.line(listOf(src("r1", "Honey walnut shrimp", "Shrimp night")), emptyMap()),
        )
    }

    @Test
    fun aShuffledPickNamesTheMealAndRole() {
        val pick = listOf(src("v1", "Bok choy", "Shrimp night", pick = true))
        assertEquals("Shrimp night · shuffled side", GroceryProvenance.line(pick, mapOf("v1" to "side"))?.text)
        assertEquals("Shrimp night · shuffled pick", GroceryProvenance.line(pick, emptyMap())?.text)
    }

    @Test
    fun severalSourcesAreCombined() {
        assertEquals(
            GroceryProvenance.Line("Combined from 2 recipes", "Shrimp · Tikka masala"),
            GroceryProvenance.line(listOf(src("a", "Shrimp"), src("b", "Tikka masala")), emptyMap()),
        )
    }

    @Test
    fun theHeaderCountsMealsAndChecks() {
        assertEquals("from 4 planned meals · 3 of 17 checked", GroceryProvenance.header(4, 3, 17))
        assertEquals("from 1 planned meal · 0 of 2 checked", GroceryProvenance.header(1, 0, 2))
        assertEquals("1 of 2 checked", GroceryProvenance.header(0, 1, 2))
        assertNull(GroceryProvenance.header(0, 0, 0))
    }

    @Test
    fun picksAreMarkedInTheMealsDishLine() {
        val meal = WaffledJson.decodeFromString<GroceryBoardDTO.Meal>(
            """{"recipeId":null,"mealId":"m1","title":"Shrimp night","emoji":null,"color":"#f00","date":"2026-12-07",
            "mealType":"dinner","recipes":[{"recipeId":"r1","title":"Shrimp","role":"main","source":"fixed"},
            {"recipeId":"v1","title":"Bok choy","role":"side","source":"pick"}]}""",
        )
        assertEquals("Shrimp · Bok choy (this week’s pick)", GroceryProvenance.dishLine(meal))
        assertEquals(mapOf("v1" to "side"), GroceryProvenance.pickRoles(listOf(meal)))
        assertNull(GroceryProvenance.dishLine(meal.copy(recipes = emptyList())))
    }

    @Test
    fun itemsDecodeTheirSources() {
        val item = row("""{"id":"i1","name":"Bok choy","sources":[{"recipeId":"v1","title":"Bok choy","mealTitle":"Shrimp night","pick":true}]}""")
        assertEquals(true, item.sources?.single()?.pick)
    }
}
