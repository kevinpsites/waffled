package app.waffled.feature.meals

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import app.waffled.core.design.RecipeGradient
import app.waffled.core.design.WaffledCard
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.RowScope
import androidx.compose.ui.graphics.Brush

/** One line of an overflow menu. [note] sits under the label: why the line is off. */
data class MenuAction(
    val label: String,
    val icon: ImageVector? = null,
    val onClick: () -> Unit,
    val destructive: Boolean = false,
    val enabled: Boolean = true,
    val note: String? = null,
)

/**
 * A row's overflow menu.
 *
 * Material3's `DropdownMenu` is the native contextual-action control and carries the
 * actions iOS puts behind a context menu. Only the colours are ours — the app installs no
 * `MaterialTheme`, so an unstyled M3 surface would render from the baseline scheme.
 */
@Composable
fun MealRowMenu(expanded: Boolean, onDismiss: () -> Unit, items: List<MenuAction>) {
    DropdownMenu(expanded = expanded, onDismissRequest = onDismiss, containerColor = WF.colors.card) {
        for (action in items) {
            val tint = when {
                !action.enabled -> WF.colors.ink3
                action.destructive -> WF.colors.danger
                else -> WF.colors.ink
            }
            DropdownMenuItem(
                text = {
                    Column {
                        Text(action.label, style = WF.type.body, color = tint)
                        action.note?.let { Text(it, style = WF.type.caption, color = WF.colors.ink3) }
                    }
                },
                leadingIcon = action.icon?.let {
                    { Icon(it, contentDescription = null, tint = if (tint == WF.colors.ink) WF.colors.primary else tint, modifier = Modifier.size(18.dp)) }
                },
                enabled = action.enabled,
                onClick = {
                    onDismiss()
                    action.onClick()
                },
            )
        }
    }
}

/**
 * Choose where a planned meal moves to.
 *
 * The drag's counterpart for TalkBack and one hand, and more informative: it says up front
 * which targets are a swap.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MoveMealSheet(
    movingTitle: String,
    movingEmoji: String?,
    targets: List<MoveTargets.Target>,
    dayLabel: (String) -> String,
    onPick: (MoveTargets.Target) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = WF.colors.canvas,
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
            Text("Move to…", style = WF.type.sectionTitle, color = WF.colors.ink)
            Spacer(Modifier.size(8.dp))
            PlanCardChip(movingEmoji, movingTitle)
            Spacer(Modifier.size(14.dp))
            LazyColumn(
                Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(bottom = 20.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(targets, key = { it.key }) { target ->
                    MoveTargetCard(RecipeGradient.emoji(target.mealType), RecipeGradient.brush(target.mealType), { onPick(target) }) {
                        Column(Modifier.weight(1f)) {
                            Text(
                                "${dayLabel(target.date)} · ${MealsFormat.slotLabel(target.mealType)}",
                                style = WF.type.label,
                                color = WF.colors.ink,
                            )
                            Text(
                                // Naming the occupant up front is the whole reason this is
                                // a list: the user knows it is a swap before committing.
                                target.occupantTitle?.let { "Swaps with $it" } ?: "Empty",
                                style = WF.type.caption,
                                color = WF.colors.ink3,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                        if (target.isSwap) {
                            Text("Swap", style = WF.type.micro, color = WF.colors.ai)
                        }
                    }
                }
            }
        }
    }
}

/** One place a meal can move to: a card with the slot's tile, then the caller's text. */
@Composable
internal fun MoveTargetCard(emoji: String, tile: Brush, onClick: () -> Unit, content: @Composable RowScope.() -> Unit) {
    WaffledCard(Modifier.clickable(onClick = onClick), padding = 12.dp, radius = WF.radius.md) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier.size(40.dp).clip(RoundedCornerShape(11.dp)).background(tile),
                contentAlignment = Alignment.Center,
            ) { Text(emoji, style = TextStyle(fontSize = 20.sp)) }
            content()
        }
    }
}
