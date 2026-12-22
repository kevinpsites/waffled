package app.waffled.core.design

import androidx.compose.foundation.gestures.detectDragGestures
import androidx.compose.foundation.gestures.detectDragGesturesAfterLongPress
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.lazy.LazyListState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.PointerInputChange
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.zIndex
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch

/**
 * Drag to reorder a `LazyColumn`. Hand-rolled: Foundation has no reorderable list.
 *
 * [onMove] fires as the row passes a neighbour, so the caller reorders its own list as the
 * finger moves; [onDrop] is the one moment to save. Rows are matched by their lazy-list key.
 * Always keep a non-drag way to move a row too, for TalkBack.
 */
@Stable
class ReorderState internal constructor(
    private val list: LazyListState,
    private val scope: CoroutineScope,
    private val canPass: (Any) -> Boolean,
    private val onMove: (from: Any, to: Any) -> Unit,
    private val onDrop: () -> Unit,
) {
    var draggingKey by mutableStateOf<Any?>(null)
        private set

    /** The dragged row's top in the viewport: fixed while the list scrolls under the finger. */
    private var top by mutableFloatStateOf(0f)
    private var scroll: Job? = null

    /** False from a move until the list has laid it out: until then the row positions are old. */
    private var laidOut = true

    internal fun offset(key: Any): Float =
        if (key != draggingKey) 0f else item(key)?.let { top - it.offset } ?: 0f

    internal fun start(key: Any) {
        top = item(key)?.offset?.toFloat() ?: return
        draggingKey = key
        scroll = scope.launch {
            while (isActive) {
                edgeSpeed().takeIf { it != 0f }?.let { list.scrollBy(it); settle() }
                delay(FRAME_MS)
            }
        }
    }

    internal fun drag(change: PointerInputChange, amount: Offset) {
        change.consume()
        top += amount.y
        settle()
    }

    internal fun end() {
        scroll?.cancel()
        if (draggingKey == null) return
        draggingKey = null
        onDrop()
    }

    private fun item(key: Any) = list.layoutInfo.visibleItemsInfo.firstOrNull { it.key == key }

    private fun settle() {
        val key = draggingKey ?: return
        if (!laidOut) return
        val current = item(key) ?: return
        val others = list.layoutInfo.visibleItemsInfo
            .filter { it.key != key && canPass(it.key) }
            .map { RowBounds(it.key, it.offset, it.size) }
        reorderTarget(top, RowBounds(key, current.offset, current.size), others)?.let {
            // The list keeps its first visible row in view by key; without this it would
            // scroll along when that row is the one being dragged or passed.
            list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
            onMove(key, it)
            laidOut = false
            scope.launch {
                repeat(2) { withFrameNanos { } }
                laidOut = true
                settle()
            }
        }
    }

    private fun edgeSpeed(): Float {
        val size = item(draggingKey ?: return 0f)?.size ?: return 0f
        val info = list.layoutInfo
        val above = info.viewportStartOffset - top
        val below = top + size - info.viewportEndOffset
        return when {
            above > 0 -> -(above / EDGE_EASE).coerceIn(2f, 24f)
            below > 0 -> (below / EDGE_EASE).coerceIn(2f, 24f)
            else -> 0f
        }
    }

    private companion object {
        const val FRAME_MS = 16L
        const val EDGE_EASE = 6f
    }
}

internal data class RowBounds(val key: Any, val offset: Int, val size: Int) {
    val centre: Float get() = offset + size / 2f
}

/**
 * The row the dragged one has passed: the furthest whose centre its leading edge crossed.
 * Centres, not edges, so rows of different heights don't swap back and forth.
 */
internal fun reorderTarget(top: Float, dragged: RowBounds, others: List<RowBounds>): Any? = when {
    top > dragged.offset -> others
        .filter { it.offset > dragged.offset && top + dragged.size > it.centre }
        .maxByOrNull { it.offset }?.key
    top < dragged.offset -> others
        .filter { it.offset < dragged.offset && top < it.centre }
        .minByOrNull { it.offset }?.key
    else -> null
}

@Composable
fun rememberReorderState(
    list: LazyListState,
    canPass: (Any) -> Boolean = { true },
    onDrop: () -> Unit = {},
    onMove: (from: Any, to: Any) -> Unit,
): ReorderState {
    val scope = rememberCoroutineScope()
    val pass by rememberUpdatedState(canPass)
    val move by rememberUpdatedState(onMove)
    val drop by rememberUpdatedState(onDrop)
    return remember(list) { ReorderState(list, scope, { pass(it) }, { a, b -> move(a, b) }, { drop() }) }
}

/** On the row: it follows the finger and floats over its neighbours. */
fun Modifier.reorderItem(state: ReorderState, key: Any): Modifier {
    val dragging = state.draggingKey == key
    return zIndex(if (dragging) 1f else 0f).graphicsLayer {
        translationY = state.offset(key)
        if (dragging) { scaleX = 1.02f; scaleY = 1.02f; alpha = 0.95f }
    }
}

/**
 * On whatever starts the drag: the whole row ([longPress]), or a grip that drags at once.
 */
@Composable
fun Modifier.reorderHandle(
    state: ReorderState,
    key: Any,
    enabled: Boolean = true,
    longPress: Boolean = true,
): Modifier {
    if (!enabled) return this
    val haptics = LocalHapticFeedback.current
    return pointerInput(state, key, longPress) {
        val begin: (Offset) -> Unit = {
            haptics.performHapticFeedback(HapticFeedbackType.LongPress)
            state.start(key)
        }
        if (longPress) {
            detectDragGesturesAfterLongPress(begin, state::end, state::end, state::drag)
        } else {
            detectDragGestures(begin, state::end, state::end, state::drag)
        }
    }
}
