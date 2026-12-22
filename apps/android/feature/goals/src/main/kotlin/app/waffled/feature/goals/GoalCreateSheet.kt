package app.waffled.feature.goals

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.RemoveCircle
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.SegmentedRow
import app.waffled.core.design.WaffledSwitch
import app.waffled.core.design.wfField
import app.waffled.core.design.wfShadow1
import app.waffled.core.model.UnitNames
import kotlinx.coroutines.delay
import app.waffled.core.design.FamilyColor
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledEmojiTile
import app.waffled.core.design.WaffledPrimaryCTA
import app.waffled.core.design.WaffledTextField

/**
 * The new/edit goal form — the port of the iOS `GoalCreateSheet`.
 *
 * Every rule this renders lives in [GoalDraft] (the counting model, validation, the
 * milestone ladder, the request body). This file is a thin renderer over that state, which
 * is what keeps the interesting half testable without a device.
 *
 * **Deliberately not ported:** the Apple Health "auto-fill" section and its metric picker.
 * Health Connect is out of scope, so [HealthAutoFill.isAvailable] is false and the whole
 * section is gated off exactly as iOS gates on `isHealthDataAvailable()`. A goal already
 * linked on iOS keeps its link — the health fields are never written (see `GoalDraft.body`).
 *
 * On a tablet ([kiosk]) it fills a page: Create moves to the top bar and, where the width
 * allows, a large live preview stands beside the form.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun GoalCreateSheet(
    lists: List<GoalsApi.GoalList>,
    initial: GoalDraft,
    onDismiss: () -> Unit,
    onCreateList: () -> Unit = {},
    /** Fixes the goal's group: only that chip is offered (iOS `lockedListId`). */
    lockedGroupId: String? = null,
    /** False hides "＋ New group". A locked group implies it. */
    allowNewGroup: Boolean = true,
    /** A group just made through [onCreateList]: the form selects it. */
    newGroupId: String? = null,
    /** A group's goals, to name the spotlight this one would replace. Null skips the warning. */
    loadGoals: (suspend (listId: String) -> List<GoalsApi.Goal>)? = null,
    /** The goal being edited, so it is never named as replacing itself. */
    editingId: String? = null,
    kiosk: Boolean = false,
    /** (body, goalListId) — the body comes straight from [GoalDraft.body]. */
    onSubmit: (kotlinx.serialization.json.JsonObject, String?) -> Unit,
) {
    var draft by remember { mutableStateOf(initial.lockedTo(lockedGroupId)) }
    var replaces by remember { mutableStateOf<String?>(null) }
    val titleFocus = remember { FocusRequester() }

    LaunchedEffect(newGroupId) {
        if (newGroupId != null) draft = draft.copy(goalListId = newGroupId)
    }
    LaunchedEffect(draft.goalListId) {
        replaces = null
        val listId = draft.goalListId ?: return@LaunchedEffect
        val goals = runCatching { loadGoals?.invoke(listId) }.getOrNull().orEmpty()
        replaces = replacedSpotlight(goals, editingId)
    }
    LaunchedEffect(Unit) {
        if (draft.isEditing) return@LaunchedEffect
        // Focus asked for while the sheet is still sliding up is dropped.
        delay(300)
        titleFocus.requestFocus()
    }

    val submit = {
        // Participants follow the chosen list. When that yields nothing — a goal
        // in no list, or a list this client hasn't fetched — `body()` falls back
        // to the goal's existing participants rather than un-assigning everyone.
        val memberIds = lists.firstOrNull { it.id == draft.goalListId }
            ?.members?.map { it.personId }.orEmpty()
        onSubmit(draft.body(memberIds), draft.goalListId)
        onDismiss()
    }
    val form: @Composable () -> Unit = {
        FormSection(
            "Name your goal",
            hint = if (kiosk) "A short, motivating title your family will see." else null,
            first = true,
        ) {
            TitleField(draft.title, titleFocus) { draft = draft.copy(title = it) }
        }

        FormSection(
            "Who's it for?",
            hint = if (lockedGroupId == null) {
                "Pick a goal list — the people in it share this goal."
            } else {
                "The group you're planning for — this goal joins it."
            },
        ) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(WF.spacing.sm),
                verticalArrangement = Arrangement.spacedBy(WF.spacing.sm),
            ) {
                GoalDraft.groupChoices(lists, lockedGroupId).forEach { list ->
                    GoalChip(
                        text = list.name,
                        selected = draft.goalListId == list.id,
                        onClick = { draft = draft.copy(goalListId = list.id) },
                        leading = { AvatarStack(list.members, size = 20.dp) },
                    )
                }
                if (allowNewGroup && lockedGroupId == null) {
                    NewGroupChip(onCreateList, Modifier.align(Alignment.CenterVertically))
                }
            }
        }

        FormSection("How do you measure it?", hint = "This shapes how progress is logged and shown.") {
            Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.md)) {
                MEASURES.chunked(if (kiosk) 2 else 1).forEach { line ->
                    Row(
                        Modifier.height(IntrinsicSize.Min),
                        horizontalArrangement = Arrangement.spacedBy(WF.spacing.md),
                    ) {
                        line.forEach { measure ->
                            MeasureCard(
                                measure = measure,
                                selected = draft.goalType == measure.key,
                                onClick = { draft = draft.selectMeasure(measure.key) },
                                modifier = Modifier.weight(1f).fillMaxHeight(),
                            )
                        }
                    }
                }

                when {
                    draft.isChecklist -> StepsEditor(
                        steps = draft.steps,
                        onChange = { draft = draft.copy(steps = it) },
                    )

                    draft.isHabit -> Row(
                        horizontalArrangement = Arrangement.spacedBy(WF.spacing.md),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CenteredNumberField(
                            value = draft.habitPer,
                            onValueChange = { draft = draft.copy(habitPer = it).reDeriveIfUntouched() },
                            modifier = Modifier.width(70.dp),
                            description = "Times",
                        )
                        Text("× a", style = WF.type.label, color = WF.colors.ink2)
                        listOf("day", "week", "month").forEach { period ->
                            GoalChip(
                                text = period,
                                selected = draft.habitPeriod == period,
                                onClick = { draft = draft.copy(habitPeriod = period) },
                            )
                        }
                    }

                    else -> Row(
                        horizontalArrangement = Arrangement.spacedBy(WF.spacing.md),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CenteredNumberField(
                            value = draft.target,
                            onValueChange = { draft = draft.copy(target = it).reDeriveIfUntouched() },
                            modifier = Modifier.width(90.dp),
                            description = "Target",
                        )
                        WaffledTextField(
                            value = draft.unit,
                            onValueChange = { draft = draft.copy(unit = it) },
                            placeholder = "hours",
                            modifier = Modifier.weight(1f),
                        )
                    }
                }

                ToggleRow(
                    emoji = "📅",
                    title = when {
                        draft.isChecklist -> "Finish by a date"
                        draft.isHabit -> "Keep it up until"
                        else -> "Set a deadline"
                    },
                    subtitle = "Optional",
                    checked = draft.hasDeadline,
                    onChange = { draft = draft.copy(hasDeadline = it) },
                )
                if (draft.hasDeadline) {
                    GoalDayChip(draft.deadline, onPick = { draft = draft.copy(deadline = it) })
                }

                // Shared-vs-each only matters once a measure with a per-person dimension is
                // chosen, and never for a checklist.
                if (!draft.isChecklist && (draft.selectedListIn(lists)?.members?.size ?: 0) > 1) {
                    SegmentedPair(
                        leftLabel = if (draft.isHabit) "One shared streak" else "One shared total",
                        rightLabel = if (draft.isHabit) "Each keeps their own" else "Each tracks their own",
                        leftSelected = draft.shared,
                        onLeft = { draft = draft.setSharedMode() },
                        onRight = { draft = draft.setEachMode() },
                    )
                    CountReveal(draft = draft, lists = lists, onChoose = { draft = draft.setCountChoice(it) })
                }
            }
        }

        FormSection("Category", hint = "Where this counts toward a balanced life.") {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(WF.spacing.sm),
                verticalArrangement = Arrangement.spacedBy(WF.spacing.sm),
            ) {
                GoalDraft.CATEGORIES.forEach { key ->
                    GoalChip(
                        text = "${goalCategoryEmoji(key)} ${GoalDraft.CATEGORY_LABELS[key] ?: key}",
                        selected = draft.category == key,
                        onClick = { draft = draft.copy(category = key) },
                        tint = goalCategoryColor(key),
                    )
                }
            }
        }

        FormSection("Extras", hint = "All optional. Turn on only what this goal needs.") {
            Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.lg)) {
                TierPicker(draft.tier, replaces, onPick = { draft = draft.withTier(it) })

                ToggleRow(
                    emoji = "🏆",
                    title = "Milestones & rewards",
                    subtitle = "Bonus stars at thresholds you set",
                    checked = draft.hasRewards,
                    onChange = { draft = draft.copy(hasRewards = it).reDeriveIfUntouched() },
                )
                if (draft.hasRewards) {
                    MilestoneEditor(
                        draft = draft,
                        onChange = { draft = draft.copy(milestones = it) },
                    )
                }

                // A checklist's progress comes from ticking steps, never from an event.
                if (!draft.isChecklist) {
                    ToggleRow(
                        emoji = "📅",
                        title = "Auto-count from calendar",
                        subtitle = "Matching events add progress automatically",
                        checked = draft.autoFromCalendar,
                        onChange = { draft = draft.copy(autoFromCalendar = it) },
                    )
                }

                // The Apple Health auto-fill row is gated off for this port; see the KDoc.
                if (HealthAutoFill.isAvailable) {
                    Text(
                        text = "Auto-fill from health data",
                        style = WF.type.label,
                        color = WF.colors.ink2,
                    )
                }

                Text(
                    text = "Rewards are off by default — goals stay about growth, not points. " +
                        "Turn them on per goal when a little extra motivation helps.",
                    style = WF.type.caption,
                    color = WF.colors.ink3,
                )
            }
        }
    }

    if (kiosk) {
        TabletEditor(draft, onDismiss, submit, form)
        return
    }

    Column(Modifier.fillMaxWidth().background(WF.colors.canvas).imePadding()) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 18.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = if (draft.isEditing) "Edit goal" else "New goal",
                style = WF.type.title,
                color = WF.colors.ink,
                modifier = Modifier.weight(1f),
            )
            TextButton(onClick = onDismiss) { Text("Cancel", color = WF.colors.ink2) }
        }
        GoalPreview(draft, Modifier.padding(start = 18.dp, end = 18.dp, top = 6.dp, bottom = WF.spacing.lg))

        Column(
            Modifier
                .weight(1f, fill = false)
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 18.dp, vertical = WF.spacing.sm),
            verticalArrangement = Arrangement.spacedBy(WF.spacing.xxl),
        ) {
            form()
        }

        Box(Modifier.fillMaxWidth().height(1.dp).background(WF.colors.hair))
        WaffledPrimaryCTA(
            label = if (draft.isEditing) "Save changes" else "Create goal",
            modifier = Modifier.padding(start = 18.dp, end = 18.dp, top = WF.spacing.lg, bottom = WF.spacing.md),
            isDisabled = !draft.canSave,
            onClick = submit,
        )
    }
}

