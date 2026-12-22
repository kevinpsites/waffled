package app.waffled.core.food

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * What the Cookbook hands back when it is opened to fill a night. The picker lives in the
 * recipes feature; the Plan and Weekly Planning only see this, injected by the app.
 */
object PlanSlotPick {

    sealed interface Choice {
        data class Recipe(val id: String) : Choice
        data class Meal(val id: String) : Choice

        /** A night with no recipe, and its one optional line. */
        data class Placeholder(val kind: PlanEntryKind, val detail: String?) : Choice

        /** A dish that's in no recipe, named as typed: a note night with that title. */
        data class Typed(val text: String) : Choice

        companion object {
            fun of(card: CookbookCard): Choice = when (card) {
                is CookbookRecipeCard -> Recipe(card.id)
                is CookbookMealCard -> Meal(card.id)
            }
        }
    }

    /** The night being changed. */
    data class Current(val kind: PlanEntryKind, val detail: String?) {
        constructor(entry: WeekEntryDTO) : this(PlanEntryKind.of(entry), entry.detail)
    }

    val placeholders = listOf(PlanEntryKind.EatingOut, PlanEntryKind.Leftovers, PlanEntryKind.TryNew)

    /** The one optional line a placeholder night asks for; the web picker asks the same. */
    data class Ask(val label: String, val hint: String)

    fun ask(kind: PlanEntryKind): Ask = when (kind) {
        PlanEntryKind.EatingOut -> Ask("Where are you eating?", "Monk’s Café")
        PlanEntryKind.Leftovers -> Ask("What’s left over?", "Sunday’s chili")
        PlanEntryKind.TryNew -> Ask("What do you want to try?", "Shakshuka")
        else -> Ask(kind.label, "")
    }

    /** The line the question starts from: the changed night's own, when it is the same kind. */
    fun startingDetail(kind: PlanEntryKind, current: Current?): String =
        current?.takeIf { it.kind == kind }?.detail.orEmpty()

    /** "Add a dinner · Tue Dec 8", or "Change dinner · …" when it replaces the night. */
    fun title(mealType: String, date: String, change: Boolean): String {
        val day = runCatching { LocalDate.parse(date).format(DAY) }.getOrDefault(date)
        val meal = mealType.lowercase()
        return if (change) "Change $meal · $day" else "Add a $meal · $day"
    }

    private val DAY = DateTimeFormatter.ofPattern("EEE MMM d", Locale.US)
}
