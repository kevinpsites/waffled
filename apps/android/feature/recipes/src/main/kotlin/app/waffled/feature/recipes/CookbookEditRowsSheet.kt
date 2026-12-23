package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.DragHandle
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledPageBar
import app.waffled.core.design.WaffledSwitch
import app.waffled.core.design.rememberReorderState
import app.waffled.core.design.reorderHandle
import app.waffled.core.design.reorderItem
import app.waffled.core.food.CookbookRowOption
import kotlinx.coroutines.launch

/**
 * "Edit rows": drag to reorder and show or hide each home row, saved for the whole household
 * on Save. The grip drags at once, and a tap on it opens Move up / Move down.
 */
@Composable
internal fun CookbookEditRowsSheet(
    options: List<CookbookRowOption>,
    onDismiss: () -> Unit,
    onSave: suspend (CookbookRowEditor) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var draft by rememberSaveable(
        stateSaver = listSaver(save = { it.saved() }, restore = { CookbookRowEditor.restore(it) }),
    ) { mutableStateOf(CookbookRowEditor(options)) }
    var saving by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    val list = rememberLazyListState()
    val reorder = rememberReorderState(list, canPass = { it != FOOTER }) { from, to ->
        // A lazy list holds on to its first row by key, so moving that row would scroll the list.
        if (list.layoutInfo.visibleItemsInfo.firstOrNull()?.key in listOf(from, to)) {
            list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
        }
        draft = draft.moved(from as String, to as String)
    }

    CookbookPageDialog(onBack = onDismiss) {
        WaffledPageBar(
            "Edit rows",
            onBack = null,
            sideRoom = 72.dp,
            leading = { CookbookBarAction("Cancel", onClick = onDismiss) },
        ) {
            CookbookBarAction("Save", strong = true, enabled = !saving) {
                saving = true
                failed = false
                scope.launch {
                    if (attempt { onSave(draft) } == null) failed = true else onDismiss()
                    saving = false
                }
            }
        }
        if (failed) {
            Text(
                "Couldn’t save. Try again.",
                Modifier.align(Alignment.CenterHorizontally).padding(vertical = 8.dp),
                style = WF.type.label,
                color = WF.colors.danger,
            )
        }
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            LazyColumn(
                Modifier.widthIn(max = 640.dp).fillMaxSize(),
                state = list,
                contentPadding = PaddingValues(16.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(draft.rows, key = { it.key }) { row ->
                    val dragging = reorder.draggingKey == row.key
                    EditRow(
                        row,
                        // The dragged row is placed by the finger; animating it too would fight that.
                        Modifier.then(if (dragging) Modifier else Modifier.animateItem()).reorderItem(reorder, row.key),
                        grip = Modifier.reorderHandle(reorder, row.key, longPress = false),
                        onMove = { draft = draft.nudged(row.key, it) },
                        onToggle = { draft = draft.toggled(row.key) },
                    )
                }
                item(FOOTER) {
                    Text(
                        "Drag to reorder. Hidden rows stay in Browse all. Everyone in the household sees this order.",
                        Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        style = WF.type.bodySmall,
                        color = WF.colors.ink3,
                    )
                }
            }
        }
    }
}

private const val FOOTER = "footer note"

@Composable
private fun EditRow(row: CookbookRowOption, modifier: Modifier, grip: Modifier, onMove: (Int) -> Unit, onToggle: () -> Unit) {
    var menu by remember { mutableStateOf(false) }
    Row(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(WF.radius.md))
            .background(WF.colors.card)
            .padding(start = 4.dp, end = 14.dp, top = 8.dp, bottom = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box {
            Box(
                grip.size(48.dp).clip(CircleShape).clickable(role = Role.Button) { menu = true },
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Filled.DragHandle, "Move ${row.title}", tint = WF.colors.ink3)
            }
            DropdownMenu(menu, onDismissRequest = { menu = false }) {
                CookbookMenuItem("Move up") { menu = false; onMove(-1) }
                CookbookMenuItem("Move down") { menu = false; onMove(1) }
            }
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(row.title, style = WF.type.size(16.sp, FontWeight.SemiBold), color = WF.colors.ink)
            Text(CookbookRowEditor.kindLabel(row.kind), style = WF.type.caption, color = WF.colors.ink3)
        }
        WaffledSwitch(!row.hidden, { onToggle() }, Modifier.semantics { contentDescription = "Show ${row.title}" })
    }
}