/** The tablet's page: Cancel and Create on top, the form, and the preview beside or above it. */
@Composable
private fun TabletEditor(draft: GoalDraft, onDismiss: () -> Unit, onSubmit: () -> Unit, form: @Composable () -> Unit) {
    Column(Modifier.fillMaxSize().background(WF.colors.canvas)) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 18.dp, vertical = WF.spacing.md),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onDismiss) { Text("Cancel", style = WF.type.size(16.sp), color = WF.colors.primary) }
            Text(if (draft.isEditing) "Edit goal" else "New goal", style = WF.type.sectionTitle, color = WF.colors.ink)
            TextButton(onClick = onSubmit, enabled = draft.canSave) {
                Text(
                    if (draft.isEditing) "Save" else "Create",
                    style = WF.type.size(16.sp, FontWeight.SemiBold),
                    color = if (draft.canSave) WF.colors.primary else WF.colors.ink3,
                )
            }
        }
        BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
            val pane = GoalTabletLayout.previewPaneWidth(maxWidth.value)
            Row(Modifier.fillMaxSize()) {
                Column(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .verticalScroll(rememberScrollState())
                        .padding(horizontal = if (pane != null) 48.dp else 24.dp)
                        .padding(top = WF.spacing.sm, bottom = 56.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Column(
                        Modifier.widthIn(max = 620.dp).fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(WF.spacing.xxl),
                    ) {
                        if (pane == null) GoalPreview(draft)
                        form()
                    }
                }
                if (pane != null) {
                    Box(Modifier.width(1.dp).fillMaxHeight().background(WF.colors.hair))
                    GoalPreviewPane(draft, Modifier.width(pane.dp).fillMaxHeight())
                }
            }
        }
    }
}

