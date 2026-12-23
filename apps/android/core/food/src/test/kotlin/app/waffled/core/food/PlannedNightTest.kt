package app.waffled.core.food

import kotlin.test.Test
import kotlin.test.assertEquals

/** From `apps/ios/Tests/PlanWeekTests.swift` and `CookbookTests.swift` (the slot picker). */
class PlannedNightTest {
    private fun entry(kind: String? = null, recipeId: String? = null, mealId: String? = null, title: String? = null, detail: String? = null) =
        WeekEntryDTO("e", "2026-12-08", "dinner", title = title, recipeId = recipeId, mealId = mealId, kind = kind, detail = detail)

    @Test
    fun theServersKindWinsUnlessItsRecipeIsGone() {
        assertEquals(PlanEntryKind.EatingOut, PlanEntryKind.of(entry("eating_out", title = "Leftovers")))
        assertEquals(PlanEntryKind.Note, PlanEntryKind.of(entry("recipe", title = "Old chili")))
        assertEquals(PlanEntryKind.Note, PlanEntryKind.of(entry("meal")))
        assertEquals(PlanEntryKind.Meal, PlanEntryKind.of(entry("meal", mealId = "m")))
    }

    @Test
    fun anOlderServersKindIsInferred() {
        assertEquals(PlanEntryKind.Meal, PlanEntryKind.of(entry(mealId = "m", title = "Takeout Tuesday")))
        assertEquals(PlanEntryKind.Leftovers, PlanEntryKind.of(entry(title = " leftovers ")))
        assertEquals(PlanEntryKind.EatingOut, PlanEntryKind.of(entry(title = "Ordering in")))
        assertEquals(PlanEntryKind.EatingOut, PlanEntryKind.of(entry(title = "Take-out")))
        assertEquals(PlanEntryKind.TryNew, PlanEntryKind.of(entry(title = "Try something new")))
        assertEquals(PlanEntryKind.Note, PlanEntryKind.of(entry(title = "Grandma's leftovers pie")))
        assertEquals(PlanEntryKind.Note, PlanEntryKind.of(entry("from_the_future", title = "Pizza")))
    }

    @Test
    fun theQuestionStartsFromTheSameKindsLine() {
        val current = PlanSlotPick.Current(entry("eating_out", detail = "Monk’s Café"))
        assertEquals("Monk’s Café", PlanSlotPick.startingDetail(PlanEntryKind.EatingOut, current))
        assertEquals("", PlanSlotPick.startingDetail(PlanEntryKind.Leftovers, current))
        assertEquals("", PlanSlotPick.startingDetail(PlanEntryKind.EatingOut, null))
    }

    @Test
    fun theTitleNamesTheSlot() {
        assertEquals("Add a dinner · Tue Dec 8", PlanSlotPick.title("dinner", "2026-12-08", change = false))
        assertEquals("Change lunch · Wed Dec 9", PlanSlotPick.title("Lunch", "2026-12-09", change = true))
    }
}
