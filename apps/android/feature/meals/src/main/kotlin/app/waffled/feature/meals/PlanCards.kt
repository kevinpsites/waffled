package app.waffled.feature.meals

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Autorenew
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.CollageTile
import app.waffled.core.design.FoodTile
import app.waffled.core.design.MealCollage
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledActionPill
import app.waffled.core.design.WaffledFilterPill
import app.waffled.core.design.WaffledIconButton
import app.waffled.core.design.wfShadow1

// The Plan's cards and header pieces. Stateless: the planner owns the entries and hands down
// one PlanNightActions. Saved nights are white photo cards; violet stays on the AI pieces.

/** What a night card can ask its planner to do. */
@Stable
internal class PlanNightActions(
    val open: (PlanNight) -> Unit,
    val start: (PlanNight) -> Unit,
    val markCooked: (PlanNight) -> Unit,
    val reroll: (PlanNight, PlanPick) -> Unit,
    val toggleLock: (PlanNight, PlanPick) -> Unit,
    /** Another recipe in this pick, for this night only. */
    val swap: (PlanNight, PlanPick) -> Unit,
    val change: (PlanNight) -> Unit,
    val move: (PlanNight) -> Unit,
    val remove: (PlanNight) -> Unit,
)

/** The pick on [night] that [busy] ("entryId|pickId") names, if it is this night's. */
private fun PlanNight.isBusy(pick: PlanPick, busy: String?): Boolean = busy == "${entry.id}|${pick.id}"

// ---- picks ---------------------------------------------------------------------

