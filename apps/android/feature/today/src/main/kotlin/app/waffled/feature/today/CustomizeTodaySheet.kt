package app.waffled.feature.today

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DragHandle
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.semantics.CustomAccessibilityAction
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.customActions
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.SegmentedRow
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledPrimaryCTA
import app.waffled.core.design.WaffledSwitch
import kotlinx.coroutines.launch

/**
 * Reorder + show/hide the Today cards. Saves to the caller's own override ("Just me") or,
 * for admins, the shared family default ("Everyone").
 *
 * The list is deliberately the FULL order, not the rendered rows: a card hidden by the user
 * still has to be findable here to be un-hidden, and a card whose module is off still
 * belongs in the saved order for when that module comes back.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CustomizeTodaySheet(
    order: List<String>,
    hidden: Set<String>,
    canEditFamily: Boolean,
    onDismiss: () -> Unit,
    onSave: suspend (scope: String, order: List<String>, hidden: Set<String>) -> Boolean,
    onReset: suspend (scope: String) -> Boolean,
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    val scope = rememberCoroutineScope()

    var draftOrder by remember(order) { mutableStateOf(order) }
    var draftHidden by remember(hidden) { mutableStateOf(hidden) }
    var tier by remember { mutableStateOf("user") }
    var busy by remember { mutableStateOf(false) }

    fun commit(op: suspend () -> Boolean) {
        busy = true
        scope.launch {
            op()
            busy = false
            onDismiss()
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = WF.colors.canvas,
    ) {
        Column(
            modifier = Modifier.padding(horizontal = 18.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text(
                text = "Customize Today",
                style = WF.type.title,
                color = WF.colors.ink,
            )

            if (canEditFamily) {
                SegmentedRow(
                    options = listOf("Just me", "Everyone"),
                    selectedIndex = if (tier == "family") 1 else 0,
                    onSelect = { tier = if (it == 1) "family" else "user" },
                )
                Text(
                    text = if (tier == "family") {
                        "Sets the default Today layout for everyone in the household."
                    } else {
                        "Your own arrangement, just on this account."
                    },
                    style = TextStyle(fontSize = 12.5.sp),
                    color = WF.colors.ink3,
                )
            }

            SectionLabel("Drag to reorder · toggle to show or hide")

            var held by remember { mutableStateOf<String?>(null) }
            var heldOffset by remember { mutableFloatStateOf(0f) }
            var rowHeight by remember { mutableIntStateOf(0) }

            Column(
                Modifier
                    .weight(1f, fill = false)
                    .fillMaxWidth()
                    .verticalScroll(rememberScrollState()),
            ) {
                draftOrder.forEach { card ->
                    // Keyed, so a row keeps its gesture while it changes places.
                    key(card) {
                        CardToggleRow(
                            label = TodayCards.label(card),
                            isShown = card !in draftHidden,
                            isHeld = held == card,
                            offset = { if (held == card) heldOffset else 0f },
                            onToggle = { on ->
                                draftHidden = if (on) draftHidden - card else draftHidden + card
                            },
                            onHold = { holding ->
                                held = if (holding) card else null
                                heldOffset = 0f
                            },
                            onDrag = { dy ->
                                val drag = TodayCards.dragged(
                                    draftOrder, card, heldOffset + dy, rowHeight.toFloat(),
                                )
                                draftOrder = drag.order
                                heldOffset = drag.offset
                            },
                            onMove = { delta ->
                                draftOrder = TodayCards.moved(draftOrder, draftOrder.indexOf(card), delta)
                            },
                            modifier = Modifier.onSizeChanged { rowHeight = it.height },
                        )
                    }
                }
            }

            WaffledPrimaryCTA(
                label = "Save",
                onClick = { commit { onSave(tier, draftOrder, draftHidden) } },
                isBusy = busy,
            )

            Row(
                modifier = Modifier.fillMaxWidth().padding(bottom = WF.spacing.xxl),
                horizontalArrangement = Arrangement.SpaceBetween,
            ) {
                TextButton(onClick = onDismiss, enabled = !busy) {
                    Text("Cancel", color = WF.colors.ink2)
                }
                TextButton(
                    onClick = { commit { onReset(tier) } },
                    enabled = !busy,
                ) {
                    Text(
                        text = if (tier == "family") "Reset everyone to default" else "Reset to default",
                        color = WF.colors.danger,
                    )
                }
            }
        }
    }
}

/**
 * One card row: its name, a show/hide switch and a drag handle. TalkBack cannot drag, so
 * the handle also offers "Move up" and "Move down" as actions.
 */
@Composable
private fun CardToggleRow(
    label: String,
    isShown: Boolean,
    isHeld: Boolean,
    offset: () -> Float,
    onToggle: (Boolean) -> Unit,
    onHold: (Boolean) -> Unit,
    onDrag: (Float) -> Unit,
    onMove: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val hold by rememberUpdatedState(onHold)
    val drag by rememberUpdatedState(onDrag)
    val shape = RoundedCornerShape(WF.radius.sm)
    Row(
        modifier = modifier
            .zIndex(if (isHeld) 1f else 0f)
            .graphicsLayer { translationY = offset() }
            .fillMaxWidth()
            .background(if (isHeld) WF.colors.card else Color.Transparent, shape)
            .padding(start = WF.spacing.sm, top = 2.dp, bottom = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.sm),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            text = label,
            modifier = Modifier.weight(1f),
            style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
            color = WF.colors.ink,
        )
        WaffledSwitch(
            checked = isShown,
            onCheckedChange = onToggle,
        )
        Box(
            Modifier
                .size(44.dp)
                .semantics {
                    contentDescription = "Reorder $label"
                    customActions = listOf(
                        CustomAccessibilityAction("Move up") { onMove(-1); true },
                        CustomAccessibilityAction("Move down") { onMove(1); true },
                    )
                }
                .pointerInput(Unit) {
                    detectVerticalDragGestures(
                        onDragStart = { hold(true) },
                        onDragEnd = { hold(false) },
                        onDragCancel = { hold(false) },
                        onVerticalDrag = { change, dy ->
                            change.consume()
                            drag(dy)
                        },
                    )
                },
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Icons.Filled.DragHandle,
                contentDescription = null,
                tint = WF.colors.ink3,
                modifier = Modifier.size(22.dp),
            )
        }
    }
}
