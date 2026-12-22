package app.waffled.feature.meals

import app.waffled.core.food.PlanEntryKind
import app.waffled.core.food.PlanSlotPick
import app.waffled.core.food.WeekEntryDTO
import app.waffled.core.model.HouseholdWeekStart

/**
 * Everything "Plan my week/month & build list" sends to the server, as an ordered value the
 * sheets only execute. It is a value so a test can say which grocery weeks an apply rebuilds.
 */
object MealPlanApply {

    sealed interface Op {
        /**
         * Upsert one night. [recipeId] and [title] are mutually exclusive: a card backed by a
         * recipe sends the id, a free-text card sends the words.
         */
        data class Set(
            val date: String,
            val mealType: String,
            val recipeId: String? = null,
            val title: String? = null,
        ) : Op

        /** A night with no recipe: its typed kind and one line. A null [detail] clears the line it had. */
        data class Placeholder(
            val date: String,
            val mealType: String,
            val kind: String,
            val title: String,
            val detail: String?,
        ) : Op

        /**
         * Put a plate on a night through its schedule endpoint, which copies a SAVED plate so
         * editing this night never rewrites the library one.
         */
        data class SchedulePlate(val mealId: String, val date: String, val mealType: String) : Op

        data class Clear(val date: String, val mealType: String) : Op

        data class Rebuild(val weekStart: String) : Op

        /** The slot this writes; null for a rebuild. */
        val slot: String?
            get() = when (this) {
                is Set -> "$date|$mealType"
                is Placeholder -> "$date|$mealType"
                is SchedulePlate -> "$date|$mealType"
                is Clear -> "$date|$mealType"
                is Rebuild -> null
            }
    }

    /** A planner night picked as a whole plate. */
    fun plateCard(date: String, mealType: String, meal: MealDTO, servings: Int) = PlanCardDTO(
        date = date, mealType = mealType, title = meal.name, emoji = "🍽️", minutes = meal.totalMinutes,
        servings = meal.servings.takeIf { it > 0 } ?: servings, note = "Your pick", mealId = meal.id,
    )

    /**
     * The drafted night [onto], replaced by what the picker handed back. Null when it names a
     * recipe or meal the planner hasn't loaded, rather than a wrong dish.
     */
    fun pickedCard(
        choice: PlanSlotPick.Choice,
        onto: PlanCardDTO,
        recipes: List<RecipeSummary>,
        meals: List<MealDTO>,
    ): PlanCardDTO? {
        val night = PlanCardDTO(
            date = onto.date, mealType = onto.mealType, title = "", servings = onto.servings, note = "Your pick",
        )
        return when (choice) {
            is PlanSlotPick.Choice.Recipe -> recipes.firstOrNull { it.id == choice.id }?.let {
                night.copy(title = it.title, recipeId = it.id, emoji = it.emoji, minutes = it.cookTimeMinutes)
            }
            is PlanSlotPick.Choice.Meal -> meals.firstOrNull { it.id == choice.id }?.let {
                plateCard(onto.date, onto.mealType, it, onto.servings ?: 0)
            }
            is PlanSlotPick.Choice.Placeholder -> {
                val line = choice.line
                night.copy(
                    title = choice.kind.label, emoji = choice.kind.emoji, note = line ?: "Your pick",
                    kind = choice.kind.wire, detail = line,
                )
            }
            is PlanSlotPick.Choice.Typed ->
                night.copy(title = choice.text.trim(), emoji = PlanEntryKind.Note.emoji, kind = PlanEntryKind.Note.wire)
        }
    }

    /**
     * An already-planned night with no recipe, given the kind and line the month draft leaves
     * out, so moving it doesn't turn it into a typed dish. Unchanged when [planned] disagrees.
     */
    fun withKind(card: PlanCardDTO, planned: List<WeekEntryDTO>): PlanCardDTO {
        if (card.recipeId != null || card.mealId != null || card.kind != null) return card
        val entry = planned.firstOrNull { it.date == card.date && it.mealType == card.mealType } ?: return card
        val kind = PlanEntryKind.of(entry)
        if (kind.cooks || (entry.title ?: UNTITLED) != card.title) return card
        return card.copy(
            title = entry.title ?: kind.label, emoji = card.emoji ?: kind.emoji,
            kind = kind.wire, detail = entry.detail, note = card.note ?: entry.detail,
        )
    }

