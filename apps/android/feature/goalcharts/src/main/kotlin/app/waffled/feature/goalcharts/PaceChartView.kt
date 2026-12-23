package app.waffled.feature.goalcharts

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * A point on the cumulative line, already reduced to plot space.
 *
 * `x` is days since the domain start and `y` is the running total — both plain numbers, so
 * the draw scope only ever scales, never parses a date.
 */
internal data class PacePoint(val x: Float, val y: Float)

/**
 * Reduce a series to the staircase the pace chart draws.
 *
 * Walking every calendar day to emit a point apiece is wasted work: between logged days
 * the cumulative total never changes, so those interior points are collinear and
 * contribute nothing. This walks only the days that actually have a log, emitting a flat
 * point just before each jump and the jump itself — the same rendered staircase, without
 * visiting every no-op day in between. Ported from the iOS comment of the same shape.
 */
internal fun pacePoints(stats: GoalChartStats): List<PacePoint> {
    val start = stats.rangeStart ?: stats.byDay.keys.minOrNull() ?: stats.today
    fun x(day: LocalDate) = ChronoUnit.DAYS.between(start, day).toFloat()

    val result = mutableListOf(PacePoint(0f, 0f))
    var cumulative = 0f
    stats.byDay.keys
        .filter { !it.isBefore(start) && !it.isAfter(stats.today) }
        .sorted()
        .forEach { day ->
            val dayBefore = day.minusDays(1)
            if (!dayBefore.isBefore(start)) result += PacePoint(x(dayBefore), cumulative)
            cumulative += stats.byDay[day]?.total?.toFloat() ?: 0f
            result += PacePoint(x(day), cumulative)
        }
    result += PacePoint(x(stats.today), cumulative)
    return result
}

/**
 * Pace — cumulative logged amount against the straight-line path to target.
 *
 * Handles all three timeframes off the goal's own start and end; there is no hard-coded
 * 365 anywhere. Hand-drawn on a `Canvas` because there is no charting library in the
 * catalog and none is being added — and a cumulative staircase plus one dashed pace line
 * is less code than configuring one would be.
 */
