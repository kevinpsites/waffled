package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.waffled.core.food.CollectionDTO
import app.waffled.core.food.CookbookBrowseResult
import app.waffled.core.food.CookbookCard
import app.waffled.core.food.CookbookHome
import app.waffled.core.food.CookbookRow
import app.waffled.core.food.CookbookRowOption
import app.waffled.core.food.FoodApi
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.filter
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext

/**
 * The Cookbook home's state: the filters, the last home response, and what is derived from it
 * once per load (hero copy, row counts, filter values) rather than per frame.
 */
class CookbookModel(
    internal val api: FoodApi,
    private val refreshBus: RefreshBus = RefreshBus(),
    filters: CookbookFilters = CookbookFilters(),
) {
    @Immutable
    data class State(
        val filters: CookbookFilters = CookbookFilters(),
        val home: CookbookHome? = null,
        /** This week's planned dinners, tonight's suggestion in its place. */
        val heroes: List<CookbookHeroContent> = emptyList(),
        val heroStart: Int = 0,
        /** By row key, from unfiltered loads only. `recipes` is the whole library. */
        val counts: Map<String, Int> = emptyMap(),
        val facets: CookbookFacets = CookbookFacets.of(null),
        val loading: Boolean = true,
        val error: Boolean = false,
    ) {
        val rows: List<CookbookRow> get() = home?.rows.orEmpty()
        val rowOptions: List<CookbookRowOption> get() = home?.rowOptions.orEmpty()
        val hiddenRowTitles: List<String> get() = rowOptions.filter { it.hidden }.map { it.title }
    }

    private val _state = MutableStateFlow(State(filters))
    val state: StateFlow<State> = _state.asStateFlow()

    private var ownRevision = -1

    /** Emits when something else changed the household's meals; this model's writes reload it. */
    internal val changes: Flow<Int> = refreshBus.state
        .map { it[RefreshDomain.Meals] ?: 0 }
        .distinctUntilChanged()
        .drop(1)
        .filter { it != ownRevision }

    /** The last grid shown, so coming back to it has cards to restore its scroll against. */
    internal var lastBrowse: Pair<CookbookBrowseRequest, CookbookBrowseResult>? = null

    fun setFilters(filters: CookbookFilters) = _state.update { it.copy(filters = filters) }

    suspend fun load() {
        val asked = _state.value.filters
        val home = attempt { api.cookbookHome(CookbookRequest.home(asked)) }
        _state.update { s ->
            when {
                // Its own load is on the way, so this one says nothing, not even "done".
                s.filters != asked -> s
                home == null -> s.copy(loading = false, error = s.home == null)
                else -> s.showing(home)
            }
        }
    }

    private fun State.showing(home: CookbookHome): State {
        val (slides, start) = CookbookHeroContent.slides(home.hero, home.week, home.today)
        return copy(
            home = home,
            heroes = slides,
            heroStart = start,
            counts = if (filters.isActive) counts else counts + home.rows.associate { it.key to it.count },
            facets = CookbookFacets.of(home.filterOptions),
            loading = false,
            error = false,
        )
    }

    internal fun libraryLoaded(library: RecipesModel.State) {
        if (library.loading && library.recipes.isEmpty() || library.error) return
        _state.update { it.copy(counts = it.counts + ("recipes" to library.recipes.size)) }
    }

    suspend fun reroll(entryId: String): Boolean =
        attempt { write { api.rerollNight(entryId) }; true } ?: false

    /** Throws when the save fails, so the sheet can keep the draft. */
    suspend fun saveRows(editor: CookbookRowEditor) = write { api.saveCookbookRows(editor.rows) }

    suspend fun createCollection(name: String): CollectionDTO = write { api.createCollection(name) }

    suspend fun add(recipeId: String? = null, mealId: String? = null, collectionId: String) =
        write { api.addToCollection(collectionId, listOfNotNull(recipeId), listOfNotNull(mealId)) }

    /** For writes made elsewhere on this model's behalf (a filled collection). */
    internal fun invalidate() = refreshBus.bump(RefreshDomain.Meals)

    /** Leaving the screen can't leave a sent write untold to the rest of the app. */
    private suspend fun <T> write(call: suspend () -> T): T = withContext(NonCancellable) {
        val out = call()
        load()
        ownRevision = refreshBus.revisionOf(RefreshDomain.Meals) + 1
        refreshBus.bump(RefreshDomain.Meals)
        out
    }
}

/** Null when the call fails; a cancelled caller stays cancelled. */
internal suspend fun <T> attempt(call: suspend () -> T): T? = try {
    call()
} catch (e: CancellationException) {
    throw e
} catch (_: Exception) {
    null
}

/** What the browse grid is asking for; the grid reloads when it changes. */
@Immutable
data class CookbookBrowseRequest(
    val set: CookbookSet,
    val query: String = "",
    val sort: CookbookSort? = null,
    val filters: CookbookFilters = CookbookFilters(),
) {
    internal fun saved(): ArrayList<String?> =
        arrayListOf(set.queryValue, query, sort?.name).apply { addAll(filters.saved()) }

    internal companion object {
        fun restore(saved: List<String?>) = CookbookBrowseRequest(
            CookbookSet.parse(saved[0]) ?: CookbookSet.All,
            saved[1].orEmpty(),
            saved[2]?.let(CookbookSort::valueOf),
            CookbookFilters.restore(saved.drop(3)),
        )
    }
}

