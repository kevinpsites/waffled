package app.waffled.feature.goals

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.AddCircle
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.tooling.preview.Preview
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.AvatarFromHex
import app.waffled.core.design.DismissibleErrorBanner
import app.waffled.core.design.FamilyColor
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.WaffledTheme
import app.waffled.core.design.wfField
import app.waffled.core.model.GoalPoint
import app.waffled.core.model.GoalSeries
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.model.Person
import java.time.LocalDate
import kotlinx.coroutines.launch

/**
 * One goal's detail — the hero ring, the primary actions, the checklist steps, the data
 * view, the milestone ladder, the recent-activity log and delete. The port of the iOS
 * `GoalDetailView`; on a tablet ([kiosk]) the data view stands beside the history.
 *
 * ## The data-view slot
 *
 * The eight visualisations live in `feature:goalcharts`, which this module does not depend
 * on. They meet at [GoalSeries] in `core:model`: this screen DERIVES the series (see
 * [GoalSeriesBuilder]) and hands it to a host-supplied slot —
 *
 * ```
 * dataView: @Composable (GoalSeries, HouseholdWeekStart) -> Unit
 * ```
 *
 * The week start rides along because the week, month, consistency and year views cut on
 * the HOUSEHOLD's first day; the host passes it as the switcher's `firstDay`.
 *
 * — so the integrator passes the real switcher and this module's own previews pass a
 * placeholder. The series is computed once per load in [GoalDetailModel], never in a
 * render pass.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GoalDetailScreen(
    model: GoalDetailModel,
    /** The signed-in person — the source of the `goal.manage` gate. */
    me: Person?,
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    /** Open the calendar's event editor pre-linked to this goal. */
    onScheduleEvent: ((goalId: String, participantIds: List<String>) -> Unit)? = null,
    /**
     * `HouseholdWeekStart.of(...)` / `parse(sync.householdWeekStart.value)`; null until the
     * household row arrives, which draws Sunday-first like the server's default.
     */
    householdWeekStart: HouseholdWeekStart? = null,
    /** Household members, for making a new group from the editor. */
    members: List<Person> = emptyList(),
    /** The host-supplied visualisation. Defaults to nothing at all. */
    dataView: @Composable (GoalSeries, HouseholdWeekStart) -> Unit = { _, _ -> },
    kiosk: Boolean = false,
) {
    val state by model.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val canManage = GoalsAccess.canManage(me)

    var logging by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf(false) }
    var editEntry by remember { mutableStateOf<GoalsApi.GoalDetail.LogEntry?>(null) }
    var confirmDelete by remember { mutableStateOf(false) }
    var refreshing by remember { mutableStateOf(false) }
    var creatingList by remember { mutableStateOf(false) }
    // A group made from inside the editor, which the editor then selects.
    var newGroupId by remember(editing) { mutableStateOf<String?>(null) }

    LaunchedEffect(model.goal.id) { model.load() }

    val detail = state.detail
    val goalType = detail?.goalType ?: model.goal.goalType
    val isChecklist = goalType == "checklist"
    val unit = model.unit
    val target = model.target
    val progress = model.progress

    Column(
        modifier
            .fillMaxSize()
            .background(WF.colors.canvas),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .statusBarsPadding()
                .padding(horizontal = WF.spacing.xxl, vertical = WF.spacing.lg),
            horizontalArrangement = Arrangement.spacedBy(WF.spacing.md),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                contentDescription = "Back",
                tint = WF.colors.ink,
                modifier = Modifier
                    .size(30.dp)
                    .clip(CircleShape)
                    .clickable(onClick = onBack)
                    .padding(4.dp),
            )
            Text(
                text = model.goal.title,
                style = WF.type.sectionTitle,
                color = WF.colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (canManage && detail != null) {
                Text(
                    "Edit",
                    style = WF.type.size(16.sp, FontWeight.SemiBold),
                    color = WF.colors.primary,
                    modifier = Modifier
                        .clip(RoundedCornerShape(WF.radius.sm))
                        .clickable { editing = true }
                        .padding(horizontal = WF.spacing.xs, vertical = WF.spacing.xs),
                )
            }
            Icon(
                imageVector = Icons.Filled.Add,
                contentDescription = "Log progress",
                tint = WF.colors.primary,
                modifier = Modifier
                    .size(32.dp)
                    .clip(CircleShape)
                    .clickable { logging = true }
                    .padding(4.dp),
            )
        }

        // The host's visualisation, fed the already-derived series.
        val chart: @Composable () -> Unit = { dataView(state.series, householdWeekStart ?: HouseholdWeekStart.Sunday) }
        val history: @Composable () -> Unit = {
            if (!detail?.milestones.isNullOrEmpty()) {
                MilestoneCard(milestones = detail.milestones, displayed = model.displayed)
            }
            RecentActivityCard(
                entries = detail?.recent.orEmpty(),
                unit = unit,
                // A checklist's "entries" are step ticks, managed by the step rows above.
                canEdit = !isChecklist,
                onEdit = { editEntry = it },
            )
        }

        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                refreshing = true
                scope.launch {
                    model.load()
                    refreshing = false
                }
            },
            modifier = Modifier
                .fillMaxSize()
                .then(if (kiosk) Modifier.recalculateWindowInsets().navigationBarsPadding() else Modifier),
        ) {
            Column(
                Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = WF.spacing.xxl)
                    .padding(bottom = if (kiosk) 24.dp else WF.spacing.tabBarClearance),
                verticalArrangement = Arrangement.spacedBy(WF.spacing.xxl),
            ) {
                if (state.error) {
                    DismissibleErrorBanner(
                        message = "Couldn't reach the server.",
                        onDismiss = model::dismissError,
                    )
                }

                DetailHero(
                    title = model.goal.title,
                    category = detail?.category,
                    displayed = model.displayed,
                    unit = unit,
                    thisWeek = detail?.thisWeek ?: 0.0,
                    currentPlan = detail?.currentPlan,
                    laterPlans = detail?.laterPlans.orEmpty(),
                    subtitle = heroSubtitle(detail, model.goal),
                )

                // Logging is the primary action, so it gets a full-width button rather than
                // hiding in the header.
                // Everyone has ticked the habit off today. Still opens: the sheet backdates a
                // missed day.
                val habitDoneToday = GoalDisplay.doneToday(
                    model.displayed,
                    GoalDisplay.logWho(model.displayed, model.participants.map { it.personId }.toSet()),
                )
                val logAction: @Composable (Modifier) -> Unit = { m ->
                    PrimaryAction(
                        label = if (habitDoneToday) "Done for today" else "Log progress",
                        icon = if (habitDoneToday) Icons.Filled.CheckCircle else Icons.Filled.AddCircle,
                        modifier = m.alpha(if (habitDoneToday) 0.65f else 1f),
                        onClick = { logging = true },
                    )
                }
                val scheduleAction: (@Composable (Modifier) -> Unit)? =
                    if (detail?.autoFromCalendar == true && onScheduleEvent != null) {
                        { m ->
                            SecondaryAction(
                                label = scheduleLabel(unit),
                                modifier = m,
                                onClick = { onScheduleEvent(model.goal.id, model.participants.map { it.personId }) },
                            )
                        }
                    } else {
                        null
                    }
                if (kiosk) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        logAction(Modifier.weight(1f))
                        scheduleAction?.invoke(Modifier.weight(1f))
                    }
                } else {
                    logAction(Modifier)
                    scheduleAction?.invoke(Modifier)
                }

                if (isChecklist && !detail?.steps.isNullOrEmpty()) {
                    DetailCard {
                        SectionLabel("Steps")
                        detail.steps.forEach { step ->
                            StepRow(step, boxed = false) { scope.launch { model.tickStep(step.id, !step.done) } }
                        }
                    }
                }

                if (kiosk) {
                    BoxWithConstraints(Modifier.fillMaxWidth()) {
                        if (GoalTabletLayout.pairsCards(maxWidth.value)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(16.dp)) {
                                CardStack(Modifier.weight(1f), chart)
                                CardStack(Modifier.weight(1f), history)
                            }
                        } else {
                            CardStack(Modifier.fillMaxWidth()) {
                                chart()
                                history()
                            }
                        }
                    }
                } else {
                    chart()
                    history()
                }

                if (state.loading && detail == null) WaffledLoading()

                if (canManage) {
                    Text(
                        text = if (confirmDelete) "Tap again to delete this goal" else "Delete goal",
                        style = WF.type.label,
                        color = if (confirmDelete) WF.colors.primary else WF.colors.ink3,
                        modifier = Modifier
                            .clip(RoundedCornerShape(WF.radius.sm))
                            .clickable {
                                if (confirmDelete) {
                                    scope.launch { if (model.delete()) onBack() }
                                } else {
                                    confirmDelete = true
                                }
                            }
                            .padding(vertical = WF.spacing.sm, horizontal = WF.spacing.xxs),
                    )
                }
            }
        }
    }

    if (logging) {
        // Hand the sheet the freshly-loaded participants and unit: the screen can be
        // reached from a lightweight goal (the person spotlight carries neither).
        val logGoal = logGoalFor(model.goal, detail)
        ModalBottomSheet(
            onDismissRequest = { logging = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = WF.colors.canvas,
        ) {
            // This goal's own most-used notes, from one person's history. Best-effort: a
            // failure keeps what is showing.
            var noteSuggestions by remember(model.goal.id) { mutableStateOf(emptyList<String>()) }
            var who by remember(model.goal.id) { mutableStateOf(emptySet<String>()) }
            val focus = noteFocus(who, me?.id)
            LaunchedEffect(model.goal.id, focus) {
                runCatching { model.api.noteSuggestions(model.goal.id, focus) }
                    .getOrNull()?.let { noteSuggestions = it }
            }
            var freshLoggedTodayBy by remember(model.goal.id) { mutableStateOf<List<String>?>(null) }
            LaunchedEffect(model.goal.id) {
                if (goalType == "habit") {
                    freshLoggedTodayBy = runCatching { model.api.goalDetail(model.goal.id).loggedTodayBy }.getOrNull()
                }
            }
            GoalLogSheet(
                goal = logGoal,
                freshLoggedTodayBy = freshLoggedTodayBy,
                // The household's today, off the series the server built — not the
                // DEVICE's date, which drifts across a timezone boundary.
                today = state.series.today ?: LocalDate.now(),
                noteSuggestions = noteSuggestions,
                steps = detail?.steps.orEmpty(),
                stepsLoaded = detail != null,
                onWhoChange = { who = it },
                onTickStep = { step, done -> scope.launch { model.tickStep(step.id, done) } },
                onDismiss = { logging = false },
                onSave = { amount, hours, minutes, ids, note, loggedOn ->
                    scope.launch { model.log(amount, ids, note, loggedOn, hours, minutes) }
                },
            )
        }
    }

    if (editing && detail != null) {
        GoalEditorHost(kiosk, onDismiss = { editing = false }) {
            GoalCreateSheet(
                lists = state.lists,
                initial = GoalDraft.from(detail),
                onDismiss = { editing = false },
                onCreateList = { creatingList = true },
                newGroupId = newGroupId,
                loadGoals = { model.api.goalsIn(it) },
                editingId = model.goal.id,
                kiosk = kiosk,
                onSubmit = { body, _ -> scope.launch { model.update(body) } },
            )
        }
    }

    if (creatingList) {
        ModalBottomSheet(
            onDismissRequest = { creatingList = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = WF.colors.canvas,
        ) {
            GoalListCreateSheet(
                api = model.api,
                members = members,
                onDismiss = { creatingList = false },
                onCreated = { id ->
                    newGroupId = id
                    scope.launch { model.loadLists() }
                },
            )
        }
    }

    editEntry?.let { entry ->
        ModalBottomSheet(
            onDismissRequest = { editEntry = null },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = WF.colors.canvas,
        ) {
            GoalEntryEditSheet(
                entry = entry,
                today = state.series.today ?: LocalDate.now(),
                participants = model.participants,
                goalType = goalType,
                unit = unit,
                onDismiss = { editEntry = null },
                onSave = { p -> model.editEntry(entry.id, p.amount, p.personIds, p.note, p.loggedOn) },
                onDelete = { model.deleteEntry(entry.id) },
            )
        }
    }
}

/** "Started Jan 1 · 22% complete · 🔥 4-day streak · by Dec 31". */
internal fun heroSubtitle(detail: GoalsApi.GoalDetail?, fallback: GoalsApi.Goal): String {
    val parts = mutableListOf<String>()
    detail?.createdAt?.takeIf { it.isNotBlank() }?.let { parts.add("Started ${monthDay(it)}") }
    val displayed: GoalDisplayable = detail ?: fallback
    val pct = (GoalDisplay.fraction(displayed) * 100).toInt()
    // A habit's percent is of THIS period's cadence, so say which window.
    parts.add("$pct% ${GoalDisplay.periodLabel(displayed) ?: "complete"}")
    val streak = detail?.streakDays ?: fallback.streakDays
    if (streak > 0) parts.add("🔥 $streak-day streak")
    (detail?.deadline ?: fallback.deadline)?.let { parts.add("by ${monthDay(it)}") }
    // Surface that this goal fills itself from health data configured on another platform.
    HealthAutoFill.linkedBadge(detail?.healthMetric ?: fallback.healthMetric)?.let(parts::add)
    return parts.joinToString(" · ")
}

@Composable
private fun DetailHero(
    title: String,
    category: String?,
    displayed: GoalDisplayable,
    unit: String?,
    thisWeek: Double,
    currentPlan: GoalsApi.Goal.WeekTarget?,
    laterPlans: List<GoalsApi.Goal.WeekTarget>,
    subtitle: String,
) {
    val fraction = GoalDisplay.fraction(displayed).toFloat()
    val shape = RoundedCornerShape(WF.radius.lg)
    Row(
        Modifier
            .fillMaxWidth()
            .background(goalHeroBrush(WF.colors.heroGreen), shape)
            .clip(shape)
            .padding(WF.spacing.xxl),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.xl),
        verticalAlignment = Alignment.Top,
    ) {
        GoalRing(
            value = fraction,
            size = 104.dp,
            lineWidth = 9.dp,
            stroke = Color.White,
            track = Color.White.copy(alpha = 0.25f),
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text(
                    text = ringFmt(GoalDisplay.progress(displayed)),
                    style = TextStyle(fontSize = 26.sp, fontWeight = FontWeight.Black),
                    color = Color.White,
                    maxLines = 1,
                )
                Text(
                    text = GoalDisplay.targetCaption(displayed, unit, ::ringFmt),
                    style = TextStyle(fontSize = 9.sp, fontWeight = FontWeight.Bold),
                    color = Color.White.copy(alpha = 0.85f),
                    maxLines = 1,
                )
            }
        }
        Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.xs)) {
            GoalHeroPill(
                category?.let { "${goalCategoryEmoji(it)} ${it.replaceFirstChar(Char::uppercase)}" }
                    ?: "⭐ Featured",
            )
            Text(title, style = WF.type.sectionTitle, color = Color.White, maxLines = 3)
            Text(
                text = subtitle,
                style = TextStyle(fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold),
                color = Color.White.copy(alpha = 0.9f),
            )
            Spacer(Modifier.height(WF.spacing.xxs))
            Row(horizontalArrangement = Arrangement.spacedBy(WF.spacing.xxs)) {
                Text(
                    text = "THIS WEEK",
                    style = TextStyle(fontSize = 9.sp, fontWeight = FontWeight.Black),
                    color = Color.White.copy(alpha = 0.8f),
                )
                Text(
                    // A week planned in Weekly Planning reads against its own target.
                    text = currentPlan?.let { GoalDisplay.weekPlanAmount(it, unit) }
                        ?: "${goalFmt(thisWeek)}${unit?.let { " $it" }.orEmpty()}",
                    style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Black),
                    color = Color.White,
                )
            }
            laterPlans.forEach { plan ->
                Text(
                    text = GoalDisplay.weekPlanLabel(plan, unit),
                    style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Bold),
                    color = Color.White.copy(alpha = 0.88f),
                )
            }
        }
    }
}