/** The shuffled-slot box: "This week’s side", the pick, then reroll, lock and swap once. */
@Composable
internal fun PlanPickBox(
    night: PlanNight,
    pick: PlanPick,
    busyPick: String?,
    actions: PlanNightActions,
    modifier: Modifier = Modifier,
    /** Buttons under the name (a narrow tablet column) rather than beside it. */
    stacked: Boolean = false,
) {
    val busy = night.isBusy(pick, busyPick)
    val shape = RoundedCornerShape(WF.radius.sm)
    Box(modifier.fillMaxWidth().clip(shape).background(WF.colors.panel), contentAlignment = Alignment.Center) {
        if (stacked) {
            Column(
                Modifier.fillMaxWidth().padding(horizontal = 10.dp, vertical = 10.dp),
                verticalArrangement = Arrangement.spacedBy(4.dp),
            ) {
                PickLabel(pick, Modifier.alpha(if (busy) 0.4f else 1f))
                PickControls(night, pick, enabled = !busy, actions, stacked = true)
            }
        } else {
            Row(
                Modifier.fillMaxWidth().padding(start = 12.dp, end = 6.dp, top = 6.dp, bottom = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PickLabel(pick, Modifier.weight(1f).alpha(if (busy) 0.4f else 1f))
                Spacer(Modifier.width(4.dp))
                PickControls(night, pick, enabled = !busy, actions, stacked = false)
            }
        }
        if (busy) CircularProgressIndicator(Modifier.size(18.dp), color = WF.colors.ink3, strokeWidth = 2.dp)
    }
}

@Composable
private fun PickLabel(pick: PlanPick, modifier: Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(
            pick.eyebrow.uppercase(),
            style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Black, letterSpacing = 0.5.sp),
            color = WF.colors.ink3,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            pick.title,
            style = TextStyle(fontSize = 14.5.sp, fontWeight = FontWeight.SemiBold),
            color = WF.colors.ink,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun PickControls(night: PlanNight, pick: PlanPick, enabled: Boolean, actions: PlanNightActions, stacked: Boolean) {
    if (!night.picksEditable) return
    if (pick.locked) {
        Row(
            Modifier
                .clip(CircleShape)
                .clickable(enabled = enabled, role = Role.Button) { actions.toggleLock(night, pick) }
                .semantics(mergeDescendants = true) { contentDescription = "Unlock ${pick.title}" }
                .heightIn(min = 44.dp)
                .padding(end = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(5.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.Lock, null, Modifier.size(14.dp), tint = WF.colors.ink2)
            Text("Locked", style = TextStyle(fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink2)
        }
        return
    }
    val size = if (stacked) 32.dp else 36.dp
    // The round buttons are smaller than their 44dp targets; the pull lines them up with the text.
    Row(if (stacked) Modifier.offset(x = (-6).dp) else Modifier) {
        WaffledIconButton(Icons.Filled.Autorenew, "Reroll ${pick.title}", size = size) {
            if (enabled) actions.reroll(night, pick)
        }
        WaffledIconButton(Icons.Outlined.Lock, "Lock ${pick.title}", size = size) {
            if (enabled) actions.toggleLock(night, pick)
        }
        if (!stacked) {
            WaffledIconButton(Icons.Filled.SwapHoriz, "Swap ${pick.title} for this night", size = size) {
                if (enabled) actions.swap(night, pick)
            }
        }
    }
    // No room for a third round button in a grid column.
    if (stacked) {
        Text(
            "Swap once",
            Modifier
                .clip(CircleShape)
                .clickable(enabled = enabled, role = Role.Button) { actions.swap(night, pick) }
                .semantics { contentDescription = "Swap ${pick.title} for this night" }
                .padding(vertical = 8.dp),
            style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
            color = WF.colors.ink2,
        )
    }
}

// ---- a night's action and picture ----------------------------------------------

/** Start cooking (today), Mark cooked (a past night not logged) or the Cooked state. */
@Composable
internal fun PlanNightFooter(night: PlanNight, actions: PlanNightActions, compact: Boolean = false) {
    when {
        night.canStartCooking -> WaffledActionPill(
            "Start cooking", Modifier.fillMaxWidth(), icon = if (compact) null else Icons.Filled.PlayArrow,
            prominent = true, compact = compact,
        ) { actions.start(night) }
        night.canMarkCooked -> WaffledActionPill(
            "Mark cooked", Modifier.fillMaxWidth(), icon = if (compact) null else Icons.Filled.Check, compact = compact,
        ) { actions.markCooked(night) }
        night.showsCooked -> PlanCookedLabel()
    }
}

@Composable
internal fun PlanCookedLabel(fontSize: TextUnit = 13.sp, color: Color = WF.colors.ink2) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        Icon(Icons.Filled.Check, null, Modifier.size(15.dp), tint = color)
        Text("Cooked", style = TextStyle(fontSize = fontSize, fontWeight = FontWeight.SemiBold), color = color, maxLines = 1)
    }
}

/** A night's picture: the collage when it has more than one dish, else the one tile. */
@Composable
internal fun PlanThumb(night: PlanNight, modifier: Modifier = Modifier, emojiSize: Dp = 28.dp) {
    when {
        !night.kind.cooks -> Box(modifier.background(WF.colors.panel), contentAlignment = Alignment.Center) {
            Text(night.kind.emoji, style = TextStyle(fontSize = (emojiSize.value * 0.9f).sp))
        }
        night.tiles.size > 1 -> MealCollage(night.tiles, modifier, spacing = 2.dp, mainEmojiSize = emojiSize)
        else -> FoodTile(night.tiles.firstOrNull() ?: CollageTile(emoji = "🍽️", course = "main"), modifier, emojiSize)
    }
}

/** What the drag pill and the move sheet call a night. */
internal val PlanNight.chipEmoji: String get() = tiles.firstOrNull()?.emoji ?: kind.emoji

/** The small × on a grid card, with a target that reaches past it. */
@Composable
private fun PlanRemoveButton(night: PlanNight, onClick: () -> Unit, modifier: Modifier = Modifier) {
    Box(
        modifier.size(36.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(22.dp).background(WF.colors.card, CircleShape).border(1.dp, WF.colors.hair, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.Close, "Remove ${night.title}", Modifier.size(12.dp), tint = WF.colors.ink2)
        }
    }
}

// ---- the tablet week grid ------------------------------------------------------

/**
 * A dinner on the tablet grid: collage, title, fixed dishes, the shuffled picks and the
 * night's action. Today's is outlined in coral.
 */
@Composable
internal fun PlanGridNightCard(night: PlanNight, busyPick: String?, actions: PlanNightActions, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(WF.radius.md)
    val today = night.state == PlanDayState.Today
    Box(
        modifier
            .wfShadow1(shape)
            .background(WF.colors.card, shape)
            .border(if (today) 2.dp else 1.dp, if (today) WF.colors.primary else WF.colors.hair, shape)
            .clip(shape),
    ) {
        Column(Modifier.fillMaxSize()) {
            PlanThumb(night, Modifier.fillMaxWidth().height(88.dp), emojiSize = 34.dp)
            Column(Modifier.weight(1f).padding(10.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(
                    night.title, style = WF.type.serif(16.sp), color = WF.colors.ink,
                    maxLines = 3, overflow = TextOverflow.Ellipsis,
                )
                PlanFixedLine(night.fixedLine, 12.5.sp, maxLines = 3)
                night.picks.forEach { PlanPickBox(night, it, busyPick, actions, stacked = true) }
                Spacer(Modifier.weight(1f))
                PlanNightFooter(night, actions, compact = true)
            }
        }
        PlanRemoveButton(night, { actions.remove(night) }, Modifier.align(Alignment.TopEnd))
    }
}

/** Breakfast, lunch or snack on the tablet grid: a small tile and the name. */
@Composable
internal fun PlanGridCompactCard(night: PlanNight, actions: PlanNightActions, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(WF.radius.md)
    Box(
        modifier
            .wfShadow1(shape)
            .background(WF.colors.card, shape)
            .border(1.dp, WF.colors.hair, shape),
    ) {
        Row(Modifier.padding(9.dp).padding(end = 14.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            PlanThumb(night, Modifier.size(34.dp).clip(RoundedCornerShape(9.dp)), emojiSize = 18.dp)
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    night.title,
                    style = TextStyle(fontSize = 13.5.sp, lineHeight = 17.sp, fontWeight = FontWeight.SemiBold),
                    color = WF.colors.ink, maxLines = 2, overflow = TextOverflow.Ellipsis,
                )
                Text(
                    if (night.showsCooked) "Cooked" else night.kind.label,
                    style = WF.type.caption, color = WF.colors.ink3, maxLines = 1,
                )
            }
        }
        PlanRemoveButton(night, { actions.remove(night) }, Modifier.align(Alignment.TopEnd).offset(4.dp, (-4).dp))
    }
}

/** Leftovers, eating out, a note: a plain cell, so the nights to cook stand out. */
@Composable
internal fun PlanGridPlainCell(night: PlanNight, actions: PlanNightActions, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(WF.radius.md)
    Box(modifier.background(WF.colors.panel, shape)) {
        Column(Modifier.padding(10.dp).padding(end = 12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(night.kind.emoji, style = TextStyle(fontSize = 22.sp))
            Text(
                night.title, style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink,
                maxLines = 2, overflow = TextOverflow.Ellipsis,
            )
            PlanFixedLine(night.fixedLine, 12.5.sp, maxLines = 3)
        }
        PlanRemoveButton(night, { actions.remove(night) }, Modifier.align(Alignment.TopEnd).offset(4.dp, (-4).dp))
    }
}

@Composable
private fun PlanFixedLine(line: String?, size: TextUnit, maxLines: Int) {
    if (line.isNullOrEmpty()) return
    Text(
        line, style = TextStyle(fontSize = size), color = WF.colors.ink2,
        maxLines = maxLines, overflow = TextOverflow.Ellipsis,
    )
}

// ---- the phone day card's row --------------------------------------------------

/**
 * One planned slot inside a day card, and the phone month's chosen day. Dinner is [large]:
 * a bigger picture, the picks and the night's action.
 */
@Composable
internal fun PlanNightRow(
    night: PlanNight,
    busyPick: String?,
    actions: PlanNightActions,
    /** Null where the row can't be picked up. */
    drag: PlanDragState?,
    modifier: Modifier = Modifier,
    large: Boolean = true,
) {
    val tapLabel = if (night.entry.isOpenable) "Open" else "Change"
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Row(
                Modifier
                    .weight(1f)
                    .then(
                        if (drag == null) {
                            Modifier.clickable(onClickLabel = tapLabel) { actions.open(night) }
                        } else {
                            Modifier.planDragSource(
                                drag, night.entry.date, night.entry.mealType, night.chipEmoji, night.title,
                                tapLabel, onTap = { actions.open(night) },
                            )
                        },
                    ),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                PlanThumb(
                    night,
                    Modifier.size(if (large) 64.dp else 44.dp).clip(RoundedCornerShape(if (large) 12.dp else 10.dp)),
                    emojiSize = if (large) 26.dp else 20.dp,
                )
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(
                        night.title, style = WF.type.serif(if (large) 18.sp else 15.5.sp), color = WF.colors.ink,
                        maxLines = 2, overflow = TextOverflow.Ellipsis,
                    )
                    PlanFixedLine(night.fixedLine, 13.sp, maxLines = 2)
                }
            }
            PlanNightMenu(night, actions)
        }
        if (large) {
            night.picks.forEach { PlanPickBox(night, it, busyPick, actions) }
            PlanNightFooter(night, actions)
        } else if (night.showsCooked) {
            PlanCookedLabel()
        }
    }
}

