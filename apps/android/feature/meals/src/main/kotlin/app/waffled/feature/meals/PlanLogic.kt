package app.waffled.feature.meals

import androidx.compose.runtime.Immutable
import app.waffled.core.design.CollageTile
import app.waffled.core.food.PlanEntryKind
import app.waffled.core.food.PlanSlotPick
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// The Plan week and month's derived state, built once per load by the models and unit-tested,
// so no card formats, sorts or decides anything while drawing.

/** Both sides are household `yyyy-MM-dd` strings, which order the same as the dates. */
enum class PlanDayState {
    Past, Today, Future;

    companion object {
        fun of(ymd: String, today: String): PlanDayState = when {
            ymd < today -> Past
            ymd == today -> Today
            else -> Future
        }
    }
}

/** One shuffled pick on a planned night: the "This week’s side" box. */
@Immutable
data class PlanPick(
    val slotId: String,
    val index: Int,
    val recipeId: String,
    val title: String,
    val role: String,
    val locked: Boolean,
) {
    val id: String get() = "$slotId#$index"
    val eyebrow: String get() = "This week’s $role"
    val roleLabel: String get() = role.replaceFirstChar { it.uppercase() }
}

/** A planned slot as the cards draw it. */
@Immutable
data class PlanNight(
    val entry: WeekEntryDTO,
    val kind: PlanEntryKind,
    val state: PlanDayState,
    val title: String,
    /** Fixed dishes ("Shrimp · White rice"), "Recipe", or a plain night's detail. */
    val fixedLine: String?,
    val picks: List<PlanPick>,
    val tiles: List<CollageTile>,
    val cooked: Boolean,
) {
    val canStartCooking: Boolean get() = kind.cooks && state == PlanDayState.Today && !cooked
    val canMarkCooked: Boolean get() = kind.cooks && state == PlanDayState.Past && !cooked
    val showsCooked: Boolean get() = kind.cooks && cooked

    /** A past or cooked night's picks are what was eaten: shown, not rerolled. */
    val picksEditable: Boolean get() = state != PlanDayState.Past && !cooked

    companion object {
        fun of(e: WeekEntryDTO, today: String): PlanNight {
            val kind = PlanEntryKind.of(e)
            val state = PlanDayState.of(e.date, today)
            val cooked = e.status == "cooked"
            if (!kind.cooks) {
                return PlanNight(e, kind, state, e.title ?: kind.label, e.detail, emptyList(), emptyList(), cooked)
            }
            val dishes = e.dishes.orEmpty()
            val plateDishes = e.meal?.recipes.orEmpty()
            val picks = dishes.mapNotNull { d ->
                val slot = d.slotId?.takeIf { d.source == "pick" } ?: return@mapNotNull null
                PlanPick(
                    slotId = slot, index = d.pickIndex ?: 0, recipeId = d.recipeId, title = d.title ?: "Recipe",
                    role = d.role ?: d.course ?: "pick", locked = d.locked == true,
                )
            }
            val fixedLine = if (kind == PlanEntryKind.Recipe) {
                e.detail?.let { "Recipe · $it" } ?: "Recipe"
            } else {
                val names = if (dishes.isEmpty()) plateDishes.mapNotNull { it.title }
                else dishes.filter { it.source != "pick" }.mapNotNull { it.title }
                names.takeIf { it.isNotEmpty() }?.joinToString(" · ") ?: e.detail
            }
            val recipe = e.recipe
            val tiles = when {
                dishes.isNotEmpty() -> dishes.map { CollageTile(it.emoji, it.imageUrl, it.course ?: it.role) }
                recipe != null -> listOf(CollageTile(recipe.emoji, recipe.imageUrl, recipe.category))
                else -> plateDishes.map { CollageTile(it.emoji, null, it.role) }
            }
            return PlanNight(e, kind, state, e.displayTitle, fixedLine, picks, tiles, cooked)
        }
    }
}

object PlanWeekSummary {
    /**
     * "4 dinners to cook · 1 open night", counting today on: a night already behind us is
     * neither left to cook nor open. The web Plan's rule.
     */
    fun line(entries: List<WeekEntryDTO>, dates: List<String>, today: String): String {
        val dinner = entries.filter { it.mealType == "dinner" }.associateBy { it.date }
        var toCook = 0
        var open = 0
        var cooked = 0
        for (date in dates) {
            val e = dinner[date]
            if (e?.status == "cooked") cooked += 1
            if (date < today) continue
            if (e == null) open += 1 else if (PlanEntryKind.of(e).cooks && e.status != "cooked") toCook += 1
        }
        if (toCook == 0 && open == dates.size) return "Nothing planned yet"
        fun plural(n: Int, word: String) = "$n $word${if (n == 1) "" else "s"}"
        val parts = buildList {
            if (toCook > 0) add("${plural(toCook, "dinner")} to cook")
            if (open > 0) add(plural(open, "open night"))
        }
        return when {
            parts.isNotEmpty() -> parts.joinToString(" · ")
            cooked > 0 -> "${plural(cooked, "dinner")} cooked"
            else -> "Nothing left to cook"
        }
    }
}

object PlanRows {
    val all = listOf("breakfast", "lunch", "dinner", "snack")

    fun label(slot: String): String = MealsFormat.slotLabel(slot)

    /**
     * The week grid's rows in meal order: dinner always, the others when some day that week
     * has one or the row bar put one up empty ([extra], never saved).
     */
    fun week(entries: List<WeekEntryDTO>, dates: Set<String>, extra: Set<String> = emptySet()): List<String> {
        val used = entries.filter { it.date in dates }.map { it.mealType }.toSet() + extra
        return all.filter { it == "dinner" || it in used }
    }

