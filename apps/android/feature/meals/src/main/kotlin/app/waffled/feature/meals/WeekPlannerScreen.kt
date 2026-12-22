package app.waffled.feature.meals

import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.DashedAddTile
import app.waffled.core.design.DismissibleErrorBanner
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledCard
import app.waffled.core.design.WaffledFilterPill
import app.waffled.core.design.WaffledLoading
import kotlinx.coroutines.launch

private val RowLabelWidth = 84.dp

/**
 * Room for a stacked pick box with its two 44dp buttons and for "Start cooking". A narrower
 * tablet draws the phone's day cards under the tablet header instead.
 */
private val MinGridColumn = 128.dp

/**
 * The Plan week. A tablet draws a meal by day grid: dinner plus whichever meals the week
 * uses; a phone draws day cards the same way. Dragging a meal onto another day swaps them.
 */
@Composable
internal fun WeekPlannerScreen(
    model: WeekPlannerModel,
    host: PlanHost,
    onMode: (PlanMode) -> Unit,
    kiosk: Boolean,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    val state = rememberPlanBoardState()
    val actions = rememberNightActions(model, state, host, scope)
    val drag = remember { PlanDragState() }

    val entries by model.entries.collectAsStateWithLifecycle()
    val offset by model.weekOffset.collectAsStateWithLifecycle()
    val extraRows by model.extraRows.collectAsStateWithLifecycle()
    val loaded by model.loaded.collectAsStateWithLifecycle()
    val loading by model.loading.collectAsStateWithLifecycle()
    val message by model.message.collectAsStateWithLifecycle()
    val busyPick by model.busyPick.collectAsStateWithLifecycle()
    val rerolling by model.rerolling.collectAsStateWithLifecycle()
    val grocery by model.grocery.collectAsStateWithLifecycle()
    val today by model.day.collectAsStateWithLifecycle()
    val layout = remember(entries, extraRows, offset, model.windowStart, model.todayYmd, today) { model.layout(entries, extraRows) }

    PlanAutoReload(model, host, model::reloadIfAllowed)

    val step: (Int) -> Unit = { scope.launch { model.step(it) } }
    val back: () -> Unit = { scope.launch { model.jumpToThisWeek() } }
    val spinner = !loaded && loading
    val aiButton = @Composable {
        PlanAIButton(
            "Plan my week",
            onPlan = { state.planning = true },
            reroll = PlanRerollMenu(rerolling, layout.rerollBlocker) { scope.launch { model.rerollUnlocked() } },
        )
    }
    val banner: @Composable () -> Unit = { message?.let { DismissibleErrorBanner(it, model::dismissMessage) } }
    val dayCards: LazyListScope.(Modifier) -> Unit = { cardModifier ->
        if (spinner) {
            item(key = "loading") { WaffledLoading() }
        } else {
            items(layout.days, key = { it.date }) { day ->
                DayCard(day, busyPick, actions, drag, onAdd = { state.pick(day.date, it) }, cardModifier)
            }
        }
    }
    // A day card has no slot of its own, so the meal keeps the one it came from.
    val dropOnDay: (PlanDragged, String) -> Unit = { source, day ->
        scope.launch { model.move(source.date, source.mealType, day, source.mealType) }
    }

    if (kiosk) {
        BoxWithConstraints(modifier.fillMaxSize()) {
            val column = (maxWidth - KioskPlanPadding * 2 - RowLabelWidth - 8.dp * 7) / 7
            KioskPlanPage(
                header = {
                    PlanStepButton(forward = false, "week") { step(-1) }
                    PlanRangeTitle(layout.range, layout.summary, offset != 0, "this week", back)
                    PlanStepButton(forward = true, "week") { step(1) }
                    PlanViewMenu(PlanMode.Week, onMode)
                    Spacer(Modifier.weight(1f))
                    aiButton()
                },
                banner = banner,
                onRefresh = model::reloadIfAllowed,
            ) {
                if (column < MinGridColumn) {
                    val list = rememberLazyListState()
                    LazyColumn(
                        Modifier.fillMaxSize().planDropArea(drag, list, onDrop = dropOnDay),
                        list,
                        contentPadding = PaddingValues(top = 2.dp, bottom = 28.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        horizontalAlignment = Alignment.CenterHorizontally,
                    ) { dayCards(Modifier.widthIn(max = 720.dp)) }
                } else {
                    val scroll = rememberScrollState()
                    Column(
                        Modifier
                            .fillMaxSize()
                            .planDropArea(drag, scroll) { source, cell ->
                                val (date, slot) = cell.split('|')
                                scope.launch { model.move(source.date, source.mealType, date, slot) }
                            }
                            .verticalScroll(scroll)
                            .padding(top = 2.dp, bottom = 28.dp),
                    ) {
                        if (spinner) WaffledLoading()
                        else WeekGrid(layout, busyPick, actions, drag, onAdd = state::pick, onAddRow = model::addRow)
                    }
                }
            }
        }
    } else {
        val list = rememberLazyListState()
        PlanRefreshBox(model::reloadIfAllowed, modifier.fillMaxSize()) {
            LazyColumn(
                Modifier
                    .fillMaxSize()
                    .planDropArea(drag, list, bottomInset = phoneBarInset(), onDrop = dropOnDay)
                    .weekSwipe(step),
                list,
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = WF.spacing.tabBarClearance),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item(key = "header") { PlanPhoneHeader(layout.range, layout.summary, offset != 0, "week", step, back) }
                item(key = "tools") {
                    PlanToolsRow {
                        PlanViewMenu(PlanMode.Week, onMode)
                        PlanGroceryPill(grocery, { "${it.toBuy}" }, description = null, host)
                        Spacer(Modifier.weight(1f))
                        aiButton()
                    }
                }
                if (message != null) item(key = "message") { banner() }
                dayCards(Modifier)
            }
        }
    }

    PlanBoardSheets(
        model, state, host, scope,
        dayLabel = { date -> layout.days.firstOrNull { it.date == date }?.title ?: date },
        moveTargets = { model.moveTargets(it.date, it.mealType) },
    )
    if (state.planning) {
        // Fixed while the sheet is open: a week rolling over underneath must not drop the draft.
        val week = remember { model.weekDays }
        PlanWeekSheet(
            start = MealsFormat.ymd(week.first()),
            weekDays = week,
            familySize = host.familySize,
            libraryRecipes = host.libraryRecipes,
            householdWeekStart = host.householdWeekStart,
            api = model.api,
            nightPicker = host.nightPicker,
            recipePreview = host.recipePreview,
            kiosk = kiosk,
            onApplied = {
                host.refreshBus?.bump(app.waffled.core.network.RefreshDomain.Meals)
                scope.launch { model.reloadIfAllowed() }
            },
            onDismiss = { state.planning = false },
        )
    }
}

