package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import app.waffled.core.food.CookbookFilterOptions
import app.waffled.core.food.CookbookMealCard
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.CookbookRow
import app.waffled.core.food.CookbookRowOption
import app.waffled.core.food.PlanEntryKind
import app.waffled.core.food.PlanSlotPick

// The Cookbook's pure rules, ported from iOS `CookbookLogic.swift`. The hero is in CookbookHero.kt.

/** The home and browse filter row. Values go to the server as they are; it lowercases them. */
@Immutable
data class CookbookFilters(
    val type: Kind = Kind.Everything,
    val course: String? = null,
    val cuisine: String? = null,
    val tag: String? = null,
    val minTaste: Int? = null,
) {
    enum class Kind(val wire: String, val label: String) {
        Everything("everything", "Everything"),
        Recipes("recipes", "Recipes"),
        Meals("meals", "Meals"),
    }

    val isActive: Boolean get() = type != Kind.Everything || narrowsWithinType

    private val narrowsWithinType: Boolean
        get() = course != null || cuisine != null || tag != null || minTaste != null

    /** Browse all opens what the home shows: both together, or only recipes / only meals. */
    val browseAllSet: CookbookSet
        get() = when (type) {
            Kind.Everything -> CookbookSet.All
            Kind.Recipes -> CookbookSet.Recipes
            Kind.Meals -> CookbookSet.Meals
        }

    /** A picker held to one type: Clear keeps it, and it alone is nothing to clear. */
    fun isNarrowed(locked: Kind?): Boolean = if (locked == null) isActive else narrowsWithinType

    fun cleared(locked: Kind?): CookbookFilters = CookbookFilters(type = locked ?: Kind.Everything)

    internal val query: List<Pair<String, String>>
        get() = buildList {
            if (type != Kind.Everything) add("type" to type.wire)
            course?.let { add("course" to it) }
            cuisine?.let { add("cuisine" to it) }
            tag?.let { add("tag" to it) }
            minTaste?.let { add("minTaste" to it.toString()) }
        }

    internal fun saved(): List<String?> = listOf(type.name, course, cuisine, tag, minTaste?.toString())

    companion object {
        val COURSES = listOf("main", "side", "dessert", "snack")

        internal fun restore(saved: List<String?>) =
            CookbookFilters(Kind.valueOf(saved[0]!!), saved[1], saved[2], saved[3], saved[4]?.toInt())

        /** The Cookbook has no breakfast or lunch facet, so only a snack slot starts filtered. */
        fun forSlot(mealType: String, recipesOnly: Boolean) = CookbookFilters(
            type = if (recipesOnly) Kind.Recipes else Kind.Everything,
            course = "snack".takeIf { mealType.equals("snack", ignoreCase = true) },
        )
    }
}

enum class CookbookSort(val wire: String, val label: String) {
    AToZ("az", "A to Z"),
    Cooked("cooked", "Most cooked"),
    Recent("recent", "Recently cooked"),
    Quick("quick", "Quickest"),
}

/** One browsable set: what `GET /api/cookbook/browse?set=` names. */
@Immutable
sealed interface CookbookSet {
    val queryValue: String

    data object Recipes : CookbookSet {
        override val queryValue = "recipes"
    }

    data object Meals : CookbookSet {
        override val queryValue = "meals"
    }

    /** Recipes and meals together: the search under Everything. */
    data object All : CookbookSet {
        override val queryValue = "all"
    }

    data class Shelf(val key: String) : CookbookSet {
        override val queryValue get() = "shelf:$key"
    }

    data class Collection(val id: String) : CookbookSet {
        override val queryValue get() = "collection:$id"
    }

    /** The sort the server applies when none is sent. */
    val defaultSortLabel: String
        get() = when (this) {
            Recipes, Meals, All -> CookbookSort.AToZ.label
            is Shelf -> "Shelf order"
            is Collection -> "Collection order"
        }

    val collectionId: String? get() = (this as? Collection)?.id

    /** A picker held to recipes opens All recipes where it would open a set with meals. */
    fun limited(recipesOnly: Boolean): CookbookSet =
        if (recipesOnly && (this == Meals || this == All)) Recipes else this

