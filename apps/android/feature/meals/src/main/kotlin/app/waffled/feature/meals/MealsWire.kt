package app.waffled.feature.meals

import kotlinx.serialization.Serializable

/**
 * The meal-planner wire shapes, ported from `WaffledAPI.swift`.
 *
 * Only the slice the PLANNER needs lives here. The recipe library's own detail, editor
 * and import shapes belong to the recipes feature; where the planner has to name a
 * recipe it uses `app.waffled.core.model.RecipeRef` or the summary below.
 */

// A planned slot is shared with the Cookbook and Weekly Planning, so it lives in core:food.
typealias WeekCookDTO = app.waffled.core.food.WeekCookDTO
typealias WeekRecipeInfo = app.waffled.core.food.WeekRecipeInfo
typealias WeekMealDish = app.waffled.core.food.WeekMealDish
typealias WeekMealSlot = app.waffled.core.food.WeekMealSlot
typealias WeekEntryDTO = app.waffled.core.food.WeekEntryDTO

/** How much is left to buy for one household week. */
@Serializable
data class GroceryCountDTO(val weekStart: String, val toBuy: Int = 0)

/**
 * One AI-suggested meal for a night (mirrors the server `PlanCard`).
 *
 * [recipeId] is set when it matched a library recipe; otherwise it's a brand-new dish.
 * [mealId] is set when the user swapped in a saved Meal Builder plate — never both.
 */
@Serializable
data class PlanCardDTO(
    val date: String,
    val mealType: String,
    val title: String,
    val recipeId: String? = null,
    val emoji: String? = null,
    val minutes: Int? = null,
    val servings: Int? = null,
    val note: String? = null,
    val mealId: String? = null,
    /** A night picked by hand with no recipe (eating out, a typed dish) and its one line. */
    val kind: String? = null,
    val detail: String? = null,
) {
    val key: String get() = "$date|$mealType|$title"
}

/**
 * The result of an AI "plan my week" run.
 *
 * [error] is set (with empty [suggestions]) when the provider failed at runtime; a
 * missing-provider 501 throws instead.
 */
@Serializable
data class PlanWeekResult(
    val start: String = "",
    val mealType: String = "dinner",
    val suggestions: List<PlanCardDTO> = emptyList(),
    val via: String? = null,
    val error: String? = null,
)

/**
 * The result of an AI "plan my month" run: drafted nights ([suggestions]) plus the
 * month's already-planned dinners ([existing], read-only context).
 */
@Serializable
data class PlanMonthResult(
    val start: String = "",
    val mealType: String = "dinner",
    val suggestions: List<PlanCardDTO> = emptyList(),
    val existing: List<PlanCardDTO> = emptyList(),
    val via: String? = null,
    val error: String? = null,
)

/** How many of a dish's ingredients the pantry already has. */
@Serializable
data class OnHandCount(val have: Int = 0, val total: Int = 0)

/**
 * One dish on a plate.
 *
 * [role] is free text ('main' | 'side' | 'dessert' today) — soft scaffolding to help
 * people compose, not a rigid taxonomy. Note it is NOT `mealType`, which already means
 * breakfast/lunch/dinner elsewhere.
 */
@Serializable
data class MealDishDTO(
    val recipeId: String,
    val title: String? = null,
    val emoji: String? = null,
    val category: String? = null,
    val role: String = "",
    val sortOrder: Int = 0,
    val prepTimeMinutes: Int? = null,
    val cookTimeMinutes: Int? = null,
    val servings: Int? = null,
    val imageUrl: String? = null,
    val cook: WeekCookDTO? = null,
    val onHand: OnHandCount? = null,
    val toBuy: Int = 0,
    val toBuyNames: List<String> = emptyList(),
) {
    val displayTitle: String get() = title ?: "Untitled recipe"

    /** Hands-on + cooking, when either is known. */
    val totalMinutes: Int?
        get() = if (prepTimeMinutes == null && cookTimeMinutes == null) {
            null
        } else {
            (prepTimeMinutes ?: 0) + (cookTimeMinutes ?: 0)
        }
}