/** The phone's row under the date. It flows: on a narrow phone the AI button takes a second line. */
@Composable
internal fun PlanToolsRow(content: @Composable androidx.compose.foundation.layout.FlowRowScope.() -> Unit) {
    FlowRow(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        itemVerticalAlignment = Alignment.CenterVertically,
        content = content,
    )
}

/** One day: its dinner (or a dashed add), then the other meals it has. */
@Composable
private fun DayCard(
    day: WeekDayLayout,
    busyPick: String?,
    actions: PlanNightActions,
    drag: PlanDragState,
    onAdd: (slot: String) -> Unit,
    modifier: Modifier,
) {
    val over = drag.hovered == day.date
    val shape = RoundedCornerShape(WF.radius.lg)
    WaffledCard(
        modifier
            .planDropCell(drag, day.date)
            .then(if (over) Modifier.border(2.dp, WF.colors.primary, shape) else Modifier),
        padding = 16.dp,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(day.title, style = WF.type.serif(20.sp), color = if (over) WF.colors.primary else WF.colors.ink)
                if (day.state == PlanDayState.Today) PlanTodayBadge()
                Spacer(Modifier.weight(1f))
                PlanDayAddMenu(day, onAdd)
            }
            day.phoneRows.forEach { slot ->
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    SectionLabel(slot)
                    val night = day.night(slot)
                    if (night != null) PlanNightRow(night, busyPick, actions, drag, large = slot == "dinner")
                    else DashedAddTile("Add $slot", Modifier.fillMaxWidth().heightIn(min = 64.dp)) { onAdd(slot) }
                }
            }
        }
    }
}

