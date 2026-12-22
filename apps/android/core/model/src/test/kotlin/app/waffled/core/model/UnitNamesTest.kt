package app.waffled.core.model

import kotlin.test.Test
import kotlin.test.assertEquals

class UnitNamesTest {
    @Test
    fun `a plural unit goes to its singular`() {
        val cases = mapOf(
            "hours" to "hour",
            "miles" to "mile",
            "pages" to "page",
            "glasses" to "glass",
            "boxes" to "box",
            "lunches" to "lunch",
            "dishes" to "dish",
            "stories" to "story",
            "movies" to "movie",
            "calories" to "calorie",
            "pies" to "pie",
            "Movies" to "Movie",
        )
        cases.forEach { (plural, one) -> assertEquals(one, UnitNames.singular(plural), plural) }
    }

    @Test
    fun `a unit that is not a plural is left alone`() {
        listOf("km", "min", "fitness", "s", "", "chorus").forEach { assertEquals(it, UnitNames.singular(it)) }
    }

    @Test
    fun `only exactly one is singular`() {
        assertEquals("hour", UnitNames.label("hours", 1.0))
        assertEquals("hours", UnitNames.label("hours", 1.5))
        assertEquals("hours", UnitNames.label("hours", 0.0))
        assertEquals("", UnitNames.label(null, 1.0))
    }
}
