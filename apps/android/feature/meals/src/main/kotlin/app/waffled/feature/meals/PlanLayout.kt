package app.waffled.feature.meals

import androidx.compose.runtime.Immutable
import app.waffled.core.model.HouseholdWeekStart
import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

// Everything the planners draw that is derived from the entries, built once per change so no
// row formats a date or searches a list.

/** Where the Plan's Grocery list button goes, and how far that week is from this one. */
@Immutable
data class PlanGroceryLink(val weekStart: String, val toBuy: Int, val weekOffset: Int)

@Immutable
data class WeekDayLayout(
    val date: String,
    /** "Mon 7". */
    val title: String,
    val state: PlanDayState,
    val nights: Map<String, PlanNight>,
    /** A phone day card's slots, dinner first. */
    val phoneRows: List<String>,
    /** The meals this day's + menu offers. */
    val addable: List<String>,
) {
    fun night(slot: String): PlanNight? = nights[slot]
}

@Immutable
data class WeekLayout(
    val days: List<WeekDayLayout>,
    val range: String,
    val summary: String,
    /** The grid's meal rows, and what the bar under it offers. */
    val rows: List<String>,
    val hiddenRows: List<String>,
    val rerollBlocker: String?,
) {
    companion object {
        private val DAY = DateTimeFormatter.ofPattern("EEE d", Locale.US)

        fun of(entries: List<WeekEntryDTO>, days: List<LocalDate>, today: String, extraRows: Set<String>): WeekLayout {
            val dates = days.map(MealsFormat::ymd)
            val inWeek = dates.toSet()
            val week = entries.filter { it.date in inWeek }
            val byDate = week.groupBy { it.date }
            val rows = PlanRows.week(week, inWeek, extraRows)
            return WeekLayout(
                days = days.map { day ->
                    val date = MealsFormat.ymd(day)
                    val planned = byDate[date].orEmpty()
                    WeekDayLayout(
                        date = date,
                        title = day.format(DAY),
                        state = PlanDayState.of(date, today),
                        nights = planned.associate { it.mealType to PlanNight.of(it, today) },
                        phoneRows = PlanRows.phone(planned),
                        addable = PlanRows.addable(planned),
                    )
                },
                range = PlanText.weekRange(days.first(), days.last()),
                summary = PlanWeekSummary.line(week, dates, today),
                rows = rows,
                hiddenRows = PlanRows.hidden(rows),
                rerollBlocker = PlanReroll.blocker(week, dates, today),
            )
        }
    }
}

@Immutable
data class MonthDayLayout(
    val date: String,
    val number: String,
    /** "Mon Dec 7". */
    val label: String,
    val inMonth: Boolean,
    val isToday: Boolean,
    val night: PlanNight?,
    val cell: PlanMonthCell?,
)

@Immutable
data class MonthLayout(
    /** Calendar rows, dropping a trailing one that is all next month. */
    val weeks: List<List<MonthDayLayout>>,
    val weekdays: List<String>,
    val weekdayInitials: List<String>,
    /** Today when it's in this month, else the 1st. */
    val defaultSelection: String,
) {
    fun day(date: String): MonthDayLayout? = weeks.firstNotNullOfOrNull { week -> week.firstOrNull { it.date == date } }

    companion object {
        private val LABEL = DateTimeFormatter.ofPattern("EEE MMM d", Locale.US)

        fun of(
            entries: List<WeekEntryDTO>,
            monthStart: LocalDate,
            firstDay: HouseholdWeekStart,
            today: String,
        ): MonthLayout {
            val dinners = entries.filter { it.mealType == "dinner" }.associateBy { it.date }
            val grid = MealsFormat.monthGridDays(monthStart, firstDay)
            val days = grid.map { day ->
                val date = MealsFormat.ymd(day)
                val inMonth = day.month == monthStart.month && day.year == monthStart.year
                val night = dinners[date]?.takeIf { inMonth }?.let { PlanNight.of(it, today) }
                MonthDayLayout(
                    date = date,
                    number = day.dayOfMonth.toString(),
                    label = day.format(LABEL),
                    inMonth = inMonth,
                    isToday = date == today,
                    night = night,
                    cell = night?.let(PlanMonthCell::of),
                )
            }
            val weekdays = grid.take(7).map(MealsFormat::weekdayShort)
            return MonthLayout(
                weeks = days.chunked(7).filter { week -> week.any { it.inMonth } },
                weekdays = weekdays,
                weekdayInitials = weekdays.map { it.take(1) },
                defaultSelection = days.firstOrNull { it.isToday && it.inMonth }?.date ?: MealsFormat.ymd(monthStart),
            )
        }
    }
}
