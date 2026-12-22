package app.waffled.feature.recipes

import kotlinx.coroutines.launch
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.material3.SwipeToDismissBoxValue
import androidx.compose.material3.SwipeToDismissBoxState
import androidx.compose.material3.SwipeToDismissBox
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.MenuBook
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DragHandle
import androidx.compose.material.icons.filled.ExpandMore
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.PersonAdd
import androidx.compose.material.icons.filled.Restaurant
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.AvatarFromHex
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.ServingsStepper
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledPillSwitch
import app.waffled.core.design.WaffledSwitch
import app.waffled.core.model.Person
import app.waffled.core.network.MediaUrl

/** What one slot row can do, each named by the slot it acts on. */
@Immutable
internal class SlotActions(
    val onRole: (TemplateSlot, SlotRole) -> Unit,
    val onShuffle: (TemplateSlot, Boolean) -> Unit,
    val onAssignCook: (TemplateSlot, personId: String?) -> Unit,
    val onOpen: ((TemplateSlot) -> Unit)?,
    val onChange: ((TemplateSlot) -> Unit)?,
    val onRemove: (TemplateSlot) -> Unit,
    val onPool: (TemplateSlot, PoolSlotPatch) -> Unit,
    val onEditPool: (TemplateSlot) -> Unit,
)

/**
 * Swipe a row to the left to remove it; TalkBack has the row's own button or menu. The row
 * comes back at once, since the removal may still be refused.
 */
@Composable
internal fun SwipeToRemove(onRemove: () -> Unit, modifier: Modifier = Modifier, enabled: Boolean = true, content: @Composable () -> Unit) {
    // Not saveable: a removed row that is added again would come back swiped away.
    val swipe = remember { SwipeToDismissBoxState(SwipeToDismissBoxValue.Settled) { it * 0.4f } }
    val scope = rememberCoroutineScope()
    SwipeToDismissBox(
        state = swipe,
        modifier = modifier,
        enableDismissFromStartToEnd = false,
        gesturesEnabled = enabled,
        onDismiss = {
            onRemove()
            scope.launch { swipe.reset() }
        },
        backgroundContent = {
            if (swipe.dismissDirection == SwipeToDismissBoxValue.EndToStart) {
                Row(
                    Modifier.fillMaxSize().background(WF.colors.danger).padding(end = 20.dp),
                    horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.End),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Delete, null, Modifier.size(20.dp), tint = WF.colors.onMedia)
                    Text("Remove", style = WF.type.label, color = WF.colors.onMedia)
                }
            }
        },
    ) { content() }
}

/**
 * One slot: its grip, its role (a menu) and the Fixed / Shuffle switch, then either the
 * recipe or the pool's controls.
 */
@Composable
internal fun SlotRow(
    slot: TemplateSlot,
    dish: MealDishDTO?,
    members: List<Person>,
    baseUrl: String,
    collectionName: String?,
    actions: SlotActions,
    grip: Modifier,
    canMoveUp: Boolean,
    canMoveDown: Boolean,
    onNudge: (Int) -> Unit,
) = Column(
    Modifier
        .fillMaxWidth()
        .background(WF.colors.card)
        .padding(start = 4.dp, end = 12.dp, top = 6.dp, bottom = 12.dp),
    verticalArrangement = Arrangement.spacedBy(4.dp),
) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Grip(slot, grip, canMoveUp, canMoveDown, onNudge)
        RoleMenu(slot.role) { actions.onRole(slot, it) }
        Spacer(Modifier.weight(1f))
        WaffledPillSwitch(listOf(false to "Fixed", true to "Shuffle"), slot.isPool) {
            if (it != slot.isPool) actions.onShuffle(slot, it)
        }
        SlotMenu(slot, actions)
    }
    Box(Modifier.padding(start = 8.dp)) {
        if (slot.isPool) PoolBody(slot, collectionName, actions) else FixedBody(slot, dish, members, baseUrl, actions)
    }
}

@Composable
private fun Grip(slot: TemplateSlot, drag: Modifier, canMoveUp: Boolean, canMoveDown: Boolean, onNudge: (Int) -> Unit) = Box {
    var open by remember { mutableStateOf(false) }
    val name = slot.title ?: "${slot.role.label} slot"
    Box(
        drag.size(44.dp).clip(CircleShape).clickable(role = Role.Button) { open = true },
        contentAlignment = Alignment.Center,
    ) { Icon(Icons.Filled.DragHandle, "Move $name", tint = WF.colors.ink3) }
    DropdownMenu(open, onDismissRequest = { open = false }, containerColor = WF.colors.card) {
        if (canMoveUp) CookbookMenuItem("Move up") { open = false; onNudge(-1) }
        if (canMoveDown) CookbookMenuItem("Move down") { open = false; onNudge(1) }
        if (!canMoveUp && !canMoveDown) CookbookMenuItem("The only slot") { open = false }
    }
}

