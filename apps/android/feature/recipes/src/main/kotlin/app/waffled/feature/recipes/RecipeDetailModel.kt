package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import app.waffled.core.food.FoodApi
import app.waffled.core.food.RecipeCookDTO
import app.waffled.core.food.RecipePairingsDTO
import app.waffled.core.network.MediaUrl
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.TextStyle
import java.util.Locale

/** What one line of the cook log says, worked out once per load rather than per frame. */
@Immutable
data class CookLogRow(val id: String, val line: String, val ratings: String?)

@Immutable
data class LoggedCook(val cook: RecipeCookDTO, val row: CookLogRow, val dateLabel: String)

/**
 * "Your notes" being typed. It opens on the library's copy, which may be old, so an untouched
 * draft ([text] still equal to [base]) follows what loads and a typed one never changes.
 */
@Immutable
data class NotesDraft(val text: String, val base: String) {
    fun synced(notes: String?): NotesDraft {
        val now = notes.orEmpty()
        return if (text == base || text == now) of(now) else this
    }

    companion object {
        fun of(notes: String?): NotesDraft = notes.orEmpty().let { NotesDraft(it, it) }
    }
}

/** One metadata chip on the detail header. */
@Immutable
data class RecipeChip(val text: String, val style: TagStyle)

/**
 * The recipe detail's state and writes — the model half of iOS `RecipeDetailView`.
 *
 * Everything the screen derives lives here so the rules are testable without a view body:
 * the chip ordering, the servings ratio, which note or substitution is in force, and the
 * read-modify-write of the overrides blob (see [RecipeOverrideEdits]).
 */
