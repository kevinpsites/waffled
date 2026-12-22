package app.waffled.feature.meals

import app.waffled.core.food.FoodApi
import app.waffled.core.food.PlanSlotPick
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import java.time.LocalDate

/**
 * What the week and the month share: the loaded entries, and every write a night can take.
 *
 * Meal plans are REST-only, so a move is applied optimistically and then committed in
 * [MealPlanSwap.writes]' loss-safe order; everything else writes and reloads. Methods are
 * plain `suspend` functions, so a JVM test drives the whole thing.
 */
abstract class PlanBoardModel(
    /** Public so the plan sheet can issue its own writes against the same slice. */
    val api: MealsApi,
    protected val food: FoodApi,
    /**
     * The household's live `week_start`, null until synced and read as Sunday. A provider so
     * the grid follows the setting without rebuilding the model.
     */
    private val firstDay: () -> HouseholdWeekStart?,
    protected val refreshBus: RefreshBus?,
    /** Today on the household's clock, asked each time so the plan follows it past midnight. */
    protected val today: () -> LocalDate,
) {
    private val _entries = MutableStateFlow<List<WeekEntryDTO>>(emptyList())
    private val _loading = MutableStateFlow(false)
    private val _loaded = MutableStateFlow(false)
    private val _message = MutableStateFlow<String?>(null)
    private val _busyPick = MutableStateFlow<String?>(null)
    protected val _grocery = MutableStateFlow<PlanGroceryLink?>(null)

    val entries: StateFlow<List<WeekEntryDTO>> = _entries.asStateFlow()
    val loading: StateFlow<Boolean> = _loading.asStateFlow()

    /** Whether any window has loaded yet; until then the screen shows a spinner. */
    val loaded: StateFlow<Boolean> = _loaded.asStateFlow()

    /** A read or write the server refused, as a dismissible banner. */
    val message: StateFlow<String?> = _message.asStateFlow()

    /** "entryId|pickId" while that pick rerolls, swaps or changes its lock. */
    val busyPick: StateFlow<String?> = _busyPick.asStateFlow()

    /** Null until it loads, and while the Lists module is off. */
    val grocery: StateFlow<PlanGroceryLink?> = _grocery.asStateFlow()

    /**
     * Every reload path asks the gate first, so a half-committed move is never fetched over
     * the entries on screen, and the last move to settle replays one reload.
     */
    private val gate = MealPlanSwap.Gate()
    private var newestLoad = 0

    /** The day and window the newest load asked for. */
    private var loadedFor: String? = null
    private val stale = StaleSlots()

    /** Slot writes waiting for their turn, aimed at the plan as the screen showed it. */
    private var waitingWrites = 0

    private val _day = MutableStateFlow("")

    /** The household's day as of the last [reloadIfStale]: what a screen observes to redraw past midnight. */
    val day: StateFlow<String> = _day.asStateFlow()

    val todayYmd: String get() = MealsFormat.ymd(today())

    protected val cut: HouseholdWeekStart get() = firstDay() ?: HouseholdWeekStart.Sunday

    /** The first date of the window on screen (`yyyy-MM-dd`). */
    abstract val windowStart: String

    protected abstract val loadError: String

    /** Fetch the window opening at [start]; what comes back becomes [entries]. */
    protected abstract suspend fun fetch(start: String): List<WeekEntryDTO>

    fun dismissMessage() {
        _message.value = null
    }

    protected fun fail(message: String) {
        _message.value = message
    }

    fun entry(id: String): WeekEntryDTO? = _entries.value.firstOrNull { it.id == id }

    fun entryAt(date: String, mealType: String): WeekEntryDTO? =
        _entries.value.firstOrNull { it.date == date && it.mealType == mealType }

    // ---- loading ---------------------------------------------------------------

    /**
     * Fetch the window on screen. A failure keeps what is shown; an answer that is no longer
     * the newest, or whose window has been paged away from, is dropped.
     */
    suspend fun load() {
        val start = windowStart
        val ticket = ++newestLoad
        loadedFor = clock
        val asOf = stale.now
        _loading.value = true
        try {
            val fresh = attempt { fetch(start) }
            if (ticket != newestLoad || start != windowStart) return
            val rows = fresh.getOrNull()
            when {
                rows == null -> {
                    // Still stale: the next clock check asks again.
                    loadedFor = null
                    if (!_loaded.value) fail(loadError)
                }
                // A move began after this fetch left, so it describes the plan before it.
                gate.inFlight > 0 -> gate.requestSettleReload()
                else -> {
                    _entries.value = rows
                    _loaded.value = true
                    stale.seen(asOf)
                }
            }
        } finally {
            if (ticket == newestLoad) _loading.value = false
        }
    }

    /** A reload trigger: paging, pull-to-refresh, a refresh-bus bump. */
    open suspend fun reloadIfAllowed() {
        if (gate.shouldReloadNow()) load()
    }

    /**
     * [reload] when the day or the household's week start has changed since the last load left.
     * Both come from providers, so nothing else tells a screen that stays open.
     */
    suspend fun reloadIfStale(reload: suspend () -> Unit) {
        _day.value = todayYmd
        if (loadedFor != clock) reload()
    }

    private val clock: String get() = "$todayYmd|$windowStart"

    // ---- a slot's writes -------------------------------------------------------

    /** Put the picker's choice on a slot, replacing whatever was there. */
    suspend fun plan(date: String, mealType: String, choice: PlanSlotPick.Choice) =
        writeSlot(date, mealType, "Couldn't save that meal. Try again.") { api.perform(choice.write(date, mealType)) }

    suspend fun clear(date: String, mealType: String) =
        writeSlot(date, mealType, "Couldn't remove that meal. Try again.") { api.clearMeal(date, mealType) }

    private suspend fun writeSlot(
        date: String,
        mealType: String,
        failure: String,
        write: suspend () -> Unit,
    ) = withContext(NonCancellable) {
        waitingWrites += 1
        val written = api.slotWrites.withLock {
            waitingWrites -= 1
            // The move this waited on failed, so the slot holds a meal the screen didn't show.
            if (stale.isMisplaced(date, mealType)) return@withLock false
            attempt { write() }.also { stale.written(date, mealType) }.isSuccess
        }
        if (!written) fail(failure)
        refreshBus?.bump(RefreshDomain.Meals)
        reloadIfAllowed()
    }

    // ---- a night's picks -------------------------------------------------------

    suspend fun reroll(entry: WeekEntryDTO, pick: PlanPick) =
        writePick(entry.id, pick.id, "Couldn't reroll that. Try again.") {
            food.rerollNight(entry.id, pick.slotId, pick.index)
        }

    suspend fun toggleLock(entry: WeekEntryDTO, pick: PlanPick) =
        writePick(entry.id, pick.id, "Couldn't change that lock. Try again.") {
            food.lockPick(entry.id, pick.slotId, pick.index, !pick.locked)
        }

    /** Another recipe in this pick, for this night only; the meal it came from is untouched. */
    suspend fun swapOnce(entryId: String, pickId: String, recipeId: String) {
        val slotId = pickId.substringBeforeLast('#')
        val index = pickId.substringAfterLast('#').toIntOrNull() ?: return
        writePick(entryId, pickId, "Couldn't swap that. Try again.") { food.swapPick(entryId, slotId, index, recipeId) }
    }

    private suspend fun writePick(
        entryId: String,
        pickId: String,
        failure: String,
        write: suspend () -> WeekEntryDTO?,
    ) = withContext(NonCancellable) {
        // Entry ids belong to slots: until a move settles, this card's id is another night's.
        if (gate.inFlight > 0) return@withContext
        _busyPick.value = "$entryId|$pickId"
        val answer = api.slotWrites.withLock { attempt { write() } }
        _busyPick.value = null
        if (answer.isFailure) return@withContext fail(failure)
        replace(answer.getOrNull())
        refreshBus?.bump(RefreshDomain.Meals)
        // The server rebuilt the grocery list, so its count has changed too.
        reloadIfAllowed()
    }

    /** Log a past night as cooked. False when it was refused, so the sheet stays open. */
    suspend fun markCooked(entryId: String, body: JsonObject): Boolean = withContext(NonCancellable) {
        if (gate.inFlight > 0) return@withContext false
        val answer = api.slotWrites.withLock { attempt { food.markNightCooked(entryId, body) } }
        if (answer.isFailure) return@withContext false
        replace(answer.getOrNull())
        refreshBus?.bump(RefreshDomain.Meals)
        reloadIfAllowed()
        true
    }

    private fun replace(fresh: WeekEntryDTO?) {
        if (fresh == null) return
        if (gate.inFlight > 0) return gate.requestSettleReload()
        _entries.value = _entries.value.map { if (it.id == fresh.id) fresh else it }
    }

    // ---- moving ----------------------------------------------------------------

    /**
     * Move (or swap) the meal at the source slot onto the target.
     *
     * Finishes even when the caller's scope goes away: stopping between the two writes would
     * leave the meal planned twice. A failure rolls back locally only when nothing reached the
     * server and nothing waits on this move; otherwise the settle reload brings the truth.
     */
    suspend fun move(srcDate: String, srcSlot: String, dstDate: String, dstSlot: String) {
        val snapshot = _entries.value
        val swapped = MealPlanSwap.apply(snapshot, srcDate, srcSlot, dstDate, dstSlot) ?: return
        val plan = MealPlanSwap.writes(snapshot, srcDate, srcSlot, dstDate, dstSlot) ?: return
        val window = windowStart
        _entries.value = swapped
        _message.value = null
        gate.begin()
        withContext(NonCancellable) {
            api.slotWrites.withLock {
                // Both writes rest on what the screen showed in the two slots.
                val current = !stale.isStale(srcDate, srcSlot) && !stale.isStale(dstDate, dstSlot)
                var failed = true
                if (current && attempt { api.perform(plan.ordered[0]) }.isSuccess) {
                    gate.requestSettleReload()
                    failed = attempt { api.perform(plan.ordered[1]) }.isFailure
                    if (failed) attempt { api.perform(plan.compensation) }
                }
                if (failed) {
                    fail("Couldn't move that meal. Check your connection and try again.")
                    if (current && waitingWrites == 0 && gate.mayApplyResult && windowStart == window) {
                        _entries.value = snapshot
                    } else {
                        stale.misplaced(srcDate, srcSlot)
                        stale.misplaced(dstDate, dstSlot)
                        gate.requestSettleReload()
                    }
                }
            }
            refreshBus?.bump(RefreshDomain.Meals)
            // Settle LAST, so no reload can slip in between the decrement and the rollback.
            if (gate.finish()) reloadIfAllowed()
        }
    }

    /** [runCatching] that lets a cancelled caller stop instead of reading it as a refusal. */
    protected suspend fun <T> attempt(block: suspend () -> T): Result<T> = try {
        Result.success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Result.failure(e)
    }
}

/**
 * Slots where the screen and the server may differ, until a load that left afterwards lands.
 * A write that waited its turn asks here whether what it was aimed at is still true.
 */
private class StaleSlots {
    /** Counts the changes, so a load can tell which ones it saw. */
    var now = 0
        private set
    private val written = mutableMapOf<String, Int>()
    private val misplaced = mutableMapOf<String, Int>()

    fun written(date: String, slot: String) { written["$date|$slot"] = ++now }

    /** A failed move left something here the screen doesn't show. */
    fun misplaced(date: String, slot: String) { misplaced["$date|$slot"] = ++now }

    fun isMisplaced(date: String, slot: String) = "$date|$slot" in misplaced
    fun isStale(date: String, slot: String) = "$date|$slot" in written || isMisplaced(date, slot)

    fun seen(asOf: Int) {
        written.values.removeAll { it <= asOf }
        misplaced.values.removeAll { it <= asOf }
    }
}
