package app.waffled.core.model

import kotlin.math.abs

/** The names people type for what a goal counts ("hours", "books"), in the singular when there is one. */
object UnitNames {
    /** Words whose singular keeps the "ie" that most "-ies" plurals trade for a "y". */
    private val KEEPS_IE = setOf("movies", "calories", "cookies", "pies", "smoothies", "brownies", "selfies", "ties")
    private val ES_PLURALS = listOf("sses", "xes", "ches", "shes")
    private val NOT_PLURAL = listOf("ss", "us", "is")

    fun singular(unit: String): String {
        val word = unit.lowercase()
        return when {
            word.length < 2 || !word.endsWith("s") || NOT_PLURAL.any(word::endsWith) -> unit
            word.endsWith("ies") && word !in KEEPS_IE -> unit.dropLast(3) + "y"
            ES_PLURALS.any(word::endsWith) -> unit.dropLast(2)
            else -> unit.dropLast(1)
        }
    }

    /** [unit] as it reads after [amount]: "hour" for exactly one, else as typed. */
    fun label(unit: String?, amount: Double): String {
        val name = unit?.trim().orEmpty()
        return if (abs(amount - 1) < 0.001) singular(name) else name
    }
}