class RecipeDetailModel(
    private val api: RecipesApi,
    summary: RecipeSummary,
    private val baseUrl: String,
    private val refreshBus: RefreshBus? = null,
    /** Keeps the library grid in step after a favourite / cooked / delete. */
    private val library: RecipesModel? = null,
) {

    @Immutable
    data class State(
        val recipe: RecipeSummary,
        val ingredients: List<RecipeIngredientDTO> = emptyList(),
        val steps: List<RecipeStepDTO> = emptyList(),
        /**
         * Real pantry-matched on-hand from the server — null when the pantry module is off
         * (make no claim at all) or before the detail has loaded.
         */
        val onHand: OnHandCount? = null,
        /**
         * null means the server never sent counts at all (it predates them) — distinct
         * from "sent zero", so the banner can fall back rather than claim nothing is
         * needed.
         */
        val toBuy: Int? = null,
        /** With the pantry ON this is the *unmatched* subset, which we cannot derive. */
        val toBuyNames: List<String> = emptyList(),
        val loading: Boolean = true,
        val error: Boolean = false,
        /** The transient line under the title band's buttons. */
        val message: String? = null,
        /** null = the recipe's own; otherwise the scaler's current value. */
        val servings: Int? = null,
        /** Local check-off while shopping or cooking. Kept while the page is open, never sent. */
        val checked: Set<String> = emptySet(),
        val busy: Boolean = false,
        /** Null until loaded, and on a server without a cook log, which hides the section. */
        val cooks: List<LoggedCook>? = null,
        /** Null until loaded, and on a server without pairings, which hides the section. */
        val pairings: RecipePairingsDTO? = null,
        /** "Nov 18", shown until the log itself has loaded. */
        val lastCooked: String? = null,
        /** Set by the first load that works, and kept if a later one fails. */
        val loadedOnce: Boolean = false,
    ) {
        /** What the editor opens on. Null until loaded: a save replaces the rows it was given. */
        val editable: RecipeDetailDTO?
            get() = if (loadedOnce) RecipeDetailDTO(recipe, ingredients, steps) else null
    }

    private val _state = MutableStateFlow(State(recipe = summary, lastCooked = lastCooked(summary)))
    val state: StateFlow<State> = _state.asStateFlow()

    private val _pantryReconcile = MutableStateFlow<List<RecipeMatch>>(emptyList())

    /**
     * On-hand pantry items a just-marked-cooked recipe likely used.
     *
     * The confirm sheet belongs to the pantry feature, so this is surfaced for the host to
     * present rather than drawn here.
     */
    val pantryReconcile: StateFlow<List<RecipeMatch>> = _pantryReconcile.asStateFlow()

    val recipe: RecipeSummary get() = _state.value.recipe
    val id: String get() = recipe.id

    val baseServings: Int get() = maxOf(1, recipe.servings ?: 4)
    val currentServings: Int get() = _state.value.servings ?: baseServings

    /** What the servings scaler multiplies every amount by. */
    val ratio: Double get() = currentServings.toDouble() / baseServings

    val heroUrl: String? get() = MediaUrl.resolve(recipe.imageUrl, baseUrl)
    val heroCacheKey: String? get() = MediaUrl.cacheKey(recipe.imageUrl)

    // ---- derived, pure ---------------------------------------------------------

    val chips: List<RecipeChip> get() = RecipeDetailChips.chips(recipe)

    val hashtags: List<String> get() = recipe.tags.orEmpty()

    /** The note in force for a step: the user's override first, then the source's own. */
    fun noteFor(stepNumber: Int): String? {
        recipe.overrides?.stepNotes?.get(stepNumber.toString())?.takeIf { it.isNotEmpty() }
            ?.let { return it }
        return _state.value.steps.firstOrNull { it.stepNumber == stepNumber }?.note
    }

    /**
     * The current substitution for an ingredient, read from the authoritative overrides
     * blob so it reflects an edit immediately — and a *cleared* sub correctly shows
     * nothing.
     */
    fun subFor(ingredient: RecipeIngredientDTO): String? =
        recipe.overrides?.subs?.get(RecipeOverrideEdits.subKey(ingredient.name))?.takeIf { it.isNotEmpty() }

    /** "1½ cups", scaled by the servings ratio; [system] null leaves the unit as written. */
    fun amountText(ingredient: RecipeIngredientDTO, system: MeasureSystem? = null): String =
        RecipeUnits.format(ingredient.amount, ingredient.unit, ratio, system)

    /** "flour, sifted" — the name with its prep note, when there is one. */
    fun nameText(ingredient: RecipeIngredientDTO): String =
        ingredient.prepNote?.takeIf { it.isNotEmpty() }?.let { "${ingredient.name}, $it" } ?: ingredient.name

    /** The "N of M on hand — need X, Y" line. See [OnHandBanner] for why it must be the server's count. */
    fun banner(): OnHandBanner.Copy = with(_state.value) {
        OnHandBanner.copy(
            onHand = onHand,
            toBuy = toBuy,
            toBuyNames = toBuyNames,
            nonStapleNames = ingredients.filterNot { it.isStaple }.map { it.name },
        )
    }

    // ---- loading ---------------------------------------------------------------

    suspend fun load() {
        fetchDetail()
    }

    /** False ⇒ the page still shows what it had. */
    private suspend fun fetchDetail(): Boolean {
        _state.update { it.copy(loading = true) }
        val d = attempt { api.detail(id) }.getOrNull()
        _state.update {
            if (d == null) {
                it.copy(loading = false, error = true)
            } else {
                it.copy(
                    recipe = d.recipe,
                    lastCooked = lastCooked(d.recipe),
                    ingredients = d.ingredients,
                    steps = d.steps,
                    onHand = d.onHand,
                    toBuy = d.toBuy,
                    toBuyNames = d.toBuyNames.orEmpty(),
                    loading = false,
                    error = false,
                    loadedOnce = true,
                )
            }
        }
        return d != null
    }

    /** `runCatching`, except that a caller who has left stops here instead of seeing a failure. */
    private suspend fun <T> attempt(block: suspend () -> T): Result<T> =
        runCatching { block() }.onFailure { currentCoroutineContext().ensureActive() }

    /**
     * A write in full: its follow-up reads and refreshes too, even when the page or sheet that
     * asked is closed meanwhile. That caller is then not told, since its next step would close
     * whatever is open by now.
     */
    private suspend fun <T> write(block: suspend () -> T): T {
        val result = withContext(NonCancellable) { block() }
        currentCoroutineContext().ensureActive()
        return result
    }

    /**
     * Feed the library's "Recently viewed" rail.
     *
     * Genuinely fire-and-forget: [RecipesApi.recordView] swallows everything, so an
     * unreachable server can never surface as an error on the recipe being read.
     */
    suspend fun recordView() = api.recordView(id)

    // ---- writes ----------------------------------------------------------------

    /** Optimistic: paint the flip immediately, undo it if the PATCH is refused. */
    suspend fun toggleFavorite() = write {
        val next = !recipe.isFavorite
        _state.update { it.copy(recipe = it.recipe.copy(isFavorite = next)) }
        val updated = runCatching { api.setFavorite(id, next) }.getOrNull()
        if (updated == null) {
            _state.update { it.copy(recipe = it.recipe.copy(isFavorite = !next)) }
        } else {
            adopt(updated)
        }
    }

    suspend fun loadCooks() {
        val cooks = fetchCooks()
        _state.update { it.copy(cooks = cooks) }
    }

    suspend fun loadPairings() {
        val pairings = attempt { api.food.recipePairings(id) }.getOrNull()
        _state.update { it.copy(pairings = pairings) }
    }

    /** [body] is a `CookDraft.createBody`. False ⇒ nothing was logged. */
    suspend fun logCook(body: JsonObject): Boolean = write {
        val logged = runCatching { api.logCook(id, body) }.getOrNull() ?: return@write false
        adopt(logged.recipe)
        _state.update { it.copy(message = "Logged — nice work.") }
        fetchCooks()?.let { fresh -> _state.update { it.copy(cooks = fresh) } }
        if (CookDraft.offersPantryUpdate(body)) {
            pendingPantry = runCatching { api.pantryForRecipe(id) }.getOrNull().orEmpty()
        }
        true
    }

    /** [body] is a `CookDraft.editBody`. */
    suspend fun editCook(cookId: String, body: JsonObject): Boolean = write {
        val updated = runCatching { api.food.updateCook(id, cookId, body) }.getOrNull() ?: return@write false
        val fresh = fetchCooks()
        _state.update { s ->
            s.copy(cooks = fresh ?: s.cooks?.map { if (it.cook.id == cookId) logged(updated) else it })
        }
        reloadAfterCookChange()
        true
    }

    suspend fun deleteCook(cookId: String): Boolean = write {
        if (runCatching { api.food.deleteCook(id, cookId) }.isFailure) return@write false
        reloadAfterCookChange()
        // Last: the row's own sheet closes with it.
        _state.update { s -> s.copy(cooks = s.cooks?.filter { it.cook.id != cookId }) }
        true
    }

    /** The shown ratings, count and last-cooked date may all have moved. */
    private suspend fun reloadAfterCookChange() {
        if (fetchDetail()) library?.apply(recipe)
        refreshBus?.bump(RefreshDomain.Meals)
    }

    private suspend fun fetchCooks(): List<LoggedCook>? =
        attempt { api.food.recipeCooks(id) }.getOrNull()?.map(::logged)

    private fun logged(cook: RecipeCookDTO): LoggedCook {
        val date = CookLogFormat.dateLabel(cook.cookedOn, LocalDate.now())
        val line = listOfNotNull(date, cook.note?.takeIf { it.isNotBlank() }).joinToString(" · ")
        return LoggedCook(cook, CookLogRow(cook.id, line, CookLogFormat.ratings(cook.taste, cook.filling, cook.cost)), date)
    }

    /** Pantry matches found while the rate-and-note sheet was up. */
    private var pendingPantry: List<RecipeMatch> = emptyList()

    /** The rate-and-note sheet is gone, so the pantry one can open without stacking on it. */
    fun cookSheetClosed() {
        if (pendingPantry.isNotEmpty()) _pantryReconcile.value = pendingPantry
        pendingPantry = emptyList()
    }

    /** The To try band's Keep. */
    suspend fun keep() = write {
        val body = buildJsonObject { put("toTry", false) }
        if (!saved(runCatching { api.saveRecipeContent(id, body) })) {
            _state.update { it.copy(message = "Couldn’t keep this recipe. Try again.") }
        }
    }

    /** The collection sheet saves each toggle itself; this only keeps the page in step. */
    fun collectionsChanged(ids: List<String>) = _state.update { it.copy(recipe = it.recipe.copy(collectionIds = ids)) }

    fun collectionsSaved() {
        refreshBus?.bump(RefreshDomain.Meals)
    }

    /** What the collection and pairings sheets talk to. */
    internal val food: FoodApi get() = api.food

    fun pairingsSaved(pairings: RecipePairingsDTO) = _state.update { it.copy(pairings = pairings) }

    fun clearPantryReconcile() {
        _pantryReconcile.value = emptyList()
    }

    /** The host's confirm sheet applied [count] pantry changes. */
    fun pantryUpdated(count: Int) {
        if (count > 0) _state.update { it.copy(message = "Marked as cooked — pantry updated.") }
    }

    /** False ⇒ nothing was saved, so the editor stays open with the typed text in it. */
    suspend fun saveNotes(text: String): Boolean =
        write { saved(runCatching { api.updateRecipe(id, userNotes = text) }) }

    suspend fun saveStepNote(step: Int, note: String): Boolean =
        patch(RecipeOverrideEdits.withStepNote(recipe.overrides, step, note))

    suspend fun saveSub(ingredientName: String, value: String): Boolean =
        patch(RecipeOverrideEdits.withSub(recipe.overrides, ingredientName, value))

    private suspend fun patch(overrides: JsonObject): Boolean =
        write { saved(runCatching { api.updateRecipe(id, overrides = overrides) }) }

    private fun saved(result: Result<RecipeSummary>): Boolean {
        result.getOrNull()?.let(::adopt)
        return result.isSuccess
    }

    /**
     * Add the picked subset of ingredients.
     *
     * The server merges quantities into rows already on the list and links items back to
     * this recipe, so they group under it in the grocery board. The control keeps reading
     * "Add to grocery" afterwards: the picker is repeatable by design (a few things now,
     * the rest later), so a permanent "Added ✓" would describe the button as finished when
     * it isn't. The banner reports each add instead.
     */
    suspend fun addToGrocery(ingredientIds: List<String>) = write {
        if (_state.value.busy || ingredientIds.isEmpty()) return@write
        _state.update { it.copy(busy = true) }
        val added = runCatching { api.groceryFromRecipe(id, ingredientIds = ingredientIds) }
        _state.update {
            it.copy(
                busy = false,
                message = added.fold(
                    onSuccess = { n ->
                        if (n > 0) "Added $n to your grocery list."
                        else "Everything’s already on the list or on hand."
                    },
                    onFailure = { "Couldn’t reach the grocery list — try again." },
                ),
            )
        }
        if (added.isSuccess) refreshBus?.bump(RefreshDomain.Lists)
    }

    /**
     * Put this recipe on a day + slot. False ⇒ keep the sheet open and say nothing
     * misleading; the server is the only thing that knows the write landed.
     *
     * `(date, mealType)` REPLACES server-side rather than duplicating, so re-scheduling
     * the same night is idempotent.
     */
    suspend fun schedule(date: String, mealType: String): Boolean = write {
        val ok = runCatching { api.planRecipe(date, mealType, recipeId = id) }.isSuccess
        if (ok) {
            val day = LocalDate.parse(date).dayOfWeek.getDisplayName(TextStyle.FULL, Locale.getDefault())
            _state.update { it.copy(message = "Scheduled for $day $mealType.") }
            refreshBus?.bump(RefreshDomain.Meals)
        }
        ok
    }

    /** The Markdown the share sheet sends. Null ⇒ the server couldn't compile it. */
    suspend fun shareMarkdown(): RecipeMarkdown? {
        val md = attempt { api.markdown(id) }.getOrNull()
        if (md == null) {
            _state.update { it.copy(message = "Couldn’t prepare the recipe to share — try again.") }
        }
        return md
    }

    /** Returns true when the recipe is gone and the screen should pop. */
    suspend fun delete(): Boolean = write {
        val ok = runCatching { api.deleteRecipe(id) }.isSuccess
        if (ok) {
            library?.remove(id)
            refreshBus?.bump(RefreshDomain.Meals)
        } else {
            _state.update { it.copy(message = "Couldn’t delete the recipe. Try again.") }
        }
        ok
    }

    // ---- local UI state --------------------------------------------------------

    fun setServings(value: Int) = _state.update { it.copy(servings = maxOf(1, value)) }

    fun toggleChecked(ingredientId: String) = _state.update {
        it.copy(
            checked = if (ingredientId in it.checked) it.checked - ingredientId
            else it.checked + ingredientId,
        )
    }

    /** The scaler and the check-offs as a saved-state bundle holds them: servings, then ids. */
    fun progress(): ArrayList<String> = with(_state.value) {
        ArrayList(listOf(servings?.toString().orEmpty()) + checked)
    }

    fun restoreProgress(saved: List<String>) = _state.update {
        it.copy(servings = saved.firstOrNull()?.toIntOrNull(), checked = saved.drop(1).toSet())
    }

    fun clearMessage() = _state.update { it.copy(message = null) }

    /** Adopt a freshly-patched summary into local state + the library list. */
    private fun adopt(updated: RecipeSummary) {
        _state.update { s ->
            val merged = updated.keepingExtras(s.recipe)
            s.copy(recipe = merged, lastCooked = lastCooked(merged))
        }
        library?.apply(recipe)
        refreshBus?.bump(RefreshDomain.Meals)
    }

    private fun lastCooked(r: RecipeSummary): String? =
        CookLogFormat.lastCooked(r.lastCookedAt, LocalDate.now(), ZoneId.systemDefault())

    /** Re-seed from an editor save without a round-trip. */
    fun adoptEdited(updated: RecipeSummary) = adopt(updated)
}
