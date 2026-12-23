package app.waffled.feature.chores

import android.content.ClipData
import android.content.ClipDescription
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.draganddrop.dragAndDropTarget
import androidx.compose.foundation.gestures.ScrollableState
import androidx.compose.foundation.gestures.detectTapGestures
import androidx.compose.foundation.gestures.scrollBy
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListLayoutInfo
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyGridState
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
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
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draganddrop.DragAndDropEvent
import androidx.compose.ui.draganddrop.DragAndDropSourceModifierNode
import androidx.compose.ui.draganddrop.DragAndDropStartTransferScope
import androidx.compose.ui.draganddrop.DragAndDropTarget
import androidx.compose.ui.draganddrop.DragAndDropTransferData
import androidx.compose.ui.draganddrop.mimeTypes
import androidx.compose.ui.draganddrop.toAndroidDragEvent
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.CornerRadius
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.hapticfeedback.HapticFeedbackType
import androidx.compose.ui.input.pointer.SuspendingPointerInputModifierNode
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.layout.positionInRoot
import androidx.compose.ui.node.CompositionLocalConsumerModifierNode
import androidx.compose.ui.node.DelegatingNode
import androidx.compose.ui.node.ModifierNodeElement
import androidx.compose.ui.node.currentValueOf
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
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Constraints
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.unit.toSize
import app.waffled.core.design.WF

/** Three columns on a portrait tablet, four in landscape. */
private val COLUMN_MIN_WIDTH = 215.dp

/** Tall enough for a day's chores; a longer list scrolls inside instead of pushing the next row down. */
private val COLUMN_HEIGHT = 460.dp

/** How close to the board's edge a held chore starts scrolling it, and how fast per frame. */
private val EDGE_ZONE = 72.dp
private val EDGE_STEP = 14.dp

/** The tablet board: a grid of person columns with chores that drag between them. */
@Composable
internal fun ChoreBoard(
    columns: List<ChoreColumn>,
    canDropOn: (columnId: String) -> Boolean,
    onDrop: (choreId: String, columnId: String?) -> Unit,
    modifier: Modifier = Modifier,
    column: @Composable (ChoreColumn, isDropTarget: Boolean) -> Unit,
) {
    val grid = rememberLazyGridState()
    val drag = rememberChoreDragState(grid, { grid.slots() }, onDrop)

    LazyVerticalGrid(
        columns = GridCells.Adaptive(COLUMN_MIN_WIDTH),
        state = grid,
        modifier = modifier
            .fillMaxSize()
            .choreDropTarget(drag),
        contentPadding = PaddingValues(bottom = 20.dp + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        items(columns, key = { it.id }) { column(it, it.id == drag.hovered && canDropOn(it.id)) }
    }
}

/**
 * A chore drag over a scrolling set of person cards, on the tablet's grid or the phone's list.
 *
 * One drop target covers the whole scroller and works out the card from the finger's position.
 * With a target per card, scrolling under a still finger would leave the drop with the card
 * that used to be there.
 */
@Stable
internal class ChoreDragState(
    private val slots: () -> List<ChoreBoardSlot>,
    private val onDrop: (choreId: String, columnId: String?) -> Unit,
) : DragAndDropTarget {
    var area by mutableStateOf(Rect.Zero)
    var finger by mutableStateOf<Offset?>(null)
        private set

    /** The card under the finger. */
    val hovered: String? by derivedStateOf { finger?.let(::columnAt) }

    private fun columnAt(at: Offset): String? = ChoreDrop.columnAt(at.x, at.y, slots())

    private fun track(event: DragAndDropEvent) {
        finger = event.toAndroidDragEvent().let { Offset(it.x, it.y) } - area.topLeft
    }

    override fun onEntered(event: DragAndDropEvent) = track(event)
    override fun onMoved(event: DragAndDropEvent) = track(event)
    override fun onExited(event: DragAndDropEvent) { finger = null }
    override fun onEnded(event: DragAndDropEvent) { finger = null }

    override fun onDrop(event: DragAndDropEvent): Boolean {
        val drag = event.toAndroidDragEvent().localState as? ChoreDrag ?: return false
        track(event)
        val at = finger ?: return false
        finger = null
        onDrop(drag.choreId, columnAt(at))
        return true
    }
}

/**
 * Also scrolls [scroller] while a held chore sits near its top or bottom edge.
 * [bottomInset] is what floats over the bottom, so the edge starts above it.
 */
@Composable
internal fun rememberChoreDragState(
    scroller: ScrollableState,
    slots: () -> List<ChoreBoardSlot>,
    onDrop: (choreId: String, columnId: String?) -> Unit,
    bottomInset: Dp = 0.dp,
): ChoreDragState {
    val drop by rememberUpdatedState(onDrop)
    val drag = remember(scroller) { ChoreDragState(slots) { choreId, columnId -> drop(choreId, columnId) } }
    val density = LocalDensity.current
    val dragging by remember(drag) { derivedStateOf { drag.finger != null } }
    LaunchedEffect(drag, dragging, bottomInset) {
        val zone = with(density) { EDGE_ZONE.toPx() }
        val step = with(density) { EDGE_STEP.toPx() }
        val inset = with(density) { bottomInset.toPx() }
        while (true) {
            val y = drag.finger?.y ?: break
            val speed = ChoreDrop.edgeScroll(y, drag.area.height - inset, zone)
            if (speed != 0f) scroller.scrollBy(speed * step)
            withFrameNanos { }
        }
    }
    return drag
}

internal fun Modifier.choreDropTarget(drag: ChoreDragState): Modifier = this
    .onGloballyPositioned { drag.area = Rect(it.positionInRoot(), it.size.toSize()) }
    .dragAndDropTarget(
        shouldStartDragAndDrop = { ChoreDrag.MIME_TYPE in it.mimeTypes() },
        target = drag,
    )

/** The phone list's cards. Item offsets there start below the content padding. */
internal fun LazyListLayoutInfo.slots(): List<ChoreBoardSlot> = visibleItemsInfo.map {
    ChoreBoardSlot(
        columnId = it.key.toString(),
        left = 0,
        top = it.offset + beforeContentPadding,
        width = viewportSize.width,
        height = it.size,
    )
}

private fun LazyGridState.slots(): List<ChoreBoardSlot> = layoutInfo.visibleItemsInfo.map {
    ChoreBoardSlot(it.key.toString(), it.offset.x, it.offset.y, it.size.width, it.size.height)
}

/** One person's column: a fixed-height card whose chores scroll inside it. */
@Composable
internal fun ChoreBoardColumn(
    column: ChoreColumn,
    isDropTarget: Boolean,
    canAdd: Boolean,
    onAdd: () -> Unit,
    row: @Composable (ChoreRow) -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.md)
    Column(
        Modifier
            .fillMaxWidth()
            .height(COLUMN_HEIGHT)
            .background(WF.colors.card, shape)
            .border(
                width = if (isDropTarget) 2.dp else 1.dp,
                color = when {
                    isDropTarget -> WF.colors.primary
                    column.isGrabs -> WF.colors.gold.copy(alpha = 0.4f)
                    else -> WF.colors.hair
                },
                shape = shape,
            )
            .clip(shape)
            .padding(14.dp),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(bottom = 10.dp),
            horizontalArrangement = Arrangement.spacedBy(9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ColumnAvatar(column, size = 32.dp)
            Text(
                text = column.name,
                modifier = Modifier.weight(1f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink,
            )
            ColumnTally(column)
        }
        HairlineDivider()
        LazyColumn(Modifier.fillMaxSize(), contentPadding = PaddingValues(top = 4.dp)) {
            if (column.isGrabs && column.items.isNotEmpty()) {
                item(key = "hint") {
                    ColumnNote(
                        "Tap to claim it, or drag it into someone’s column.",
                        Modifier.padding(top = 8.dp, bottom = 2.dp),
                    )
                }
            }
            itemsIndexed(column.items, key = { _, it -> it.id }) { index, item ->
                Column {
                    if (index > 0) HairlineDivider()
                    row(item)
                }
            }
            if (column.items.isEmpty()) {
                item(key = "empty") {
                    ColumnNote(
                        if (column.isGrabs) "Nothing up for grabs." else "Nothing for ${column.name}.",
                        Modifier.padding(vertical = 10.dp),
                    )
                }
            }
            if (canAdd) item(key = "add") { AddChoreRow(onAdd, topPadding = 10.dp) }
        }
    }
}

@Composable
private fun ColumnNote(text: String, modifier: Modifier) {
    Text(text, modifier = modifier, style = WF.type.caption, color = WF.colors.ink3)
}

/** Reject and Approve inside a column, where the pair is as wide as the card. */
@Composable
internal fun ColumnDecision(onReject: () -> Unit, onApprove: () -> Unit, modifier: Modifier = Modifier) {
    val pill = RoundedCornerShape(WF.radius.pill)
    val style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center)
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        Text(
            "Reject",
            Modifier.weight(1f).border(1.5.dp, WF.colors.hair, pill).clip(pill)
                .clickable(onClick = onReject).padding(vertical = 10.dp),
            style = style,
            color = WF.colors.ink2,
        )
        Text(
            "Approve",
            Modifier.weight(1f).clip(pill).background(WF.colors.success)
                .clickable(onClick = onApprove).padding(vertical = 10.dp),
            style = style,
            // White on the saturated green, never onInk.
            color = WF.colors.onMedia,
        )
    }
}

