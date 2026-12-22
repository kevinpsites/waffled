package app.waffled.feature.kiosktoday

import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.Layout
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/** Enough for the card's header and two rows. */
private val MinFillHeight = 240.dp

/**
 * A dashboard column where one card takes the spare height. `Modifier.weight` alone lets that
 * card collapse to an empty strip when its neighbours fill the screen, so here it keeps
 * [minFill] and the column scrolls instead.
 */
@Composable
internal fun KioskFillColumn(
    spacing: Dp,
    modifier: Modifier = Modifier,
    minFill: Dp = MinFillHeight,
    before: @Composable () -> Unit = {},
    after: @Composable () -> Unit = {},
    fill: @Composable () -> Unit,
) {
    BoxWithConstraints(modifier) {
        val viewport = constraints.maxHeight
        Layout(
            contents = listOf(before, fill, after),
            modifier = Modifier.verticalScroll(rememberScrollState()),
        ) { (beforeCards, fillCards, afterCards), constraints ->
            val natural = Constraints(minWidth = constraints.maxWidth, maxWidth = constraints.maxWidth)
            val top = beforeCards.map { it.measure(natural) }
            val bottom = afterCards.map { it.measure(natural) }
            val gap = spacing.roundToPx()
            val gaps = gap * (top.size + fillCards.size + bottom.size - 1).coerceAtLeast(0)
            val height = kioskFillHeight(viewport, (top + bottom).sumOf { it.height }, gaps, minFill.roundToPx())
            val filled = fillCards.map { it.measure(natural.copy(minHeight = height, maxHeight = height)) }
            val all = top + filled + bottom
            layout(constraints.maxWidth, all.sumOf { it.height } + gaps) {
                var y = 0
                all.forEach { it.placeRelative(0, y); y += it.height + gap }
            }
        }
    }
}

internal fun kioskFillHeight(viewport: Int, others: Int, gaps: Int, min: Int): Int =
    (viewport - others - gaps).coerceAtLeast(min)