/** How the goal will look on the family hub, pinned above the form as it is filled in. */
@Composable
private fun GoalPreview(draft: GoalDraft, modifier: Modifier = Modifier) {
    val featured = draft.tier != GoalDraft.Tier.Normal
    val shape = RoundedCornerShape(WF.radius.lg)
    val fill = if (featured) {
        Modifier.background(goalHeroBrush(listOf(WF.colors.primary, WF.colors.primaryD)), shape)
    } else {
        Modifier.background(WF.colors.card, shape).border(1.dp, WF.colors.hair2, shape)
    }
    Row(
        modifier.fillMaxWidth().wfShadow1(shape).then(fill).clip(shape).padding(13.dp),
        horizontalArrangement = Arrangement.spacedBy(13.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WaffledEmojiTile(
            emoji = "🎯",
            size = 24.dp,
            frame = 46.dp,
            background = if (featured) Color.White.copy(alpha = 0.18f) else WF.colors.dangerT,
            cornerRadius = 13.dp,
        )
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            if (featured) {
                GoalHeroPill(if (draft.tier == GoalDraft.Tier.Spotlight) "🌟 SPOTLIGHT" else "📌 PINNED")
            }
            Text(
                draft.previewTitle,
                style = WF.type.serif(17.sp),
                color = when {
                    featured -> Color.White
                    draft.title.isBlank() -> WF.colors.ink3
                    else -> WF.colors.ink
                },
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                draft.previewSubtitle,
                style = WF.type.size(11.5.sp, FontWeight.SemiBold),
                color = if (featured) Color.White.copy(alpha = 0.9f) else WF.colors.ink2,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        if (!draft.isChecklist) {
            GoalRing(
                value = 0f,
                size = 40.dp,
                lineWidth = 4.dp,
                stroke = Color.Transparent,
                track = if (featured) Color.White.copy(alpha = 0.3f) else WF.colors.panel,
            ) {
                Text("0", style = WF.type.serif(12.8.sp), color = if (featured) Color.White else WF.colors.ink3)
            }
        }
    }
}

/** The goal's name in the serif it will be shown in, which `WaffledTextField` cannot do. */
@Composable
private fun TitleField(value: String, focus: FocusRequester, onChange: (String) -> Unit) {
    val style = WF.type.serif(20.sp)
    BasicTextField(
        value = value,
        onValueChange = onChange,
        singleLine = true,
        textStyle = style.copy(color = WF.colors.ink),
        cursorBrush = SolidColor(WF.colors.primary),
        keyboardOptions = KeyboardOptions(capitalization = KeyboardCapitalization.Words),
        modifier = Modifier
            .fillMaxWidth()
            .focusRequester(focus)
            .wfField()
            .padding(horizontal = WF.spacing.xxl, vertical = WF.spacing.xl),
        decorationBox = { inner ->
            Box {
                if (value.isEmpty()) Text("1,000 Hours Outside", style = style, color = WF.colors.ink3)
                inner()
            }
        },
    )
}

private fun GoalDraft.selectedListIn(lists: List<GoalsApi.GoalList>): GoalsApi.GoalList? =
    lists.firstOrNull { it.id == goalListId }

private data class Measure(val key: String, val emoji: String, val title: String, val description: String)

private val MEASURES = listOf(
    Measure("total", "⏱️", "Total amount", "Adds up — can split (hours, miles)"),
    Measure("count", "🔢", "Count", "Whole things (books, parks)"),
    Measure("habit", "🔁", "Habit", "Once a day, on a cadence"),
    Measure("checklist", "🪜", "Checklist", "Named steps you tick off"),
)

@Composable
private fun FormSection(
    title: String,
    hint: String? = null,
    first: Boolean = false,
    content: @Composable () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.lg)) {
        if (!first) Box(Modifier.fillMaxWidth().height(1.dp).background(WF.colors.hair2))
        Text(text = title, style = WF.type.cardTitle, color = WF.colors.ink)
        if (hint != null) {
            Text(text = hint, style = WF.type.caption, color = WF.colors.ink3)
        }
        content()
    }
}

