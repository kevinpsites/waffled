package app.waffled.feature.rewards

import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The shop's category filter: which chips there are, and what each one leaves on screen. */
class ShopSectionsTest {

    private fun reward(id: String, category: String?) =
        RewardsApi.Reward(id = id, title = id, category = category)

    private val rewards = listOf(
        reward("film", "screen"),
        reward("tablet", "screen"),
        reward("sundae", "treats"),
        reward("mystery", "retired-category"),
        reward("plain", null),
    )

    @Test
    fun `only categories that hold a reward get a chip, in shop order`() {
        assertEquals(
            listOf(ShopCategory.Treats, ShopCategory.Screen, ShopCategory.Other),
            ShopSections.categories(rewards),
        )
        assertTrue(ShopSections.categories(emptyList()).isEmpty())
    }

    @Test
    fun `All shows every category, unknown and missing ones under Other`() {
        val sections = ShopSections.of(rewards, selected = null)
        assertEquals(listOf("sundae"), sections[0].second.map { it.id })
        assertEquals(listOf("film", "tablet"), sections[1].second.map { it.id })
        assertEquals(listOf("mystery", "plain"), sections[2].second.map { it.id })
    }

    @Test
    fun `a chip leaves only its own category`() {
        val sections = ShopSections.of(rewards, selected = "treats")
        assertEquals(listOf(ShopCategory.Treats), sections.map { it.first })
    }

    @Test
    fun `a chip whose category emptied out falls back to All`() {
        assertNull(ShopSections.active("toys", rewards))
        assertEquals("treats", ShopSections.active("treats", rewards))
        assertEquals(3, ShopSections.of(rewards, selected = "toys").size)
    }
}
