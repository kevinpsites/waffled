package app.waffled.feature.recipes

import app.waffled.core.food.CookbookMealCard
import app.waffled.core.food.CookbookRatings
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.RecipePairingDTO
import app.waffled.core.network.WaffledJson
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import java.time.LocalDate
import java.time.OffsetDateTime
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

// The recipe page's pure rules, ported from iOS `RecipeDetailLogic.swift`.

/** The page's metadata chips, most meaningful first, so the ones before "+N more" are useful. */
object RecipeDetailChips {
    fun chips(r: RecipeSummary): List<RecipeChip> = buildList {
        fun plain(text: String) = add(RecipeChip(text, TagStyle.Plain))
        r.course?.let { plain(it.replaceFirstChar(Char::uppercase)) }
        if (r.cookedCount == 0) add(RecipeChip("🆕 New", TagStyle.New))
        r.cuisine?.let(::plain)
        r.effort?.let { plain("⏱️ $it") }
        r.vegetables.orEmpty().forEach { add(RecipeChip("🥬 $it", TagStyle.Veg)) }
        r.protein?.let { plain("🥩 $it") }
        r.base?.let { plain("🍚 $it") }
        r.cookMethod?.let { plain("🍳 $it") }
        r.dietary.orEmpty().forEach { add(RecipeChip(it, TagStyle.Dietary)) }
    }
}

object RecipeDetailLayout {
    enum class Section { Ingredients, Method, Notes, Pairings, Meals }
    enum class TopAction { Favorite, Grocery, Edit, Schedule, Share, More }

    data class Plan(val columns: List<List<Section>>, val below: List<Section>)

    const val TWO_COLUMN_MIN_WIDTH = 900f

    /** Below this the page is laid out for a phone. */
    const val COMPACT_LIMIT = 600f

    fun plan(width: Float): Plan = if (width >= TWO_COLUMN_MIN_WIDTH) {
        Plan(listOf(listOf(Section.Ingredients), listOf(Section.Method, Section.Notes)), listOf(Section.Pairings, Section.Meals))
    } else {
        Plan(listOf(Section.entries.toList()), emptyList())
    }

    fun topActions(compact: Boolean): List<TopAction> =
        if (compact) listOf(TopAction.Favorite, TopAction.More) else TopAction.entries - TopAction.More
}

object RecipeDetailCopy {
    data class Band(val title: String, val body: String)

    fun mealTileLabel(course: String?): String = if (course == "side") "Add to a meal" else "Build a meal around this"

    fun timerLabel(seconds: Int): String {
        val whole = if (seconds % 60 == 0) minutes(seconds / 60) else null
        return "Timer ${whole ?: CookTimer.mmss(seconds)}"
    }

    /** "35 min", "1 hr", "1 hr 30"; null when there is nothing to say. */
    fun minutes(m: Int?): String? = when {
        m == null || m <= 0 -> null
        m < 60 -> "$m min"
        m % 60 == 0 -> "${m / 60} hr"
        else -> "${m / 60} hr ${m % 60}"
    }

    fun cardMeta(card: CookbookRecipeCard): String = listOfNotNull(
        minutes(card.totalMinutes),
        if (card.cookedCount == 0) "Not cooked yet" else "Cooked ${card.cookedCount}×",
    ).joinToString(" · ")

    fun mealLine(card: CookbookMealCard): String =
        (card.dishes.mapNotNull { it.title } + card.pools.map { "shuffled ${it.label.lowercase()}" })
            .joinToString(" · ").ifEmpty { "No dishes yet" }

    /** The To try band: null once the recipe is kept. */
    fun toTry(toTry: Boolean?, cookedCount: Int): Band? {
        if (toTry != true) return null
        if (cookedCount == 0) {
            return Band("On your To try shelf", "Cook it once, then decide whether it stays in your cookbook.")
        }
        val times = if (cookedCount == 1) "once" else "$cookedCount times"
        return Band("Keep it?", "You’ve cooked this $times. Keep it in your cookbook, or let it go.")
    }
}

/** The title band's meta line; the view puts a star before the taste rating. */
object RecipeTitleMeta {
    fun parts(
        servings: Int,
        minutes: Int?,
        cookedCount: Int,
        lastCooked: String?,
        ratings: CookbookRatings?,
    ): List<String> = listOfNotNull(
        "Serves $servings",
        RecipeDetailCopy.minutes(minutes),
        if (cookedCount == 0) "Not cooked yet" else "Cooked $cookedCount×" + lastCooked?.let { " · last $it" }.orEmpty(),
        ratings?.taste?.let { "Taste $it" },
        ratings?.filling?.let { "Filling $it" },
        ratings?.cost?.let { "Cost $it" },
    )
}