@Composable
private fun PlanNightMenu(night: PlanNight, actions: PlanNightActions) {
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button) { open = true },
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.MoreHoriz, "More for ${night.title}", Modifier.size(20.dp), tint = WF.colors.ink3)
        }
        MealRowMenu(
            expanded = open,
            onDismiss = { open = false },
            items = buildList {
                if (night.entry.isOpenable) add(MenuAction("Open", Icons.AutoMirrored.Outlined.OpenInNew, { actions.open(night) }))
                add(MenuAction("Change", Icons.Filled.Autorenew, { actions.change(night) }))
                add(MenuAction("Move…", Icons.Filled.SwapHoriz, { actions.move(night) }))
                add(MenuAction("Remove", Icons.Outlined.Delete, { actions.remove(night) }, destructive = true))
            },
        )
    }
}

// ---- header pieces the week and month share --------------------------------------

@Composable
internal fun PlanTodayBadge() {
    // White on coral reads in both themes.
    Text(
        "Today",
        Modifier.background(WF.colors.primary, CircleShape).padding(horizontal = 8.dp, vertical = 3.dp),
        style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Bold),
        color = Color.White,
        maxLines = 1,
        softWrap = false,
    )
}

/**
 * The week or month title. On the current one it is plain text; off it, the title is a button
 * back, marked with a small return arrow.
 */