@Composable
private fun MeasureCard(measure: Measure, selected: Boolean, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        modifier
            .fillMaxWidth()
            .background(if (selected) WF.colors.primary.copy(alpha = 0.08f) else WF.colors.card, shape)
            .border(if (selected) 1.5.dp else 1.dp, if (selected) WF.colors.primary else WF.colors.hair, shape)
            .clip(shape)
            .clickable(onClick = onClick)
            .padding(WF.spacing.lg),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WaffledEmojiTile(emoji = measure.emoji)
        Column(Modifier.weight(1f)) {
            Text(measure.title, style = WF.type.label, color = WF.colors.ink)
            Text(measure.description, style = WF.type.caption, color = WF.colors.ink3)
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

@Composable
private fun ToggleRow(
    emoji: String,
    title: String,
    subtitle: String,
    checked: Boolean,
    onChange: (Boolean) -> Unit,
) {
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WaffledEmojiTile(emoji = emoji, size = 17.dp, frame = 34.dp, cornerRadius = 10.dp)
        Column(Modifier.weight(1f)) {
            Text(title, style = WF.type.label, color = WF.colors.ink)
            Text(subtitle, style = WF.type.caption, color = WF.colors.ink3)
        }
        WaffledSwitch(
            checked = checked,
            onCheckedChange = onChange,
        )
    }
}

@Composable
private fun SegmentedPair(
    leftLabel: String,
    rightLabel: String,
    leftSelected: Boolean,
    onLeft: () -> Unit,
    onRight: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.panel, RoundedCornerShape(WF.radius.pill))
            .padding(4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        SegmentButton(leftLabel, leftSelected, Modifier.weight(1f), onLeft)
        SegmentButton(rightLabel, !leftSelected, Modifier.weight(1f), onRight)
    }
}