    companion object {
        fun parse(raw: String?): CookbookSet? = when {
            raw == null -> null
            raw == "recipes" -> Recipes
            raw == "meals" -> Meals
            raw == "all" -> All
            raw.startsWith("shelf:") -> raw.removePrefix("shelf:").takeIf { it.isNotEmpty() }?.let(::Shelf)
            raw.startsWith("collection:") -> raw.removePrefix("collection:").takeIf { it.isNotEmpty() }?.let(::Collection)
            else -> null
        }

        /** Home row keys are bare for shelves (`to_try`) but browse wants `shelf:to_try`. */
        fun forRow(key: String, kind: String): CookbookSet? = when (kind) {
            "shelf" -> Shelf(key)
            "meals" -> Meals
            "collection" -> parse(key)
            else -> null
        }
    }
}

internal val CookbookRow.set: CookbookSet? get() = CookbookSet.forRow(key, kind)

internal object CookbookRequest {
    fun home(filters: CookbookFilters): List<Pair<String, String>> = filters.query

    fun browse(set: CookbookSet, query: String, sort: CookbookSort?, filters: CookbookFilters): List<Pair<String, String>> =
        buildList {
            add("set" to set.queryValue)
            query.trim().takeIf { it.isNotEmpty() }?.let { add("q" to it) }
            sort?.let { add("sort" to it.wire) }
            addAll(filters.query)
        }
}

/** The browse grid's title menu: All recipes, All meals, every shelf, every collection. */
internal object CookbookBrowseMenu {
    data class Item(val set: CookbookSet, val title: String, val count: Int?)

    data class Section(val title: String?, val items: List<Item>)

    /**
     * From the row options, not the rows: a row hidden on the home (or emptied by a filter) is
     * still browsable. [recipesOnly] drops the sets with meals; [hiding] is the collection
     * being filled.
     */
    fun sections(
        rowOptions: List<CookbookRowOption>,
        counts: Map<String, Int>,
        recipesOnly: Boolean = false,
        hiding: String? = null,
    ): List<Section> = buildList {
        val recipes = Item(CookbookSet.Recipes, "All recipes", counts["recipes"])
        add(
            Section(
                null,
                if (recipesOnly) listOf(recipes)
                else listOf(
                    Item(CookbookSet.All, "Recipes and meals", null),
                    recipes,
                    Item(CookbookSet.Meals, "All meals", counts["meals"]),
                ),
            ),
        )
        fun items(kind: String) = rowOptions.filter { it.kind == kind }
            .mapNotNull { o -> CookbookSet.forRow(o.key, kind)?.let { Item(it, o.title, counts[o.key]) } }

        items("shelf").takeIf { it.isNotEmpty() }?.let { add(Section("Smart shelves", it)) }
        items("collection").filter { hiding == null || it.set.collectionId != hiding }
            .takeIf { it.isNotEmpty() }?.let { add(Section("Your collections", it)) }
    }
}

/** The Edit rows draft: every row in order with its hidden flag, saved whole. */
@Immutable
data class CookbookRowEditor(val rows: List<CookbookRowOption>) {
    /** Puts [from] where [to] is, as a drag passes it. */
    fun moved(from: String, to: String): CookbookRowEditor {
        val target = rows.indexOfFirst { it.key == to }
        val row = rows.firstOrNull { it.key == from }
        if (target < 0 || row == null) return this
        return copy(rows = (rows - row).toMutableList().apply { add(target, row) })
    }

    fun nudged(key: String, by: Int): CookbookRowEditor =
        rows.getOrNull(rows.indexOfFirst { it.key == key } + by)?.let { moved(key, it.key) } ?: this

    fun toggled(key: String): CookbookRowEditor =
        copy(rows = rows.map { if (it.key == key) it.copy(hidden = !it.hidden) else it })

    internal fun saved(): List<String> = rows.flatMap { listOf(it.key, it.title, it.kind, it.hidden.toString()) }

    internal companion object {
        fun restore(saved: List<String>) = CookbookRowEditor(
            saved.chunked(4) { (key, title, kind, hidden) -> CookbookRowOption(key, title, kind, hidden.toBoolean()) },
        )

        fun kindLabel(kind: String): String = when (kind) {
            "meals" -> "Meal templates"
            "collection" -> "Your collection"
            else -> "Smart shelf"
        }
    }
}

/** What a night with no recipe asks before it is written. */
internal sealed interface PlanPickQuestion {
    /** The one optional line, starting from the changed night's own. */
    data class Line(val kind: PlanEntryKind, val start: String) : PlanPickQuestion {
        override fun answer(text: String) =
            PlanSlotPick.Choice.Placeholder(kind, text.trim().ifEmpty { null })
    }

