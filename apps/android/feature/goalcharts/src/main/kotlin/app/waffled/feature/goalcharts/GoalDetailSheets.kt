package app.waffled.feature.goalcharts

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.AvatarFromHex
import app.waffled.core.design.WF
import java.time.LocalDate
import java.time.YearMonth

/**
 * Tapping a day cell opens this: that day's log entries. [entries] only reach back so far, so an
 * older day falls back to what each person logged in total.
 */
@Composable
fun GoalDayDetailSheet(
    chart: GoalChart,
    day: LocalDate,
    entries: List<GoalChartEntry> = emptyList(),
    onDismiss: () -> Unit,
) {
    val totals = chart.stats.byDay[day]
    DetailSheet(
        chart = chart,
        title = longDay(day),
        total = totals?.total ?: 0.0,
        entries = entriesOn(entries, day),
        perPerson = totals?.perPerson.orEmpty(),
        period = "day",
        onDismiss = onDismiss,
    )
}

/** Tapping a by-person column or a year-ring wedge opens this: a segment is a whole month. */
@Composable
fun GoalMonthDetailSheet(
    chart: GoalChart,
    month: YearMonth,
    entries: List<GoalChartEntry> = emptyList(),
    onDismiss: () -> Unit,
) {
    val index = month.monthValue - 1
    val sameYear = month.year == chart.today.year
    DetailSheet(
        chart = chart,
        title = "${monthName(index)} ${month.year}",
        total = if (sameYear) chart.stats.byMonth[index] else 0.0,
        entries = entriesIn(entries, month),
        perPerson = if (sameYear) chart.stats.byMonthPerPerson[index] else emptyMap(),
        period = "month",
        onDismiss = onDismiss,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun DetailSheet(
    chart: GoalChart,
    title: String,
    total: Double,
    entries: List<GoalChartEntry>,
    perPerson: Map<String, Double>,
    period: String,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(),
        containerColor = WF.colors.card,
    ) {
        Column(
            modifier = Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(WF.spacing.xxl),
            verticalArrangement = Arrangement.spacedBy(WF.spacing.xl),
        ) {
            Text(title, style = WF.type.title, color = WF.colors.ink)
            Text(
                text = "${amount(total, chart.unit)} logged",
                style = WF.type.size(13.sp, FontWeight.SemiBold),
                color = WF.colors.ink2,
            )
            if (total <= 0.0 && entries.isEmpty()) {
                Text(
                    "No activity logged this $period.",
                    style = WF.type.size(13.sp, FontWeight.SemiBold),
                    color = WF.colors.ink3,
                )
            }
            entries.forEach { EntryRow(it, chart.unit) }
            if (entries.isEmpty() && perPerson.values.any { it > 0.0 }) {
                PersonBreakdown(chart, perPerson)
                Text(
                    "Individual entries aren't kept in the recent log this far back — " +
                        "showing the $period's totals only.",
                    style = WF.type.size(11.5.sp, FontWeight.SemiBold),
                    color = WF.colors.ink3,
                )
            }
            Spacer(Modifier.padding(bottom = WF.spacing.xxl))
        }
    }
}

@Composable
private fun EntryRow(entry: GoalChartEntry, unit: String) {
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(-WF.spacing.sm)) {
            entry.people.ifEmpty { listOf(GoalChartPerson(null, null)) }.forEach {
                AvatarFromHex(colorHex = it.colorHex, emoji = it.emoji ?: "🙂", size = 30.dp)
            }
        }
        Text(
            entry.label,
            modifier = Modifier.weight(1f),
            style = WF.type.label,
            color = WF.colors.ink,
        )
        Text(
            "+${amount(entry.amount, unit)}",
            style = WF.type.size(13.sp, FontWeight.Bold),
            color = WF.colors.ink2,
        )
    }
}

@Composable
private fun PersonBreakdown(chart: GoalChart, perPerson: Map<String, Double>) {
    val rows = chart.stats.personOrder.filter { (perPerson[it] ?: 0.0) > 0.0 }
    if (rows.isEmpty()) return
    Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.md)) {
        rows.forEach { personId ->
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(WF.spacing.md),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                AvatarFromHex(
                    colorHex = chart.series.personColors[personId],
                    emoji = chart.personEmoji[personId] ?: "🙂",
                    size = 26.dp,
                )
                Text(
                    chart.name(personId),
                    modifier = Modifier.weight(1f),
                    style = WF.type.size(13.sp, FontWeight.Bold),
                    color = WF.colors.ink,
                )
                Text(
                    amount(perPerson[personId] ?: 0.0, chart.unit),
                    style = WF.type.size(12.sp, FontWeight.Bold),
                    color = WF.colors.ink2,
                )
            }
        }
    }
}
