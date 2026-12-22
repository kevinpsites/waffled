package app.waffled.feature.meals

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.OpenInNew
import androidx.compose.material.icons.filled.Autorenew
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.CollageTile
import app.waffled.core.design.DashedAddTile
import app.waffled.core.design.DismissibleErrorBanner
import app.waffled.core.design.FoodTile
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledCard
import app.waffled.core.design.wfShadow1
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.launch

/** The day, a picture or two-line name, and the Cooked or pick line. Any shorter and the grid scrolls. */
private val MinMonthRow = 120.dp

/** Below this a month cell has no room for a picture beside the name. */
private val MinPicturedColumn = 104.dp

/**
 * The Plan month: a calendar of dinners only. A tablet shows a thumbnail and name per day; a
 * phone a compact calendar with the chosen day's dinner drawn below as the week's day card.
 */
@Composable
internal fun MonthPlannerScreen(
    model: MonthPlannerModel,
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
    val month by model.month.collectAsStateWithLifecycle()
    val message by model.message.collectAsStateWithLifecycle()
    val busyPick by model.busyPick.collectAsStateWithLifecycle()
    val today by model.day.collectAsStateWithLifecycle()
    val layout = remember(entries, month, model.windowStart, model.todayYmd, today) { model.layout(entries) }

    val reload: suspend () -> Unit = { model.reloadIfAllowed(); model.loadGrocery() }
    PlanAutoReload(model, host, reload)

    val step: (Int) -> Unit = { scope.launch { model.step(it) } }
    val back: () -> Unit = { scope.launch { model.jumpToThisMonth() } }
    val offNow = !model.isCurrentMonth
    val aiButton = @Composable { PlanAIButton("Plan my month", onPlan = { state.planning = true }) }
    val banner: @Composable () -> Unit = { message?.let { DismissibleErrorBanner(it, model::dismissMessage) } }
    val drop: (PlanDragged, String) -> Unit = { source, day -> scope.launch { model.move(source.date, day) } }
    val scroll = rememberScrollState()

    if (kiosk) {
        KioskPlanPage(
            header = {
                PlanStepButton(forward = false, "month") { step(-1) }
                PlanRangeTitle(model.monthYearLabel, "Dinners only", offNow, "this month", back)
                PlanStepButton(forward = true, "month") { step(1) }
                PlanViewMenu(PlanMode.Month, onMode)
                Spacer(Modifier.weight(1f))
                aiButton()
            },
            banner = banner,
            onRefresh = reload,
            modifier = modifier,
        ) {
            BoxWithConstraints(Modifier.fillMaxSize().planDropArea(drag, scroll, onDrop = drop)) {
                val gridHeight = maxOf(maxHeight - 20.dp, MinMonthRow * layout.weeks.size + 36.dp)
                val pictured = maxWidth / 7 >= MinPicturedColumn
                Box(Modifier.fillMaxSize().verticalScroll(scroll).padding(bottom = 20.dp)) {
                    MonthGrid(layout, actions, drag, pictured, onAdd = { state.pick(it, "dinner") }, Modifier.height(gridHeight))
                }
            }
        }
    } else {
        val grocery by model.grocery.collectAsStateWithLifecycle()
        val selected by model.selected.collectAsStateWithLifecycle()
        val day = layout.day(selected ?: layout.defaultSelection) ?: layout.day(layout.defaultSelection)
        PlanRefreshBox(reload, modifier.fillMaxSize()) {
            Column(
                Modifier
                    .fillMaxSize()
                    .planDropArea(drag, scroll, bottomInset = phoneBarInset(), onDrop = drop)
                    .verticalScroll(scroll)
                    .padding(start = 16.dp, end = 16.dp, top = 6.dp, bottom = WF.spacing.tabBarClearance),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                PlanPhoneHeader(model.monthYearLabel, "Dinners only", offNow, "month", step, back)
                PlanToolsRow {
                    PlanViewMenu(PlanMode.Month, onMode)
                    PlanGroceryPill(grocery, { "Grocery" }, "Grocery list", host)
                    Spacer(Modifier.weight(1f))
                    aiButton()
                }
                banner()
                PhoneCalendar(layout, day?.date, drag, onSelect = model::select)
                if (day != null) {
                    ChosenDayCard(day, busyPick, actions) { state.pick(day.date, "dinner") }
                }
            }
        }
    }

    PlanBoardSheets(
        model, state, host, scope,
        dayLabel = { layout.day(it)?.label ?: it },
        moveTargets = { model.moveTargets(it.date) },
    )
    if (state.planning) {
        // Fixed while the sheet is open, as in the week.
        val planned = remember { model.monthStart }
        PlanMonthSheet(
            monthStart = MealsFormat.ymd(planned),
            monthLabel = MealsFormat.monthLabel(planned),
            familySize = host.familySize,
            libraryRecipes = host.libraryRecipes,
            householdWeekStart = host.householdWeekStart,
            api = model.api,
            planned = entries,
            nightPicker = host.nightPicker,
            kiosk = kiosk,
            onApplied = {
                host.refreshBus?.bump(RefreshDomain.Meals)
                scope.launch { reload() }
            },
            onDismiss = { state.planning = false },
        )
    }
}

