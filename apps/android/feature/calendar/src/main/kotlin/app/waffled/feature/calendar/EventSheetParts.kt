package app.waffled.feature.calendar

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import app.waffled.core.design.wfField

/** The bar on top of the event sheets: a way out, the title, and at most one action. */
@Composable
internal fun EventSheetBar(
    title: String,
    leading: String,
    onLeading: () -> Unit,
    trailing: String? = null,
    onTrailing: () -> Unit = {},
    trailingEnabled: Boolean = true,
) {
    Box(Modifier.fillMaxWidth().padding(horizontal = 8.dp)) {
        BarAction(leading, Modifier.align(Alignment.CenterStart), onClick = onLeading)
        Text(
            text = title,
            modifier = Modifier.align(Alignment.Center),
            style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.SemiBold),
            color = WF.colors.ink,
        )
        if (trailing != null) BarAction(trailing, Modifier.align(Alignment.CenterEnd), trailingEnabled, onTrailing)
    }
}

@Composable
private fun BarAction(label: String, modifier: Modifier, enabled: Boolean = true, onClick: () -> Unit) {
    TextButton(onClick = onClick, modifier = modifier, enabled = enabled) {
        Text(label, style = TextStyle(fontSize = 17.sp), color = if (enabled) WF.colors.primary else WF.colors.ink3)
    }
}

/** One boxed section of the editor, with its small label. */
@Composable
internal fun EditorGroup(label: String?, content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.fillMaxWidth().wfField().padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (label != null) {
            Text(label, style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink2)
        }
        content()
    }
}

/**
 * A boxed dropdown field: the current value and a chevron. Sized to its text when [compact].
 * Neither shared menu label fits here — both are pills or bare text, not a form field.
 */
@Composable
internal fun <T> MenuField(
    value: String,
    options: List<Pair<String, T>>,
    onPick: (T) -> Unit,
    enabled: Boolean = true,
    isPlaceholder: Boolean = false,
    compact: Boolean = false,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        Row(
            modifier = (if (compact) Modifier else Modifier.fillMaxWidth())
                .wfField(radius = WF.radius.sm)
                .clickable(enabled = enabled) { open = true }
                .padding(horizontal = 13.dp, vertical = if (compact) 9.dp else 11.dp),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = value,
                modifier = if (compact) Modifier else Modifier.weight(1f),
                style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
                color = if (isPlaceholder) WF.colors.ink3 else WF.colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Icon(Icons.Filled.KeyboardArrowDown, contentDescription = null, tint = WF.colors.ink3, modifier = Modifier.size(16.dp))
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = WF.colors.card) {
            for ((label, option) in options) {
                DropdownMenuItem(
                    text = { Text(label, color = WF.colors.ink) },
                    onClick = {
                        open = false
                        onPick(option)
                    },
                )
            }
        }
    }
}

/** Which occurrences a save or a delete applies to. */
@Composable
internal fun ScopeDialog(
    deleting: Boolean,
    onDismiss: () -> Unit,
    onPick: (EditScope) -> Unit,
    allowSingle: Boolean = true,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = WF.colors.card,
        title = {
            Text(
                if (deleting) "Delete repeating event" else "Save repeating event",
                style = TextStyle(fontSize = 18.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink,
            )
        },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text = when {
                        deleting -> "This is part of a repeating series."
                        allowSingle -> "Apply your changes to which occurrences?"
                        else -> "Changes to all-day, countdown, people, goal, or repeat settings must apply to this and future events, or all events."
                    },
                    style = TextStyle(fontSize = 14.sp),
                    color = WF.colors.ink2,
                )
                for (scope in EditScope.choices(deleting, allowSingle)) {
                    Text(
                        text = scope.label(deleting),
                        modifier = Modifier.fillMaxWidth().clickable { onPick(scope) }.padding(vertical = 12.dp),
                        style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
                        color = if (deleting && scope == EditScope.Following) WF.colors.danger else WF.colors.primary,
                    )
                }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel", color = WF.colors.ink2) } },
    )
}

/** An inline failure on a sheet that stays open so the person can retry. */
@Composable
internal fun SheetError(message: String) {
    Text(
        text = message,
        modifier = Modifier.fillMaxWidth().wfField(fill = WF.colors.primary.copy(alpha = 0.1f)).padding(12.dp),
        style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
        color = WF.colors.primaryD,
    )
}
