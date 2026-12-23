package app.waffled.core.food

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

// A meal is ONE ordered list of slots: fixed dishes and "pick N from a pool" slots.

/** Where a shuffle slot draws from, as the wire carries it; read it through [pool]. */
@Serializable
data class MealPoolDTO(
    val kind: String,
    val tag: String? = null,
    val collectionId: String? = null,
    val recipeIds: List<String> = emptyList(),
) {
    val pool: MealPool?
        get() = when (kind) {
            "tag" -> MealPool.Tag(tag.orEmpty())
            "collection" -> collectionId?.let(MealPool::Collection)
            else -> MealPool.Recipes(recipeIds)
        }
}

sealed interface MealPool {
    data class Tag(val tag: String) : MealPool
    data class Collection(val id: String) : MealPool
    data class Recipes(val ids: List<String>) : MealPool

    val body: JsonObject
        get() = buildJsonObject {
            when (val p = this@MealPool) {
                is Tag -> { put("kind", "tag"); put("tag", p.tag) }
                is Collection -> { put("kind", "collection"); put("collectionId", p.id) }
                is Recipes -> { put("kind", "recipes"); putJsonArray("recipeIds") { p.ids.forEach { add(it) } } }
            }
        }
}

/** One item of a meal's `slots`: a fixed dish ([id] is its recipe id) or a pool slot. */
@Serializable
data class MealSlotDTO(
    /** `fixed` | `pool`. */
    val kind: String,
    val role: String? = null,
    val sortOrder: Int? = null,
    val recipeId: String? = null,
    val picks: List<Pick>? = null,
    val id: String? = null,
    val title: String? = null,
    val emoji: String? = null,
    val pickCount: Int? = null,
    val pool: MealPoolDTO? = null,
    val avoidLastPick: Boolean? = null,
    val poolRecipes: List<PoolRecipe>? = null,
) {
    @Serializable
    data class Pick(
        val index: Int? = null,
        val recipeId: String,
        val title: String? = null,
        val emoji: String? = null,
        val locked: Boolean? = null,
    )

    @Serializable
    data class PoolRecipe(val id: String, val title: String? = null, val emoji: String? = null)
}

/** What a night planned from a template drew, and how it went. */
@Serializable
data class MealInstanceDTO(
    val entryId: String,
    val date: String,
    val mealType: String? = null,
    val status: String? = null,
    val note: String? = null,
    val taste: Int? = null,
    val picks: List<Pick> = emptyList(),
) {
    @Serializable
    data class Pick(val recipeId: String, val title: String? = null)
}
