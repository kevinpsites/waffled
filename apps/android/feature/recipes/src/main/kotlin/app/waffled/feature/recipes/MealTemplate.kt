package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import app.waffled.core.food.CookbookFilterOptions
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.MealInstanceDTO
import app.waffled.core.food.MealPool
import app.waffled.core.food.MealSlotDTO
import app.waffled.core.food.RecipePairingDTO
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.time.LocalDate
import java.time.format.TextStyle
import java.util.Locale

// The meal builder's derivation and request logic, the twin of iOS's `MealTemplate.swift`.
// A meal is ONE ordered list of slots: fixed dishes and "pick N from a pool" slots.

/** "extra" (sauce, bread) is a slot role only, never a recipe's course. */
enum class SlotRole(val key: String, val label: String, val hint: String? = null) {
    Main("main", "Main"),
    Side("side", "Side"),
    Extra("extra", "Extra", "sauce, dressing, bread"),
    Dessert("dessert", "Dessert"),
    ;

    /** The add-a-dish sheet speaks [PlateRole]. */
    val plateRole: PlateRole
        get() = PlateRole(key, label, "Add ${if (this == Extra) "an" else "a"} ${label.lowercase()}")

    companion object {
        fun of(raw: String?): SlotRole = entries.firstOrNull { it.key == raw } ?: Side

        /** Beside a main, everything but a dessert is a side. */
        fun forSuggestion(course: String?): SlotRole = if (course == "dessert") Dessert else Side
    }
}

/** One row of the builder. */
@Immutable
data class TemplateSlot(
    val id: String,
    val isPool: Boolean,
    val role: SlotRole,
    val recipeId: String? = null,
    val title: String? = null,
    val emoji: String? = null,
    val pickCount: Int = 1,
    val pool: MealPool? = null,
    val avoidLastPick: Boolean = true,
    val poolRecipes: List<MealSlotDTO.PoolRecipe> = emptyList(),
    val picks: List<MealSlotDTO.Pick> = emptyList(),
) {
    internal companion object {
        fun pool(id: String, role: SlotRole, pool: MealPool, names: List<String>) = TemplateSlot(
            id = id,
            isPool = true,
            role = role,
            pool = pool,
            poolRecipes = names.mapIndexed { i, n -> MealSlotDTO.PoolRecipe(id = "n$i", title = n) },
        )
    }
}

/** A "Suggested for new slots" row: a paired recipe or tag not already on the meal. */
@Immutable
data class TemplateSuggestion(val kind: Kind, val role: SlotRole) {
    sealed interface Kind {
        data class Recipe(val card: CookbookRecipeCard) : Kind
        data class Tag(val tag: String) : Kind
    }

    val id: String
        get() = when (kind) {
            is Kind.Recipe -> "recipe:${kind.card.id}"
            is Kind.Tag -> "tag:${kind.tag}"
        }

    val title: String
        get() = when (kind) {
            is Kind.Recipe -> kind.card.title
            is Kind.Tag -> "Tag: ${kind.tag}"
        }
}

/** A partial pool-slot edit; null fields are left alone server-side. */
data class PoolSlotPatch(
    val role: SlotRole? = null,
    val pickCount: Int? = null,
    val pool: MealPool? = null,
    val avoidLastPick: Boolean? = null,
)

/** Which order write a reorder needs. */
sealed interface SlotOrderWrite {
    val ids: List<String>

    /** `PUT /api/meals/:id/recipes/order`: only safe while every slot is fixed. */
    data class Dishes(override val ids: List<String>) : SlotOrderWrite

    /** `PUT /api/meals/:id/slots/order`: one order across fixed and pool slots. */
    data class Slots(override val ids: List<String>) : SlotOrderWrite
}

object MealTemplate {
    val PICK_RANGE = 1..10

    /** A server predating slots sends only `recipes`, which read as fixed slots. */
    fun slots(meal: MealDTO): List<TemplateSlot> {
        val raw = meal.slots ?: return meal.recipes.sortedBy { it.sortOrder }.map {
            TemplateSlot(
                id = it.recipeId, isPool = false, role = SlotRole.of(it.role),
                recipeId = it.recipeId, title = it.title, emoji = it.emoji,
            )
        }
        return raw.sortedBy { it.sortOrder ?: Int.MAX_VALUE }.mapNotNull { s ->
            if (s.kind == "pool") {
                TemplateSlot(
                    id = s.id ?: return@mapNotNull null,
                    isPool = true,
                    role = SlotRole.of(s.role),
                    pickCount = s.pickCount ?: 1,
                    pool = s.pool?.pool,
                    avoidLastPick = s.avoidLastPick ?: true,
                    poolRecipes = s.poolRecipes.orEmpty(),
                    picks = s.picks.orEmpty(),
                )
            } else {
                val id = s.recipeId ?: s.id ?: return@mapNotNull null
                TemplateSlot(id, isPool = false, SlotRole.of(s.role), recipeId = id, title = s.title, emoji = s.emoji)
            }
        }
    }

    fun poolSummary(slot: TemplateSlot, collectionName: String?): String {
        val n = slot.poolRecipes.size
        return when (val pool = slot.pool) {
            is MealPool.Tag -> "Pool of $n · tag ${pool.tag}"
            is MealPool.Collection -> "Pool of $n · ${collectionName ?: "a collection"}"
            is MealPool.Recipes -> "$n hand-picked"
            null -> "Pool of $n"
        }
    }