@Composable
private fun RoleMenu(role: SlotRole, onRole: (SlotRole) -> Unit) = Box {
    var open by remember { mutableStateOf(false) }
    Row(
        Modifier
            .clip(RoundedCornerShape(WF.radius.sm))
            .clickable(role = Role.DropdownList) { open = true }
            .semantics(mergeDescendants = true) { contentDescription = "Role: ${role.label}" }
            .heightIn(min = 40.dp)
            .padding(horizontal = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SectionLabel(role.label)
        Icon(Icons.Filled.ExpandMore, null, Modifier.size(14.dp), tint = WF.colors.ink3)
    }
    DropdownMenu(open, onDismissRequest = { open = false }, containerColor = WF.colors.card) {
        for (r in SlotRole.entries) CookbookMenuItem(r.label, chosen = r == role) { open = false; onRole(r) }
    }
}

@Composable
private fun SlotMenu(slot: TemplateSlot, actions: SlotActions) = Box {
    var open by remember { mutableStateOf(false) }
    Box(
        Modifier.size(40.dp).clip(CircleShape).clickable(role = Role.Button) { open = true },
        contentAlignment = Alignment.Center,
    ) { Icon(Icons.Filled.MoreHoriz, "More for this slot", tint = WF.colors.ink3) }
    DropdownMenu(open, onDismissRequest = { open = false }, containerColor = WF.colors.card) {
        if (slot.isPool) {
            CookbookMenuItem("Edit pool", icon = Icons.Filled.Tune) { open = false; actions.onEditPool(slot) }
        } else {
            actions.onOpen?.let { CookbookMenuItem("Open recipe", icon = Icons.AutoMirrored.Filled.MenuBook) { open = false; it(slot) } }
            actions.onChange?.let { CookbookMenuItem("Change recipe", icon = Icons.Filled.SwapHoriz) { open = false; it(slot) } }
        }
        DropdownMenuItem(
            text = { Text("Remove slot", style = WF.type.body, color = WF.colors.danger) },
            onClick = { open = false; actions.onRemove(slot) },
            leadingIcon = { Icon(Icons.Filled.Delete, null, Modifier.size(20.dp), tint = WF.colors.danger) },
        )
    }
}

@Composable
private fun FixedBody(slot: TemplateSlot, dish: MealDishDTO?, members: List<Person>, baseUrl: String, actions: SlotActions) {
    val open = actions.onOpen?.let { { it(slot) } }
    val tap = Modifier
        .clip(RoundedCornerShape(WF.radius.sm))
        .then(if (open != null) Modifier.clickable(onClickLabel = "Open recipe", onClick = open) else Modifier)
    if (dish != null) {
        PlateDishRow(dish, members, tap, baseUrl) { actions.onAssignCook(slot, it) }
    } else {
        Text(
            slot.title ?: "Recipe",
            tap.fillMaxWidth().padding(vertical = 8.dp),
            style = WF.type.size(15.sp, FontWeight.SemiBold),
            color = WF.colors.ink,
        )
    }
}

@Composable
private fun PoolBody(slot: TemplateSlot, collectionName: String?, actions: SlotActions) = Column(
    verticalArrangement = Arrangement.spacedBy(8.dp),
) {
    Column(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(WF.radius.sm))
            .clickable(onClickLabel = "Edit pool") { actions.onEditPool(slot) }
            .padding(vertical = 4.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Text(
            MealTemplate.poolSummary(slot, collectionName),
            style = WF.type.size(15.sp, FontWeight.SemiBold),
            color = WF.colors.ink,
        )
        Text(
            MealTemplate.poolPreview(slot),
            style = WF.type.bodySmall,
            color = WF.colors.ink2,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
    ServingsStepper(slot.pickCount, label = "Pick", range = MealTemplate.PICK_RANGE) {
        actions.onPool(slot, PoolSlotPatch(pickCount = it))
    }
    Row(
        Modifier
            .fillMaxWidth()
            .toggleable(slot.avoidLastPick, role = Role.Switch) { actions.onPool(slot, PoolSlotPatch(avoidLastPick = it)) },
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
            Text("Avoid last pick", style = WF.type.label, color = WF.colors.ink)
            Text("Don’t draw what this slot drew last time.", style = WF.type.caption, color = WF.colors.ink3)
        }
        WaffledSwitch(slot.avoidLastPick, onCheckedChange = null)
    }
}

/** Add slot: pick the role, then Fixed (a recipe) or Shuffle (a pool). */
@Composable
internal fun AddSlotRow(onFixed: (SlotRole) -> Unit, onPool: (SlotRole) -> Unit) = Box {
    var open by remember { mutableStateOf(false) }
    var role by remember { mutableStateOf<SlotRole?>(null) }
    fun close() {
        open = false
        role = null
    }
    Row(
        Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(WF.radius.md))
            .background(WF.colors.card2)
            .clickable(role = Role.Button) { role = null; open = true }
            .heightIn(min = 48.dp)
            .padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.Add, null, Modifier.size(18.dp), tint = WF.colors.primary)
        Text("Add slot", style = WF.type.size(15.sp, FontWeight.SemiBold), color = WF.colors.ink2)
    }
    DropdownMenu(open, onDismissRequest = ::close, containerColor = WF.colors.card) {
        val chosen = role
        if (chosen == null) {
            for (r in SlotRole.entries) CookbookMenuItem(r.hint?.let { "${r.label} ($it)" } ?: r.label) { role = r }
        } else {
            SectionLabel(chosen.label, Modifier.padding(horizontal = 12.dp, vertical = 6.dp))
            CookbookMenuItem("Fixed: pick a recipe", icon = Icons.Filled.Restaurant) { close(); onFixed(chosen) }
            CookbookMenuItem("Shuffle: pick a pool", icon = Icons.Filled.Shuffle) { close(); onPool(chosen) }
        }
    }
}

