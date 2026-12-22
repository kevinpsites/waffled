package app.waffled.feature.recipes

import app.waffled.core.food.CollectionDTO
import app.waffled.core.food.CookbookFilterOptions
import app.waffled.core.food.MealInstanceDTO
import app.waffled.core.food.MealPool
import app.waffled.core.food.MealSlotDTO
import app.waffled.core.food.RecipePairingDTO
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject

/**
 * The plate writes the builder needs, as a seam so the model can be tested without a
 * server. [live] wires them to [RecipesApi], which owns every endpoint and DTO — nothing
 * here does its own networking.
 */
interface MealBuilderApi {
    suspend fun fetch(id: String): MealDTO
    suspend fun create(name: String, servings: Int): MealDTO
    suspend fun update(id: String, name: String?, servings: Int?, isSaved: Boolean?): MealDTO
    suspend fun addDish(id: String, recipeId: String, role: String?): MealDTO
    suspend fun flatten(id: String, savedMealId: String): MealDTO
    suspend fun patchDish(id: String, recipeId: String, role: String?, cook: CookAssignment): MealDTO
    suspend fun removeDish(id: String, recipeId: String): MealDTO

    /** The plate's dishes in their new order — one write for the whole plate. */
    suspend fun reorder(id: String, recipeIds: List<String>): MealDTO
    suspend fun addToList(id: String): Int
    suspend fun schedule(id: String, date: String, mealType: String, cookPersonId: String?)

    // Pool slots. A fake wires only what its test needs.
    suspend fun toPool(id: String, recipeId: String, pool: MealPool): MealDTO = unwired()
    suspend fun toFixed(id: String, slotId: String, recipeId: String): MealDTO = unwired()
    suspend fun reorderSlots(id: String, slotIds: List<String>): MealDTO = unwired()
    suspend fun addPoolSlot(id: String, body: JsonObject) { unwired() }
    suspend fun patchPoolSlot(id: String, slotId: String, body: JsonObject) { unwired() }
    suspend fun deletePoolSlot(id: String, slotId: String) { unwired() }

    suspend fun instances(id: String): List<MealInstanceDTO> = emptyList()
    suspend fun pairings(recipeId: String): List<RecipePairingDTO> = emptyList()
    suspend fun recipeTags(recipeId: String): List<String> = emptyList()
    suspend fun collections(): List<CollectionDTO> = emptyList()
    suspend fun filterOptions(): CookbookFilterOptions? = null

    /** What the builder's own recipe pickers read; null hides them (a fake). */
    val recipes: RecipesApi? get() = null

    private fun unwired(): Nothing = throw UnsupportedOperationException()

    companion object {
        fun live(api: RecipesApi): MealBuilderApi = object : MealBuilderApi {
            override suspend fun fetch(id: String) = api.meal(id)
            override suspend fun create(name: String, servings: Int) =
                api.createMeal(name, servings)

            override suspend fun update(id: String, name: String?, servings: Int?, isSaved: Boolean?) =
                api.updateMeal(id, name, servings, isSaved)

            override suspend fun addDish(id: String, recipeId: String, role: String?) =
                api.addDish(id, recipeId, role)

            override suspend fun flatten(id: String, savedMealId: String) =
                api.flattenMeal(id, savedMealId)

            override suspend fun patchDish(
                id: String,
                recipeId: String,
                role: String?,
                cook: CookAssignment,
            ) = api.patchDish(id, recipeId, role, cook = cook)

            override suspend fun removeDish(id: String, recipeId: String) =
                api.removeDish(id, recipeId)

            override suspend fun reorder(id: String, recipeIds: List<String>) =
                api.reorderDishes(id, recipeIds)

            override suspend fun addToList(id: String) = api.addMealToGrocery(id)

            // The reply carries a plate, but for a SAVED plate that is the *copy* the
            // server scheduled — not this one — so it is deliberately dropped rather than
            // repainted over the builder.
            override suspend fun schedule(
                id: String,
                date: String,
                mealType: String,
                cookPersonId: String?,
            ) {
                api.scheduleMeal(id, date, mealType, cookPersonId)
            }

            override suspend fun toPool(id: String, recipeId: String, pool: MealPool) =
                api.dishToPool(id, recipeId, pool)

            override suspend fun toFixed(id: String, slotId: String, recipeId: String) =
                api.poolToFixed(id, slotId, recipeId)

            override suspend fun reorderSlots(id: String, slotIds: List<String>) = api.reorderSlots(id, slotIds)
            override suspend fun addPoolSlot(id: String, body: JsonObject) = api.addPoolSlot(id, body)
            override suspend fun patchPoolSlot(id: String, slotId: String, body: JsonObject) =
                api.patchPoolSlot(id, slotId, body)

            override suspend fun deletePoolSlot(id: String, slotId: String) = api.deletePoolSlot(id, slotId)
            override suspend fun instances(id: String) = api.food.mealInstances(id)
            override suspend fun pairings(recipeId: String) = api.food.recipePairings(recipeId).pairings
            override suspend fun recipeTags(recipeId: String) = api.detail(recipeId).recipe.tags.orEmpty()
            override suspend fun collections() = api.food.collections()
            override suspend fun filterOptions() = api.food.cookbookBrowse(listOf("set" to "recipes")).filterOptions
            override val recipes = api
        }
    }
}