@Composable
private fun PrimaryAction(
    label: String,
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        modifier
            .fillMaxWidth()
            .background(goalHeroBrush(WF.colors.heroGreen), shape)
            .clip(shape)
            .clickable(onClick = onClick)
            .padding(vertical = 13.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = Color.White, modifier = Modifier.size(16.dp))
        Spacer(Modifier.width(WF.spacing.xs))
        Text(label, style = WF.type.size(14.5.sp, FontWeight.Bold), color = Color.White)
    }
}

@Composable
private fun CardStack(modifier: Modifier, content: @Composable () -> Unit) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(16.dp)) { content() }
}

@Composable
private fun SecondaryAction(label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        modifier
            .fillMaxWidth()
            .background(WF.colors.ai.copy(alpha = 0.08f), shape)
            .border(1.dp, WF.colors.ai.copy(alpha = 0.25f), shape)
            .clip(shape)
            .clickable(onClick = onClick)
            .padding(vertical = 13.dp),
        horizontalArrangement = Arrangement.Center,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Filled.CalendarMonth,
            contentDescription = null,
            tint = WF.colors.ai,
            modifier = Modifier.size(15.dp),
        )
        Spacer(Modifier.width(WF.spacing.xs))
        Text(label, style = WF.type.size(14.5.sp, FontWeight.Bold), color = WF.colors.ai)
    }
}

