package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.FoodApi
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import java.time.LocalDate
import java.time.ZoneId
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

/** The To try shelf in full: what waits on a decision, then what hasn't been cooked. */
class ToTryModel(
    private val food: FoodApi,
    private val recipes: RecipesApi,
    private val refreshBus: RefreshBus = RefreshBus(),
    /** The library, kept in step so the Cookbook behind this page needs no refetch. */
    private val library: RecipesModel? = null,
    private val zone: ZoneId = ZoneId.systemDefault(),
    private val today: () -> LocalDate = { LocalDate.now(zone) },
) {
    /** [line] and [planned] are worked out at load, so a row only reads them. */
    @Immutable
    data class Row(val card: CookbookRecipeCard, val line: String, val planned: String? = null)

    @Immutable
    data class State(
        val decide: List<Row> = emptyList(),
        val notCooked: List<Row> = emptyList(),
        val loading: Boolean = true,
        val failed: Boolean = false,
        val message: String? = null,
        /** The recipe a button is working on. */
        val busy: String? = null,
        val ingest: RecipeIngestConfig = RecipeIngestConfig(),
    ) {
        val isEmpty: Boolean get() = decide.isEmpty() && notCooked.isEmpty()
    }

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    private var ownRevision = -1

    /** Emits when something else changed the household's meals. */
    internal val changes: Flow<Int> = refreshBus.state
        .map { it[RefreshDomain.Meals] ?: 0 }
        .distinctUntilChanged()
        .drop(1)
        .filter { it != ownRevision }

    suspend fun load() {
        _state.update { it.copy(loading = true) }
        val cards = attempt {
            food.cookbookBrowse(CookbookRequest.browse(CookbookSet.Shelf("to_try"), "", null, CookbookFilters()))
        }?.items?.filterIsInstance<CookbookRecipeCard>()
        _state.update { s ->
            if (cards == null) return@update s.copy(loading = false, failed = true)
            val (decide, notCooked) = ToTryLogic.sections(cards)
            val day = today()
            s.copy(
                decide = decide.map { Row(it, ToTryLogic.cookedLine(it, day, zone)) },
                notCooked = notCooked.map {
                    Row(it, CookbookFormat.meta(it.totalMinutes, it.cookedCount), ToTryLogic.plannedLabel(it))
                },
                loading = false,
                failed = false,
            )
        }
    }

    /** Photo and Describe are offered only when the server has the import model for them. */
    suspend fun loadIngest() {
        attempt { recipes.ingestConfig() }?.let { c -> _state.update { it.copy(ingest = c) } }
    }

    suspend fun keep(id: String) = resolve(id, "Couldn't keep that. Try again.") {
        val kept = recipes.setRecipeToTry(id, false)
        library?.apply(kept)
    }

    suspend fun discard(id: String) = resolve(id, "Couldn't discard that. Try again.") {
        recipes.deleteRecipe(id)
        library?.remove(id)
    }

    /** What "Edit, then keep" opens the editor on; null once it has said why not. */
    suspend fun detail(id: String): RecipeDetailDTO? = busy(id) {
        attempt { recipes.detail(id) }.also { if (it == null) say("Couldn't open that recipe. Try again.") }
    }

    fun dismissMessage() = _state.update { it.copy(message = null) }

    private fun say(message: String) = _state.update { it.copy(message = message) }

    private suspend fun resolve(id: String, failure: String, call: suspend () -> Unit) = busy(id) {
        withContext(NonCancellable) {
            if (attempt(call) == null) return@withContext say(failure)
            _state.update { s ->
                s.copy(decide = s.decide.filterNot { it.card.id == id }, notCooked = s.notCooked.filterNot { it.card.id == id })
            }
            ownRevision = refreshBus.revisionOf(RefreshDomain.Meals) + 1
            refreshBus.bump(RefreshDomain.Meals)
        }
    }

    private suspend fun <T> busy(id: String, work: suspend () -> T): T {
        _state.update { it.copy(busy = id) }
        try {
            return work()
        } finally {
            _state.update { it.copy(busy = null) }
        }
    }
}
