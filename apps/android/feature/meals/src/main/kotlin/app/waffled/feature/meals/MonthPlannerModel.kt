package app.waffled.feature.meals

import app.waffled.core.food.FoodApi
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.network.RefreshBus
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import java.time.LocalDate

/**
 * The Plan month's state: a calendar of **dinners** only. Reads the week endpoint with a
 * 42-day window; its writes are the week's.
 */
class MonthPlannerModel(
    api: MealsApi,
    food: FoodApi,
    firstDay: () -> HouseholdWeekStart?,
    refreshBus: RefreshBus? = null,
    today: () -> LocalDate,
) : PlanBoardModel(api, food, firstDay, refreshBus, today) {

    /** The 1st of the month on screen; null follows the household's current month. */
    private val _month = MutableStateFlow<LocalDate?>(null)
    private val _selected = MutableStateFlow<String?>(null)

    /** Changes when the month on screen does, so a screen can key on it. */
    val month: StateFlow<LocalDate?> = _month.asStateFlow()

    /** The day whose dinner a phone shows under the calendar; null for the month's default. */
    val selected: StateFlow<String?> = _selected.asStateFlow()

    val monthStart: LocalDate get() = _month.value ?: MealsFormat.monthStart(today())
    val monthLabel: String get() = MealsFormat.monthLabel(monthStart)
    val monthYearLabel: String get() = MealsFormat.monthYearLabel(monthStart)
    val isCurrentMonth: Boolean get() = MealsFormat.monthStart(today()) == monthStart

    override val windowStart: String get() = MealsFormat.ymd(MealsFormat.monthGridStart(monthStart, cut))

    override val loadError = "Couldn't load this month. Pull down to try again."

    fun layout(entries: List<WeekEntryDTO>): MonthLayout = MonthLayout.of(entries, monthStart, cut, todayYmd)

    override suspend fun fetch(start: String): List<WeekEntryDTO> =
        api.mealsWeek(start, days = 42).filter { it.mealType == "dinner" }

    /**
     * The Grocery list button follows THIS week, not the month on screen, so its count is
     * fetched apart from the grid and never per month paged.
     */
    suspend fun loadGrocery() {
        val thisWeek = MealsFormat.ymd(MealsFormat.weekStart(today(), cut))
        val plan = attempt { api.mealsWeekPlan(thisWeek, days = 1) }.getOrNull() ?: return
        _grocery.value = plan.grocery?.let { PlanGroceryLink(it.weekStart, it.toBuy, weekOffset = 0) }
    }

    fun select(date: String) {
        _selected.value = date
    }

    suspend fun step(months: Int) = show(monthStart.plusMonths(months.toLong()))

    suspend fun jumpToThisMonth() = show(null)

    private suspend fun show(month: LocalDate?) {
        _month.value = month?.takeIf { it != MealsFormat.monthStart(today()) }
        _selected.value = null
        reloadIfAllowed()
    }

    suspend fun move(srcDate: String, dstDate: String) = move(srcDate, "dinner", dstDate, "dinner")

    /**
     * Which nights this dinner may move to. Out-of-month cells are left out: they belong to
     * the neighbouring month's grid, where this one couldn't show the result.
     */
    fun moveTargets(srcDate: String): List<MoveTargets.Target> {
        val inMonth = MealsFormat.monthGridDays(monthStart, cut).filter { it.month == monthStart.month }.map(MealsFormat::ymd)
        return MoveTargets.of(entries.value, inMonth, listOf("dinner"), srcDate, "dinner")
    }
}