/** Shuffle to Fixed asks which of the pool's recipes to keep. */
@Composable
internal fun KeepWhichDialog(slot: TemplateSlot, onKeep: (String) -> Unit, onAnother: (() -> Unit)?, onDismiss: () -> Unit) = AlertDialog(
    onDismissRequest = onDismiss,
    containerColor = WF.colors.card,
    title = { Text("Keep which recipe?", style = WF.type.sectionTitle, color = WF.colors.ink) },
    text = {
        Column {
            Text(
                "This slot will always be the same recipe.",
                Modifier.padding(bottom = 8.dp),
                style = WF.type.size(14.sp),
                color = WF.colors.ink2,
            )
            for (r in slot.poolRecipes.take(6)) ChoiceLine(r.title ?: "Recipe") { onKeep(r.id) }
            onAnother?.let { ChoiceLine("Choose another…", onClick = it) }
        }
    },
    confirmButton = {},
    dismissButton = { TextButton(onDismiss) { Text("Cancel", color = WF.colors.ink2) } },
)

@Composable
private fun ChoiceLine(label: String, onClick: () -> Unit) = Box(
    Modifier
        .fillMaxWidth()
        .clip(RoundedCornerShape(WF.radius.sm))
        .clickable(role = Role.Button, onClick = onClick)
        .heightIn(min = 44.dp)
        .padding(horizontal = 8.dp),
    contentAlignment = Alignment.CenterStart,
) { Text(label, style = WF.type.size(15.sp, FontWeight.SemiBold), color = WF.colors.primary, maxLines = 2) }

/** A slot's dish: its time, its shopping claim, and its own cook, since a meal can have several. */
@Composable
private fun PlateDishRow(
    dish: MealDishDTO,
    members: List<Person>,
    modifier: Modifier,
    baseUrl: String,
    onAssignCook: (String?) -> Unit,
) {
    var showCooks by remember { mutableStateOf(false) }
    Row(
        modifier.fillMaxWidth().padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        RecipeHero(
            imageUrl = MediaUrl.resolve(dish.imageUrl, baseUrl),
            cacheKey = MediaUrl.cacheKey(dish.imageUrl),
            emoji = dish.emoji,
            category = dish.category,
            modifier = Modifier.size(46.dp).clip(RoundedCornerShape(11.dp)),
            height = 46.dp,
            emojiSize = 20,
        )

        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                dish.displayTitle,
                style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                dish.totalMinutes?.takeIf { it > 0 }?.let { MetaBit("🕐", "${it}m") }
                // `onHand == null` means the pantry module is off — "we can't say".
                // Render nothing rather than a "0 of N" badge, which claims something
                // untrue.
                when (val claim = OnHandClaim.of(dish.onHand, dish.toBuy)) {
                    OnHandClaim.NothingToSay -> Unit
                    OnHandClaim.AllOnHand -> Text(
                        "✓ all on hand",
                        style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Bold),
                        color = WF.colors.success,
                    )

                    is OnHandClaim.ToBuy -> Text(
                        "${claim.count} to buy",
                        Modifier
                            .background(WF.colors.panel, RoundedCornerShape(WF.radius.pill))
                            .padding(horizontal = 7.dp, vertical = 2.dp),
                        style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Bold),
                        color = WF.colors.ink2,
                    )
                }
            }
            if (members.isNotEmpty() || dish.cook?.name != null) {
                Box {
                    CookChip(dish, enabled = members.isNotEmpty()) { showCooks = true }
                    DropdownMenu(showCooks, onDismissRequest = { showCooks = false }, containerColor = WF.colors.card) {
                        for (m in members) {
                            CookbookMenuItem("${m.displayEmoji}  ${m.name}") { showCooks = false; onAssignCook(m.id) }
                        }
                        DropdownMenuItem(
                            text = { Text("Nobody", style = WF.type.body, color = WF.colors.danger) },
                            onClick = { showCooks = false; onAssignCook(null) },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun CookChip(dish: MealDishDTO, enabled: Boolean, onClick: () -> Unit) {
    Row(
        Modifier
            .background(WF.colors.panel, RoundedCornerShape(WF.radius.pill))
            .clip(RoundedCornerShape(WF.radius.pill))
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 8.dp, vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val cook = dish.cook
        if (cook?.name != null) {
            AvatarFromHex(cook.colorHex, cook.avatarEmoji ?: "🙂", size = 18.dp)
            Text(
                cook.name,
                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink2,
            )
        } else {
            Icon(Icons.Filled.PersonAdd, null, tint = WF.colors.ink3, modifier = Modifier.size(12.dp))
            Text(
                "Add cook",
                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink3,
            )
        }
    }
}
