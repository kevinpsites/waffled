package app.waffled.feature.recipes

import kotlin.math.abs
import kotlin.math.floor
import kotlin.math.round

/** The recipe page's unit switch. [stored] is what the device remembers. */
enum class MeasureSystem(val label: String, val stored: String) { Us("US", "us"), Metric("Metric", "metric") }

/**
 * US and metric amounts, ported from iOS `RecipeUnits` (and web `units.ts`): the same factors,
 * rounding and fraction snapping, so every client shows the same amount. Only volume and weight
 * convert; counts and unknown units pass through as written.
 */
object RecipeUnits {
    data class Quantity(val amount: Double, val unit: String?)

    /** The per-device choice; empty until someone flips the switch. */
    const val STORAGE_KEY = "waffled.recipeUnits"

    private enum class Kind { Volume, Weight }

    /** [base] is millilitres or grams. */
    private data class Def(val system: MeasureSystem, val kind: Kind, val base: Double)

    private const val TSP = 4.92892
    private const val TBSP = 14.7868
    private const val CUP = 236.588
    private const val OZ = 28.3495
    private const val LB = 453.592

    private val aliases: Map<String, Def> = buildMap {
        fun def(system: MeasureSystem, kind: Kind, base: Double, vararg names: String) =
            names.forEach { put(it, Def(system, kind, base)) }

        fun us(base: Double, vararg names: String) = def(MeasureSystem.Us, Kind.Volume, base, *names)
        us(TSP, "tsp", "tsps", "teaspoon", "teaspoons")
        us(TBSP, "tbsp", "tbsps", "tbs", "tbl", "tablespoon", "tablespoons")
        us(29.5735, "floz", "fluidounce", "fluidounces")
        us(CUP, "c", "cup", "cups")
        us(473.176, "pt", "pint", "pints")
        us(946.353, "qt", "quart", "quarts")
        us(3785.41, "gal", "gallon", "gallons")
        def(MeasureSystem.Us, Kind.Weight, OZ, "oz", "ounce", "ounces")
        def(MeasureSystem.Us, Kind.Weight, LB, "lb", "lbs", "pound", "pounds")
        def(MeasureSystem.Metric, Kind.Volume, 1.0, "ml", "milliliter", "milliliters", "millilitre", "millilitres")
        def(MeasureSystem.Metric, Kind.Volume, 1000.0, "l", "liter", "liters", "litre", "litres")
        def(MeasureSystem.Metric, Kind.Weight, 1.0, "g", "gr", "gram", "grams")
        def(MeasureSystem.Metric, Kind.Weight, 1000.0, "kg", "kilogram", "kilograms")
    }

    private fun lookup(unit: String?): Def? {
        val raw = unit?.trim().orEmpty()
        return when (raw) {
            "" -> null
            // Recipe shorthand, which lowercasing would merge.
            "T" -> aliases["tbsp"]
            "t" -> aliases["tsp"]
            else -> aliases[raw.lowercase().filterNot { it == '.' || it.isWhitespace() }]
        }
    }

    fun system(unit: String?): MeasureSystem? = lookup(unit)?.system

    /** The fractions a US recipe is written in: eighths plus thirds. */
    private val nice = listOf(0.0, 1.0 / 8, 1.0 / 4, 1.0 / 3, 3.0 / 8, 1.0 / 2, 5.0 / 8, 2.0 / 3, 3.0 / 4, 7.0 / 8, 1.0)

    private fun snap(n: Double): Double {
        val whole = floor(n)
        val out = whole + nice.minBy { abs(it - (n - whole)) }
        return if (out > 0) out else 1.0 / 8
    }

    private fun twoDp(n: Double) = halfUp(n * 100) / 100

    /** `kotlin.math.round` rounds halves to even; the other clients round them up. */
    private fun halfUp(n: Double) = floor(n + 0.5)

    private fun toMetric(base: Double, kind: Kind): Quantity {
        val (small, big) = if (kind == Kind.Volume) "ml" to "l" else "g" to "kg"
        if (base >= 1000) return Quantity(twoDp(base / 1000), big)
        return Quantity(if (base < 50) halfUp(base) else halfUp(base / 5) * 5, small)
    }

    private fun toUs(base: Double, kind: Kind): Quantity {
        if (kind == Kind.Weight) {
            return if (base >= LB) Quantity(snap(base / LB), "lb") else Quantity(snap(base / OZ), "oz")
        }
        if (base < 15) return Quantity(snap(base / TSP), "tsp")
        if (base < 60) return Quantity(snap(base / TBSP), "tbsp")
        val cups = snap(base / CUP)
        return Quantity(cups, if (cups > 1) "cups" else "cup")
    }

    fun convert(amount: Double, unit: String?, target: MeasureSystem): Quantity {
        val d = lookup(unit)?.takeIf { it.system != target } ?: return Quantity(amount, unit)
        val base = amount * d.base
        return if (target == MeasureSystem.Metric) toMetric(base, d.kind) else toUs(base, d.kind)
    }

