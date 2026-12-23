package app.waffled.feature.recipes

import app.waffled.core.network.WaffledJson
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The Kotlin twin of `CookbookMealPicksTests` in `apps/ios/Tests/CookbookTests.swift`. */
class MealPicksTest {

    private fun meal(slots: String?): MealDTO = WaffledJson.decodeFromString(
        """{"id":"m7","name":"Honey Walnut Shrimp night","servings":4,"recipeCount":2,"templateId":"t7",
         "recipes":[{"recipeId":"r2","title":"Honey walnut shrimp","role":"main","sortOrder":0,"prepTimeMinutes":10},
                    {"recipeId":"r3","title":"White rice","role":"side","sortOrder":2,"cookTimeMinutes":20}]
         ${slots?.let { ",\"slots\":$it" }.orEmpty()}}""",
    )

    /** Fixed at 0 and 2, a two-pick veg pool at 1 that happens to re-pick the rice. */
    private val slotsJson =
        """[{"kind":"fixed","id":"r2","role":"main","sortOrder":0,"recipeId":"r2","title":"Honey walnut shrimp"},
            {"kind":"pool","id":"s1","role":"side","sortOrder":1,"pickCount":2,"pool":{"kind":"tag","value":"veg"},
             "avoidLastPick":true,"poolRecipes":[{"id":"r5","title":"Bok choy"}],
             "picks":[{"index":1,"recipeId":"r3","title":"White rice","locked":false},
                      {"index":0,"recipeId":"r5","title":"Bok choy","emoji":"🥬","locked":true}]},
            {"kind":"fixed","id":"r3","role":"side","sortOrder":2,"recipeId":"r3","title":"White rice"}]"""

    @Test
    fun decodesPoolSlotsWithTheirPicks() {
        val pool = assertNotNull(meal(slotsJson).slots?.first { it.kind == "pool" })
        assertEquals(listOf("r3", "r5"), pool.picks?.map { it.recipeId })
        assertEquals(true, pool.picks?.last()?.locked)
    }

    @Test
    fun thePlateToCookIncludesPicksInSlotOrderDeduped() {
        val plate = meal(slotsJson).withPoolPicks
        assertEquals(listOf("r2", "r5", "r3"), plate.recipes.map { it.recipeId })
        assertEquals(listOf(0, 1, 2), plate.recipes.map { it.sortOrder })
        assertEquals(listOf("main", "side", "side"), plate.recipes.map { it.role })
        assertEquals("Bok choy", plate.recipes[1].title)
        // The re-picked rice keeps the fixed dish's fuller row.
        assertEquals(20, plate.recipes[2].cookTimeMinutes)
        assertEquals(3, plate.recipeCount)
        assertEquals(listOf("🥬"), plate.emojis)
    }

    @Test
    fun cookModeForTheMealCooksThePick() {
        val plate = meal(slotsJson).withPoolPicks
        val method = CookMethod(title = "x", steps = emptyList(), ingredients = emptyList())
        val session = assertNotNull(CookSession.plate(plate, mapOf("r2" to method, "r3" to method, "r5" to method)))
        assertTrue(session.dishes.any { it.id == "r5" })
    }

    /** An older server sends no slots: the plate is the fixed dishes, unchanged. */
    @Test
    fun aMealWithoutSlotsIsUnchanged() {
        val m = meal(null)
        assertNull(m.slots)
        assertEquals(m, m.withPoolPicks)
    }

    /** One slot this build can't read is dropped; the meal still loads. */
    @Test
    fun anUnreadableSlotDoesNotFailTheMeal() {
        val m = meal(
            """[{"kind":"pool","id":"s1","role":null,"sortOrder":1,"picks":[{"index":0,"recipeId":"r5"}]},
                {"kind":{}},
                {"kind":"pool","id":"s2","sortOrder":"late","picks":"nope"}]""",
        )
        assertEquals(1, m.slots?.size)
        assertEquals(listOf("r2", "r5", "r3"), m.withPoolPicks.recipes.map { it.recipeId })
        assertEquals("side", m.withPoolPicks.recipes[1].role)
    }
}
