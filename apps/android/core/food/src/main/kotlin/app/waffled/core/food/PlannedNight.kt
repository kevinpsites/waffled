package app.waffled.core.food

import kotlinx.serialization.Serializable

// A planned slot as every surface reads it: the Plan, the Cookbook hero, Today and Weekly
// Planning. Ported from `WaffledAPI.WeekEntryDTO`.

/** Who is cooking a planned slot. */
@Serializable
data class WeekCookDTO(
    val personId: String? = null,
    val name: String? = null,
    val avatarEmoji: String? = null,
    val colorHex: String? = null,
)

/** The recipe behind a recipe-backed slot, as the week endpoint inlines it. */
@Serializable
data class WeekRecipeInfo(
    val title: String? = null,
    val emoji: String? = null,
    val category: String? = null,
    val prepTimeMinutes: Int? = null,
    val cookTimeMinutes: Int? = null,
    val servings: Int? = null,
    val imageUrl: String? = null,
)

/** One dish on a plate, as the week endpoint inlines it. */
@Serializable
data class WeekMealDish(
    val recipeId: String,
    val title: String? = null,
    val emoji: String? = null,
    val role: String = "",
    val sortOrder: Int = 0,
)

/**
 * The plate behind a meal-backed slot.
 *
 * [name] is nullable because an entry can point at a soft-deleted plate, which the server
 * sends as `name: null`; required, that one row would fail the whole week.
 */
@Serializable
data class WeekMealSlot(
    val id: String,
    val name: String? = null,
    val servings: Int? = null,
    val recipes: List<WeekMealDish> = emptyList(),
)

/** One recipe on a planned night. [source] is `recipe` | `fixed` | `pick`. */
@Serializable
data class NightDish(
    val recipeId: String,
    val title: String? = null,
    val emoji: String? = null,
    val imageUrl: String? = null,
    val course: String? = null,
    val role: String? = null,
    val source: String = "recipe",
    val slotId: String? = null,
    val pickIndex: Int? = null,
    val locked: Boolean? = null,
)

/**
 * One slot in the planned week. It points at EITHER a recipe ([recipeId]) or a Meal Builder
 * plate ([mealId]), or neither (leftovers, eating out, a note).
 *
 * Never decide what a slot means by testing [recipeId] alone: it is null for a plate. Use
 * [isMealBacked], or [PlanEntryKind.of].
 */
@Serializable
data class WeekEntryDTO(
    val id: String,
    val date: String,
    val mealType: String,
    val title: String? = null,
    val recipeId: String? = null,
    val mealId: String? = null,
    val meal: WeekMealSlot? = null,
    val recipe: WeekRecipeInfo? = null,
    val cook: WeekCookDTO? = null,
    /** `recipe|meal|leftovers|eating_out|try_new|note`; absent from an older server. */
    val kind: String? = null,
    /** The night's one line: where you're eating, what's left over. */
    val detail: String? = null,
    /** `planned` | `cooked`. */
    val status: String? = null,
    /** The night expanded into recipes: fixed dishes plus shuffled picks. Null = an older server. */
    val dishes: List<NightDish>? = null,
) {
    /** The recipe title, the plate's name, the free-text title, or a placeholder. */
    val displayTitle: String
        get() = recipe?.title ?: meal?.name ?: title ?: "Planned meal"

    val isMealBacked: Boolean get() = mealId != null

    /** How many dishes the plate has (0 for an ordinary single-recipe slot). */
    val dishCount: Int get() = meal?.recipes?.size ?: 0

    /** Whether tapping this slot has a recipe or a plate to open. */
    val isOpenable: Boolean get() = recipeId != null || isMealBacked

    val displayEmoji: String get() = recipe?.emoji ?: meal?.recipes?.firstOrNull()?.emoji ?: "🍽️"

    /**
     * This entry relocated to another slot. A copy, so the plate, picks, kind and detail all
     * travel: rebuilding from the recipe fields would turn a plate into a bare title.
     */
    fun movedTo(date: String, slot: String): WeekEntryDTO = copy(date = date, mealType = slot)
}

/** What a planned slot holds. Only [Recipe] and [Meal] are nights to cook. */
enum class PlanEntryKind(val wire: String, val label: String, val emoji: String) {
    Recipe("recipe", "Recipe", "🍽️"),
    Meal("meal", "Meal", "🍽️"),
    Leftovers("leftovers", "Leftovers", "🥡"),
    EatingOut("eating_out", "Eating out", "🍴"),
    TryNew("try_new", "Try something new", "✨"),
    Note("note", "Note", "📝");

    val cooks: Boolean get() = this == Recipe || this == Meal

    companion object {
        fun fromWire(raw: String?): PlanEntryKind? = entries.firstOrNull { it.wire == raw }

        /**
         * The server's kind, except that a recipe or meal night whose recipe or meal is gone
         * reads as a note: nothing is left to cook or open.
         */
        fun of(entry: WeekEntryDTO): PlanEntryKind = of(entry.kind, entry.recipeId, entry.mealId, entry.title)

        fun of(wire: String?, recipeId: String?, mealId: String?, title: String?): PlanEntryKind {
            val kind = fromWire(wire) ?: return infer(recipeId, mealId, title)
            return when {
                kind == Recipe && recipeId == null -> Note
                kind == Meal && mealId == null -> Note
                else -> kind
            }
        }

        /**
         * An older server sends no `kind`; same patterns as the API's `inferEntryKind`. The
         * plate is checked before the title, so a plate called "Takeout Tuesday" still cooks.
         */
        fun infer(recipeId: String?, mealId: String?, title: String?): PlanEntryKind {
            if (recipeId != null) return Recipe
            if (mealId != null) return Meal
            val text = title.orEmpty()
            return when {
                LEFTOVERS.containsMatchIn(text) -> Leftovers
                EATING_OUT.containsMatchIn(text) -> EatingOut
                TRY_NEW.containsMatchIn(text) -> TryNew
                else -> Note
            }
        }

        private val LEFTOVERS = Regex("""^\s*leftovers\s*$""", RegexOption.IGNORE_CASE)
        private val EATING_OUT = Regex(
            """\b(eating|eat|dining|going)\s*out|take\s*-?out|order(ing)?\s+in|delivery|takeaway\b""",
            RegexOption.IGNORE_CASE,
        )
        private val TRY_NEW = Regex("try something new|try new", RegexOption.IGNORE_CASE)
    }
}
