package app.waffled.feature.meals

import android.content.ClipData
import android.content.ClipDescription
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropSourceModifierNode
import androidx.compose.ui.draganddrop.DragAndDropStartTransferScope
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.DragAndDropTransferData
import androidx.compose.ui.draganddrop.mimeTypes
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.SuspendingPointerInputModifierNode
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.input.pointer.positionChange
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.boundsInRoot
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DelegatingNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
import androidx.compose.ui.node.requireLayoutCoordinates
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalHapticFeedback
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextMeasurer
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.drawText
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.rememberTextMeasurer
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import kotlin.math.abs

// Dragging a planned meal onto another day. The shape is the chore board's (ChoreBoard.kt),
// restated because features can't depend on each other: one drop target covers the whole
// scrolling area and finds the cell from the finger, so scrolling under a still finger can't
// leave the drop with the card that was there before.

/** The slot a drag picked up. A custom type, so no text field takes the drop. */
internal data class PlanDragged(val area: PlanDragState, val date: String, val mealType: String)

private const val PLAN_MIME = "application/vnd.waffled.meal-slot"

/** How close to the edge a held meal starts scrolling, and how fast per frame at the edge. */
private val EDGE_ZONE = 72.dp
private val EDGE_STEP = 14.dp

/** The drag's arithmetic. */
internal object PlanDrop {

    fun cellAt(at: Offset, cells: List<Pair<String, Rect>>): String? =
        cells.firstOrNull { (_, bounds) -> bounds.contains(at) }?.first

    /** -1 up … 0 … 1 down for a finger at [y]; [bottomInset] is covered by the tab bar. */
    fun edgeScroll(y: Float, height: Float, zone: Float, bottomInset: Float): Float {
        val bottom = height - bottomInset
        return when {
            y < zone -> -((zone - y) / zone).coerceAtMost(1f)
            y > bottom - zone -> ((y - (bottom - zone)) / zone).coerceAtMost(1f)
            else -> 0f
        }
    }

    /** +1 for a flick left, -1 for right, null for one too small or too vertical (dp). */
    fun swipeStep(dx: Float, dy: Float): Int? =
        if (abs(dx) > 50 && abs(dx) > abs(dy) * 1.5f) (if (dx < 0) 1 else -1) else null
}

/** One drop area: which cells are on screen and which one the held meal is over. */
@Stable
internal class PlanDragState {
    private val cells = LinkedHashSet<PlanDropCellNode>()
    internal var area: LayoutCoordinates? = null
    internal var finger by mutableStateOf<Offset?>(null)

    /** The cell under the held meal, to outline. */
    var hovered by mutableStateOf<String?>(null)
        internal set

    internal fun add(cell: PlanDropCellNode) { cells += cell }
    internal fun remove(cell: PlanDropCellNode) { cells -= cell }

    internal fun locate(): String? = finger?.let { at ->
        PlanDrop.cellAt(at, cells.filter { it.isAttached }.map { it.key to it.requireLayoutCoordinates().boundsInRoot() })
    }

    internal fun clear() {
        finger = null
        hovered = null
    }
}

/** Accepts meals over everything inside, scrolling [scroll] while one is held near its edge. */
@Composable
internal fun Modifier.planDropArea(
    state: PlanDragState,
    scroll: ScrollableState,
    bottomInset: Dp = 0.dp,
    onDrop: (source: PlanDragged, cell: String) -> Unit,
): Modifier {
    val drop by rememberUpdatedState(onDrop)
    val haptics = LocalHapticFeedback.current
    val density = LocalDensity.current

    val target = remember(state) {
        object : DragAndDropTarget {
            private fun track(event: DragAndDropEvent) {
                state.finger = event.toAndroidDragEvent().let { Offset(it.x, it.y) }
                state.hovered = state.locate()
            }

            override fun onEntered(event: DragAndDropEvent) = track(event)
            override fun onMoved(event: DragAndDropEvent) = track(event)
            override fun onExited(event: DragAndDropEvent) = state.clear()
            override fun onEnded(event: DragAndDropEvent) = state.clear()

            override fun onDrop(event: DragAndDropEvent): Boolean {
                val source = (event.toAndroidDragEvent().localState as? PlanDragged)?.takeIf { it.area === state }
                track(event)
                val cell = state.hovered
                state.clear()
                if (source == null || cell == null) return false
                drop(source, cell)
                return true
            }
        }
    }

    val dragging by remember(state) { derivedStateOf { state.finger != null } }
    LaunchedEffect(state, scroll, dragging) {
        val zone = with(density) { EDGE_ZONE.toPx() }
        val step = with(density) { EDGE_STEP.toPx() }
        while (state.finger != null) {
            withFrameNanos { }
            val at = state.finger ?: break
            val bounds = state.area?.takeIf { it.isAttached }?.boundsInRoot() ?: break
            val speed = PlanDrop.edgeScroll(at.y - bounds.top, bounds.height, zone, with(density) { bottomInset.toPx() })
            if (speed != 0f) {
                scroll.scrollBy(speed * step)
                // The cells moved under a still finger.
                state.hovered = state.locate()
            }
        }
    }
    LaunchedEffect(state.hovered) {
        if (state.hovered != null) haptics.performHapticFeedback(HapticFeedbackType.SegmentTick)
    }

    return onGloballyPositioned { state.area = it }
        .dragAndDropTarget(shouldStartDragAndDrop = { PLAN_MIME in it.mimeTypes() }, target = target)
}

