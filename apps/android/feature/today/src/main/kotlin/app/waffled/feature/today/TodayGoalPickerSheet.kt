package app.waffled.feature.today

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.DisclosureChevron
import app.waffled.core.design.FamilyColor
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledEmojiTile
import app.waffled.core.design.wfField

/**
 * The grouped goal chooser for the Today goals card: "Follow the spotlight" plus every
 * goal, grouped by list (My goals → shared groups I'm in → everyone else's → unlisted).
 *
 * [selectedId] of "" means auto (follow the spotlight); otherwise the pinned goal's id.
 * The pin itself is per-device state the caller owns.
 *
 * The goals **hero card** this configures belongs to the goals feature, not to Today — this
 * sheet is public so that module can present it. The category palette, emoji and descriptor
 * are copies of the goals feature's (`goalCategoryColor`, `goalDescriptor`), which this
 * module cannot see; keep them in step.
 *
 * A host holding the goals feature's own types maps them in field by field: build each
 * [TodayApi.Goal] with `participantCount` (no participant JSON needed) and each
 * [TodayApi.GoalList] from the list's id, name and members.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun TodayGoalPickerSheet(
    goals: List<TodayApi.Goal>,
    myPersonId: String?,
    selectedId: String,
    onSelect: (String) -> Unit,
    onDismiss: () -> Unit,
    /** Fetches the goal lists that drive the grouping; failures just flatten the list. */
    loadLists: suspend () -> List<TodayApi.GoalList> = { emptyList() },
) {
    val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
    var lists by remember { mutableStateOf<List<TodayApi.GoalList>>(emptyList()) }
    var collapsed by remember { mutableStateOf(setOf<String>()) }

    LaunchedEffect(Unit) { lists = runCatching { loadLists() }.getOrDefault(emptyList()) }

    val groups = remember(goals, lists, myPersonId) {
        TodayGoalGrouping.group(goals, lists, myPersonId)
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = sheetState,
        containerColor = WF.colors.canvas,
    ) {
        LazyColumn(
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = WF.spacing.xxxl),
            verticalArrangement = Arrangement.spacedBy(WF.spacing.md),
        ) {
            item(key = "title") {
                Text("Show on Today", style = WF.type.title, color = WF.colors.ink)
            }

            item(key = "auto") {
                PickerRow(
                    emoji = "✨",
                    title = "Follow the spotlight",
                    subtitle = "Auto-picks your My / Family spotlight goal",
                    selected = selectedId.isEmpty(),
                    progress = null,
                    onClick = { onSelect(""); onDismiss() },
                )
            }

            groups.forEach { group ->
                val isOpen = group.id !in collapsed
                item(key = "h-${group.id}") {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable {
                                collapsed = if (isOpen) collapsed + group.id else collapsed - group.id
                            }
                            .padding(vertical = 4.dp),
                        horizontalArrangement = Arrangement.spacedBy(WF.spacing.sm),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (group.members.isNotEmpty()) Row(horizontalArrangement = Arrangement.spacedBy((-6).dp)) {
                            group.members.take(4).forEach { member ->
                                Box(
                                    modifier = Modifier
                                        .size(22.dp)
                                        .background(WF.colors.panel, CircleShape)
                                        .border(1.5.dp, WF.colors.canvas, CircleShape),
                                    contentAlignment = Alignment.Center,
                                ) {
                                    Text(
                                        text = member.avatarEmoji ?: "🙂",
                                        style = TextStyle(fontSize = 12.sp),
                                    )
                                }
                            }
                        }
                        // Its own row, so the name can use all the width the count leaves.
                        Row(
                            Modifier.weight(1f),
                            horizontalArrangement = Arrangement.spacedBy(WF.spacing.sm),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                text = group.title,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.weight(1f, fill = false),
                                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Black),
                                color = WF.colors.ink,
                            )
                            Text(
                                text = "${group.goals.size}",
                                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Bold),
                                color = WF.colors.ink3,
                            )
                        }
                        DisclosureChevron(isOpen = isOpen)
                    }
                }

                if (isOpen) {
                    group.goals.forEach { goal ->
                        item(key = "g-${goal.id}") {
                            PickerRow(
                                modifier = Modifier.padding(start = WF.spacing.xxl),
                                emoji = goalEmoji(goal),
                                tint = categoryColor(goal.category),
                                title = goal.title,
                                subtitle = goalDescriptor(goal),
                                selected = selectedId == goal.id,
                                progress = goal.fraction,
                                onClick = { onSelect(goal.id); onDismiss() },
                            )
                        }
                    }
                }
            }
        }
    }
}

/** "Count · in books", "Habit · 5× a week", "Total · each logs hours". */
internal fun goalDescriptor(goal: TodayApi.Goal): String {
    val label = when (goal.goalType) {
        "count" -> "Count"
        "total" -> "Total"
        "habit" -> "Habit"
        "checklist" -> "Milestones"
        else -> goal.goalType
    }
    val quantity = when {
        goal.goalType == "habit" -> "${goal.habitTargetPerPeriod ?: 0}× a ${goal.habitPeriod ?: "week"}"
        goal.trackingMode == "each_tracks" -> "each logs ${goal.unit ?: "progress"}"
        goal.unit != null -> "in ${goal.unit}"
        else -> "shared total"
    }
    return "$label · $quantity"
}

internal fun goalEmoji(goal: TodayApi.Goal): String = goal.emoji ?: when (goal.category) {
    "physical" -> "🏃"
    "intellectual" -> "📚"
    "spiritual" -> "🧘"
    "creative" -> "🎨"
    "social" -> "🤝"
    else -> "🎯"
}

@Composable
private fun categoryColor(category: String?): Color = when (category) {
    "physical" -> FamilyColor.Person3.solid
    "intellectual" -> FamilyColor.Person1.solid
    "spiritual" -> FamilyColor.Person4.solid
    "creative" -> FamilyColor.Person2.solid
    "social" -> WF.colors.gold
    else -> WF.colors.primary
}

@Composable
private fun PickerRow(
    emoji: String,
    title: String,
    subtitle: String,
    selected: Boolean,
    progress: Double?,
    modifier: Modifier = Modifier,
    /** Null for a row that is no goal: a neutral tile. */
    tint: Color? = null,
    onClick: () -> Unit,
) {
    Row(
        modifier = modifier
            .fillMaxWidth()
            .wfField()
            .clickable(onClick = onClick)
            .padding(13.dp),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WaffledEmojiTile(
            emoji = emoji,
            size = 20.dp,
            frame = 42.dp,
            background = tint?.copy(alpha = 0.14f) ?: WF.colors.panel,
            cornerRadius = WF.radius.sm,
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text(
                text = title,
                style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                text = subtitle,
                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink3,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            progress?.let {
                ProgressBar(value = it, tint = tint ?: WF.colors.primary, track = WF.colors.hair, height = 6.dp)
            }
        }
        if (selected) {
            Icon(
                imageVector = Icons.Filled.CheckCircle,
                contentDescription = "Selected",
                tint = WF.colors.primary,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}