    /** What the server calls an existing night with no name of its own. */
    private const val UNTITLED = "Planned"

    /**
     * Where a drafted dish comes from. A night with no recipe on purpose has none: it isn't a
     * "✨ New dish" to go and find.
     */
    fun sourceTag(card: PlanCardDTO): String? = when {
        card.mealId != null -> "🍽️ Saved meal"
        card.recipeId != null -> "📖 From library"
        card.kind == null -> "✨ New dish"
        else -> null
    }

    /**
     * "Plan my week": every drafted night is written, then the grocery weeks those dates
     * fall in are rebuilt.
     */
    fun week(suggestions: List<PlanCardDTO>, firstDay: HouseholdWeekStart?): List<Op> {
        val writes = suggestions.map(::setOp)
        return writes + rebuildOps(suggestions.map { it.date }, firstDay, whenEmpty = writes.isEmpty())
    }

    /**
     * "Plan my month": new and edited nights are written, nights that were planned before
     * and have since been skipped are cleared, and every grocery week touched either way
     * is rebuilt.
     *
     * A night that already existed and wasn't edited is deliberately left alone — its
     * shopping is already on the list, and rewriting it is pointless traffic.
     */
    fun month(
        suggestions: List<PlanCardDTO>,
        plannedDates: kotlin.collections.Set<String>,
        dirty: kotlin.collections.Set<String>,
        skipped: kotlin.collections.Set<String>,
        firstDay: HouseholdWeekStart?,
    ): List<Op> {
        val ops = mutableListOf<Op>()
        val touched = mutableListOf<String>()
        for (card in suggestions) {
            if (card.date in plannedDates && card.date !in dirty) continue
            ops.add(setOp(card))
            touched.add(card.date)
        }
        val shown = suggestions.map { it.date }.toSet()
        for (date in skipped.sorted()) {
            if (date !in plannedDates || date in shown) continue
            ops.add(Op.Clear(date = date, mealType = "dinner"))
            // A cleared night's shopping has to come back OFF the list, so its week is
            // every bit as "touched" as one that gained a dinner.
            touched.add(date)
        }
        return ops + rebuildOps(touched, firstDay, whenEmpty = ops.isEmpty())
    }

    private fun setOp(card: PlanCardDTO): Op = when {
        card.mealId != null -> Op.SchedulePlate(card.mealId, card.date, card.mealType)
        card.recipeId != null -> Op.Set(card.date, card.mealType, recipeId = card.recipeId)
        card.kind != null -> Op.Placeholder(card.date, card.mealType, card.kind, card.title, card.detail)
        else -> Op.Set(card.date, card.mealType, title = card.title)
    }

    /**
     * Rebuilds always come after every write. Not cosmetic: a rebuild reads the plan back
     * off the server, so one issued before its night is written builds the list from the
     * plan as it was.
     */
    private fun rebuildOps(
        dates: List<String>,
        firstDay: HouseholdWeekStart?,
        whenEmpty: Boolean,
    ): List<Op> {
        // An apply that wrote nothing rebuilds nothing — a stray rebuild of the current
        // week would un-tick a shopper's list for no reason at all.
        if (whenEmpty) return emptyList()
        return GroceryWeeks.weekStarts(dates, firstDay).map { Op.Rebuild(it) }
    }
}

/** The write that puts this choice on a slot. */
fun PlanSlotPick.Choice.write(date: String, mealType: String): MealPlanApply.Op = when (this) {
    is PlanSlotPick.Choice.Recipe -> MealPlanApply.Op.Set(date, mealType, recipeId = id)
    is PlanSlotPick.Choice.Meal -> MealPlanApply.Op.SchedulePlate(id, date, mealType)
    is PlanSlotPick.Choice.Placeholder -> MealPlanApply.Op.Placeholder(date, mealType, kind.wire, kind.label, line)
    is PlanSlotPick.Choice.Typed ->
        MealPlanApply.Op.Placeholder(date, mealType, PlanEntryKind.Note.wire, text.trim(), detail = null)
}

private val PlanSlotPick.Choice.Placeholder.line: String? get() = detail?.trim()?.takeIf { it.isNotEmpty() }