    data object Name : PlanPickQuestion {
        override fun answer(text: String) =
            text.trim().ifEmpty { null }?.let(PlanSlotPick.Choice::Typed)
    }

    /** Null while the answer isn't enough to plan the night. */
    fun answer(text: String): PlanSlotPick.Choice?

    companion object {
        /** Null writes the choice at once. */
        fun of(choice: PlanSlotPick.Choice, current: PlanSlotPick.Current?): PlanPickQuestion? = when {
            choice is PlanSlotPick.Choice.Placeholder && choice.detail == null ->
                Line(choice.kind, PlanSlotPick.startingDetail(choice.kind, current))
            choice is PlanSlotPick.Choice.Typed && choice.text.isBlank() -> Name
            else -> null
        }
    }
}

internal object CookbookFormat {
    fun minutes(m: Int?): String? = when {
        m == null || m <= 0 -> null
        m < 60 -> "$m min"
        m % 60 == 0 -> "${m / 60} hr"
        else -> "${m / 60} hr ${m % 60}"
    }

    fun meta(minutes: Int?, cookedCount: Int): String =
        listOfNotNull(minutes(minutes), if (cookedCount == 0) "Not cooked yet" else "Cooked $cookedCount×").joinToString(" · ")

    fun mealLine(dishes: List<String>, pools: List<String>): String =
        (dishes + pools.map { "shuffled ${it.lowercase()}" }).joinToString(" · ").ifEmpty { "No dishes yet" }

    /** Every word, like Swift's `capitalized`: "middle eastern" is "Middle Eastern". */
    fun capitalized(s: String): String =
        WORD.replace(s) { it.value.lowercase().replaceFirstChar(Char::titlecase) }

    private val WORD = Regex("""[\p{L}\p{N}'’]+""")
}

/** Course, cuisine and tag values for the filter menus, from the server's whole library. */
@Immutable
data class CookbookFacets(val courses: List<String>, val cuisines: List<String>, val tags: List<String>) {
    internal companion object {
        /** Without options (an older server) only the fixed course list is offered. */
        fun of(options: CookbookFilterOptions?) = CookbookFacets(
            courses = options?.courses ?: CookbookFilters.COURSES,
            cuisines = unique(options?.cuisines),
            tags = unique(options?.tags),
        )

        /** The server's `distinct` is case-sensitive; "Italian" and "italian" render alike. */
        private fun unique(values: List<String>?): List<String> = values.orEmpty()
            .map { it.trim() }.filter { it.isNotEmpty() }
            .distinctBy { it.lowercase() }
            .sortedWith(String.CASE_INSENSITIVE_ORDER)
    }
}

/** Card and grid sizing from the measured content width (the tablet's rail eats some screen). */
internal object CookbookLayout {
    val gap = 12.dp
    private val compactLimit = 600.dp

    fun isCompact(width: Dp): Boolean = width < compactLimit

    fun edge(width: Dp): Dp = if (isCompact(width)) 16.dp else 24.dp

    fun gridColumns(width: Dp): Int = when {
        width >= 960.dp -> 5
        width >= 640.dp -> 4
        width >= 480.dp -> 3
        else -> 2
    }

    /** A phone shows about 2.3 cards so the cut-off one invites a scroll. */
    fun recipeCardWidth(width: Dp): Dp = if (isCompact(width)) (width - edge(width)) / 2.3f - gap else 200.dp

    fun mealCardWidth(width: Dp): Dp = if (isCompact(width)) (width - edge(width)) / 1.3f - gap else 330.dp

    fun cardImageHeight(width: Dp): Dp = if (isCompact(width)) 110.dp else 128.dp
}

/** What the recipe detail needs to open; it reloads the rest by id. */
internal val CookbookRecipeCard.summary: RecipeSummary
    get() = RecipeSummary.placeholder(id, title, emoji, category = course, cookTimeMinutes = totalMinutes)

/** What the meal detail needs to open; it reloads the plate by id. */
internal val CookbookMealCard.placeholder: MealDTO
    get() = MealDTO.placeholder(
        id,
        title,
        dishes = dishes.map { MealDishDTO(it.recipeId, it.title, it.emoji, role = it.role ?: "main") },
    )
