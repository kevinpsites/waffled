package app.waffled.feature.lists

import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The week's-meals card and the by-meal headers. */
class MealsRecapTest {

    private fun slot(rid: String, type: String?, date: String) = meal(rid, rid, date).copy(mealType = type)

    @Test
    fun `the segments are the planned types in breakfast to snack order`() {
        val meals = listOf(slot("a", "dinner", "2026-12-22"), slot("b", "breakfast", "2026-12-22"))
        assertEquals(listOf("breakfast", "dinner"), MealsRecap.types(meals))
    }

    @Test
    fun `a type nobody planned falls back to the first planned one`() {
        val meals = listOf(slot("a", "lunch", "2026-12-22"))
        assertEquals("lunch", MealsRecap.effectiveType("dinner", meals))
        assertEquals("dinner", MealsRecap.effectiveType("dinner", emptyList()))
    }

    @Test
    fun `the rows are one type, earliest first, each recipe once`() {
        val meals = listOf(
            slot("soup", "dinner", "2026-12-24"),
            slot("tacos", "dinner", "2026-12-22"),
            slot("soup", "dinner", "2026-12-23"),
            slot("eggs", "breakfast", "2026-12-22"),
        )
        val rows = MealsRecap.rows("dinner", meals)
        assertEquals(listOf("tacos", "soup"), rows.map { it.recipeId })
        assertEquals("2026-12-23", rows[1].date)
    }

    @Test
    fun `a date reads as its weekday`() {
        assertEquals("Tue", MealsRecap.weekday("2026-12-22"))
        assertEquals("Tue", MealsRecap.weekday("2026-12-22T00:00:00Z"))
        assertEquals("", MealsRecap.weekday("nope"))
    }

    @Test
    fun `the heading names the week on screen`() {
        assertEquals("THIS WEEK’S MEALS", MealsRecap.title(0, "2026-12-20"))
        assertEquals("NEXT WEEK’S MEALS", MealsRecap.title(1, "2026-12-27"))
        assertEquals("MEALS · LAST WEEK", MealsRecap.title(-1, "2026-12-13"))
        assertEquals("MEALS · WEEK OF JAN 3", MealsRecap.title(2, "2027-01-03"))
    }

    @Test
    fun `start over is offered only when one of this week's own rows is ticked`() {
        val typed = sectioned("i1", "Milk", null).copy(checked = true)
        assertFalse(MealsRecap.canStartOver(listOf(typed)))
        assertTrue(MealsRecap.canStartOver(listOf(typed, typed.copy(id = "i2", weekStart = "2026-12-20"))))
    }

    @Test
    fun `a by-meal header carries the kind, the name and the dish count`() {
        val planned = MealHeader.of(MealGroup(meal = meal("r1", "Tacos")))
        assertEquals("DINNER", planned.tag)
        assertEquals("Tacos", planned.title)
        assertNull(planned.dishes)

        val plated = MealHeader.of(MealGroup(meal = platedMeal("m1", "Sunday", listOf("a", "b"))))
        assertEquals("· 2 dishes", plated.dishes)

        assertEquals("PLATE", MealHeader.of(MealGroup(unscheduledMeal = offPlanMeal("m2", "BBQ", listOf("a")))).tag)
        assertEquals("UNSCHEDULED", MealHeader.of(MealGroup(unscheduled = offPlan("r2", "Guac"))).tag)
        assertEquals(null to "Staples & extras", MealHeader.of(MealGroup()).let { it.tag to it.title })
    }
}
