package app.waffled.feature.meals

import app.waffled.core.food.PlanEntryKind
import app.waffled.core.food.PlanSlotPick
import app.waffled.core.model.HouseholdWeekStart
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

/**
 * A drafted night can become anything a planned one can: a recipe, a saved meal, a no-recipe
 * night with its line, or a typed dish. Each has to survive the draft, the swap and the apply.
 */
class MealPlanPickTest {

    private val draft = PlanCardDTO(
        date = "2026-12-09", mealType = "dinner", title = "Tacos", recipeId = "r9",
        emoji = "🌮", minutes = 20, servings = 4, note = "Shuffled",
    )
    private val shrimp = RecipeSummary(id = "r1", title = "Honey walnut shrimp", emoji = "🍤", cookTimeMinutes = 25, servings = 4)
    private val plate = MealDTO(id = "m1", name = "BBQ Sunday", servings = 6, isSaved = true, totalMinutes = 90)

    private fun pick(choice: PlanSlotPick.Choice) =
        MealPlanApply.pickedCard(choice, onto = draft, recipes = listOf(shrimp), meals = listOf(plate))

    private fun card(date: String, title: String, recipeId: String? = null, mealId: String? = null) =
        PlanCardDTO(date = date, mealType = "dinner", title = title, recipeId = recipeId, mealId = mealId, minutes = 30, servings = 4)

    // ---- the calendar's write --------------------------------------------------

    @Test
    fun `each choice has its own write`() {
        val date = "2026-12-09"
        assertEquals(MealPlanApply.Op.Set(date, "dinner", recipeId = "r1"), PlanSlotPick.Choice.Recipe("r1").write(date, "dinner"))
        assertEquals(MealPlanApply.Op.SchedulePlate("m1", date, "dinner"), PlanSlotPick.Choice.Meal("m1").write(date, "dinner"))
        assertEquals(
            MealPlanApply.Op.Placeholder(date, "dinner", "eating_out", "Eating out", "Monk’s Café"),
            PlanSlotPick.Choice.Placeholder(PlanEntryKind.EatingOut, "  Monk’s Café ").write(date, "dinner"),
        )
        assertEquals(
            MealPlanApply.Op.Placeholder(date, "dinner", "leftovers", "Leftovers", null),
            PlanSlotPick.Choice.Placeholder(PlanEntryKind.Leftovers, "  ").write(date, "dinner"),
        )
        assertEquals(
            MealPlanApply.Op.Placeholder(date, "lunch", "note", "Takeout Tuesday", null),
            PlanSlotPick.Choice.Typed(" Takeout Tuesday ").write(date, "lunch"),
        )
    }

    // ---- the drafted night -----------------------------------------------------

    @Test
    fun `a picked recipe replaces the drafted dish`() {
        assertEquals(
            PlanCardDTO(
                date = "2026-12-09", mealType = "dinner", title = "Honey walnut shrimp", recipeId = "r1",
                emoji = "🍤", minutes = 25, servings = 4, note = "Your pick",
            ),
            pick(PlanSlotPick.Choice.Recipe("r1")),
        )
    }

    @Test
    fun `a picked meal is a plate card with the plate's own servings`() {
        val c = assertNotNull(pick(PlanSlotPick.Choice.Meal("m1")))
        assertEquals("BBQ Sunday", c.title)
        assertEquals("m1", c.mealId)
        assertNull(c.recipeId)
        assertEquals(6, c.servings)
        assertEquals(90, c.minutes)
    }

    @Test
    fun `a dish the planner doesn't know is no card rather than the wrong one`() {
        assertNull(pick(PlanSlotPick.Choice.Recipe("r-new")))
        assertNull(pick(PlanSlotPick.Choice.Meal("m-new")))
    }

    @Test
    fun `eating out keeps its kind and line`() {
        val c = assertNotNull(pick(PlanSlotPick.Choice.Placeholder(PlanEntryKind.EatingOut, "  Monk’s Café ")))
        assertEquals("Eating out", c.title)
        assertEquals("eating_out", c.kind)
        assertEquals("Monk’s Café", c.detail)
        assertEquals("Monk’s Café", c.note)
        assertEquals(PlanEntryKind.EatingOut.emoji, c.emoji)
        assertNull(c.recipeId)
        assertNull(c.mealId)
        assertNull(c.minutes)
    }

