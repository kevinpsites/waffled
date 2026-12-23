package app.waffled.core.design

import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import kotlin.math.abs

/**
 * A horizontal flick's direction for the date steppers. Thresholds are in dp: convert
 * pointer pixels before calling, or a dense screen pages on a twitch.
 */
object HorizontalSwipe {

    /** The strip at the leading edge that the system back gesture owns. */
    const val BACK_EDGE: Float = 30f

    /** `+1` for a forward flick (swipe left = next), `-1` for back, null when too small or too vertical. */
    fun step(dx: Float, dy: Float): Int? {
        if (abs(dx) <= 50f || abs(dx) <= abs(dy) * 1.5f) return null
        return if (dx < 0) 1 else -1
    }

    /** As [step], minus drags that start where the back gesture lives. */
    fun stepPastBackEdge(startX: Float, dx: Float, dy: Float): Int? =
        if (startX < BACK_EDGE) null else step(dx, dy)
}

/**
 * A sideways flick that steps a page by ±1. Once the drag is clearly horizontal it consumes
 * the moves, so the cell or row it started on isn't tapped too; a drag that a scroller has
 * claimed, or that a second finger joins, is left alone. Set [guardBackEdge] on content that
 * reaches the screen's leading edge.
 */
@Composable
fun Modifier.horizontalFlick(
    enabled: Boolean = true,
    guardBackEdge: Boolean = false,
    onStep: (Int) -> Unit,
): Modifier {
    val step by rememberUpdatedState(onStep)
    if (!enabled) return this
    return pointerInput(guardBackEdge) {
        awaitEachGesture {
            val down = awaitFirstDown(requireUnconsumed = false)
            var total = Offset.Zero
            var horizontal = false
            while (true) {
                val event = awaitPointerEvent()
                if (event.changes.count { it.pressed } > 1) return@awaitEachGesture
                val change = event.changes.firstOrNull { it.id == down.id } ?: break
                if (!change.pressed) break
                if (!horizontal && change.isConsumed) return@awaitEachGesture
                total += change.positionChange()
                if (!horizontal && abs(total.x) > viewConfiguration.touchSlop && abs(total.x) > abs(total.y)) {
                    horizontal = true
                }
                if (horizontal) change.consume()
            }
            if (!horizontal) return@awaitEachGesture
            val dx = total.x / density
            val dy = total.y / density
            val direction =
                if (guardBackEdge) HorizontalSwipe.stepPastBackEdge(down.position.x / density, dx, dy)
                else HorizontalSwipe.step(dx, dy)
            direction?.let(step)
        }
    }
}
