package app.waffled.core.food

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlinx.serialization.DeserializationStrategy
import kotlinx.serialization.Serializable
import kotlinx.serialization.SerialName
import kotlinx.serialization.SerializationException
import kotlinx.serialization.Transient
import kotlinx.serialization.json.JsonContentPolymorphicSerializer
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

// The Cookbook's REST shapes, ported from iOS `CookbookAPI.swift` and `RecipeDetailAPI.swift`.
// Card JSON mirrors apps/api/src/modules/cookbook/cards.ts.

/** The latest rating of each kind, 1–5; each is optional. */
@Serializable
data class CookbookRatings(val taste: Int? = null, val filling: Int? = null, val cost: Int? = null)

@Serializable(with = CookbookCardSerializer::class)
sealed interface CookbookCard {
    val id: String
    val title: String

    /** Unique across both kinds: a recipe and a meal may share an id space. */
    val key: String
}

@Serializable
data class CookbookRecipeCard(
    override val id: String,
    override val title: String,
    val emoji: String? = null,
    val imageUrl: String? = null,
    val course: String? = null,
    val cuisine: String? = null,
    val tags: List<String> = emptyList(),
    val totalMinutes: Int? = null,
    val cookedCount: Int = 0,
    val lastCookedAt: String? = null,
    val toTry: Boolean = false,
    val isFavorite: Boolean = false,
    val ratings: CookbookRatings? = null,
    val badge: String? = null,
    val plannedOn: String? = null,
) : CookbookCard {
    override val key: String get() = "recipe:$id"

    /** "Keep it?" / "Planned Fri", worked out once at decode so no formatter runs per row. */
    @Transient
    val badgeText: String? = when (badge) {
        "keep" -> "Keep it?"
        "planned" -> plannedOn
            ?.let { runCatching { LocalDate.parse(it).format(WEEKDAY) }.getOrNull() }
            ?.let { "Planned $it" } ?: "Planned"
        else -> null
    }
}

@Serializable
data class CookbookMealCard(
    override val id: String,
    override val title: String,
    val dishes: List<Dish> = emptyList(),
    val pools: List<Pool> = emptyList(),
    val tags: List<String> = emptyList(),
    val cuisines: List<String> = emptyList(),
    val totalMinutes: Int? = null,
    val cookedCount: Int = 0,
    val lastCookedOn: String? = null,
) : CookbookCard {
    override val key: String get() = "meal:$id"

    @Serializable
    data class Dish(
        val recipeId: String,
        val title: String? = null,
        val emoji: String? = null,
        val imageUrl: String? = null,
        val role: String? = null,
    )

    @Serializable
    data class Pool(val role: String? = null, val label: String = "")
}

internal object CookbookCardSerializer : JsonContentPolymorphicSerializer<CookbookCard>(CookbookCard::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<CookbookCard> =
        when (val type = (element as? JsonObject)?.get("type")?.jsonPrimitive?.contentOrNull) {
            "recipe" -> CookbookRecipeCard.serializer()
            "meal" -> CookbookMealCard.serializer()
            else -> throw SerializationException("unknown card type $type")
        }
}

/** One home shelf. [kind] is `shelf` | `meals` | `collection`. */
@Serializable
data class CookbookRow(
    val key: String,
    val kind: String,
    val title: String,
    val rule: String? = null,
    val collectionId: String? = null,
    val count: Int = 0,
    @Serializable(with = LossyListSerializer::class)
    val items: List<CookbookCard> = emptyList(),
)

/** A row's name, order and hidden flag: the Edit rows sheet and the browse menu. */
@Serializable
data class CookbookRowOption(
    val key: String,
    val title: String,
    val kind: String,
    val hidden: Boolean = false,
)

@Serializable(with = CookbookHeroSerializer::class)
sealed interface CookbookHero {
    @Serializable
    data class Tonight(val entry: WeekEntryDTO) : CookbookHero

    @Serializable
    data class Suggestion(val recipe: CookbookRecipeCard) : CookbookHero
}

internal object CookbookHeroSerializer : JsonContentPolymorphicSerializer<CookbookHero>(CookbookHero::class) {
    override fun selectDeserializer(element: JsonElement): DeserializationStrategy<CookbookHero> =
        when (val kind = element.jsonObject["kind"]?.jsonPrimitive?.contentOrNull) {
            "tonight" -> CookbookHero.Tonight.serializer()
            "suggestion" -> CookbookHero.Suggestion.serializer()
            else -> throw SerializationException("unknown hero $kind")
        }
}

internal object LenientFilterOptions : LenientSerializer<CookbookFilterOptions>(CookbookFilterOptions.serializer())

internal object LenientHero : LenientSerializer<CookbookHero>(CookbookHeroSerializer)

/** Every course, cuisine and tag in the household's whole library, for the filter menus. */
@Serializable
data class CookbookFilterOptions(
    val courses: List<String> = emptyList(),
    val cuisines: List<String> = emptyList(),
    val tags: List<String> = emptyList(),
)

@Serializable
data class CookbookHome(
    val today: String = "",
    /** A hero this build can't read is no hero, not a failed home. */
    @Serializable(with = LenientHero::class)
    val hero: CookbookHero? = null,
    /** This household week's planned dinners in date order, for the hero carousel. */
    @Serializable(with = LossyListSerializer::class)
    val week: List<WeekEntryDTO> = emptyList(),
    val rows: List<CookbookRow> = emptyList(),
    val rowOptions: List<CookbookRowOption> = emptyList(),
    @Serializable(with = LenientFilterOptions::class)
    val filterOptions: CookbookFilterOptions? = null,
)

/** One browsable set. [set] is the raw `recipes|meals|all|shelf:…|collection:…`. */
@Serializable
data class CookbookBrowseResult(
    val set: String? = null,
    val label: String = "Browse",
    val title: String,
    val rule: String? = null,
    val collectionId: String? = null,
    val count: Int = 0,
    @Serializable(with = LossyListSerializer::class)
    val items: List<CookbookCard> = emptyList(),
    @Serializable(with = LenientFilterOptions::class)
    val filterOptions: CookbookFilterOptions? = null,
)

@Serializable
data class CollectionDTO(val id: String, val name: String, val emoji: String? = null)

/** One line of a recipe's cook log. */
@Serializable
data class RecipeCookDTO(
    val id: String,
    val cookedOn: String,
    val note: String? = null,
    val taste: Int? = null,
    val filling: Int? = null,
    val cost: Int? = null,
)

/** "Pairs well with": another recipe, or a tag. */
@Serializable
data class RecipePairingDTO(
    val id: String,
    val recipe: CookbookRecipeCard? = null,
    val tag: String? = null,
)

@Serializable
data class RecipePairingsDTO(
    @SerialName("pairings")
    @Serializable(with = LossyListSerializer::class)
    val all: List<RecipePairingDTO> = emptyList(),
    @Serializable(with = LossyListSerializer::class)
    val suggestions: List<CookbookRecipeCard> = emptyList(),
) {
    /** A pairing with neither side is one whose recipe is gone. */
    @Transient
    val pairings: List<RecipePairingDTO> = all.filter { it.recipe != null || !it.tag.isNullOrEmpty() }
}

private val WEEKDAY = DateTimeFormatter.ofPattern("EEE", Locale.US)