    /** "2 cups", "475 ml", or "" with no amount. Scales first so a conversion rounds once. */
    fun format(amount: Double?, unit: String?, ratio: Double = 1.0, system: MeasureSystem? = null): String {
        val scaled = (amount ?: return "") * ratio
        val out = system?.let { convert(scaled, unit, it) } ?: Quantity(scaled, unit)
        val n = if (system(out.unit) == MeasureSystem.Metric) decimal(out.amount) else RecipeAmount.format(out.amount)
        if (n.isEmpty()) return ""
        return out.unit?.takeIf { it.isNotEmpty() }?.let { "$n ${inflect(it, out.amount)}" } ?: n
    }

    private val inflections: Map<String, Pair<String, String>> = listOf(
        "cup", "pint", "quart", "gallon", "teaspoon", "tablespoon", "ounce", "pound", "lb", "gram",
        "kilogram", "milliliter", "millilitre", "liter", "litre",
    ).map { it to "${it}s" }.flatMap { pair -> listOf(pair.first to pair, pair.second to pair) }.toMap()

    /** Written-out units and lb/lbs follow the amount; abbreviations stay as written. */
    fun inflect(unit: String, amount: Double): String {
        val pair = inflections[unit] ?: return unit
        return if (round(amount * 1000) / 1000 > 1) pair.second else pair.first
    }

    private fun decimal(n: Double): String {
        val v = twoDp(n)
        return if (v == floor(v)) v.toLong().toString() else v.toString()
    }

    /** The system most of a recipe's measured ingredients are written in (US on a tie or none). */
    fun recipeSystem(units: List<String?>): MeasureSystem {
        val systems = units.mapNotNull(::system)
        val metric = systems.count { it == MeasureSystem.Metric }
        return if (metric > systems.size - metric) MeasureSystem.Metric else MeasureSystem.Us
    }

    /** What the switch shows: the stored choice, else the recipe as written. */
    fun displayed(stored: String, units: List<String?>): MeasureSystem =
        MeasureSystem.entries.firstOrNull { it.stored == stored } ?: recipeSystem(units)
}

/**
 * A method step's ingredient tags. A step names ingredients as free text; the amounts in it
 * follow the servings stepper and the unit switch like the ingredient list does.
 */
object StepChipText {
    private val quantity =
        Regex("""^\s*(\d+\s+\d+\s*/\s*\d+|\d+\s*/\s*\d+|\d*\s*[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?)\s+(.+)$""")

    private val glyphs = mapOf(
        '¼' to 0.25, '½' to 0.5, '¾' to 0.75, '⅓' to 1.0 / 3, '⅔' to 2.0 / 3,
        '⅛' to 0.125, '⅜' to 0.375, '⅝' to 0.625, '⅞' to 0.875,
    )

    fun label(chip: String, ingredients: List<RecipeIngredientDTO>, ratio: Double, system: MeasureSystem?): String {
        val text = chip.trim()
        // A bare name is how the editor writes a pick with no per-step amount.
        ingredients.firstOrNull { it.name.trim().equals(text, ignoreCase = true) }?.let { row ->
            val amount = RecipeUnits.format(row.amount, row.unit, ratio, system)
            return if (amount.isEmpty()) chip else "$amount $text"
        }
        val match = quantity.find(text) ?: return chip
        val amount = parse(match.groupValues[1]) ?: return chip
        var rest = match.groupValues[2]
        var unit: String? = null
        val words = rest.split(' ').filter { it.isNotEmpty() }
        if (words.size >= 3 && words[0].startsWith("fl", ignoreCase = true) && RecipeUnits.system(words[0] + words[1]) != null) {
            unit = "${words[0]} ${words[1]}"
            rest = words.drop(2).joinToString(" ")
        } else if (words.size >= 2 && RecipeUnits.system(words[0]) != null) {
            unit = words[0]
            rest = words.drop(1).joinToString(" ")
        }
        val formatted = RecipeUnits.format(amount, unit, ratio, system)
        return if (formatted.isEmpty()) chip else "$formatted $rest"
    }

    /** "1", "1.5", "1/2", "1 1/2", "½", "1½". */
    fun parse(s: String): Double? {
        val t = s.trim()
        glyphs[t.lastOrNull()]?.let { fraction ->
            val whole = t.dropLast(1).trim()
            return if (whole.isEmpty()) fraction else whole.toDoubleOrNull()?.plus(fraction)
        }
        if ('/' !in t) return t.toDoubleOrNull()
        val parts = t.split('/').map { it.trim() }
        val denominator = parts.getOrNull(1)?.toDoubleOrNull()?.takeIf { parts.size == 2 && it != 0.0 } ?: return null
        val left = parts[0].split(' ').filter { it.isNotEmpty() }.map { it.toDoubleOrNull() ?: return null }
        return when (left.size) {
            1 -> left[0] / denominator
            2 -> left[0] + left[1] / denominator
            else -> null
        }
    }
}