@Composable
internal fun PlanRangeTitle(
    title: String,
    subtitle: String,
    offNow: Boolean,
    /** "this week" / "this month". */
    now: String,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    size: TextUnit = 30.sp,
    centred: Boolean = false,
) {
    Column(
        modifier,
        horizontalAlignment = if (centred) Alignment.CenterHorizontally else Alignment.Start,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        val text = @Composable { extra: Modifier ->
            Text(
                title, extra, style = WF.type.serif(size), color = WF.colors.ink,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        if (offNow) {
            Row(
                Modifier
                    .clip(RoundedCornerShape(WF.radius.xs))
                    .clickable(role = Role.Button, onClick = onBack)
                    .semantics(mergeDescendants = true) { contentDescription = "$title · Back to $now" },
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                text(Modifier.weight(1f, fill = false))
                Box(
                    Modifier.size((size.value * 0.62f).dp).background(WF.colors.primary, CircleShape),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.AutoMirrored.Filled.Undo, null, Modifier.size((size.value * 0.42f).dp), tint = Color.White)
                }
            }
        } else {
            text(Modifier.semantics { heading() })
        }
        Text(
            subtitle,
            style = TextStyle(fontSize = if (size.value > 24) 14.sp else 13.sp, fontWeight = FontWeight.Medium),
            color = WF.colors.ink2,
            textAlign = if (centred) TextAlign.Center else TextAlign.Start,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** Week / Month as one small menu beside the date. */
@Composable
internal fun PlanViewMenu(mode: PlanMode, onSelect: (PlanMode) -> Unit, modifier: Modifier = Modifier) {
    var open by remember { mutableStateOf(false) }
    Box(modifier) {
        WaffledFilterPill(mode.name, Modifier.semantics { contentDescription = "View: ${mode.name}" }) { open = true }
        MealRowMenu(
            expanded = open,
            onDismiss = { open = false },
            items = PlanMode.entries.map {
                MenuAction(it.name, if (it == mode) Icons.Filled.Check else null, { onSelect(it) })
            },
        )
    }
}

/** The reroll half of the week's AI button: its state, and why it is off. */
internal data class PlanRerollMenu(val rerolling: Boolean, val blocker: String?, val onReroll: () -> Unit)

/**
 * Plan my week (AI, violet) with its menu fused on. Reroll works a week at a time, so the
 * month passes no [reroll] and gets no chevron.
 */
@Composable
internal fun PlanAIButton(label: String, onPlan: () -> Unit, modifier: Modifier = Modifier, reroll: PlanRerollMenu? = null) {
    var open by remember { mutableStateOf(false) }
    Row(modifier.clip(CircleShape).background(WF.colors.ai), verticalAlignment = Alignment.CenterVertically) {
        Row(
            Modifier
                .clickable(role = Role.Button, onClick = onPlan)
                .heightIn(min = 44.dp)
                .padding(start = 16.dp, end = if (reroll == null) 16.dp else 12.dp),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("✨", style = TextStyle(fontSize = 14.sp))
            // White is correct on the saturated AI fill.
            Text(
                label, style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold), color = Color.White,
                maxLines = 1, softWrap = false,
            )
        }
        if (reroll != null) {
            Box(Modifier.size(1.dp, 24.dp).background(Color.White.copy(alpha = 0.35f)))
            Box {
                Box(
                    Modifier.size(44.dp).clickable(role = Role.Button) { open = true },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Filled.KeyboardArrowDown, "More planning options", Modifier.size(20.dp), tint = Color.White)
                }
                MealRowMenu(
                    expanded = open,
                    onDismiss = { open = false },
                    items = listOf(
                        MenuAction(
                            if (reroll.rerolling) "Rerolling…" else "Reroll unlocked picks",
                            Icons.Filled.Autorenew,
                            reroll.onReroll,
                            enabled = !reroll.rerolling && reroll.blocker == null,
                            note = reroll.blocker,
                        ),
                    ),
                )
            }
        }
    }
}

/**
 * A day's +: the breakfast, lunch or snack it doesn't have yet. Those rows only show once the
 * week uses them, so this is how the first one gets added.
 */
@Composable
internal fun PlanDayAddMenu(day: WeekDayLayout, onAdd: (slot: String) -> Unit) {
    if (day.addable.isEmpty()) return
    var open by remember { mutableStateOf(false) }
    Box {
        Box(
            Modifier.size(36.dp).clip(CircleShape).clickable(role = Role.Button) { open = true },
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.Add, "Add a meal on ${day.title}", Modifier.size(18.dp), tint = WF.colors.ink3)
        }
        MealRowMenu(
            expanded = open,
            onDismiss = { open = false },
            items = day.addable.map { slot -> MenuAction("Add $slot", onClick = { onAdd(slot) }) },
        )
    }
}