@Composable
private fun SegmentButton(label: String, selected: Boolean, modifier: Modifier, onClick: () -> Unit) {
    val shape = RoundedCornerShape(WF.radius.pill)
    Box(
        modifier
            .background(if (selected) WF.colors.card else Color.Transparent, shape)
            .clip(shape)
            .clickable(onClick = onClick)
            .padding(vertical = 9.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = label,
            style = TextStyle(
                fontSize = 12.5.sp,
                fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
            ),
            color = if (selected) WF.colors.ink else WF.colors.ink2,
            maxLines = 1,
        )
    }
}

/** The measure-aware "how does a group entry add up?" choice. */
@Composable
private fun CountReveal(
    draft: GoalDraft,
    lists: List<GoalsApi.GoalList>,
    onChoose: (String) -> Unit,
) {
    if (!draft.shared) return
    if (draft.goalType != "total" && draft.goalType != "count") return
    val people = draft.selectedListIn(lists)?.members?.size ?: 0

    val options = if (draft.goalType == "total") {
        listOf("full" to "👥 Everyone's counts fully", "split" to "➗ Split across who took part")
    } else {
        listOf("each" to "👥 Count it for each person", "once" to "✅ Count the activity once")
    }

    Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.md)) {
        Text(
            text = "When a shared activity includes more than one person…",
            style = WF.type.size(13.5.sp, FontWeight.Bold),
            color = WF.colors.ink,
        )
        Text(
            text = "How should a group entry add up toward the total?",
            style = WF.type.size(12.sp, FontWeight.Medium),
            color = WF.colors.ink3,
        )
        options.forEach { (key, label) ->
            val selected = draft.countChoice == key
            val shape = RoundedCornerShape(WF.radius.md)
            Row(
                Modifier
                    .fillMaxWidth()
                    .background(WF.colors.card, shape)
                    .border(if (selected) 1.5.dp else 1.dp, if (selected) WF.colors.primary else WF.colors.hair, shape)
                    .clip(shape)
                    .clickable { onChoose(key) }
                    .padding(WF.spacing.xl),
                horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(Modifier.weight(1f)) {
                    Text(label, style = WF.type.label, color = WF.colors.ink)
                    Text(
                        text = countExample(draft, key, people),
                        style = WF.type.caption,
                        color = WF.colors.ink2,
                    )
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
        WorkedBox(workedExample(draft, draft.selectedListIn(lists)?.members?.map { it.name }.orEmpty()))
    }
}

/** The chosen way of counting, played out with the group's own names. */
@Composable
private fun WorkedBox(example: WorkedExample) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.card2, shape)
            .border(1.dp, WF.colors.hair2, shape)
            .padding(horizontal = 15.dp, vertical = 13.dp),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WaffledEmojiTile(
            emoji = example.emoji,
            size = 17.dp,
            frame = 34.dp,
            background = WF.colors.primary.copy(alpha = 0.12f),
            cornerRadius = 10.dp,
        )
        val strong = SpanStyle(fontWeight = FontWeight.Black, color = WF.colors.ink)
        Text(
            buildAnnotatedString {
                append(example.lead)
                withStyle(strong) { append(example.delta) }
                append(example.tail)
            },
            style = WF.type.size(12.5.sp, FontWeight.SemiBold),
            color = WF.colors.ink2,
        )
    }
}