/** The day number, on a coral disc today. */
@Composable
private fun DayNumber(day: MonthDayLayout, size: Dp) {
    Box(
        Modifier.size(size * 2).background(if (day.isToday) WF.colors.primary else Color.Transparent, CircleShape),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            day.number,
            style = TextStyle(
                fontSize = size.value.sp,
                fontWeight = if (day.isToday) FontWeight.Bold else FontWeight.SemiBold,
            ),
            color = when {
                // White is correct on the saturated coral fill.
                day.isToday -> Color.White
                day.inMonth -> WF.colors.ink
                else -> WF.colors.ink3
            },
        )
    }
}

// ---- tablet ------------------------------------------------------------------------

@Composable
private fun MonthGrid(
    layout: MonthLayout,
    actions: PlanNightActions,
    drag: PlanDragState,
    pictured: Boolean,
    onAdd: (date: String) -> Unit,
    modifier: Modifier,
) {
    val shape = RoundedCornerShape(WF.radius.lg)
    // The hairlines are the background showing between the cells.
    Column(
        modifier.fillMaxWidth().wfShadow1(shape).clip(shape).background(WF.colors.hair),
        verticalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(1.dp)) {
            layout.weekdays.forEach { name ->
                Text(
                    name,
                    Modifier.weight(1f).background(WF.colors.card).padding(horizontal = 12.dp, vertical = 10.dp),
                    style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Black, letterSpacing = 0.6.sp),
                    color = WF.colors.ink3,
                    maxLines = 1,
                )
            }
        }
        layout.weeks.forEach { week ->
            Row(Modifier.weight(1f), horizontalArrangement = Arrangement.spacedBy(1.dp)) {
                week.forEach { day ->
                    MonthGridCell(day, actions, drag, pictured, { onAdd(day.date) }, Modifier.weight(1f).fillMaxHeight())
                }
            }
        }
    }
}

@Composable
private fun MonthGridCell(
    day: MonthDayLayout,
    actions: PlanNightActions,
    drag: PlanDragState,
    pictured: Boolean,
    onAdd: () -> Unit,
    modifier: Modifier,
) {
    var menuOpen by remember { mutableStateOf(false) }
    val night = day.night
    val fill = when {
        drag.hovered == day.date -> WF.colors.primaryT
        day.inMonth -> WF.colors.card
        else -> WF.colors.panel
    }
    Box(
        modifier
            // Opaque under the drop tint, which is translucent in the dark.
            .background(WF.colors.card)
            .background(fill)
            .clipToBounds()
            .then(if (day.inMonth) Modifier.planDropCell(drag, day.date) else Modifier)
            .then(
                when {
                    !day.inMonth -> Modifier
                    night == null -> Modifier
                        .clickable(onClick = onAdd)
                        .semantics(mergeDescendants = true) { contentDescription = "Plan dinner on ${day.label}" }
                    else -> Modifier.planDragSource(
                        drag, day.date, "dinner", night.chipEmoji, night.title, tapLabel = "Options",
                        onTap = { menuOpen = true },
                    )
                },
            ),
    ) {
        Column(Modifier.fillMaxSize().padding(10.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            DayNumber(day, 14.dp)
            day.cell?.let { MonthGridDinner(it, pictured) }
        }
        if (night != null) {
            MealRowMenu(
                expanded = menuOpen,
                onDismiss = { menuOpen = false },
                items = buildList {
                    if (night.entry.isOpenable) {
                        val label = if (night.entry.isMealBacked) "Open meal" else "Open recipe"
                        add(MenuAction(label, Icons.AutoMirrored.Outlined.OpenInNew, { actions.open(night) }))
                    }
                    if (night.canMarkCooked) add(MenuAction("Mark cooked", Icons.Filled.Check, { actions.markCooked(night) }))
                    add(MenuAction("Change", Icons.Filled.Autorenew, { actions.change(night) }))
                    add(MenuAction("Move…", Icons.Filled.SwapHoriz, { actions.move(night) }))
                    add(MenuAction("Remove", Icons.Outlined.Delete, { actions.remove(night) }, destructive = true))
                },
            )
        }
    }
}

@Composable
private fun MonthGridDinner(cell: PlanMonthCell, pictured: Boolean) {
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        if (cell.muted) {
            Text(cell.emoji.orEmpty(), style = TextStyle(fontSize = 15.sp))
        } else if (pictured) {
            FoodTile(cell.tile ?: CollageTile(), Modifier.size(34.dp).clip(RoundedCornerShape(9.dp)), emojiSize = 18.dp)
        }
        Text(
            cell.title,
            style = TextStyle(
                fontSize = 14.sp, lineHeight = 17.sp,
                fontWeight = if (cell.muted) FontWeight.Medium else FontWeight.SemiBold,
            ),
            color = if (cell.muted) WF.colors.ink2 else WF.colors.ink,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
    when (val line = cell.line) {
        PlanMonthCell.Line.Cooked -> PlanCookedLabel(12.5.sp, WF.colors.ink3)
        is PlanMonthCell.Line.Pick -> Row(
            horizontalArrangement = Arrangement.spacedBy(4.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                if (line.locked) Icons.Outlined.Lock else Icons.Filled.Autorenew,
                if (line.locked) "Locked" else null,
                Modifier.size(14.dp),
                tint = WF.colors.ink2,
            )
            Text(
                line.text, style = TextStyle(fontSize = 12.5.sp, fontWeight = FontWeight.Medium), color = WF.colors.ink2,
                maxLines = 1, overflow = TextOverflow.Ellipsis,
            )
        }
        null -> Unit
    }
}

// ---- phone -------------------------------------------------------------------------

@Composable
private fun PhoneCalendar(layout: MonthLayout, chosen: String?, drag: PlanDragState, onSelect: (String) -> Unit) {
    WaffledCard(padding = 10.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                layout.weekdayInitials.forEach {
                    Text(
                        it, Modifier.weight(1f),
                        style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Black),
                        color = WF.colors.ink3, textAlign = TextAlign.Center,
                    )
                }
            }
            layout.weeks.forEach { week ->
                Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                    week.forEach { day ->
                        PhoneCalendarCell(day, day.date == chosen, drag, { onSelect(day.date) }, Modifier.weight(1f))
                    }
                }
            }
        }
    }
}

