package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import app.waffled.core.food.RecipeCookDTO
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.async
import kotlinx.coroutines.awaitAll
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import java.time.LocalDate

/**
 * The endpoints Cook Mode needs, as a seam so the store is drivable from a JVM test.
 * `live` wires them to [RecipesApi].
 */
interface CookApi {
    suspend fun recipeDetail(id: String): RecipeDetailDTO
    suspend fun meal(id: String): MealDTO

    /** Log one recipe's cook with its date, note and ratings. */
    suspend fun logCook(recipeId: String, body: JsonObject)

    /** Log a planned night, which logs every dish on it. */
    suspend fun markNightCooked(entryId: String, body: JsonObject)

    /** Newest first. */
    suspend fun recipeCooks(recipeId: String): List<RecipeCookDTO>
    suspend fun pantryForRecipe(recipeId: String): List<RecipeMatch>

    companion object {
        fun live(api: RecipesApi): CookApi = object : CookApi {
            override suspend fun recipeDetail(id: String) = api.detail(id)
            override suspend fun meal(id: String) = api.meal(id)
            override suspend fun logCook(recipeId: String, body: JsonObject) {
                api.logCook(recipeId, body)
            }

            override suspend fun markNightCooked(entryId: String, body: JsonObject) {
                api.food.markNightCooked(entryId, body)
            }

            override suspend fun recipeCooks(recipeId: String) = api.food.recipeCooks(recipeId)

            override suspend fun pantryForRecipe(recipeId: String) = api.pantryForRecipe(recipeId)
        }
    }
}

/**
 * The out-of-app alarm: an exact wall-clock alarm plus the notification it posts.
 *
 * A seam, because scheduling one needs `AlarmManager`, a `BroadcastReceiver` and (on API
 * 33+) a runtime permission — none of which exist in a JVM test. The real implementation
 * is [CookTimerAlarm]; the store only ever asks for "wake me at this instant, under this
 * id, saying this".
 */
interface CookAlarm {
    /**
     * (Re)schedule a timer's alert. Re-adding under the same id **replaces**, so calling
     * this on start, on resume and on +1:00 is idempotent.
     */
    fun schedule(timer: CookTimer, link: CookTimerLink)

    /** Drop a pending alert, and silence one that is ringing. */
    fun cancel(timerId: String)

    /** Ring for this timer now. False when notifications are off. */
    fun ring(timer: CookTimer, link: CookTimerLink): Boolean = false

    /** [handler] hears a timer id each time its alert is stopped from outside the app. */
    fun onStopped(handler: (String) -> Unit) = Unit

    /** Silence anything currently ringing (leaving Cook Mode). */
    fun stop()
}

/** A no-op alarm — the default in tests and anywhere notifications aren't wanted. */
object NoCookAlarm : CookAlarm {
    override fun schedule(timer: CookTimer, link: CookTimerLink) = Unit
    override fun cancel(timerId: String) = Unit
    override fun stop() = Unit
}

/**
 * Where a live session is written so it survives the process being killed.
 *
 * This is the difference between "the timer keeps counting while the app is backgrounded"
 * (an in-memory coroutine would manage that) and "the timer is still right after Android
 * reclaims the app mid-simmer" (only an absolute instant on disk can). A seam so the JVM
 * test can prove the restore without a `Context`.
 */
interface CookStateStore {
    fun load(): CookPersistedState?
    fun save(state: CookPersistedState?)
}

/** The snapshot written after every mutation. Timers carry absolute instants. */
@Serializable
data class CookPersistedState(
    val session: CookSession? = null,
    val timers: List<CookTimer> = emptyList(),
    /** Dishes already logged by a "Mark cooked" that failed part way. */
    val loggedDishIds: Set<String> = emptySet(),
    /** When this was last written. Null when an older version wrote it. */
    val touchedAtMillis: Long? = null,
) {
    /** A cook nobody has touched for this long is over; it must not take over the app. */
    fun isStale(nowMillis: Long): Boolean = touchedAtMillis != null && nowMillis - touchedAtMillis > STALE_MS

    /**
     * What to set again after a reboot or an app update, which both drop alarms: timers
     * still counting, and any that came due only just now, while nothing could ring.
     */
    fun timersToRearm(nowMillis: Long): List<CookTimer> =
        if (isStale(nowMillis)) emptyList()
        else timers.filter { awaits(it.id) && it.fireAtMillis > nowMillis - CookTimerAlarm.RING_MS }

    fun without(timerId: String) = copy(timers = timers.filterNot { it.id == timerId })

    /** Is this timer still counting towards its alert? Not once paused, removed or ringing on screen. */
    fun awaits(timerId: String): Boolean = timers.any { it.id == timerId && it.running && !it.firing }

    private companion object {
        const val STALE_MS = 12 * 60 * 60 * 1000L
    }
}