    /** The first few pool names, then how many more. */
    fun poolPreview(slot: TemplateSlot, limit: Int = 4): String {
        val names = slot.poolRecipes.map { it.title ?: "Recipe" }
        if (names.isEmpty()) return "Nothing in this pool yet"
        val shown = names.take(limit).joinToString(", ")
        return if (names.size > limit) "$shown, +${names.size - limit}" else shown
    }

    /** The pool's own tag stays offered even when no recipe carries it any more. */
    fun tagChoices(options: CookbookFilterOptions?, current: String?): List<String> =
        CookbookFacets.of(CookbookFilterOptions(tags = options?.tags.orEmpty() + listOfNotNull(current))).tags

    /** Fixed to Shuffle: the recipe's first tag, else a hand-picked pool holding just it. */
    fun defaultPool(recipeId: String, tags: List<String>): MealPool =
        tags.map { it.trim() }.firstOrNull { it.isNotEmpty() }?.let(MealPool::Tag)
            ?: MealPool.Recipes(listOf(recipeId))

    /** Shuffle to Fixed: the first pool recipe, else whatever was drawn. */
    fun defaultFixedRecipe(slot: TemplateSlot): String? =
        slot.poolRecipes.firstOrNull()?.id ?: slot.picks.firstOrNull()?.recipeId

    /** Move the slot at [from] so it ends at index [to]; null when nothing moves. */
    fun reorder(slots: List<TemplateSlot>, from: Int, to: Int): SlotOrderWrite? {
        if (from !in slots.indices || to !in slots.indices || from == to) return null
        return orderWrite(slots, slots.map { it.id }.toMutableList().apply { add(to, removeAt(from)) })
    }

    /** The write that puts [slots] in the order of [ids]; null when they already are. */
    fun orderWrite(slots: List<TemplateSlot>, ids: List<String>): SlotOrderWrite? = when {
        ids == slots.map { it.id } -> null
        slots.any { it.isPool } -> SlotOrderWrite.Slots(ids)
        else -> SlotOrderWrite.Dishes(ids)
    }

    /** The main whose pairings feed the suggestions. */
    fun mainRecipeId(slots: List<TemplateSlot>): String? =
        slots.firstOrNull { !it.isPool && it.role == SlotRole.Main }?.recipeId

    /** The main's pairings that aren't on the meal yet, as a fixed recipe or a pool. */
    fun suggestions(pairings: List<RecipePairingDTO>, slots: List<TemplateSlot>): List<TemplateSuggestion> {
        val onMeal = slots.mapNotNull { it.recipeId }.toMutableSet()
        val tags = mutableSetOf<String>()
        for (s in slots) {
            when (val pool = s.pool) {
                is MealPool.Recipes -> onMeal += pool.ids
                is MealPool.Tag -> tags += pool.tag.lowercase()
                else -> Unit
            }
        }
        return pairings.mapNotNull { p ->
            val recipe = p.recipe
            if (recipe != null) {
                if (recipe.id in onMeal) return@mapNotNull null
                TemplateSuggestion(TemplateSuggestion.Kind.Recipe(recipe), SlotRole.forSuggestion(recipe.course))
            } else {
                val tag = p.tag?.trim().orEmpty()
                if (tag.isEmpty() || tag.lowercase() in tags) return@mapNotNull null
                TemplateSuggestion(TemplateSuggestion.Kind.Tag(tag), SlotRole.Side)
            }
        }
    }

    /** "Nov 18 · with Garlic broccoli". */
    fun instanceTitle(i: MealInstanceDTO, today: LocalDate): String {
        val date = CookLogFormat.dateLabel(i.date, today)
        val picks = i.picks.mapNotNull { it.title }
        return if (picks.isEmpty()) date else "$date · with ${picks.joinToString(", ")}"
    }

    fun instanceStatus(i: MealInstanceDTO): String = when {
        i.status != "cooked" -> "Planned"
        i.taste != null -> "✓ Cooked · Taste ${i.taste}"
        else -> "✓ Cooked"
    }

    /** "Scheduled for Friday dinner." */
    fun scheduledMessage(ymd: String, mealType: String): String {
        val day = LocalDate.parse(ymd).dayOfWeek.getDisplayName(TextStyle.FULL, Locale.getDefault())
        return "Scheduled for $day $mealType."
    }

    /** "Seafood · Fried · Cooked 8 times · last Nov 18". */
    fun inheritsLine(meal: MealDTO, today: LocalDate): String? {
        val parts = meal.tags.orEmpty().toMutableList()
        val cooked = meal.cookedCount ?: 0
        if (cooked > 0) {
            parts += if (cooked == 1) "Cooked once" else "Cooked $cooked times"
            meal.lastCookedOn?.let { parts += "last ${CookLogFormat.dateLabel(it, today)}" }
        }
        return parts.joinToString(" · ").ifEmpty { null }
    }
}

object MealTemplateRequest {
    fun poolSlot(role: SlotRole, pool: MealPool, pickCount: Int? = null, avoidLastPick: Boolean? = null): JsonObject =
        poolPatch(PoolSlotPatch(role, pickCount, pool, avoidLastPick))

    fun poolPatch(p: PoolSlotPatch): JsonObject = buildJsonObject {
        p.role?.let { put("role", it.key) }
        p.pool?.let { put("pool", it.body) }
        p.pickCount?.let { put("pickCount", it) }
        p.avoidLastPick?.let { put("avoidLastPick", it) }
    }

    fun slotOrder(ids: List<String>): JsonObject = buildJsonObject {
        putJsonArray("slotIds") { ids.forEach { add(it) } }
    }
}