    @Test
    fun `a typed dish is a note`() {
        val c = assertNotNull(pick(PlanSlotPick.Choice.Typed(" Takeout Tuesday ")))
        assertEquals("Takeout Tuesday", c.title)
        assertEquals("note", c.kind)
        assertNull(c.detail)
        assertNull(c.recipeId)
    }

    /** Without its kind the server guesses from the words, and "Takeout Tuesday" reads as eating out. */
    @Test
    fun `applying writes a no-recipe night with its kind`() {
        val out = assertNotNull(pick(PlanSlotPick.Choice.Placeholder(PlanEntryKind.EatingOut, "Monk’s Café")))
        val typed = assertNotNull(pick(PlanSlotPick.Choice.Typed("Takeout Tuesday"))).copy(date = "2026-12-10")
        assertEquals(
            listOf(
                MealPlanApply.Op.Placeholder("2026-12-09", "dinner", "eating_out", "Eating out", "Monk’s Café"),
                MealPlanApply.Op.Placeholder("2026-12-10", "dinner", "note", "Takeout Tuesday", null),
            ),
            MealPlanApply.week(listOf(out, typed), HouseholdWeekStart.Sunday).take(2),
        )
    }

    @Test
    fun `a swap moves the kind and line with the night`() {
        val out = assertNotNull(pick(PlanSlotPick.Choice.Placeholder(PlanEntryKind.EatingOut, "Monk’s Café")))
        val swapped = assertNotNull(
            PlanDraft.swapCards(listOf(out, card("2026-12-10", "Lasagne", "r2")), "2026-12-09", "2026-12-10", emptySet()),
        )
        assertEquals("Lasagne", swapped[0].title)
        assertNull(swapped[0].kind)
        assertNull(swapped[0].detail)
        assertEquals("eating_out", swapped[1].kind)
        assertEquals("Monk’s Café", swapped[1].detail)
    }

    @Test
    fun `changing a picked night starts from its line`() {
        val out = assertNotNull(pick(PlanSlotPick.Choice.Placeholder(PlanEntryKind.EatingOut, "Monk’s Café")))
        assertEquals("Monk’s Café", PlanSlotPick.startingDetail(PlanEntryKind.EatingOut, out.slotCurrent))
        assertNull(draft.slotCurrent)
    }

    @Test
    fun `a no-recipe night carries no source tag`() {
        assertNull(MealPlanApply.sourceTag(assertNotNull(pick(PlanSlotPick.Choice.Placeholder(PlanEntryKind.Leftovers, null)))))
        assertEquals("📖 From library", MealPlanApply.sourceTag(draft))
        assertEquals("🍽️ Saved meal", MealPlanApply.sourceTag(assertNotNull(pick(PlanSlotPick.Choice.Meal("m1")))))
        assertEquals("✨ New dish", MealPlanApply.sourceTag(card("2026-12-09", "Shakshuka")))
    }

    // ---- plates ----------------------------------------------------------------

    @Test
    fun `a drafted week schedules its plate nights`() {
        val ops = MealPlanApply.week(
            listOf(card("2026-12-09", "BBQ Sunday", mealId = "m1"), card("2026-12-10", "Tacos", recipeId = "r9")),
            HouseholdWeekStart.Sunday,
        )
        assertEquals(
            listOf(
                MealPlanApply.Op.SchedulePlate("m1", "2026-12-09", "dinner"),
                MealPlanApply.Op.Set("2026-12-10", "dinner", recipeId = "r9"),
                MealPlanApply.Op.Rebuild("2026-12-06"),
            ),
            ops,
        )
    }

    @Test
    fun `an edited planned plate night stays a plate`() {
        val ops = MealPlanApply.month(
            suggestions = listOf(card("2026-12-09", "Old BBQ", mealId = "copy1")),
            plannedDates = setOf("2026-12-09"), dirty = setOf("2026-12-09"), skipped = emptySet(),
            firstDay = HouseholdWeekStart.Sunday,
        )
        assertEquals(MealPlanApply.Op.SchedulePlate("copy1", "2026-12-09", "dinner"), ops.first())
    }

    @Test
    fun `a plate with no servings of its own takes the night's`() {
        assertEquals(4, MealPlanApply.plateCard("2026-12-09", "dinner", plate.copy(servings = 0), servings = 4).servings)
    }
}
