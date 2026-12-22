package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import app.waffled.core.design.CollageTile
import app.waffled.core.food.CookbookHero
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.WeekEntryDTO
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * One hero card: a planned night of this week, or tonight's suggestion. The home swipes
 * through the week's cards starting on tonight; only tonight's card cooks.
 */
@Immutable
data class CookbookHeroContent(
    /** The planned night's entry id, or "suggestion". */
    val id: String,
    val entry: WeekEntryDTO?,
    val suggestion: CookbookRecipeCard?,
    /** "Tonight", "Tomorrow" or the weekday: the card's spoken name and page dot. */
    val dayLabel: String,
    val eyebrow: String,
    val title: String,
    val dishLine: String?,
    val meta: String?,
    val cookTarget: CookTarget?,
    val isTonight: Boolean,
    val canReroll: Boolean,
    val open: Open?,
    val tiles: List<CollageTile>,
) {
    sealed interface Open {
        data class Meal(val id: String) : Open
        data class Recipe(val id: String) : Open
    }

    /**
     * What Start cooking cooks: the night's own plate when the server listed its dishes, else
     * the meal by id (which loads its picks too), else a single recipe.
     */
    sealed interface CookTarget {
        data class Plate(val meal: MealDTO) : CookTarget
        data class Meal(val id: String) : CookTarget
        data class Recipe(val id: String) : CookTarget
    }

    val canCook: Boolean get() = isTonight && cookTarget != null

    internal companion object {
        /** The hero as the server sends it: tonight's night, or the suggestion. */
        fun of(hero: CookbookHero): CookbookHeroContent = when (hero) {
            is CookbookHero.Tonight -> night(hero.entry, today = hero.entry.date)
            is CookbookHero.Suggestion -> suggestion(hero.recipe)
        }

        private fun suggestion(r: CookbookRecipeCard) = CookbookHeroContent(
            id = "suggestion",
            entry = null,
            suggestion = r,
            dayLabel = "Tonight",
            eyebrow = "Nothing planned tonight · how about",
            title = r.title,
            dishLine = r.cuisine?.let(CookbookFormat::capitalized),
            meta = CookbookFormat.meta(r.totalMinutes, r.cookedCount),
            cookTarget = CookTarget.Recipe(r.id),
            isTonight = true,
            canReroll = false,
            open = Open.Recipe(r.id),
            tiles = listOf(CollageTile(r.emoji, r.imageUrl, r.course)),
        )

        /** A planned night, named by its day relative to [today] (both `yyyy-MM-dd`). */
        fun night(e: WeekEntryDTO, today: String): CookbookHeroContent {
            val dishes = e.dishes.orEmpty()
            val target = cookTarget(e)
            val label = dayLabel(e.date, today)
            val past = e.date < today
            return CookbookHeroContent(
                id = e.id,
                entry = e,
                suggestion = null,
                dayLabel = label,
                eyebrow = when {
                    label == TOMORROW -> TOMORROW
                    past && target != null -> if (e.status == "cooked") "$label · cooked ✓" else "$label · not cooked"
                    else -> "$label · from your plan"
                },
                title = e.displayTitle,
                dishLine = if (dishes.isEmpty()) e.detail else dishes.mapNotNull { it.title }.joinToString(" · "),
                meta = e.meal?.servings?.let { "Serves $it" },
                cookTarget = target,
                isTonight = e.date == today,
                canReroll = !past && dishes.any { it.source == "pick" && it.locked != true },
                open = e.mealId?.let(Open::Meal) ?: e.recipeId?.let(Open::Recipe),
                tiles = dishes.map { CollageTile(it.emoji, it.imageUrl, it.course ?: it.role) },
            )
        }

        private fun dayLabel(date: String, today: String): String {
            if (date == today) return "Tonight"
            val day = parse(date) ?: return date
            return if (parse(today)?.plusDays(1) == day) TOMORROW else day.format(WEEKDAY)
        }

        /**
         * The week's dinners in date order, with the hero in tonight's place when the week has
         * nothing tonight, and the card to start on: tonight, else the next night, else the last.
         */
        fun slides(hero: CookbookHero?, week: List<WeekEntryDTO>, today: String): Pair<List<CookbookHeroContent>, Int> {
            val slides = week.map { night(it, today) }.toMutableList()
            val dates = week.map { it.date }.toMutableList()
            if (hero != null && today !in dates) {
                val at = dates.indexOfFirst { it > today }.takeIf { it >= 0 } ?: dates.size
                slides.add(at, of(hero))
                dates.add(at, today)
            }
            val start = dates.indexOf(today).takeIf { it >= 0 }
                ?: dates.indexOfFirst { it > today }.takeIf { it >= 0 }
                ?: maxOf(0, slides.lastIndex)
            return slides to start
        }

        /** The page to show: the card already [shown] while it is still there, else [start]. */
        fun page(ids: List<String>, shown: String?, start: Int): Int =
            ids.indexOf(shown).takeIf { it >= 0 } ?: start.coerceIn(0, maxOf(0, ids.lastIndex))

        /** Null `dishes` is an older server: it can't say what the night holds, so go by id. */
        private fun cookTarget(e: WeekEntryDTO): CookTarget? {
            val dishes = e.dishes
                ?: return e.mealId?.let(CookTarget::Meal) ?: e.recipeId?.let(CookTarget::Recipe)
            val first = dishes.firstOrNull() ?: return null
            return nightPlate(e)?.let(CookTarget::Plate) ?: CookTarget.Recipe(e.recipeId ?: first.recipeId)
        }

        /** The night as a plate for Cook Mode: fixed dishes plus tonight's picks. */
        private fun nightPlate(e: WeekEntryDTO): MealDTO? {
            val mealId = e.mealId ?: return null
            return MealDTO.placeholder(
                mealId,
                e.displayTitle,
                servings = e.meal?.servings ?: 4,
                dishes = e.dishes.orEmpty().map { MealDishDTO(it.recipeId, it.title, it.emoji, role = it.role ?: "main") },
            )
        }

        private fun parse(date: String): LocalDate? = runCatching { LocalDate.parse(date) }.getOrNull()

        private const val TOMORROW = "Tomorrow"
        private val WEEKDAY = DateTimeFormatter.ofPattern("EEE", Locale.US)
    }
}

/** What cooking this planned night cooks, or null for a night with nothing to cook. */
val WeekEntryDTO.cookTarget: CookbookHeroContent.CookTarget?
    get() = CookbookHeroContent.night(this, today = date).cookTarget