/**
 * A whole plate — a named, multi-recipe meal.
 *
 * [onHand] and [toBuy] are plate-level and deduped across dishes: two dishes both
 * wanting mayonnaise is ONE thing to buy.
 */
@Serializable
data class MealDTO(
    val id: String,
    val name: String = "",
    val servings: Int = 4,
    val isSaved: Boolean = false,
    val createdBy: String? = null,
    val createdAt: String = "",
    val recipeCount: Int = 0,
    val emojis: List<String> = emptyList(),
    val totalMinutes: Int? = null,
    val onHand: OnHandCount? = null,
    val toBuy: Int = 0,
    val toBuyNames: List<String> = emptyList(),
    val recipes: List<MealDishDTO> = emptyList(),
) {
    /** The plate's dishes filed under one role, in plate order. */
    fun dishes(role: String): List<MealDishDTO> = recipes.filter { it.role == role }

    companion object {
        /**
         * A minimal plate built from what a *summary* surface already knows — a planned
         * slot — so tapping it can push the detail immediately instead of waiting on a
         * fetch. The detail reloads the real plate by id on appear.
         *
         * The fields a summary can't know are left empty rather than guessed: [onHand]
         * is null (no claim, same as pantry-off) and [toBuy] is 0, so nothing renders a
         * number that would then change under the reader a moment later.
         */
        fun placeholder(
            id: String,
            name: String,
            servings: Int = 4,
            dishes: List<WeekMealDish> = emptyList(),
        ) = MealDTO(
            id = id,
            name = name,
            servings = servings,
            recipeCount = dishes.size,
            emojis = dishes.mapNotNull { it.emoji },
            recipes = dishes.mapIndexed { i, d ->
                MealDishDTO(
                    recipeId = d.recipeId, title = d.title, emoji = d.emoji,
                    role = d.role, sortOrder = i,
                )
            },
        )
    }
}

/**
 * The plate behind a slot, as a pushable placeholder. Null for an ordinary recipe or a
 * free-text night.
 */
val WeekEntryDTO.platePlaceholder: MealDTO?
    get() = meal?.let {
        MealDTO.placeholder(
            id = it.id,
            name = it.name ?: title ?: "Meal",
            servings = it.servings ?: 4,
            dishes = it.recipes,
        )
    }

/** GET /api/recipes/:id, without the ingredients and steps the planner doesn't need. */
@Serializable
internal data class RecipeEnvelope(val recipe: RecipeSummary)

/**
 * A recipe as the library lists it.
 *
 * Only the fields the planner and the merged library need — the recipes feature owns the
 * full detail/editor shapes. [tags] is the merged set (source ∪ added − removed).
 */
@Serializable
data class RecipeSummary(
    val id: String,
    val title: String = "",
    val emoji: String? = null,
    val category: String? = null,
    val prepTimeMinutes: Int? = null,
    val cookTimeMinutes: Int? = null,
    val servings: Int? = null,
    val imageUrl: String? = null,
    val sourceName: String? = null,
    val isFavorite: Boolean = false,
    val cookedCount: Int = 0,
    val lastCookedAt: String? = null,
    val mealType: String? = null,
    val protein: String? = null,
    val base: String? = null,
    val cuisine: String? = null,
    val effort: String? = null,
    val cookMethod: String? = null,
    val flavorProfile: String? = null,
    val dietary: List<String>? = null,
    val vegetables: List<String>? = null,
    val collection: String? = null,
    val tags: List<String>? = null,
) {
    /** Hands-on + cooking, when either is known. */
    val totalTimeMinutes: Int?
        get() = if (prepTimeMinutes == null && cookTimeMinutes == null) {
            null
        } else {
            (prepTimeMinutes ?: 0) + (cookTimeMinutes ?: 0)
        }
}