/**
 * Makes a whole row the drag handle: tap opens it, a long press picks it up as a small pill.
 *
 * One detector does both, because `dragAndDropSource` and `clickable` on the same row
 * compete for the press. TalkBack can't drag, so [onMove] is an action on the row.
 */
@Composable
internal fun Modifier.choreDragHandle(row: ChoreRow, onOpen: () -> Unit, onMove: () -> Unit): Modifier {
    val measurer = rememberTextMeasurer()
    val style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = WF.colors.ink)
    val pill = ChorePill(measurer, "${row.emoji ?: "🧹"} ${row.title}", style, WF.colors.card, WF.colors.gold.copy(alpha = 0.5f))
    return this
        .semantics(mergeDescendants = true) {
            onClick { onOpen(); true }
            customActions = listOf(CustomAccessibilityAction("Move to someone else") { onMove(); true })
        }
        .then(ChoreDragElement(row.id, row.title, pill, onOpen))
}

/** What follows the finger during a drag. */
private data class ChorePill(
    val measurer: TextMeasurer,
    val label: String,
    val style: TextStyle,
    val fill: Color,
    val rim: Color,
)

private data class ChoreDragElement(
    val choreId: String,
    val title: String,
    val pill: ChorePill,
    val onTap: () -> Unit,
) : ModifierNodeElement<ChoreDragNode>() {
    override fun create() = ChoreDragNode(this)
    override fun update(node: ChoreDragNode) { node.element = this }
}

private class ChoreDragNode(var element: ChoreDragElement) : DelegatingNode(), CompositionLocalConsumerModifierNode {

    private val source = delegate(DragAndDropSourceModifierNode { startPill() })

    init {
        delegate(
            SuspendingPointerInputModifierNode {
                detectTapGestures(
                    onTap = { element.onTap() },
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
            clipData = ClipData(
                ClipDescription(element.title, arrayOf(ChoreDrag.MIME_TYPE)),
                ClipData.Item(element.choreId),
            ),
            localState = ChoreDrag(element.choreId),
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