// ---- the tablet grid ---------------------------------------------------------------

@Composable
private fun WeekGrid(
    layout: WeekLayout,
    busyPick: String?,
    actions: PlanNightActions,
    drag: PlanDragState,
    onAdd: (date: String, slot: String) -> Unit,
    onAddRow: (slot: String) -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            Spacer(Modifier.width(RowLabelWidth))
            layout.days.forEach { day -> DayHeading(day, { onAdd(day.date, it) }, Modifier.weight(1f)) }
        }
        layout.rows.forEach { slot ->
            Row(
                // Every cell takes its row's tallest card.
                Modifier.fillMaxWidth().heightIn(min = if (slot == "dinner") 220.dp else 72.dp).height(IntrinsicSize.Min),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                Text(
                    slot.uppercase(),
                    Modifier.width(RowLabelWidth).padding(top = 10.dp),
                    style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Black, letterSpacing = 0.6.sp),
                    color = WF.colors.ink2,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                layout.days.forEach { day ->
                    GridCell(day, slot, busyPick, actions, drag, { onAdd(day.date, slot) }, Modifier.weight(1f).fillMaxHeight())
                }
            }
        }
        if (layout.hiddenRows.isNotEmpty()) {
            Row(Modifier.padding(top = 4.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                layout.hiddenRows.forEach { slot ->
                    WaffledFilterPill(
                        PlanRows.label(slot),
                        Modifier.semantics { contentDescription = "Add a $slot row" },
                        icon = Icons.Filled.Add,
                        chevron = false,
                    ) { onAddRow(slot) }
                }
            }
        }
    }
}

@Composable
private fun DayHeading(day: WeekDayLayout, onAdd: (String) -> Unit, modifier: Modifier) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        FlowRow(
            Modifier.weight(1f),
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) {
            Text(day.title, style = WF.type.serif(18.sp), color = WF.colors.ink, maxLines = 1, softWrap = false)
            if (day.state == PlanDayState.Today) PlanTodayBadge()
        }
        PlanDayAddMenu(day, onAdd)
    }
}

@Composable
private fun GridCell(
    day: WeekDayLayout,
    slot: String,
    busyPick: String?,
    actions: PlanNightActions,
    drag: PlanDragState,
    onAdd: () -> Unit,
    modifier: Modifier,
) {
    val key = "${day.date}|$slot"
    val cell = modifier
        .planDropCell(drag, key)
        .then(
            if (drag.hovered == key) Modifier.border(2.dp, WF.colors.primary, RoundedCornerShape(WF.radius.md)) else Modifier,
        )
    val night = day.night(slot)
    if (night == null) {
        DashedAddTile("", cell, description = "Plan $slot on ${day.title}", onClick = onAdd)
        return
    }
    val card = cell.planDragSource(
        drag, day.date, slot, night.chipEmoji, night.title,
        tapLabel = if (night.entry.isOpenable) "Open" else "Change",
        onTap = { actions.open(night) },
        actions = listOf(
            PlanRowAction("Change") { actions.change(night) },
            PlanRowAction("Move…") { actions.move(night) },
        ),
    )
    when {
        !night.kind.cooks -> PlanGridPlainCell(night, actions, card)
        slot == "dinner" -> PlanGridNightCard(night, busyPick, actions, card)
        else -> PlanGridCompactCard(night, actions, card)
    }
}
