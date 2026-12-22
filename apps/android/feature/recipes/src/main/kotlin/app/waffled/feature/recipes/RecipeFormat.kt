package app.waffled.feature.recipes

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.roundToInt

/**
 * Whole-number + common-fraction amount formatting (½ ¼ ¾ ⅓ ⅔ and the eighths), shared by the detail
 * screen, the grocery picker and cook mode — the Kotlin port of `RecipeAmount` in
 * `apps/ios/.../Features/Meals/RecipeDetailView.swift`.
 *
 * Recipes are written in fractions and the database stores doubles; "0.5 cup flour" is a
 * spreadsheet, not a recipe.
 */
object RecipeAmount {

    /** Matched before rounding: 0.125 and 0.13 share the same cents. */
    private val eighths = mapOf(0.125 to "⅛", 0.375 to "⅜", 0.625 to "⅝", 0.875 to "⅞")

    fun format(n: Double?): String {
        if (n == null || n <= 0) return ""
        val whole = floor(n).toInt()
        val fraction = n - whole
        val cents = (fraction * 100).roundToInt()
        val glyph = eighths.entries.firstOrNull { abs(it.key - fraction) < 0.004 }?.value ?: when (cents) {
            50 -> "½"
            25 -> "¼"
            75 -> "¾"
            33 -> "⅓"
            67 -> "⅔"
            else -> null
        }
        if (glyph != null) return if (whole > 0) "$whole$glyph" else glyph
        if (cents == 0 || cents == 100) return n.roundToInt().toString()
        val trimmed = (n * 100).roundToInt() / 100.0
        // Drop a trailing ".0" — "1.2", never "1.20" and never "2.0".
        return if (trimmed == floor(trimmed)) trimmed.toInt().toString() else trimmed.toString()
    }

    private val commaDecimal = Regex("""\d*,\d+""")
    private val thousands = Regex("""[1-9]\d{0,2},\d{3}""")
    private val readable = Regex("""[\d.\s/¼½¾⅓⅔⅛⅜⅝⅞]+""")

    /**
     * What someone typed: "1.5", "0,5", "1/2", "1 1/2", "1½". Null when it is no one number,
     * which includes "1,250": a thousand to one cook and one and a quarter to another.
     */
    fun parse(typed: String): Double? {
        val text = typed.trim().replace('⁄', '/')
        val number = if (commaDecimal.matches(text) && !thousands.matches(text)) text.replace(',', '.') else text
        return if (readable.matches(number)) StepChipText.parse(number) else null
    }

    /** The whole "1½ cup" line, amount and unit together. */
    fun line(amount: Double?, unit: String?): String {
        val a = format(amount)
        if (a.isEmpty()) return ""
        return unit?.takeIf { it.isNotBlank() }?.let { "$a $it" } ?: a
    }

    /** "1h 15m" — how a cook says a duration. */
    fun minutes(total: Int?): String = MealBuilderModel.hoursMinutes(total)
}