/**
 * The plate under construction — the Kotlin port of
 * `apps/ios/.../Features/Meals/MealBuilderModel.swift`.
 *
 * Methods are plain `suspend` functions rather than `viewModelScope.launch` calls so the
 * whole state machine is drivable from a JVM test with no main-dispatcher rule — the same
 * shape `PhotosModel` uses.
 *
 * Three rules make this look finished while being broken, and each has a test:
 *  - the plate is created **lazily and exactly once**, even when a rename and an add race;
 *  - a write that fails **rolls back** whatever was painted optimistically and says so;
 *  - an **older** reply never repaints over a newer one (every mutation answers with the
 *    whole plate, true as of its own commit, and nothing refetches to self-heal).
 */
class MealBuilderModel(
    private val api: MealBuilderApi,
    existing: MealDTO? = null,
    /**
     * Bumped after every write so other REST-backed screens re-fetch. Meals aren't
     * synced, so nothing else would ever hear about a change. Optional so a test can
     * leave it out.
     */
    private val refreshBus: RefreshBus? = null,
) {

    /** Everything the builder screen repaints from, in one value. */
    data class State(
        val meal: MealDTO? = null,
        val servings: Int = 4,
        val isSaved: Boolean = false,
        val busy: Boolean = false,
        /** Fixed and pool slots in the meal's one order. */
        val slots: List<TemplateSlot> = emptyList(),
        /** Nights planned from this meal, newest first. */
        val instances: List<MealInstanceDTO> = emptyList(),
        /** The main's pairings not on the meal yet. */
        val suggestions: List<TemplateSuggestion> = emptyList(),
        /** Null until they load. */
        val collections: List<CollectionDTO>? = null,
        val tagOptions: CookbookFilterOptions? = null,
    )

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /**
     * Bound to the inline name field. Committed on submit / focus loss, not per
     * keystroke — a debounce here would make the lazy-create guard a timing race.
     */
    private val _name = MutableStateFlow("")
    val nameState: StateFlow<String> = _name.asStateFlow()
    var name: String
        get() = _name.value
        set(value) {
            _name.value = value
        }

    /** A transient message for the toast. */
    private val _message = MutableStateFlow<String?>(null)
    val messageState: StateFlow<String?> = _message.asStateFlow()
    var message: String?
        get() = _message.value
        set(value) {
            _message.value = value
        }

    /** null until the plate exists server-side (it is created lazily). */
    var mealId: String? = null
        private set

    val meal: MealDTO? get() = _state.value.meal
    val servings: Int get() = _state.value.servings
    val isSaved: Boolean get() = _state.value.isSaved
    val busy: Boolean get() = _state.value.busy

    /** A meal of only shuffle slots is still a meal. */
    val isEmpty: Boolean get() = meal?.recipes.isNullOrEmpty() && _state.value.slots.none { it.isPool }

    /** Cook Mode needs a dish; an undrawn pool has none. */
    val canCook: Boolean get() = !meal?.recipes.isNullOrEmpty()

    /** What the screen's recipe pickers read. */
    val recipesApi: RecipesApi? get() = api.recipes
    val toBuy: Int get() = meal?.toBuy ?: 0
    val totalMinutes: Int? get() = meal?.totalMinutes

    val displayName: String get() = name.trim().ifEmpty { NEW_NAME }

    /** The in-flight create, shared so a fast rename-then-add fires ONE POST. */
    private var createInFlight: CompletableDeferred<MealDTO>? = null

    /**
     * Which write is newest. Every mutation answers with the whole plate, true as of its
     * own commit — repainting from an older reply resurrects a removed dish, and it does
     * not self-heal (nothing refetches).
     */
    private var seq = 0

    /** The newest meal the server has answered with: what a refused write goes back to. */
    private var confirmed: MealDTO? = null
    private var confirmedSeq = 0
    private var inFlight = 0
    private var refused = false

    private fun confirm(m: MealDTO, seq: Int) {
        if (seq < confirmedSeq) return
        confirmed = m
        confirmedSeq = seq
    }

    /** The name the server last confirmed, so a blur with no edit doesn't PATCH. */
    private var committedName: String? = null

    private var pairings: List<RecipePairingDTO> = emptyList()
    private var pairingsFor: String? = null

    init {
        if (existing != null) adopt(existing)
    }

    /** Adopt a whole plate (opening an existing one, or reloading it). */
    fun adopt(m: MealDTO) {
        mealId = m.id
        confirm(m, seq)
        repaint(m)
        _state.update { it.copy(servings = m.servings, isSaved = m.isSaved) }
        _name.value = m.name
        committedName = m.name
    }

    /** Repaint from a write's reply — unless a newer write has gone out since. */
    fun applyIfCurrent(updated: MealDTO, seq: Int) {
        confirm(updated, seq)
        if (seq != this.seq) return
        mealId = updated.id
        repaint(updated)
    }

    private fun repaint(m: MealDTO) = _state.update {
        val slots = MealTemplate.slots(m)
        it.copy(
            meal = m,
            slots = slots,
            suggestions = MealTemplate.suggestions(pairings, slots),
        )
    }

    suspend fun reload() {
        val id = mealId ?: return
        runCatching { api.fetch(id) }.getOrNull()?.let(::adopt)
    }

    /** Past nights and the main's pairings. Run again when the main changes. */
    suspend fun loadExtras() {
        val id = mealId ?: return
        attempt { api.instances(id) }?.let { list -> _state.update { it.copy(instances = list) } }
        val main = MealTemplate.mainRecipeId(_state.value.slots)
        if (main == pairingsFor) return
        val found = if (main == null) emptyList() else attempt { api.pairings(main) } ?: return
        pairingsFor = main
        pairings = found
        _state.update { it.copy(suggestions = MealTemplate.suggestions(found, it.slots)) }
    }

    /** The collections a pool can name, and every tag in the library. */
    suspend fun loadPoolChoices() {
        attempt { api.collections() }?.let { list -> _state.update { it.copy(collections = list) } }
        attempt { api.filterOptions() }?.let { options -> _state.update { it.copy(tagOptions = options) } }
    }

    /**
     * Pick a builder back up after its model was rebuilt: the meal is on the server, and
     * [typedName] is what was in the name field. The meal the model was built with may be
     * older than the server's, so it is read again.
     */
    suspend fun resume(id: String, typedName: String) {
        if (mealId != null && mealId != id) return
        mealId = id
        val before = meal
        // A write that landed meanwhile is newer than this read.
        attempt { api.fetch(id) }?.let { if (mealId == id && meal === before) adopt(it) }
        if (typedName.isNotBlank()) name = typedName
    }

    // ---- slot writes -----------------------------------------------------------

    suspend fun addFixed(recipeId: String, role: SlotRole) {
        run { id -> api.addDish(id, recipeId, role.key) }
    }

    suspend fun addPoolSlot(role: SlotRole, pool: MealPool) {
        poolWrite({ message = SAVED_NOT_SHOWN; it }) { id ->
            api.addPoolSlot(id, MealTemplateRequest.poolSlot(role, pool))
        }
    }

    suspend fun updatePool(slot: TemplateSlot, patch: PoolSlotPatch) {
        val body = MealTemplateRequest.poolPatch(patch)
        val before = meal
        if (!slot.isPool || body.isEmpty() || before == null) return
        fun patched(m: MealDTO) = m.copy(slots = m.slots?.map { if (it.id == slot.id) it.with(patch) else it })
        repaint(patched(before))
        poolWrite(
            // A new pool's recipes are the server's to say.
            local = { if (patch.pool != null) message = SAVED_NOT_SHOWN; patched(it) },
        ) { id -> api.patchPoolSlot(id, slot.id, body) }
    }

    private fun MealSlotDTO.with(p: PoolSlotPatch) = copy(
        role = p.role?.key ?: role,
        pickCount = p.pickCount ?: pickCount,
        avoidLastPick = p.avoidLastPick ?: avoidLastPick,
    )

    /** Fixed to Shuffle, drawing from the recipe's first tag, else a pool of just it. */
    suspend fun toShuffle(slot: TemplateSlot) {
        val recipeId = slot.recipeId
        if (slot.isPool || recipeId == null) return
        run { id ->
            val tags = attempt { api.recipeTags(recipeId) }.orEmpty()
            api.toPool(id, recipeId, MealTemplate.defaultPool(recipeId, tags))
        }
    }

    suspend fun toFixed(slot: TemplateSlot, recipeId: String) {
        if (slot.isPool) run { id -> api.toFixed(id, slot.id, recipeId) }
    }

    suspend fun setRole(slot: TemplateSlot, role: SlotRole) {
        when {
            role == slot.role -> Unit
            slot.isPool -> updatePool(slot, PoolSlotPatch(role = role))
            else -> run { id -> api.patchDish(id, slot.id, role.key, CookAssignment.Unchanged) }
        }
    }

    suspend fun removeSlot(slot: TemplateSlot) {
        if (!slot.isPool) return removeDish(slot.id)
        poolWrite({ m -> m.copy(slots = m.slots?.filterNot { it.id == slot.id }) }) { id ->
            api.deletePoolSlot(id, slot.id)
        }
    }

    /** Put another recipe in a fixed slot, keeping its role and place. */
    suspend fun changeRecipe(slot: TemplateSlot, recipeId: String) {
        val slots = _state.value.slots
        if (slot.isPool || slots.any { it.recipeId == recipeId }) return
        val order = slots.map { if (it.id == slot.id) recipeId else it.id }
        val ok = run { id ->
            api.addDish(id, recipeId, slot.role.key)
            api.removeDish(id, slot.id)
            if (slots.any { it.isPool }) api.reorderSlots(id, order) else api.reorder(id, order)
        }
        // Some of the three writes may have landed.
        if (!ok) reloadSlots()
    }

    /** Put the slots in the order of [ids], painted before the write answers. */
    suspend fun moveSlots(ids: List<String>) {
        val before = _state.value.slots
        val byId = before.associateBy { it.id }
        if (ids.size != before.size || !byId.keys.containsAll(ids)) return
        val write = MealTemplate.orderWrite(before, ids) ?: return
        val moved = ids.map(byId::getValue)
        _state.update { it.copy(slots = moved) }
        run { id ->
            when (write) {
                is SlotOrderWrite.Dishes -> api.reorder(id, write.ids)
                is SlotOrderWrite.Slots -> api.reorderSlots(id, write.ids)
            }
        }
    }

    /**
     * A write that answers with the slot, not the meal, so the meal is read again. When
     * only that read fails the write still stands: [local] is what to show meanwhile.
     */
    private suspend fun poolWrite(
        local: (MealDTO) -> MealDTO,
        write: suspend (String) -> Unit,
    ) = run { id ->
        write(id)
        attempt { api.fetch(id) } ?: local(confirmed ?: MealDTO(id, displayName))
    }

    private suspend fun reloadSlots() {
        val id = mealId ?: return
        val mine = seq
        attempt { api.fetch(id) }?.let { applyIfCurrent(it, mine) }
    }

    // ---- writes ----------------------------------------------------------------

    /**
     * Add a recipe under an explicit role: the group whose ＋ was tapped.
     *
     * Sending none files everything under the server default (the web's "＋ always filed
     * under Sides" bug) and a bare re-add can wipe an existing dish's role and cook.
     */
    suspend fun addRecipe(recipeId: String, role: PlateRole) {
        run { id -> api.addDish(id, recipeId, role.key) }
    }

    /**
     * A saved plate added here FLATTENS — its dishes arrive as individual, editable rows
     * keeping their own roles. Meals never nest.
     */
    suspend fun addSavedMeal(savedMealId: String) {
        run { id -> api.flatten(id, savedMealId) }
    }

    suspend fun removeDish(recipeId: String) {
        run { id -> api.removeDish(id, recipeId) }
    }

    /**
     * null = "Nobody". The server distinguishes an absent cook (leave it alone) from an
     * explicit null (clear it), so this must say [CookAssignment.Clear].
     */
    suspend fun assignCook(recipeId: String, personId: String?) {
        val cook = personId?.let { CookAssignment.Person(it) } ?: CookAssignment.Clear
        run { id -> api.patchDish(id, recipeId, null, cook) }
    }

    suspend fun changeServings(next: Int) {
        val n = maxOf(1, next)
        if (n == servings) return
        val previous = servings
        _state.update { it.copy(servings = n) }
        // Nothing exists AND nothing is being created — the number rides along on the lazy
        // create when one eventually happens, so there's nothing to write yet.
        //
        // A create already in flight is a different case and used to fall in here too:
        // `ensureId` captured `servings` before the tap, so the new number was neither
        // sent nor folded in, and nothing ever re-synced it — the bar said 5 while the
        // server held 4, right through Schedule and Add-to-list. `run` waits on the
        // in-flight create and then PATCHes, so it just has to be allowed through.
        if (mealId == null && createInFlight == null) return
        run(
            // Only while it is still this number on screen: a newer tap has its own write.
            rollback = { _state.update { if (it.servings == n) it.copy(servings = confirmed?.servings ?: previous) else it } },
        ) { id ->
            api.update(id, null, n, null)
        }
    }

    /**
     * "Keep in library". Applied the moment it is flipped — a state, not a pending action
     * waiting on Schedule or Add-to-list.
     */
    suspend fun toggleSaved() {
        val next = !isSaved
        val previous = isSaved
        _state.update { it.copy(isSaved = next) }
        run(
            rollback = { _state.update { if (it.isSaved == next) it.copy(isSaved = confirmed?.isSaved ?: previous) else it } },
        ) { id ->
            api.update(id, null, null, next)
        }
    }

    /**
     * The plate is about to fill a slot the caller already chose ("New meal" in a picker):
     * save it, and report whether it is really usable.
     *
     * Being saved is load-bearing: scheduling COPIES a saved plate but schedules an unsaved
     * one directly, so a later edit would rewrite the planned night. Saving here rather
     * than at create keeps an abandoned build out of the library. A failed save must
     * report failure, or the caller schedules an unsaved plate.
     */
    suspend fun saveForUse(): Boolean {
        if (mealId == null || isEmpty) {
            message = "Add a dish first."
            return false
        }
        if (isSaved) return true
        _state.update { it.copy(isSaved = true) }
        return run(rollback = { _state.update { it.copy(isSaved = false) } }) { id ->
            api.update(id, null, null, true)
        }
    }

    /**
     * Commit the inline name edit (on submit / focus loss). Creates the plate if this is
     * the first thing that happened on the screen.
     */
    suspend fun commitRename() {
        val next = name.trim()
        if (next.isEmpty()) {
            _name.value = committedName ?: meal?.name.orEmpty()
            return
        }
        if (next == committedName) return
        val previous = committedName.orEmpty()
        val ok = run(rollback = { _name.value = previous }) { id ->
            // The lazy create may have just used this very name — don't PATCH it back.
            val current = meal
            if (current != null && current.name == next) current else api.update(id, next, null, null)
        }
        // Only on success. A rejected name that still counted as "confirmed" would be
        // painted straight back the next time the (now-empty) field lost focus.
        if (ok) committedName = meal?.name ?: next
    }

    /** Put the whole plate's shopping on the grocery list without scheduling it. */
    suspend fun addToGrocery() = withContext(NonCancellable) {
        val id = mealId
        if (id == null || isEmpty) {
            message = "Add a dish first."
            return@withContext
        }
        _state.update { it.copy(busy = true) }
        message = try {
            val added = api.addToList(id)
            invalidate()
            if (added == 1) "Added 1 item to the grocery list" else "Added $added items to the grocery list"
        } catch (_: Exception) {
            "Couldn’t add this plate to the list."
        }
        _state.update { it.copy(busy = false) }
    }

    /**
     * Put the plate on a day + slot. Returns false if it couldn't.
     *
     * Deliberately does NOT repaint from the reply: scheduling a **saved** plate copies
     * it, so the plate that comes back is next week's copy, not this one.
     *
     * The date and slot are parameters, not something this screen chooses: picking a night
     * is the planner's job, and `feature:recipes` deliberately does not own a week grid.
     */
    suspend fun schedule(date: String, mealType: String, cookPersonId: String? = null): Boolean = withContext(NonCancellable) {
        val id = mealId
        if (id == null || isEmpty) {
            message = "Add a dish first."
            return@withContext false
        }
        try {
            api.schedule(id, date, mealType, cookPersonId)
            invalidate()
            true
        } catch (_: Exception) {
            message = "Couldn’t schedule this plate."
            false
        }
    }

    private fun invalidate() {
        refreshBus?.bump(RefreshDomain.Meals)
    }

    // ---- plumbing --------------------------------------------------------------

    /**
     * Run a write against the plate, creating it first if this is a fresh one, and repaint
     * from the response.
     *
     * [rollback] restores whatever the caller painted optimistically — without it a
     * rejected rename / toggle / servings change stays on screen, silently, until a
     * reload.
     */
    private suspend fun run(
        rollback: (() -> Unit)? = null,
        fn: suspend (String) -> MealDTO,
        // Leaving the screen can't drop a write that is already on its way.
    ): Boolean = withContext(NonCancellable) {
        seq += 1
        inFlight += 1
        val mine = seq
        _state.update { it.copy(busy = true) }
        var ok = true
        try {
            val id = ensureId()
            applyIfCurrent(fn(id), mine)
            invalidate()
        } catch (_: Exception) {
            // Deliberately NOT gated on `mine == seq`: a write that failed still failed,
            // and staying quiet because something else went out afterwards is how the
            // web's silent-failure bug happened.
            rollback?.invoke()
            message = WRITE_FAILED
            ok = false
            refused = true
        }
        inFlight -= 1
        // Not before: a write still out has painted its own change over this one.
        if (inFlight == 0 && refused) {
            refused = false
            confirmed?.let(::repaint)
        }
        if (mine == seq) _state.update { it.copy(busy = false) }
        ok
    }

    /**
     * The plate's id, creating it on first use. One create, ever — a rename and an add
     * racing each other share the same in-flight result rather than both POSTing.
     */
    private suspend fun ensureId(): String {
        mealId?.let { return it }
        createInFlight?.let { return it.await().id }

        val pending = CompletableDeferred<MealDTO>()
        createInFlight = pending
        try {
            val created = api.create(displayName, servings)
            mealId = created.id
            confirm(created, seq)
            repaint(created)
            committedName = created.name
            pending.complete(created)
            return created.id
        } catch (e: Throwable) {
            createInFlight = null
            pending.completeExceptionally(e)
            throw e
        }
    }

    companion object {
        /** The name a plate gets when someone starts adding dishes without naming it. */
        const val NEW_NAME = "New meal"
        const val SAVED_NOT_SHOWN = "Saved, but this meal couldn’t refresh. Open it again to see the change."
        const val WRITE_FAILED = "Couldn’t save that — check your connection and try again."

        /** "≈ 1h 15m" for the footer. Hands-on + cooking across the whole plate. */
        fun hoursMinutes(total: Int?): String {
            if (total == null || total <= 0) return "—"
            val h = total / 60
            val m = total % 60
            return when {
                h == 0 -> "${m}m"
                m == 0 -> "${h}h"
                else -> "${h}h ${m}m"
            }
        }
    }
}