/** One set as a grid. Opens on the home's filters; the set, search and sort are its own. */
class CookbookBrowseModel internal constructor(
    private val api: FoodApi,
    private val home: CookbookModel,
    request: CookbookBrowseRequest,
) {
    constructor(api: FoodApi, home: CookbookModel, set: CookbookSet, query: String = "", recipesOnly: Boolean = false) :
        this(api, home, CookbookBrowseRequest(set.limited(recipesOnly), query, filters = home.state.value.filters))

    @Immutable
    data class State(
        val request: CookbookBrowseRequest,
        /** The answer and the set it answered: a switched grid must not show the old set's cards. */
        internal val answer: Pair<CookbookSet, CookbookBrowseResult>? = null,
        /** From this grid's own response; the home's until then. */
        val facets: CookbookFacets? = null,
        val loading: Boolean = true,
        val failed: Boolean = false,
    ) {
        private val result: CookbookBrowseResult? get() = answer?.takeIf { it.first == request.set }?.second
        val items: List<CookbookCard> get() = result?.items.orEmpty()

        val eyebrow: String
            get() = result?.label ?: when (request.set) {
                CookbookSet.Recipes, CookbookSet.Meals, CookbookSet.All -> "Browse"
                is CookbookSet.Shelf -> "Smart shelf"
                is CookbookSet.Collection -> "Your collection"
            }

        /** Until the grid answers, whatever the menu calls it. */
        internal fun title(sections: List<CookbookBrowseMenu.Section>): String = result?.title
            ?: sections.firstNotNullOfOrNull { s -> s.items.firstOrNull { it.set == request.set }?.title }
            ?: "Cookbook"

        val title: String get() = title(emptyList())

        val countLine: String?
            get() = result?.let { r ->
                val noun = when (request.set) {
                    CookbookSet.Recipes -> "recipe"
                    CookbookSet.Meals -> "meal"
                    else -> "item"
                }
                listOfNotNull("${r.count} $noun${if (r.count == 1) "" else "s"}", r.rule).joinToString(" · ")
            }
    }

    private val _state = MutableStateFlow(
        State(request).let { s ->
            home.lastBrowse?.takeIf { it.first == request }
                ?.let { (_, r) -> s.copy(answer = request.set to r, loading = false) } ?: s
        },
    )
    val state: StateFlow<State> = _state.asStateFlow()

    fun setQuery(query: String) = ask { it.copy(query = query) }
    fun setSort(sort: CookbookSort?) = ask { it.copy(sort = sort) }
    fun setFilters(filters: CookbookFilters) = ask { it.copy(filters = filters) }

    /** Another set in place: its own order, and no search carried over. */
    fun switchTo(set: CookbookSet) = ask { if (it.set == set) it else it.copy(set = set, query = "", sort = null) }

    private fun ask(change: (CookbookBrowseRequest) -> CookbookBrowseRequest) = _state.update { s ->
        val next = change(s.request)
        if (next == s.request) s else s.copy(request = next, loading = true, failed = false)
    }

    suspend fun load() {
        val asked = _state.value.request
        val r = attempt {
            api.cookbookBrowse(CookbookRequest.browse(asked.set, asked.query, asked.sort, asked.filters))
        }
        _state.update { s ->
            when {
                s.request != asked -> s
                r == null -> s.copy(loading = false, failed = true)
                else -> s.copy(
                    answer = asked.set to r,
                    facets = r.filterOptions?.let(CookbookFacets::of) ?: s.facets,
                    loading = false,
                    failed = false,
                )
            }
        }
        if (r != null) home.lastBrowse = asked to r
    }
}

/**
 * Filling a collection from the Cookbook: each tap adds at once, so moving between shelves,
 * collections and a search never loses a pick. What is in the collection is marked.
 *
 * [onSettled] runs once after [close], when every add has finished and any of them landed.
 */
@Stable
class CookbookCollectState(val name: String, private val onSettled: () -> Unit = {}) {
    private var inside by mutableStateOf(emptySet<String>())
    private var adding by mutableStateOf(emptySet<String>())
    var status by mutableStateOf("Tap a recipe or meal to add it to $name.")
        private set
    var failed by mutableStateOf(false)
        private set

    private var added = false
    private var closed = false

    fun loaded(cards: List<CookbookCard>) {
        inside = inside + cards.map { it.key }
    }

    fun lookupFailed() {
        status = "Couldn’t check what’s already in $name, so nothing is shown as added."
    }

    fun mark(card: CookbookCard): String? = when (card.key) {
        in inside -> "✓ Added"
        in adding -> "Adding…"
        else -> null
    }

    /** Finishes even when the picker closes under it. */
    suspend fun add(card: CookbookCard, send: suspend (CookbookCard) -> Unit) {
        if (mark(card) != null) return
        adding = adding + card.key
        withContext(NonCancellable) {
            val ok = attempt { send(card) } != null
            adding = adding - card.key
            if (ok) {
                inside = inside + card.key
                added = true
            }
            failed = !ok
            status = if (ok) "Added ${card.title}" else "Couldn’t add ${card.title} to $name."
            settle()
        }
    }

    fun close() {
        closed = true
        settle()
    }

    private fun settle() {
        if (!closed || !added || adding.isNotEmpty()) return
        added = false
        onSettled()
    }
}