/** The worked example under each counting choice, in the goal's own unit. */
internal fun countExample(draft: GoalDraft, choice: String, people: Int): String {
    val unit = draft.countingUnit
    val singular = UnitNames.singular(unit)
    val n = maxOf(2, people)
    return when (choice) {
        "full" -> "2 people, 1 $singular each → +2 $unit"
        "split" -> "1 $singular together, 2 people → +1 $singular, ½ each"
        "each" -> "$n at once → +$n (one each)"
        else -> "$n at once → +1, they're just who came"
    }
}

@Composable
private fun TierPicker(tier: GoalDraft.Tier, replaces: String?, onPick: (GoalDraft.Tier) -> Unit) {
    val tiers = GoalDraft.Tier.entries
    Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.md)) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            WaffledEmojiTile(emoji = "🌟", size = 17.dp, frame = 34.dp, cornerRadius = 10.dp)
            Column(Modifier.weight(1f)) {
                Text("Spotlight & pinned", style = WF.type.label, color = WF.colors.ink)
                Text(
                    "How prominent this goal is on the home screen and goals list",
                    style = WF.type.caption,
                    color = WF.colors.ink3,
                )
            }
        }
        SegmentedRow(
            options = tiers.map {
                when (it) {
                    GoalDraft.Tier.Spotlight -> "🌟 Spotlight"
                    GoalDraft.Tier.Pinned -> "📌 Pinned"
                    GoalDraft.Tier.Normal -> "Normal"
                }
            },
            selectedIndex = tiers.indexOf(tier),
            onSelect = { onPick(tiers[it]) },
        )
        Text(
            text = when (tier) {
                GoalDraft.Tier.Spotlight ->
                    "The one big hero card for this list — only one goal can be the spotlight."

                GoalDraft.Tier.Pinned -> "Pinned to the top of the goals list, above the rest."
                GoalDraft.Tier.Normal -> "Lives in the goals list with everything else."
            },
            style = WF.type.caption,
            color = WF.colors.ink3,
        )
        if (tier == GoalDraft.Tier.Spotlight && replaces != null) {
            Text(
                text = "Replaces “$replaces” as this list’s spotlight (it becomes Pinned).",
                style = WF.type.size(12.sp, FontWeight.SemiBold),
                color = WF.colors.ink3,
            )
        }
    }
}