@Composable
private fun DetailCard(content: @Composable () -> Unit) {
    Column(
        Modifier
            .fillMaxWidth()
            .wfField()
            .padding(WF.spacing.xxl),
        verticalArrangement = Arrangement.spacedBy(WF.spacing.lg),
    ) {
        content()
    }
}

@Composable
private fun MilestoneCard(milestones: List<GoalsApi.GoalDetail.Milestone>, displayed: GoalDisplayable) {
    val firstUnreached = milestones.indexOfFirst { !it.reached }
    DetailCard {
        Text("Milestones", style = WF.type.size(15.sp, FontWeight.Bold), color = WF.colors.ink)
        Column {
            milestones.forEachIndexed { index, m ->
                val isNow = index == firstUnreached
                val reachedTint = FamilyColor.Person3.solid
                if (index > 0) RowDivider()
                Row(
                    Modifier.fillMaxWidth().padding(vertical = 7.dp),
                    horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(
                        Modifier
                            .size(34.dp)
                            .background(
                                when {
                                    m.reached -> reachedTint.copy(alpha = 0.18f)
                                    isNow -> WF.colors.primary.copy(alpha = 0.12f)
                                    else -> WF.colors.panel
                                },
                                CircleShape,
                            )
                            .border(
                                1.5.dp,
                                when {
                                    m.reached -> reachedTint
                                    isNow -> WF.colors.primary
                                    else -> Color.Transparent
                                },
                                CircleShape,
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(m.emoji ?: "⛳", style = TextStyle(fontSize = 16.sp))
                    }
                    Text(
                        text = m.label ?: goalFmt(m.threshold),
                        style = WF.type.fieldTitle,
                        color = if (m.reached || isNow) WF.colors.ink else WF.colors.ink2,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        text = when {
                            m.reached -> "reached"
                            isNow -> GoalDisplay.milestoneToGo(displayed, m.threshold, ::goalFmt)
                            else -> m.rewardText ?: "—"
                        },
                        style = WF.type.size(12.sp, FontWeight.SemiBold),
                        color = when {
                            m.reached -> reachedTint
                            isNow -> WF.colors.primary
                            else -> WF.colors.ink3
                        },
                        maxLines = 1,
                    )
                }
            }
        }
    }
}

@Composable
private fun RowDivider() {
    Box(Modifier.fillMaxWidth().height(1.dp).background(WF.colors.hair))
}

@Composable
private fun RecentActivityCard(
    entries: List<GoalsApi.GoalDetail.LogEntry>,
    unit: String?,
    canEdit: Boolean,
    onEdit: (GoalsApi.GoalDetail.LogEntry) -> Unit,
) {
    DetailCard {
        Text("Recent activity", style = WF.type.size(15.sp, FontWeight.Bold), color = WF.colors.ink)
        if (entries.isEmpty()) {
            Text(
                text = "No activity yet — log some progress.",
                style = WF.type.bodySmall,
                color = WF.colors.ink3,
            )
            return@DetailCard
        }
        Column {
            entries.forEachIndexed { index, log ->
                if (index > 0) RowDivider()
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(WF.radius.sm))
                        .clickable(enabled = canEdit) { onEdit(log) }
                        .padding(vertical = WF.spacing.sm),
                    horizontalArrangement = Arrangement.spacedBy(WF.spacing.md),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = weekday(log.dateKey),
                        style = WF.type.micro,
                        color = WF.colors.ink3,
                        modifier = Modifier.width(34.dp),
                    )
                    if (log.participants.isEmpty()) {
                        AvatarFromHex(colorHex = null, emoji = "🙂", size = 24.dp)
                    } else {
                        Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                            log.participants.take(4).forEach { p ->
                                AvatarFromHex(
                                    colorHex = p.colorHex,
                                    emoji = p.avatarEmoji ?: "🙂",
                                    size = 24.dp,
                                )
                            }
                        }
                    }
                    Text(
                        text = log.note?.takeIf { it.isNotBlank() } ?: "Logged progress",
                        style = WF.type.size(13.sp, FontWeight.SemiBold),
                        color = WF.colors.ink,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        modifier = Modifier.weight(1f),
                    )
                    Text(
                        text = "+${goalFmt(log.amount)} ${goalUnitLabel(unit, log.amount)}".trimEnd(),
                        style = WF.type.size(13.sp, FontWeight.Bold),
                        color = FamilyColor.Person3.solid,
                    )
                    if (canEdit) {
                        Icon(
                            imageVector = Icons.AutoMirrored.Filled.KeyboardArrowRight,
                            contentDescription = "Edit entry",
                            tint = WF.colors.ink3,
                            modifier = Modifier.size(16.dp),
                        )
                    }
                }
            }
        }
    }
}