@Composable
fun PaceChartView(
    chart: GoalChart,
    modifier: Modifier = Modifier,
) {
    val stats = chart.stats
    val target = (stats.target ?: 0).toFloat()
    val points = remember(chart) { pacePoints(stats) }
    val summary = remember(chart) { paceSummary(stats, chart.unit) }

    val start = stats.rangeStart ?: stats.byDay.keys.minOrNull() ?: stats.today
    // Domain end: the goal's deadline, else the projected finish, else a fortnight out —
    // derived, never assumed.
    val domainEnd = stats.rangeEnd
        ?: stats.projectedFinish?.takeIf { it.isAfter(stats.today) }
        ?: stats.today.plusDays(14)
    // Always stretch the domain to at least today: an overdue or just-finished goal has a
    // rangeEnd in the past, and without this its today rule, today dot and the tail of the
    // staircase would all be plotted off the right edge of the canvas.
    val domainDays = maxOf(
        1f,
        ChronoUnit.DAYS.between(start, maxOf(domainEnd, stats.today)).toFloat(),
    )
    val todayX = ChronoUnit.DAYS.between(start, stats.today).toFloat()
    // The pace line still ends at the deadline, even when the domain now runs past it.
    val paceEndX = ChronoUnit.DAYS.between(start, domainEnd).toFloat()
    val total = points.lastOrNull()?.y ?: 0f
    val yUpper = if (maxOf(target, total) > 0f) maxOf(target, total) * 1.05f else 1f

    val yTicks = remember(yUpper) { axisTicks(yUpper.toDouble()) }
    val xTicks = remember(start, domainDays) { dateTicks(start, start.plusDays(domainDays.toLong())) }

    val line = WF.colors.successD
    val fill = WF.colors.success
    val grid = WF.colors.hair
    val ink3 = WF.colors.ink3
    val measurer = rememberTextMeasurer()
    val axisStyle = WF.type.size(10.sp, FontWeight.SemiBold).copy(color = ink3)
    val pointStyle = WF.type.serif(13.sp, FontWeight.Bold).copy(color = WF.colors.successInk)
    val yLabels = remember(yTicks, axisStyle) { yTicks.map { measurer.measure(axisText(it), axisStyle) } }
    val xLabels = remember(xTicks, axisStyle) { xTicks.map { measurer.measure(it.label, axisStyle) } }
    val pointLabel = remember(total, chart.unit, pointStyle) {
        measurer.measure(amount(total.toDouble(), chart.unit), pointStyle)
    }
    val primary = WF.colors.primary

    Column(
        modifier = modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(WF.spacing.xl),
    ) {
        ChartHeader(
            title = "Path to ${stats.target ?: 0}",
            subtitle = "cumulative ${chart.unit.ifBlank { "progress" }} vs. the pace you need",
        )
        paceBadgeText(stats)?.let { badge ->
            val ahead = (paceDelta(stats) ?: 0.0) >= 0
            Text(
                text = badge,
                modifier = Modifier
                    .background(
                        if (ahead) WF.colors.successT else WF.colors.dangerT,
                        RoundedCornerShape(WF.radius.pill),
                    )
                    .padding(horizontal = 11.dp, vertical = 5.dp),
                style = WF.type.size(12.sp, FontWeight.Black),
                color = if (ahead) WF.colors.success else WF.colors.danger,
            )
        }

        Canvas(
            Modifier
                .fillMaxWidth()
                .height(220.dp)
                .semantics { contentDescription = summary },
        ) {
            // The value labels take a gutter on the right, the dates one along the bottom.
            val gap = 6.dp.toPx()
            val plotRight = size.width - (yLabels.maxOfOrNull { it.size.width } ?: 0) - gap
            val plotBottom = size.height - (xLabels.maxOfOrNull { it.size.height } ?: 0) - gap
            fun px(x: Float) = (x / domainDays) * plotRight
            fun py(y: Float) = plotBottom - (y / yUpper) * plotBottom

            yTicks.forEachIndexed { i, value ->
                val y = py(value.toFloat())
                drawLine(grid, Offset(0f, y), Offset(plotRight, y), 1.dp.toPx())
                val label = yLabels[i]
                val top = (y - label.size.height / 2f).coerceAtLeast(0f)
                drawText(label, topLeft = Offset(plotRight + gap, top))
            }
            xTicks.forEachIndexed { i, tick ->
                val x = px(tick.x)
                drawLine(grid, Offset(x, 0f), Offset(x, plotBottom), 1.dp.toPx())
                val label = xLabels[i]
                val left = x.coerceAtMost(size.width - label.size.width)
                drawText(label, topLeft = Offset(left, plotBottom + gap))
            }

            // The cumulative staircase, plus the area beneath it.
            val stroke = Path()
            points.forEachIndexed { i, p ->
                if (i == 0) stroke.moveTo(px(p.x), py(p.y)) else stroke.lineTo(px(p.x), py(p.y))
            }
            val area = Path().apply {
                addPath(stroke)
                lineTo(px(points.last().x), plotBottom)
                lineTo(px(points.first().x), plotBottom)
                close()
            }
            drawPath(
                path = area,
                brush = Brush.verticalGradient(
                    listOf(fill.copy(alpha = 0.28f), fill.copy(alpha = 0f)),
                ),
            )
            drawPath(
                path = stroke,
                color = line,
                style = Stroke(width = 3.dp.toPx(), join = StrokeJoin.Round, cap = StrokeCap.Round),
            )

            val dash = PathEffect.dashPathEffect(floatArrayOf(5.dp.toPx(), 5.dp.toPx()))
            if (stats.pace != null) {
                // The pace line: zero at the start, target at the deadline.
                drawLine(
                    color = ink3,
                    start = Offset(px(0f), py(0f)),
                    end = Offset(px(paceEndX), py(target)),
                    strokeWidth = 2.dp.toPx(),
                    pathEffect = dash,
                )
            } else if (target > 0f) {
                drawLine(
                    color = ink3,
                    start = Offset(0f, py(target)),
                    end = Offset(plotRight, py(target)),
                    strokeWidth = 2.dp.toPx(),
                    pathEffect = dash,
                )
            }

            // Today.
            drawLine(
                color = primary.copy(alpha = 0.6f),
                start = Offset(px(todayX), 0f),
                end = Offset(px(todayX), plotBottom),
                strokeWidth = 1.5.dp.toPx(),
                pathEffect = PathEffect.dashPathEffect(floatArrayOf(3.dp.toPx(), 3.dp.toPx())),
            )
            drawCircle(color = line, radius = 5.dp.toPx(), center = Offset(px(todayX), py(total)))
            // Above the point, or under it when there is no room above.
            val labelLeft = (px(todayX) - pointLabel.size.width / 2f)
                .coerceIn(0f, maxOf(0f, plotRight - pointLabel.size.width))
            val above = py(total) - pointLabel.size.height - 8.dp.toPx()
            drawText(
                pointLabel,
                topLeft = Offset(labelLeft, if (above >= 0f) above else py(total) + 8.dp.toPx()),
            )
        }

        Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.xs)) {
            LegendDot(line, "Logged so far")
            LegendDot(
                ink3,
                stats.pace?.let { "Pace to hit ${stats.target} by ${monthDay(it.endLabel)}" }
                    ?: "Target · ${amount((stats.target ?: 0).toDouble(), chart.unit)}",
            )
            stats.projectedFinish?.let { finish ->
                val date = WF.type.serif(12.sp).toSpanStyle().copy(color = WF.colors.success)
                Text(
                    text = buildAnnotatedString {
                        append(if (stats.pace != null) "Projected finish · " else "On track to finish ~ ")
                        withStyle(date) { append(monthDay(finish)) }
                    },
                    style = WF.type.size(12.sp, FontWeight.SemiBold),
                    color = WF.colors.ink2,
                )
            } ?: run {
                if (stats.pace == null && stats.target != null) {
                    Text(
                        text = "Keep going — ${amount(maxOf(0.0, stats.target - stats.total), chart.unit)} to go",
                        style = WF.type.size(12.sp, FontWeight.SemiBold),
                        color = WF.colors.ink2,
                    )
                }
            }
        }
    }
}

@Composable
private fun LegendDot(color: Color, text: String) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(Modifier.size(11.dp).background(color, RoundedCornerShape(4.dp)))
        Text(text, style = WF.type.size(12.sp, FontWeight.Bold), color = WF.colors.ink2)
    }
}
