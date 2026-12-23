package app.waffled.feature.meals

import org.junit.Test
import kotlin.test.assertEquals

/** The small tags under a drafted night, which the week and month word differently. */
class PlanReviewNightTest {

    private val card = PlanCardDTO(date = "2026-12-08", mealType = "dinner", title = "Tacos", minutes = 30, note = "Quick")

    @Test
    fun `a week night says how long and where from`() {
        assertEquals("TUE DEC 8", PlanReviewNight.week(card).day)
        assertEquals(listOf("🕐 30m", "✨ New dish"), PlanReviewNight.week(card).tags)
        assertEquals(listOf("🕐 30m", "📖 From library"), PlanReviewNight.week(card.copy(recipeId = "r")).tags)
        assertEquals(listOf("🕐 30m", "🍽️ Saved meal"), PlanReviewNight.week(card.copy(mealId = "m")).tags)
    }

    @Test
    fun `a month night folds in its note, or that it was already planned`() {
        fun tags(card: PlanCardDTO, wasPlanned: Boolean = false) = PlanReviewNight.month(card, wasPlanned).tags
        assertEquals(listOf("🕐 30m", "✨ Special", "Quick"), tags(card))
        assertEquals(listOf("🕐 30m", "📖 Library", "Was planned"), tags(card.copy(recipeId = "r"), wasPlanned = true))
        assertEquals(listOf("🕐 30m", "🍽️ Saved meal", "Quick"), tags(card.copy(mealId = "m")))
    }

    @Test
    fun `a night with no recipe on purpose claims no source`() {
        val out = card.copy(minutes = null, kind = "eating_out", note = "Monk’s Café")
        assertEquals(emptyList(), PlanReviewNight.week(out).tags)
        assertEquals(listOf("Monk’s Café"), PlanReviewNight.month(out, wasPlanned = false).tags)
        assertEquals(emptyList(), PlanReviewNight.month(out.copy(note = ""), wasPlanned = false).tags)
    }
}