/** "Fri" from the entry's HOUSEHOLD-bucketed day key, never a re-parse of `loggedAt`. */
private fun weekday(dateKey: String): String {
    val day = GoalDateKey.parseOrNull(dateKey) ?: return ""
    return day.dayOfWeek.getDisplayName(
        java.time.format.TextStyle.SHORT,
        java.util.Locale.getDefault(),
    )
}

// ---------------------------------------------------------------------------
// Previews — the data-view slot gets a placeholder here, because the real eight
// visualisations live in `feature:goalcharts`, which this module cannot see.
// ---------------------------------------------------------------------------

/** The stand-in this module's previews pass for [GoalDetailScreen]'s `dataView` slot. */
@Composable
fun GoalSeriesPlaceholder(series: GoalSeries) {
    Column(
        Modifier
            .fillMaxWidth()
            .wfField()
            .padding(WF.spacing.xxl),
        verticalArrangement = Arrangement.spacedBy(WF.spacing.sm),
    ) {
        SectionLabel("Data view")
        Text(
            text = "${series.points.size} points · ${series.byDay.size} days · " +
                "total ${goalFmt(series.total)}${series.unit.let { if (it.isEmpty()) "" else " $it" }}",
            style = WF.type.bodySmall,
            color = WF.colors.ink2,
        )
        Text(
            text = "The visualisation is supplied by the host (feature:goalcharts).",
            style = WF.type.caption,
            color = WF.colors.ink3,
        )
    }
}

@Preview(name = "Data view slot", showBackground = true)
@Composable
private fun GoalSeriesPlaceholderPreview() {
    WaffledTheme {
        Box(Modifier.background(WF.colors.canvas).padding(WF.spacing.xxl)) {
            GoalSeriesPlaceholder(
                GoalSeries(
                    points = listOf(
                        GoalPoint(LocalDate.of(2026, 7, 15), 3.0, "p1"),
                        GoalPoint(LocalDate.of(2026, 7, 17), 5.0, "p1"),
                    ),
                    target = 100,
                    unit = "hours",
                ),
            )
        }
    }
}
