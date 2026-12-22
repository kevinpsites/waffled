package app.waffled.feature.chores

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import kotlin.math.abs

/**
 * `verticalScroll` for a form inside a bottom sheet, where only a finger may drag the sheet.
 *
 * Focusing a field scrolls it into view, and the sheet takes the leftover of that scroll as
 * a drag that nothing settles. Displaced far enough, it counts as closing, and the resize
 * for the keyboard then parks it off screen, still open.
 */
@Composable
internal fun Modifier.sheetFormScroll(state: ScrollState): Modifier {
    val dragged by state.interactionSource.collectIsDraggedAsState()
    val guard = remember {
        object : NestedScrollConnection {
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
                if (dragged) Offset.Zero else available
        }
    }
    return nestedScroll(guard).verticalScroll(state)
}

/**
 * A sideways flick that steps the board a day. Once the drag is clearly horizontal it
 * consumes the moves, so the row it started on isn't tapped too; vertical drags are left to
 * the list. A copy of the calendar's flick, whose module this one can't depend on.
 */
@Composable
internal fun Modifier.daySwipe(onStep: (Int) -> Unit): Modifier {
    val step by rememberUpdatedState(onStep)
    return pointerInput(Unit) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            var total = Offset.Zero
            var horizontal = false
            while (true) {
                val change = awaitPointerEvent().changes.firstOrNull { it.id == down.id } ?: break
                if (!change.pressed) break
                // The list has claimed the drag as a scroll.
                if (!horizontal && change.isConsumed) return@awaitEachGesture
                total += change.positionChange()
                if (!horizontal && abs(total.x) > viewConfiguration.touchSlop && abs(total.x) > abs(total.y)) {
                    horizontal = true
                }
                if (horizontal) change.consume()
            }
            if (horizontal) {
                ChoreDates.swipeStep(down.position.x / density, total.x / density, total.y / density)?.let(step)
            }
        }
    }
}