@Composable
private fun StepsEditor(steps: List<GoalDraft.StepDraft>, onChange: (List<GoalDraft.StepDraft>) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.sm)) {
        steps.forEachIndexed { index, step ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(WF.spacing.sm),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(
                    Modifier
                        .size(width = 26.dp, height = 38.dp)
                        .background(WF.colors.panel, RoundedCornerShape(WF.radius.sm)),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("${index + 1}", style = WF.type.micro, color = WF.colors.ink3)
                }
                WaffledTextField(
                    value = step.label,
                    onValueChange = { label ->
                        onChange(steps.mapIndexed { i, s -> if (i == index) s.copy(label = label) else s })
                    },
                    placeholder = "Step ${index + 1}",
                    modifier = Modifier.weight(1f),
                )
                if (steps.size > 1) {
                    Icon(
                        imageVector = Icons.Filled.RemoveCircle,
                        contentDescription = "Remove step ${index + 1}",
                        tint = WF.colors.ink3,
                        modifier = Modifier
                            .size(20.dp)
                            .clickable { onChange(steps.filterIndexed { i, _ -> i != index }) },
                    )
                }
            }
        }
        AddRowButton("Add step") { onChange(steps + GoalDraft.StepDraft()) }
    }
}

@Composable
private fun MilestoneEditor(draft: GoalDraft, onChange: (List<GoalDraft.MilestoneDraft>) -> Unit) {
    val hint = when (draft.goalType) {
        "habit" -> "Number = 🔥 streak days (e.g. 30 → reward at a 30-day streak)"
        "checklist" -> "Number = % complete — enter 80 for 80% (100 = all steps done)"
        else -> {
            val unit = draft.unit.trim()
            val noun = unit.ifEmpty { "amount" }
            val example = if (unit.isEmpty()) "500" else "500 $unit"
            "Number = $noun reached (e.g. 500 → reward at $example)"
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.sm)) {
        Text(hint, style = WF.type.caption, color = WF.colors.ink3)
        draft.milestones.forEachIndexed { index, m ->
            Row(
                horizontalArrangement = Arrangement.spacedBy(WF.spacing.sm),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                WaffledTextField(
                    value = m.emoji,
                    onValueChange = { emoji ->
                        onChange(draft.milestones.mapIndexed { i, x -> if (i == index) x.copy(emoji = emoji) else x })
                    },
                    modifier = Modifier.width(58.dp),
                )
                WaffledTextField(
                    value = m.threshold,
                    onValueChange = { t ->
                        onChange(draft.milestones.mapIndexed { i, x -> if (i == index) x.copy(threshold = t) else x })
                    },
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                    modifier = Modifier.width(78.dp),
                )
                WaffledTextField(
                    value = m.reward,
                    onValueChange = { r ->
                        onChange(draft.milestones.mapIndexed { i, x -> if (i == index) x.copy(reward = r) else x })
                    },
                    placeholder = "reward",
                    modifier = Modifier.weight(1f),
                )
                Icon(
                    imageVector = Icons.Filled.RemoveCircle,
                    contentDescription = "Remove milestone",
                    tint = WF.colors.ink3,
                    modifier = Modifier
                        .size(20.dp)
                        .clickable { onChange(draft.milestones.filterIndexed { i, _ -> i != index }) },
                )
            }
        }
        AddRowButton("Add milestone") {
            onChange(draft.milestones + GoalDraft.MilestoneDraft(threshold = "0"))
        }
    }
}

@Composable
private fun AddRowButton(label: String, onClick: () -> Unit) {
    Row(
        Modifier
            .clip(RoundedCornerShape(WF.radius.pill))
            .clickable(onClick = onClick)
            .padding(vertical = 6.dp, horizontal = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Filled.Add,
            contentDescription = null,
            tint = WF.colors.ai,
            modifier = Modifier.size(14.dp),
        )
        Text(label, style = WF.type.bodySmall, color = WF.colors.ai)
    }
}
