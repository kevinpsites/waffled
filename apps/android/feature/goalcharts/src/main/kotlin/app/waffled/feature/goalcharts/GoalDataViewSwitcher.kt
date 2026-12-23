package app.waffled.feature.goalcharts

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledMenuPill
import app.waffled.core.design.wfField
import app.waffled.core.model.GoalSeries
import app.waffled.core.model.HouseholdWeekStart
import java.time.LocalDate
import java.time.YearMonth

/**
 * The goal-detail data-view switcher: offers only the views that fit this goal, remembers
 * which one is showing, and hosts the day / month drill-down sheets.
 *
 * **This module is pure presentation.** It fetches nothing and owns no ViewModel — a
 * [GoalSeries] goes in and a chart comes out. The Goals feature owns loading, membership
 * and logging; the two meet at `core:model` and neither depends on the other's module.
 *
 * ### What is optional and why
 *
 * [series] is the entire data contract. [title], [personNames] and [personEmoji] are labels it
 * does not carry; every chart renders without them. [goalType] selects the archetype's own set
 * of views. [entries] are the goal's recent log entries: the day and month sheets list them, and
 * fall back to per-person totals for a day they don't reach.
 *
 * [selectedView] / [onSelectView] are hoisted so the host can remember the choice per goal,
 * stored as [GoalViewKey.key]. Left alone, a pick lasts as long as the screen does.
 *
 * [today] defaults to the household's today as carried on the series rather than to
 * `LocalDate.now()`, which is the DEVICE's date — the exact drift the household timezone
 * exists to prevent. The clock is only reached for when the series was built without one.
 */
@Composable
fun GoalDataViewSwitcher(
    series: GoalSeries,
    modifier: Modifier = Modifier,
    today: LocalDate = series.today ?: LocalDate.now(),
    title: String = "",
    goalType: String? = null,
    personNames: Map<String, String> = emptyMap(),
    personEmoji: Map<String, String> = emptyMap(),
    selectedView: GoalViewKey? = null,
    onSelectView: (GoalViewKey) -> Unit = {},
    /**
     * The household's first day (`HouseholdWeekStart.parse(sync.householdWeekStart.value)`).
     * Sunday until it is known, matching the server's default.
     */
    firstDay: HouseholdWeekStart = HouseholdWeekStart.Sunday,
    entries: List<GoalChartEntry> = emptyList(),
) {
    val offered = remember(series, today, goalType) { offeredViews(series, today, goalType) }
    // A checklist-shaped goal has no meaningful visualisation; the existing steps card
    // already covers it, so draw nothing rather than an empty frame.
    if (offered.isEmpty()) return

    val chart = rememberGoalChart(series, today, title, personNames, personEmoji, firstDay)
    // Only the pick is held, not the default: the series is rebuilt on every reload, and a
    // reload must not move the chart someone chose.
    var picked by rememberSaveable { mutableStateOf<GoalViewKey?>(null) }
    val current = shownView(offered, selectedView, picked, defaultView(series, today, goalType))

    var selectedDay by remember { mutableStateOf<LocalDate?>(null) }
    var selectedMonth by remember { mutableStateOf<YearMonth?>(null) }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .wfField()
            .padding(WF.spacing.xxl),
        verticalArrangement = Arrangement.spacedBy(WF.spacing.xl),
    ) {
        Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
            Text(
                "Progress",
                modifier = Modifier.weight(1f),
                style = WF.type.size(15.sp, FontWeight.Bold),
                color = WF.colors.ink,
            )
            ViewMenu(offered = offered, current = current) { key ->
                picked = key
                onSelectView(key)
            }
        }
        when (current) {
            GoalViewKey.Week -> WeekHeatmapView(chart, onDayTap = { selectedDay = it })
            GoalViewKey.Month -> MonthHeatmapView(chart, onDayTap = { selectedDay = it })
            GoalViewKey.Pace -> PaceChartView(chart)
            GoalViewKey.Year -> YearGridView(chart, onDayTap = { selectedDay = it })
            GoalViewKey.ByPerson -> ByPersonBarsView(
                chart,
                onMonthTap = { y, m -> selectedMonth = YearMonth.of(y, m + 1) },
            )
            GoalViewKey.YearRing -> YearRingView(
                chart,
                onMonthTap = { y, m -> selectedMonth = YearMonth.of(y, m + 1) },
            )
            GoalViewKey.Collection -> CollectionGridView(chart)
            GoalViewKey.Consistency -> ConsistencyCalendarView(
                chart,
                onDayTap = { selectedDay = it },
            )
        }
    }

    selectedDay?.let { day ->
        GoalDayDetailSheet(chart = chart, day = day, entries = entries, onDismiss = { selectedDay = null })
    }
    selectedMonth?.let { month ->
        GoalMonthDetailSheet(chart = chart, month = month, entries = entries, onDismiss = { selectedMonth = null })
    }
}

/**
 * The view picker.
 *
 * A menu rather than a segmented control, for the reason iOS documents: this can offer up
 * to six labels, which no segmented control fits on a phone, and a horizontally scrolling
 * strip with a hidden scrollbar reads as broken rather than as scrollable. Uses the
 * app-wide [WaffledMenuPill] trigger — one of the two sanctioned menu families, not a third.
 */
@Composable
private fun ViewMenu(offered: List<GoalViewKey>, current: GoalViewKey, onPick: (GoalViewKey) -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        WaffledMenuPill(
            text = current.label,
            modifier = Modifier.clickable { open = true },
        )
        DropdownMenu(expanded = open, onDismissRequest = { open = false }) {
            offered.forEach { key ->
                DropdownMenuItem(
                    text = { Text(key.label, color = WF.colors.ink) },
                    leadingIcon = if (key == current) {
                        { Icon(Icons.Filled.Check, contentDescription = null, tint = WF.colors.primary) }
                    } else {
                        null
                    },
                    onClick = {
                        open = false
                        onPick(key)
                    },
                )
            }
        }
    }
}