    /** What the row bar under the grid offers: the rows the week isn't showing. */
    fun hidden(shown: List<String>): List<String> = all.filter { it !in shown }

    /** A phone day card: dinner first (an open dinner is its dashed add), then the other meals. */
    fun phone(dayEntries: List<WeekEntryDTO>): List<String> {
        val planned = dayEntries.map { it.mealType }.toSet()
        return listOf("dinner") + all.filter { it != "dinner" && it in planned }
    }

    /** What a day's + menu offers: the breakfast, lunch or snack that day lacks. */
    fun addable(dayEntries: List<WeekEntryDTO>): List<String> {
        val planned = dayEntries.map { it.mealType }.toSet()
        return all.filter { it != "dinner" && it !in planned }
    }
}

/** A month cell: dinners only, one thumbnail and name. */
@Immutable
data class PlanMonthCell(
    val title: String,
    /** Leftovers, eating out and notes: one muted line, no thumbnail. */
    val muted: Boolean,
    val emoji: String?,
    val tile: CollageTile?,
    val line: Line?,
) {
    sealed interface Line {
        data object Cooked : Line
        data class Pick(val text: String, val locked: Boolean) : Line
    }

    companion object {
        fun of(e: WeekEntryDTO): PlanMonthCell = of(PlanNight.of(e, today = ""))

        fun of(night: PlanNight): PlanMonthCell {
            if (!night.kind.cooks) return PlanMonthCell(night.title, muted = true, night.kind.emoji, tile = null, line = null)
            val first = night.picks.firstOrNull()
            return PlanMonthCell(
                title = night.title,
                muted = false,
                emoji = null,
                tile = night.tiles.firstOrNull() ?: CollageTile(emoji = "🍽️", course = "main"),
                line = when {
                    night.cooked -> Line.Cooked
                    first != null -> Line.Pick(
                        "${first.roleLabel}: ${night.picks.joinToString(", ") { it.title }}",
                        locked = night.picks.all { it.locked },
                    )
                    else -> null
                },
            )
        }
    }
}

/** "Reroll unlocked picks" reshuffles from today on: a night already eaten keeps what was eaten. */
object PlanReroll {
    data class Window(val start: String, val days: Int)

    fun hasUnlockedPick(entries: List<WeekEntryDTO>, today: String): Boolean = entries.any { e ->
        e.date >= today && e.status != "cooked" && e.dishes.orEmpty().any { it.source == "pick" && it.locked != true }
    }

    /** Why Reroll is off in the Plan my week menu, or null when it can run. */
    fun blocker(entries: List<WeekEntryDTO>, dates: List<String>, today: String): String? {
        val window = window(dates, today) ?: return "This week is over"
        return if (hasUnlockedPick(entries, window.start)) null else "No unlocked picks left this week"
    }

    /** The days to send, or null once the whole week is behind us. */
    fun window(dates: List<String>, today: String): Window? {
        val first = dates.indexOfFirst { it >= today }
        return if (first < 0) null else Window(dates[first], dates.size - first)
    }
}

object PlanText {
    private val MONTH_DAY = DateTimeFormatter.ofPattern("MMM d", Locale.US)

    /** "Dec 7 to 13", or "Nov 29 to Dec 5" across a month. */
    fun weekRange(start: LocalDate, end: LocalDate): String {
        val sameMonth = start.year == end.year && start.month == end.month
        return "${start.format(MONTH_DAY)} to ${if (sameMonth) end.dayOfMonth.toString() else end.format(MONTH_DAY)}"
    }

    fun groceryButton(toBuy: Int): String = "Grocery list · $toBuy"

    fun grocerySub(toBuy: Int, weekOffset: Int): String {
        val week = when (weekOffset) {
            0 -> "this week"
            1 -> "next week"
            -1 -> "last week"
            else -> "that week"
        }
        return if (toBuy == 0) "Nothing to buy for $week" else "$toBuy to buy for $week"
    }
}

/** A drafted night the user filled with no recipe, or null for a dish: what the picker starts from. */
val PlanCardDTO.slotCurrent: PlanSlotPick.Current?
    get() {
        if (recipeId != null || mealId != null) return null
        return PlanEntryKind.fromWire(kind)?.let { PlanSlotPick.Current(it, detail) }
    }

/** A drafted night as its review card draws it. */
data class PlanReviewNight(val card: PlanCardDTO, val day: String, val tags: List<String>) {
    companion object {
        /** The week shows its note on a line of its own. */
        fun week(card: PlanCardDTO) = PlanReviewNight(
            card, MealsFormat.reviewDayLabel(card.date), listOfNotNull(time(card), MealPlanApply.sourceTag(card)),
        )

        /** [wasPlanned]: already on the plan and not edited since, so the apply leaves it alone. */
        fun month(card: PlanCardDTO, wasPlanned: Boolean): PlanReviewNight {
            val source = when {
                card.mealId != null -> "🍽️ Saved meal"
                card.recipeId != null -> "📖 Library"
                card.kind == null -> "✨ Special"
                else -> null
            }
            val last = if (wasPlanned) "Was planned" else card.note?.takeIf { it.isNotEmpty() }
            return PlanReviewNight(card, MealsFormat.reviewDayLabel(card.date), listOfNotNull(time(card), source, last))
        }

        private fun time(card: PlanCardDTO): String? = card.minutes?.let { "🕐 ${it}m" }
    }
}