/** Marks a day or slot as somewhere a held meal can land. */
internal fun Modifier.planDropCell(state: PlanDragState, key: String): Modifier = then(PlanDropCellElement(state, key))

private data class PlanDropCellElement(val state: PlanDragState, val key: String) : ModifierNodeElement<PlanDropCellNode>() {
    override fun create() = PlanDropCellNode(state, key)
    override fun update(node: PlanDropCellNode) {
        if (node.state !== state) {
            node.state.remove(node)
            state.add(node)
            node.state = state
        }
        node.key = key
    }
}

internal class PlanDropCellNode(var state: PlanDragState, var key: String) : Modifier.Node() {
    override fun onAttach() = state.add(this)
    override fun onDetach() = state.remove(this)
}

/** A row action, for TalkBack, which can't drag. */
internal data class PlanRowAction(val label: String, val run: () -> Unit)

/**
 * Makes a planned meal draggable: tap runs [onTap], a long press picks it up as a small pill.
 *
 * One detector does both, because `dragAndDropSource` and `clickable` on the same view
 * compete for the press.
 */
@Composable
internal fun Modifier.planDragSource(
    state: PlanDragState,
    date: String,
    mealType: String,
    emoji: String,
    title: String,
    tapLabel: String?,
    onTap: (() -> Unit)?,
    actions: List<PlanRowAction> = emptyList(),
): Modifier {
    val measurer = rememberTextMeasurer()
    val pill = PlanPill(
        measurer, "$emoji $title",
        TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = WF.colors.ink),
        WF.colors.card, WF.colors.hair,
    )
    return this
        .semantics(mergeDescendants = true) {
            if (onTap != null) onClick(tapLabel) { onTap(); true }
            if (actions.isNotEmpty()) {
                customActions = actions.map { CustomAccessibilityAction(it.label) { it.run(); true } }
            }
        }
        .then(PlanDragElement(PlanDragged(state, date, mealType), title, pill, onTap))
}

/** What follows the finger. */
private data class PlanPill(
    val measurer: TextMeasurer,
    val label: String,
    val style: TextStyle,
    val fill: Color,
    val rim: Color,
)

private data class PlanDragElement(
    val dragged: PlanDragged,
    val title: String,
    val pill: PlanPill,
    val onTap: (() -> Unit)?,
) : ModifierNodeElement<PlanDragNode>() {
    override fun create() = PlanDragNode(this)
    override fun update(node: PlanDragNode) { node.element = this }
}

private class PlanDragNode(var element: PlanDragElement) : DelegatingNode(), CompositionLocalConsumerModifierNode {

    private val source = delegate(DragAndDropSourceModifierNode { startPill() })

    init {
        delegate(
            SuspendingPointerInputModifierNode {
                detectTapGestures(
                    onTap = { element.onTap?.invoke() },
                    onLongPress = { at ->
                        currentValueOf(LocalHapticFeedback).performHapticFeedback(HapticFeedbackType.LongPress)
                        source.requestDragAndDropTransfer(at)
                    },
                )
            },
        )
    }

    private fun DragAndDropStartTransferScope.startPill() {
        val density = currentValueOf(LocalDensity)
        val pill = element.pill
        val padX = with(density) { 12.dp.toPx() }
        val padY = with(density) { 8.dp.toPx() }
        val text = pill.measurer.measure(
            text = pill.label,
            style = pill.style,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            constraints = Constraints(maxWidth = with(density) { 260.dp.roundToPx() }),
            density = density,
        )
        val size = Size(text.size.width + padX * 2, text.size.height + padY * 2)
        val data = DragAndDropTransferData(
            clipData = ClipData(ClipDescription(element.title, arrayOf(PLAN_MIME)), ClipData.Item(element.title)),
            localState = element.dragged,
        )
        startDragAndDropTransfer(data, size) {
            val radius = CornerRadius(size.height / 2)
            val line = 1.dp.toPx()
            drawRoundRect(pill.fill, cornerRadius = radius)
            drawRoundRect(
                pill.rim,
                topLeft = Offset(line / 2, line / 2),
                size = Size(size.width - line, size.height - line),
                cornerRadius = radius,
                style = Stroke(line),
            )
            drawText(text, topLeft = Offset(padX, padY))
        }
    }
}

/**
 * A sideways flick that steps the week. Once clearly horizontal it consumes the moves, so the
 * card it started on isn't tapped too; vertical drags are left to the list.
 */
@Composable
internal fun Modifier.weekSwipe(onStep: (Int) -> Unit): Modifier {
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
            if (horizontal) PlanDrop.swipeStep(total.x / density, total.y / density)?.let(step)
        }
    }
}
