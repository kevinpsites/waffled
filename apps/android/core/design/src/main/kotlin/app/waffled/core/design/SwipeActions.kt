package app.waffled.core.design

import androidx.compose.animation.core.animate
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.Orientation
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.draggable
import androidx.compose.foundation.gestures.rememberDraggableState
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.Shape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import kotlin.math.abs
import kotlin.math.roundToInt
import kotlinx.coroutines.Job
import kotlinx.coroutines.launch

/** One button behind a [SwipeActionsRow]. [tint] is a saturated fill; its glyph and label are white. */
@Immutable
class SwipeAction(
    val label: String,
    val icon: ImageVector,
    val tint: Color,
    val onClick: () -> Unit,
)

/**
 * A row that slides aside to show buttons, like the iOS `.swipeActions`. A swipe only
 * reveals; the button is always its own tap. A swipe is invisible and TalkBack cannot make
 * one, so the same actions must also be in a menu.
 *
 * [content] paints its own opaque background: the buttons sit right behind it. For a row that
 * is its own card, pass its [shape] and a [gap] to stand the buttons off from it.
 */
@Composable
fun SwipeActionsRow(
    modifier: Modifier = Modifier,
    leading: List<SwipeAction> = emptyList(),
    trailing: List<SwipeAction> = emptyList(),
    enabled: Boolean = true,
    shape: Shape = RectangleShape,
    gap: Dp = 0.dp,
    content: @Composable () -> Unit,
) {
    val density = LocalDensity.current
    val scope = rememberCoroutineScope()
    var offset by remember { mutableFloatStateOf(0f) }
    var settling by remember { mutableStateOf<Job?>(null) }
    val side by remember { derivedStateOf { if (offset > 0f) 1 else if (offset < 0f) -1 else 0 } }

    fun width(actions: List<SwipeAction>) =
        if (actions.isEmpty()) 0f else with(density) { (ACTION_WIDTH * actions.size + gap).toPx() }
    val leadingWidth = width(leading)
    val trailingWidth = width(trailing)
    val flick = with(density) { FLICK.toPx() }

    fun settleTo(target: Float, velocity: Float = 0f) {
        settling?.cancel()
        // Kept between the two rests: a hard flick would spring past one and bare the other side.
        val range = if (offset < 0f || target < 0f) -trailingWidth..0f else 0f..leadingWidth
        settling = scope.launch { animate(offset, target, velocity) { value, _ -> offset = value.coerceIn(range) } }
    }
    LaunchedEffect(enabled) { if (!enabled) settleTo(0f) }

    Box(
        modifier
            .fillMaxWidth()
            .draggable(
                state = rememberDraggableState { delta ->
                    settling?.cancel()
                    offset = swipeClamp(offset + delta, leadingWidth, trailingWidth)
                },
                orientation = Orientation.Horizontal,
                enabled = enabled && (leading.isNotEmpty() || trailing.isNotEmpty()),
                reverseDirection = LocalLayoutDirection.current == LayoutDirection.Rtl,
                onDragStopped = { velocity ->
                    settleTo(swipeSettle(offset, velocity, leadingWidth, trailingWidth, flick), velocity)
                },
            ),
    ) {
        if (side != 0) {
            Box(
                Modifier.matchParentSize(),
                contentAlignment = if (side > 0) Alignment.CenterStart else Alignment.CenterEnd,
            ) {
                Row(Modifier.fillMaxHeight().clip(shape)) {
                    (if (side > 0) leading else trailing).forEach { action ->
                        SwipeButton(action) {
                            settleTo(0f)
                            action.onClick()
                        }
                    }
                }
            }
        }
        Box(Modifier.offset { IntOffset(offset.roundToInt(), 0) }) {
            content()
            // While open, a tap on the row puts it back instead of opening what it shows.
            if (side != 0) {
                Box(Modifier.matchParentSize().pointerInput(Unit) { detectTapGestures { settleTo(0f) } })
            }
        }
    }
}

@Composable
private fun SwipeButton(action: SwipeAction, onClick: () -> Unit) {
    Column(
        Modifier
            .width(ACTION_WIDTH)
            .fillMaxHeight()
            .background(action.tint)
            .clickable(role = Role.Button, onClick = onClick),
        verticalArrangement = Arrangement.spacedBy(3.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(action.icon, contentDescription = null, tint = Color.White, modifier = Modifier.size(20.dp))
        Text(
            action.label,
            style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
            color = Color.White,
            textAlign = TextAlign.Center,
            maxLines = 2,
        )
    }
}

private val ACTION_WIDTH = 76.dp

/** Speed, per second, past which a swipe counts as a flick. */
private val FLICK = 300.dp

internal fun swipeClamp(offset: Float, leading: Float, trailing: Float): Float = offset.coerceIn(-trailing, leading)

/** Where a released row rests: open on the side it was pulled from, or closed. */
internal fun swipeSettle(offset: Float, velocity: Float, leading: Float, trailing: Float, flick: Float): Float {
    if (offset == 0f) return 0f
    val open = if (offset > 0) leading else -trailing
    val outward = if (offset > 0) velocity else -velocity
    return when {
        outward > flick -> open
        outward < -flick -> 0f
        else -> if (abs(offset) > abs(open) / 2) open else 0f
    }
}