/** An in-memory store — the default, and what the tests drive. */
class InMemoryCookStateStore(private var state: CookPersistedState? = null) : CookStateStore {
    override fun load(): CookPersistedState? = state
    override fun save(state: CookPersistedState?) {
        this.state = state
    }
}

/**
 * The active Cook Mode session — the Kotlin port of
 * `apps/ios/.../Features/Meals/CookSessionStore.swift`.
 *
 * Hoisted out of any screen deliberately: Cook Mode has to survive whatever the navigation
 * does when the app backgrounds and returns, and it owns the running [timers] plus the
 * alarm, so a timer keeps counting across backgrounding. It is also the target a tapped
 * timer notification deep-links into.
 *
 * A session is **one or more dishes** ([CookSession]): a plate is cooked as several
 * recipes at once, each holding its own step position, with timers running across all of
 * them. A recipe cooked on its own is simply a one-dish, plate-less session — which is why
 * [start] still means exactly what it always did.
 *
 * Two Android-specific guarantees the iOS original didn't need:
 *  - every mutation is written to [CookStateStore], so the session and its timers come
 *    back after the process is killed;
 *  - [now] is injectable, so "does a timer survive an hour of wall clock" is a unit test
 *    rather than an hour of waiting.
 */
class CookSessionStore(
    private val api: CookApi,
    /**
     * Required, with no default on purpose. A default [NoCookAlarm] would hand an
     * integrator a Cook Mode whose timers never reach them once the app is backgrounded —
     * silently, and that is the behaviour this whole feature exists for. Pass
     * `CookTimerAlarm(context)` in the app; [NoCookAlarm] only in a test.
     */
    private val alarm: CookAlarm,
    /**
     * Required for the same reason: `SharedPrefsCookStateStore(context)` in the app,
     * [InMemoryCookStateStore] only in a test. An in-memory default would silently drop
     * the process-death survival that makes a wall-clock timer worth having.
     */
    private val persistence: CookStateStore,
    private val now: () -> Long = System::currentTimeMillis,
    /** Timer ids are opaque; injectable so a test gets deterministic ones. */
    private val newTimerId: () -> String = { "waffled.cook." + java.util.UUID.randomUUID() },
    /** Bumped once a cook is logged, so the Plan and Cookbook stop offering that night. */
    private val refreshBus: RefreshBus? = null,
) {

    init {
        alarm.onStopped { id -> timers.firstOrNull { it.id == id }?.let(::removeTimer) }
    }

    /** Everything Cook Mode repaints from, in one value. */
    @Immutable
    data class State(
        val session: CookSession? = null,
        /**
         * Every running / paused / ringing timer in the session, ACROSS all its dishes —
         * one flat list, each entry naming the dish it belongs to. Flat (rather than per
         * dish) because the dock shows the whole plate at once and the ticker reads it
         * every second; [dishTimers] slices it when a single dish is what's wanted.
         */
        val timers: List<CookTimer> = emptyList(),
        /** "Note from last time", by dish. */
        val lastNotes: Map<String, LastCookNote> = emptyMap(),
    )

    /** Set between a successful log and the rate sheet closing; see [completeAfterLog]. */
    private var logged = false
    private var loggedDishIds: Set<String> = emptySet()
    private var pantryCandidate: CookDish? = null

    /** Which sign-in this is; a recipe still loading for an earlier one must not start. */
    private var era = 0

    /** Ringing timers whose notification [tick] has already silenced. */
    private val silenced = mutableSetOf<String>()

    private val _state = MutableStateFlow(State())
    val state: StateFlow<State> = _state.asStateFlow()

    /**
     * A recipe's cook that needs a "Used from your pantry" confirm.
     *
     * Set by [completeAfterLog] when the server finds on-hand pantry matches. The confirm sheet
     * itself belongs to the pantry feature, so this is left for the host to present — see
     * the module's public surface.
     */
    @Immutable
    data class PantryReconcile(val recipeId: String, val title: String, val matches: List<RecipeMatch>)

    private val _pendingPantryReconcile = MutableStateFlow<PantryReconcile?>(null)
    val pendingPantryReconcile: StateFlow<PantryReconcile?> = _pendingPantryReconcile.asStateFlow()

    val session: CookSession? get() = _state.value.session
    val timers: List<CookTimer> get() = _state.value.timers

    /** A live session ⇒ present Cook Mode. */
    val isActive: Boolean get() = session != null

    /** The plate's name, or the lone recipe's title — Cook Mode's top bar. */
    val title: String get() = session?.title.orEmpty()
    val dishes: List<CookDish> get() = session?.dishes.orEmpty()
    val activeDishId: String? get() = session?.activeDishId
    val activeDish: CookDish? get() = session?.activeDish

    /** True while cooking a plate — the dish tabs show, and timers name their dish. */
    val isPlate: Boolean get() = session?.isPlate ?: false
    val steps: List<RecipeStepDTO> get() = session?.steps.orEmpty()
    val ingredients: List<RecipeIngredientDTO> get() = session?.ingredients.orEmpty()

    /**
     * The step Cook Mode is showing *for the dish on screen*. Lives in the session (and
     * therefore per dish) so it survives a teardown of the presenting screen AND so
     * switching dishes doesn't lose anyone's place.
     */
    var index: Int
        get() = session?.index ?: 0
        set(value) {
            mutate { it.withIndex(value) }
        }

    /** Ingredients ticked off as they go in — per dish, like [index]. */
    fun isTicked(key: String): Boolean = session?.isTicked(key) ?: false
    fun toggleTick(key: String) {
        mutate { it.toggleTick(key) }
    }
    val tickedCount: Int get() = session?.tickedCount ?: 0

    /** One dish's timers — the tab badges and any per-dish view. */
    fun dishTimers(dishId: String): List<CookTimer> = CookSession.timers(timers, dishId)

    /**
     * Bring back whatever was cooking when the process died.
     *
     * Timers are recomputed from their absolute instants rather than resumed, so one that
     * came due while the app was gone comes back already ringing, and the rest are
     * scheduled again. A stale cook is dropped with its alerts.
     */
    fun restore() {
        val saved = persistence.load() ?: return
        if (saved.session == null) return
        val t = now()
        if (saved.isStale(t)) {
            for (timer in saved.timers) alarm.cancel(timer.id)
            persistence.save(null)
            return
        }
        _state.value = State(
            session = saved.session.withVisitsInferred(),
            timers = saved.timers.map { if (it.hasElapsed(t)) it.copy(firing = true) else it },
        )
        loggedDishIds = saved.loggedDishIds
        if (saved.touchedAtMillis == null) persist()
        rescheduleTimers()
    }

    // ---- starting --------------------------------------------------------------

    /**
     * Begin cooking a recipe (the Cook Mode button). A lone recipe is just a one-dish,
     * plate-less session.
     *
     * Re-tapping the recipe that's already cooking is a no-op so its running timers and
     * step position are kept — and, since a plate's dishes are recipes too, tapping Cook
     * on a recipe that's already ON the active plate brings that dish forward instead of
     * tearing the plate (and the other dishes' timers) down.
     */
    fun start(
        id: String,
        title: String,
        steps: List<RecipeStepDTO>,
        ingredients: List<RecipeIngredientDTO>,
        entryId: String? = null,
    ) {
        if (session?.contains(id) == true) {
            if (!isPlate) takeOnNight(entryId)
            switchToDish(id)
            return
        }
        val dish = CookDish(id = id, title = title, steps = steps, ingredients = ingredients)
        val s = CookSession.of(null, title, listOf(dish), entryId) ?: return
        start(s)
    }

    /**
     * Begin a genuinely new session. The outgoing one's pending alerts are cancelled and
     * its timers dropped — that food is off the counter.
     *
     * This and [end] are the ONLY paths that clear timers: moving between a plate's dishes
     * never does, which is exactly what used to make a multi-dish plate impossible to cook.
     */
    fun start(session: CookSession) {
        for (t in timers) alarm.cancel(t.id)
        forgetLog()
        _state.value = State(session = session, timers = emptyList())
        persist()
    }

    /** The cook already under way is started again, now as a planned night. */
    private fun takeOnNight(entryId: String?) {
        if (entryId != null) mutate { it.copy(entryId = entryId) }
    }

    /** Each dish's newest cook note. The screen asks, so a restored session gets them too. */
    suspend fun loadNotes() = coroutineScope {
        val today = LocalDate.now()
        for (id in dishes.map { it.id }.filterNot(_state.value.lastNotes::containsKey)) {
            launch {
                val note = attempt { api.recipeCooks(id) }?.let { CookNotes.latest(it, today) } ?: return@launch
                _state.update { if (it.session?.contains(id) == true) it.copy(lastNotes = it.lastNotes + (id to note)) else it }
            }
        }
    }

    /**
     * Cook a whole plate: every dish, each with its own steps and its own place in them.
     *
     * The methods are fetched **concurrently** up front so the dish tabs are ready the
     * moment Cook Mode opens — a four-dish plate fetched serially is four round-trips of
     * staring at a spinner. Re-starting the plate already cooking is a no-op (timers +
     * per-dish progress kept); a dish whose recipe won't load is skipped by
     * [CookSession.plate]. [entryId] is the planned night, when started from the Plan.
     */
    suspend fun startPlate(meal: MealDTO, entryId: String? = null) {
        if (session?.plateId == meal.id) return takeOnNight(entryId)
        val plate = meal.withPoolPicks
        val asked = era
        val s = CookSession.plate(plate, methods(plate), entryId) ?: return
        if (era != asked) return
        start(s)
    }

    /** Same, given only the plate's id (a plate card, or a tapped timer notification). */
    suspend fun startPlate(mealId: String, entryId: String? = null) {
        if (session?.plateId == mealId) return takeOnNight(entryId)
        val asked = era
        val meal = attempt { api.meal(mealId) } ?: return
        if (era != asked) return
        startPlate(meal, entryId)
    }

    /**
     * Fetch every dish's steps + ingredients at once. `MealDishDTO` carries the plate's
     * framing (role, order, cook) but not the method, so each dish needs its own detail
     * call.
     */
    private suspend fun methods(meal: MealDTO): Map<String, CookMethod> = coroutineScope {
        meal.recipes.map { d ->
            async {
                val detail = attempt { api.recipeDetail(d.recipeId) }
                d.recipeId to detail?.let {
                    CookMethod(it.recipe.title, it.steps, it.ingredients)
                }
            }
        }.awaitAll().mapNotNull { (id, m) -> m?.let { id to it } }.toMap()
    }

    // ---- moving around ---------------------------------------------------------

    /**
     * Bring another of the plate's dishes on screen. Its own step is restored, and every
     * timer — including the one on the dish you just left — keeps running.
     */
    fun switchToDish(dishId: String) {
        mutate { it.activate(dishId) }
    }

    /**
     * Go to the dish a timer belongs to, at that timer's step. One call on purpose: a tap
     * on ANOTHER dish's timer in the dock must move that dish, never the current one.
     */
    fun jump(timer: CookTimer) {
        mutate { it.jump(timer.dishId, timer.stepIndex) }
    }

    // ---- getting back ----------------------------------------------------------

    /**
     * Where the last timer jump pulled you off, if you aren't already back there — the
     * screen offers one tap to return.
     */
    val pendingReturn: CookSession.Mark? get() = session?.pendingReturn

    /** The dish that offer points at, for the label. */
    val pendingReturnTitle: String? get() = session?.pendingReturnTitle

    /** Take the offer — restores the dish AND its step. */
    fun goBack() {
        mutate { it.goBack() }
    }

    /** The pill's × — forget the offer without moving. */
    fun dismissReturn() {
        mutate { it.dismissReturn() }
    }

    // ---- timers ----------------------------------------------------------------

    /**
     * Start a timer on the dish that's on screen.
     *
     * Timers are keyed by **(dish, step)** — step 3 of the main and step 3 of the side are
     * different timers — and on a plate the name carries the dish, so the dock, the alarm
     * and the lock screen all say which pan is beeping. null ⇒ nothing is cooking.
     */
    fun startTimer(secs: Int, stepIndex: Int, stepNumber: Int): CookTimer? {
        val dish = session?.activeDish ?: return null
        val t = CookTimer(
            id = newTimerId(),
            dishId = dish.id,
            // Only a plate qualifies its timers; naming the one recipe you're cooking in
            // every label would just be noise.
            dishTitle = if (isPlate) dish.title else null,
            stepIndex = stepIndex,
            stepNumber = stepNumber,
            total = secs,
            fireAtMillis = now() + secs * 1000L,
            running = true,
            firing = false,
            pausedRemaining = secs,
        )
        _state.value = _state.value.copy(timers = timers + t)
        schedule(t)
        persist()
        return t
    }

    /** (Re)schedule a timer's out-of-app alert — on start, on resume, and on +1:00. */
    fun schedule(t: CookTimer) {
        if (!t.running) {
            // A paused timer has no instant to ring at.
            alarm.cancel(t.id)
            return
        }
        alarm.schedule(t, linkTo(t))
    }

    /** Set every running timer's alert again, e.g. once exact alarms are allowed. */
    fun rescheduleTimers() {
        val t = now()
        for (timer in timers) if (timer.running && !timer.firing && !timer.hasElapsed(t)) schedule(timer)
    }

    private fun linkTo(t: CookTimer) = CookTimerLink(t.dishId, t.stepIndex, session?.plateId)

    /** Replace one timer in the flat list and re-sync its alert. */
    private fun replace(t: CookTimer) {
        silenced -= t.id
        _state.value = _state.value.copy(timers = timers.map { if (it.id == t.id) t else it })
        schedule(t)
        persist()
    }

    fun pauseTimer(t: CookTimer) = replace(t.paused(now()))

    fun resumeTimer(t: CookTimer) = replace(t.resumed(now()))

    fun addMinute(t: CookTimer) = replace(t.plusMinute(now()))

    /**
     * Mark the timers that have come due as ringing, on Cook Mode's behalf: the caller is
     * on screen, so its chime takes over from any notification already ringing.
     */
    fun tick(): Boolean {
        val t = now()
        val due = timers.any { it.hasElapsed(t) }
        if (due) {
            _state.value = _state.value.copy(
                timers = timers.map { if (it.hasElapsed(t)) it.copy(firing = true) else it },
            )
            // Saved before the alert goes, so one landing now sees the timer is taken.
            persist()
        }
        for (ringing in timers) if (ringing.firing && silenced.add(ringing.id)) alarm.cancel(ringing.id)
        return due
    }

    /**
     * Cook Mode left the screen: a ringing timer goes on ringing from its notification.
     * False when that couldn't happen, so the in-app chime is still the only sound.
     */
    fun onHidden(): Boolean {
        val rung = timers.filter { it.firing }.map { alarm.ring(it, linkTo(it)) }
        silenced.clear()
        return rung.all { it }
    }

    /** Drop a timer and its pending alert (dock ✕ / alarm Dismiss). */
    fun removeTimer(t: CookTimer) {
        alarm.cancel(t.id)
        _state.value = _state.value.copy(timers = timers.filterNot { it.id == t.id })
        persist()
    }

    // ---- notifications, ending -------------------------------------------------

    /**
     * A fired cook-timer notification was tapped: (re)present Cook Mode for the dish that
     * beeped and jump to its step.
     *
     * If that dish is already in the live session we just move to it (keeping every other
     * timer); otherwise we re-fetch — the whole plate when the timer named one, else the
     * single recipe — and present that.
     */
    suspend fun openFromNotification(link: CookTimerLink) {
        if (session == null) restore()
        if (session?.contains(link.dishId) == true) {
            mutate { it.jump(link.dishId, link.stepIndex) }
            return
        }
        val asked = era
        if (link.plateId != null) {
            startPlate(link.plateId)
            if (session?.contains(link.dishId) == true) {
                mutate { it.jump(link.dishId, link.stepIndex) }
                return
            }
        }
        val d = attempt { api.recipeDetail(link.dishId) } ?: return
        if (era != asked) return
        start(link.dishId, d.recipe.title, d.steps, d.ingredients)
        mutate { it.jump(link.dishId, link.stepIndex) }
    }

    /**
     * Leave Cook Mode (the ✕). An explicit user action, so every dish's pending timer
     * notification is cancelled here — the background / teardown path never calls this.
     */
    fun end() {
        for (t in timers) alarm.cancel(t.id)
        alarm.stop()
        val changed = logged || loggedDishIds.isNotEmpty()
        forgetLog()
        _state.value = State()
        persist()
        if (changed) refreshBus?.bump(RefreshDomain.Meals)
    }

    /** The account or household changed: the cook ends, and nothing of it is left to see. */
    fun forget() {
        era++
        end()
        _pendingPantryReconcile.value = null
    }

    // ---- marking cooked --------------------------------------------------------

    val primaryAction: CookSession.PrimaryAction
        get() = session?.primaryAction ?: CookSession.PrimaryAction.MarkCooked

    fun status(dishId: String): String = session?.status(dishId).orEmpty()

    /** "Next dish" from a dish's last step on a plate. */
    fun finishDish() = mutate { it.finishDish() }

    /**
     * Log the cook from the rate-and-note sheet ([CookDraft.createBody]), once per cook.
     * Cook Mode stays up until the sheet closes and calls [completeAfterLog]. False keeps
     * the sheet open to retry.
     */
    suspend fun logCook(body: JsonObject): Boolean = withContext(NonCancellable) {
        val s = session ?: return@withContext false
        val sent = attempt {
            when (val target = s.logTarget) {
                is CookSession.LogTarget.Night -> api.markNightCooked(target.entryId, body)
                is CookSession.LogTarget.Recipes -> for (id in target.ids - loggedDishIds) {
                    api.logCook(id, body)
                    loggedDishIds = loggedDishIds + id
                    persist()
                }
            }
        }
        if (sent == null) return@withContext false
        // Per recipe, so a plate offers it for the dish on screen: several dishes' matches
        // could use one pantry item twice.
        pantryCandidate = s.activeDish.takeIf { CookDraft.offersPantryUpdate(body) }
        logged = true
        persist()
        true
    }

    /**
     * The rate sheet closed. After a log, close Cook Mode and offer the pantry update;
     * after Cancel, stay on the last step with nothing logged.
     */
    suspend fun completeAfterLog() {
        if (!logged) return
        val dish = pantryCandidate
        val asked = era
        end()
        if (dish == null) return
        // Closing Cook Mode ends the scope this runs in.
        withContext(NonCancellable) {
            val matches = attempt { api.pantryForRecipe(dish.id) }.orEmpty()
            if (matches.isNotEmpty() && era == asked) _pendingPantryReconcile.value = PantryReconcile(dish.id, dish.title, matches)
        }
    }

    private fun forgetLog() {
        logged = false
        loggedDishIds = emptySet()
        pantryCandidate = null
        silenced.clear()
    }

    /** The host has presented (or dismissed) the reconcile sheet. */
    fun clearPantryReconcile() {
        _pendingPantryReconcile.value = null
    }

    // ---- plumbing --------------------------------------------------------------

    /** Apply a session transform, ignoring the ones that resolve to "not possible". */
    private fun mutate(transform: (CookSession) -> CookSession?) {
        val current = session ?: return
        val next = transform(current) ?: return
        _state.value = _state.value.copy(session = next)
        persist()
    }

    private fun persist() {
        val s = _state.value
        // A logged cook is over, even while its sheet is still closing.
        persistence.save(if (s.session == null || logged) null else CookPersistedState(s.session, s.timers, loggedDishIds, now()))
    }
}
