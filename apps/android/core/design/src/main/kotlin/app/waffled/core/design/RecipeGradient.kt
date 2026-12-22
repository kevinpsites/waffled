package app.waffled.core.design

import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color

/**
 * Category → hero gradient + fallback emoji, mirroring the kiosk's `GRAD_BY_CATEGORY`.
 *
 * Literal colours are correct here: this is an identity palette that must stay
 * recognisable across themes, like the allergen badges.
 */
object RecipeGradient {

    /** The two stops for a category's tile, top-leading to bottom-trailing. */
    fun stops(category: String?): List<Color> = when (category?.lowercase()) {
        "breakfast" -> listOf(Color(0xFFF3E2C4), Color(0xFFE6C188))
        "dinner" -> listOf(Color(0xFFF6D9C6), Color(0xFFE9B596))
        "snack", "dessert" -> listOf(Color(0xFFECCFA6), Color(0xFFD8A868))
        else -> listOf(Color(0xFFD9E6C2), Color(0xFFA9C585)) // lunch / fallback
    }

    fun brush(category: String?): Brush = Brush.linearGradient(stops(category))

    /** A recipe's course on the same palette: mains warm, sides green, sweets gold. */
    fun courseStops(course: String?): List<Color> = stops(category(course))

    fun courseEmoji(course: String?): String = emoji(category(course))

    private fun category(course: String?): String? = when (course?.lowercase()) {
        "main" -> "dinner"
        "side" -> "lunch"
        "dessert", "snack" -> "dessert"
        else -> course
    }

    fun emoji(category: String?): String = when (category?.lowercase()) {
        "breakfast" -> "🥞"
        "lunch" -> "🥗"
        "dinner" -> "🍝"
        "snack", "dessert" -> "🍪"
        else -> "🍽️"
    }
}