@Composable
private fun PhoneCalendarCell(day: MonthDayLayout, chosen: Boolean, drag: PlanDragState, onSelect: () -> Unit, modifier: Modifier) {
    val cell = day.cell
    val night = day.night
    val fill = when {
        drag.hovered == day.date -> WF.colors.primaryT
        chosen -> WF.colors.panel
        else -> Color.Transparent
    }
    Box(
        modifier
            .alpha(if (day.inMonth) 1f else 0.35f)
            .clip(RoundedCornerShape(10.dp))
            .background(fill)
            .then(if (day.inMonth) Modifier.planDropCell(drag, day.date) else Modifier)
            .semantics {
                contentDescription = "${day.label}, ${cell?.title ?: "nothing planned"}"
                selected = chosen
            }
            .then(
                when {
                    !day.inMonth -> Modifier
                    night == null -> Modifier.clickable(onClick = onSelect)
                    else -> Modifier.planDragSource(
                        drag, day.date, "dinner", night.chipEmoji, night.title, tapLabel = "Show", onTap = onSelect,
                    )
                },
            )
            .heightIn(min = 58.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.padding(vertical = 6.dp).clearAndSetSemantics {},
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            DayNumber(day, 13.dp)
            Box(Modifier.size(26.dp), contentAlignment = Alignment.Center) {
                when {
                    cell == null -> Unit
                    cell.muted -> Text(cell.emoji.orEmpty(), Modifier.alpha(0.75f), style = TextStyle(fontSize = 15.sp))
                    else -> {
                        FoodTile(
                            cell.tile ?: CollageTile(),
                            Modifier.fillMaxSize().clip(RoundedCornerShape(7.dp)),
                            emojiSize = 15.dp,
                        )
                        if (cell.line == PlanMonthCell.Line.Cooked) {
                            Icon(
                                Icons.Filled.CheckCircle, null,
                                Modifier
                                    .align(Alignment.BottomEnd)
                                    .offset(3.dp, 3.dp)
                                    .size(13.dp)
                                    .background(WF.colors.card, CircleShape),
                                tint = WF.colors.success,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ChosenDayCard(
    day: MonthDayLayout,
    busyPick: String?,
    actions: PlanNightActions,
    onAdd: () -> Unit,
) {
    WaffledCard(padding = 16.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                Text(day.label, style = WF.type.serif(20.sp), color = WF.colors.ink)
                if (day.isToday) PlanTodayBadge()
                Spacer(Modifier.weight(1f))
                SectionLabel("Dinner")
            }
            val night = day.night
            if (night != null) PlanNightRow(night, busyPick, actions, drag = null)
            else DashedAddTile("Add dinner", Modifier.fillMaxWidth().heightIn(min = 64.dp), onClick = onAdd)
        }
    }
}