object CookLogFormat {
    private val short = DateTimeFormatter.ofPattern("MMM d", Locale.US)
    private val long = DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.US)

    /** A cook's day: "Nov 18", or with the year when it isn't this one. */
    fun dateLabel(ymd: String, today: LocalDate): String =
        parseDay(ymd)?.let { label(it, today) } ?: ymd

    /** `lastCookedAt` is a moment, so it is shown in the device's day. */
    fun lastCooked(iso: String?, today: LocalDate, zone: ZoneId): String? {
        if (iso == null) return null
        val moment = runCatching { OffsetDateTime.parse(iso).atZoneSameInstant(zone).toLocalDate() }.getOrNull()
        return moment?.let { label(it, today) } ?: dateLabel(iso, today)
    }

    fun ratings(taste: Int?, filling: Int?, cost: Int?): String? = listOfNotNull(
        taste?.let { "Taste $it" },
        filling?.let { "Filling $it" },
        cost?.let { "Cost $it" },
    ).joinToString(" · ").ifEmpty { null }

    internal fun parseDay(ymd: String): LocalDate? = runCatching { LocalDate.parse(ymd.take(10)) }.getOrNull()

    private fun label(day: LocalDate, today: LocalDate) = day.format(if (day.year == today.year) short else long)
}

/** The Edit pairings sheet's draft, saved whole on Done. */
@Serializable
data class PairingDraft(
    val recipeId: String,
    val items: List<Item>,
    private val original: List<String> = items.map { it.id },
) {
    @Serializable
    sealed interface Item {
        val id: String

        @Serializable
        @SerialName("recipe")
        data class Recipe(val card: CookbookRecipeCard) : Item {
            override val id: String get() = "recipe:${card.id}"
        }

        @Serializable
        @SerialName("tag")
        data class Tag(val tag: String) : Item {
            override val id: String get() = "tag:${tag.lowercase()}"
        }
    }

    val isDirty: Boolean get() = items.map { it.id } != original

    private val ids: Set<String> get() = items.mapTo(HashSet()) { it.id }
    private val tags: List<String> get() = items.mapNotNull { (it as? Item.Tag)?.tag }

    /** Search results and suggestions minus this recipe and anything already paired. */
    fun available(cards: List<CookbookRecipeCard>): List<CookbookRecipeCard> {
        val taken = ids
        return cards.filter { it.id != recipeId && "recipe:${it.id}" !in taken }
    }

    fun adding(card: CookbookRecipeCard): PairingDraft =
        if (available(listOf(card)).isEmpty()) this else copy(items = items + Item.Recipe(card))

    fun addingTag(text: String): PairingDraft = tagOffer(text)?.let { copy(items = items + Item.Tag(it)) } ?: this

    fun removing(id: String): PairingDraft = copy(items = items.filterNot { it.id == id })

    /** The "Add tag" row: the trimmed text, unless that tag is already paired. */
    fun tagOffer(text: String): String? =
        text.trim().take(MAX_TAG_LENGTH).takeIf { t -> t.isNotEmpty() && tags.none { it.equals(t, ignoreCase = true) } }

    /** A paired tag the card already carries ("already covered by Green veg"). */
    fun coveredBy(card: CookbookRecipeCard): String? =
        tags.firstOrNull { tag -> card.tags.any { it.equals(tag, ignoreCase = true) } }

    fun body(): JsonObject = buildJsonObject {
        putJsonArray("items") {
            items.forEach { item ->
                add(
                    buildJsonObject {
                        when (item) {
                            is Item.Recipe -> put("recipeId", item.card.id)
                            is Item.Tag -> put("tag", item.tag)
                        }
                    },
                )
            }
        }
    }

    fun saved(): String = WaffledJson.encodeToString(serializer(), this)

    companion object {
        const val MAX_TAG_LENGTH = 60

        fun of(recipeId: String, pairings: List<RecipePairingDTO>) = PairingDraft(
            recipeId,
            pairings.mapNotNull { p ->
                p.recipe?.let { Item.Recipe(it) } ?: p.tag?.takeIf { it.isNotEmpty() }?.let { Item.Tag(it) }
            },
        )

        fun restore(saved: String): PairingDraft = WaffledJson.decodeFromString(serializer(), saved)
    }
}

object CollectionMembership {
    /** The ids after a tap, and whether the tap added the recipe. */
    fun toggled(ids: List<String>, id: String): Pair<List<String>, Boolean> =
        if (id in ids) (ids - id) to false else (ids + id) to true
}
