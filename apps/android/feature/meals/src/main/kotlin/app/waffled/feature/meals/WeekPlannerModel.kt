package app.waffled.feature.meals

import app.waffled.core.food.FoodApi
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.time.LocalDate

/** The Plan week's state: every meal of one household week, and how much is left to buy for it. */
class WeekPlannerModel(
    api: MealsApi,
    food: FoodApi,
    firstDay: () -> HouseholdWeekStart?,
    refreshBus: RefreshBus? = null,
    today: () -> LocalDate,
) : PlanBoardModel(api, food, firstDay, refreshBus, today) {

    private val _weekOffset = MutableStateFlow(0)
    private val _extraRows = MutableStateFlow(emptySet<String>())
    private val _rerolling = MutableStateFlow(false)

    val weekOffset: StateFlow<Int> = _weekOffset.asStateFlow()

    /** Rows the bar under the tablet grid put up empty for the week on screen; never saved. */
    val extraRows: StateFlow<Set<String>> = _extraRows.asStateFlow()

    /** True while Reroll unlocked picks runs. */
    val rerolling: StateFlow<Boolean> = _rerolling.asStateFlow()

    /** The day the grid starts on: the household's first day, never the device's. */
    val weekStart: LocalDate get() = MealsFormat.weekStart(today(), cut, _weekOffset.value)

    val weekDays: List<LocalDate> get() = MealsFormat.weekDays(weekStart)

    override val windowStart: String get() = MealsFormat.ymd(weekStart)

    override val loadError = "Couldn't load this week. Pull down to try again."

    fun layout(entries: List<WeekEntryDTO>, extraRows: Set<String>): WeekLayout =
        WeekLayout.of(entries, weekDays, todayYmd, extraRows)

    override suspend fun fetch(start: String): List<WeekEntryDTO> {
        val offset = _weekOffset.value
        val plan = api.mealsWeekPlan(start)
        if (start == windowStart) {
            _grocery.value = plan.grocery?.let { PlanGroceryLink(it.weekStart, it.toBuy, offset) }
        }
        return plan.entries
    }

    fun addRow(slot: String) {
        _extraRows.value = _extraRows.value + slot
    }

    suspend fun step(weeks: Int) = show(_weekOffset.value + weeks)

    suspend fun jumpToThisWeek() = show(0)

    private suspend fun show(offset: Int) {
        if (offset != _weekOffset.value) _extraRows.value = emptySet()
        _weekOffset.value = offset
        reloadIfAllowed()
    }

    /** Reshuffle the unlocked picks from today on. */
    suspend fun rerollUnlocked() {
        val window = PlanReroll.window(weekDays.map(MealsFormat::ymd), todayYmd) ?: return
        withContext(NonCancellable) {
            _rerolling.value = true
            if (api.slotWrites.withLock { attempt { food.rerollPlan(window.start, window.days) } }.isFailure) {
                fail("Couldn't reroll the week. Try again.")
            }
            _rerolling.value = false
            refreshBus?.bump(RefreshDomain.Meals)
            reloadIfAllowed()
        }
    }

    /** Where the meal in this slot may move to, for the move sheet. */
    fun moveTargets(srcDate: String, srcSlot: String): List<MoveTargets.Target> =
        MoveTargets.of(entries.value, weekDays.map(MealsFormat::ymd), PlanRows.all, srcDate, srcSlot)
}
