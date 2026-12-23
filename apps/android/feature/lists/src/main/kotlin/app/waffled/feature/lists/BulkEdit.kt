package app.waffled.feature.lists

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Flag
import androidx.compose.material.icons.filled.FolderOpen
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import app.waffled.core.model.Person

/**
 * The edits staged by the multi-select bar. Nothing is sent until Done, and only what was
 * touched: `Absent` leaves a field alone, `Set(null)` clears it on every picked row.
 */
data class BulkEdit(
    val section: Field<String> = Field.Absent,
    val assignee: Field<String> = Field.Absent,
    val priority: Int? = null,
) {
    val hasChange: Boolean
        get() = section is Field.Set || assignee is Field.Set || priority != null

    val sectionLabel: String
        get() = when (section) {
            is Field.Set -> section.value ?: "No section"
            Field.Absent -> "Section"
        }

    fun assigneeLabel(members: List<Person>): String = when (assignee) {
        is Field.Set -> assignee.value
            ?.let { id -> members.firstOrNull { it.id == id }?.name ?: "Assigned" }
            ?: "Unassign"
        Field.Absent -> "Assign"
    }

    val priorityLabel: String
        get() = priority?.let { ListItemPriority.meta(it).label } ?: "Priority"
}

/** "N selected", Cancel, Done, and the three staged-field menus. */
@Composable
internal fun BulkEditBar(
    count: Int,
    edit: BulkEdit,
    sections: List<String>,
    members: List<Person>,
    onEdit: (BulkEdit) -> Unit,
    onNewSection: () -> Unit,
    onCancel: () -> Unit,
    onDone: () -> Unit,
) {
    val enabled = count > 0
    Column(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.canvas)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("$count selected", style = WF.type.label, color = WF.colors.ink, modifier = Modifier.weight(1f))
            Text(
                "Cancel",
                style = WF.type.label,
                color = WF.colors.ink2,
                modifier = Modifier.clickable(onClick = onCancel).padding(horizontal = 12.dp, vertical = 6.dp),
            )
            Text(
                "Done",
                style = WF.type.label.copy(fontWeight = FontWeight.Bold),
                color = if (enabled) WF.colors.primary else WF.colors.ink3,
                modifier = Modifier
                    .clickable(enabled = enabled, onClick = onDone)
                    .padding(start = 12.dp, top = 6.dp, bottom = 6.dp),
            )
        }
        Row(
            Modifier.fillMaxWidth().alpha(if (enabled) 1f else 0.5f),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            BulkMenuChip(Icons.Filled.FolderOpen, edit.sectionLabel, edit.section is Field.Set, enabled, Modifier.weight(1f)) { close ->
                for (s in sections) {
                    BulkMenuItem(s) { close(); onEdit(edit.copy(section = Field.Set(s))) }
                }
                BulkMenuItem("No section") { close(); onEdit(edit.copy(section = Field.Set(null))) }
                HorizontalDivider(color = WF.colors.hair)
                BulkMenuItem("New section…", Icons.Filled.Add) { close(); onNewSection() }
            }
            BulkMenuChip(Icons.Filled.Person, edit.assigneeLabel(members), edit.assignee is Field.Set, enabled, Modifier.weight(1f)) { close ->
                for (person in members) {
                    BulkMenuItem("${person.displayEmoji} ${person.name}") {
                        close()
                        onEdit(edit.copy(assignee = Field.Set(person.id)))
                    }
                }
                BulkMenuItem("Unassign") { close(); onEdit(edit.copy(assignee = Field.Set(null))) }
            }
            BulkMenuChip(Icons.Filled.Flag, edit.priorityLabel, edit.priority != null, enabled, Modifier.weight(1f)) { close ->
                for (option in ListItemPriority.all.asReversed()) {
                    BulkMenuItem("${option.icon} ${option.label}".trim()) { close(); onEdit(edit.copy(priority = option.value)) }
                }
            }
        }
    }
}

@Composable
private fun BulkMenuChip(
    icon: ImageVector,
    label: String,
    active: Boolean,
    enabled: Boolean,
    modifier: Modifier,
    menu: @Composable (close: () -> Unit) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(WF.radius.pill)
    val tint = if (active) WF.colors.primary else WF.colors.ink
    Box(modifier) {
        Row(
            Modifier
                .fillMaxWidth()
                .clip(shape)
                .background(if (active) WF.colors.primary.copy(alpha = 0.16f) else WF.colors.panel)
                .clickable(enabled = enabled) { open = true }
                .padding(horizontal = 10.dp, vertical = 9.dp),
            horizontalArrangement = Arrangement.spacedBy(5.dp, Alignment.CenterHorizontally),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(15.dp))
            Text(
                label,
                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                color = tint,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        DropdownMenu(expanded = open, onDismissRequest = { open = false }, containerColor = WF.colors.card) {
            menu { open = false }
        }
    }
}

@Composable
private fun BulkMenuItem(label: String, icon: ImageVector? = null, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(label, style = WF.type.body, color = WF.colors.ink) },
        leadingIcon = icon?.let { { Icon(it, contentDescription = null, tint = WF.colors.primary, modifier = Modifier.size(18.dp)) } },
        onClick = onClick,
    )
}
