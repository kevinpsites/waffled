package app.waffled.feature.meals

import androidx.compose.ui.unit.Dp
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.foundation.verticalScroll
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Autorenew
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.DismissibleErrorBanner
import app.waffled.core.design.WF
import app.waffled.core.design.wfDashedBorder
import app.waffled.core.design.SegmentedRow as DesignSegmentedRow

private val RowLabelWidth = 76.dp

/** The tablet week: meals down the side, days across, filling the page without scrolling. */
@Composable
internal fun KioskWeekGrid(
    days: List<PlannerDay>,
    slots: List<String>,
    weekLabel: String,
    isThisWeek: Boolean,
    canPlanWeek: Boolean,
    loading: Boolean,
    onRefresh: () -> Unit,
    moveError: String?,
    onDismissMoveError: () -> Unit,
    onPlanWeek: () -> Unit,
    onStep: (Int) -> Unit,
    onJump: () -> Unit,
    onPlan: (date: String, slot: String) -> Unit,
    onOpen: (WeekEntryDTO) -> Unit,
    onMove: (WeekEntryDTO) -> Unit,
    onRemove: (WeekEntryDTO) -> Unit,
    modifier: Modifier = Modifier,
) {
    var dinnersOnly by rememberSaveable { mutableStateOf(false) }

    KioskPlannerPage(
        modifier = modifier,
        loading = loading,
        onRefresh = onRefresh,
        minGridHeight = if (dinnersOnly) 0.dp else 420.dp,
        moveError = moveError,
        onDismissMoveError = onDismissMoveError,
        header = {
            if (canPlanWeek) KioskPlanPill("Plan my week", onPlanWeek)
            DesignSegmentedRow(
                options = listOf("All meals", "Dinners"),
                selectedIndex = if (dinnersOnly) 1 else 0,
                onSelect = { dinnersOnly = it == 1 },
                modifier = Modifier.width(220.dp),
            )
            Spacer(Modifier.weight(1f))
            KioskPeriodNav(weekLabel, if (isThisWeek) null else "Jump to this week", onStep, onJump)
        },
    ) {
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                Spacer(Modifier.width(RowLabelWidth))
                days.forEach { KioskDayHeading(it, Modifier.weight(1f)) }
            }
            (if (dinnersOnly) listOf("dinner") else slots).forEach { slot ->
                Row(
                    // `fill = false` is what lets the cap apply: a filling weight fixes the
                    // height before heightIn is asked, and one row of dinners takes the page.
                    Modifier.weight(1f, fill = false).heightIn(max = 220.dp).fillMaxHeight(),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text(
                        MealsFormat.slotLabel(slot),
                        Modifier.width(RowLabelWidth),
                        style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Black),
                        color = WF.colors.ink2,
                        maxLines = 1,
                    )
                    days.forEach { day ->
                        val cell = Modifier.weight(1f).fillMaxHeight()
                        val entry = day.entry(slot)
                        if (entry != null) {
                            KioskMealCell(
                                entry = entry,
                                onOpen = { onOpen(entry) },
                                onChange = { onPlan(entry.date, entry.mealType) },
                                onMove = { onMove(entry) },
                                onRemove = { onRemove(entry) },
                                modifier = cell,
                            )
                        } else {
                            KioskEmptyCell(
                                label = "Plan ${MealsFormat.slotLabel(slot)}, ${day.weekdayLabel} ${day.dayLabel}",
                                onClick = { onPlan(day.ymd, slot) },
                                modifier = cell,
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun KioskDayHeading(day: PlannerDay, modifier: Modifier) {
    Column(
        modifier.padding(vertical = 5.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(1.dp),
    ) {
        Text(
            day.weekdayLabel,
            style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Black),
            color = if (day.isToday) WF.colors.primary else WF.colors.ink2,
        )
        Box(
            Modifier
                .size(26.dp)
                .background(if (day.isToday) WF.colors.primary else Color.Transparent, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                day.date.dayOfMonth.toString(),
                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                // White is correct on the saturated coral fill.
                color = if (day.isToday) Color.White else WF.colors.ink,
            )
        }
    }
}

/**
 * A planned slot: tap opens it, the x clears it, a long press offers Change / Move / Remove.
 *
 * Always clickable, even for a free-text night with nothing to open — otherwise the long
 * press would go with it.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun KioskMealCell(
    entry: WeekEntryDTO,
    onOpen: () -> Unit,
    onChange: () -> Unit,
    onMove: () -> Unit,
    onRemove: () -> Unit,
    modifier: Modifier,
) {
    var menuOpen by remember { mutableStateOf(false) }
    Box(
        modifier
            .clip(RoundedCornerShape(WF.radius.md))
            .background(WF.colors.ai.copy(alpha = 0.09f))
            .combinedClickable(
                onLongClickLabel = "Change, move or remove",
                onLongClick = { menuOpen = true },
                onClick = onOpen,
            ),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            Modifier.padding(8.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(4.dp),
        ) {
            entry.recipe?.emoji?.let { Text(it, style = TextStyle(fontSize = 22.sp)) }
            Text(
                entry.displayTitle,
                style = TextStyle(fontSize = 13.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink,
                textAlign = TextAlign.Center,
                maxLines = 3,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Box(
            Modifier
                .align(Alignment.TopStart)
                .padding(5.dp)
                .size(20.dp)
                .clip(CircleShape)
                .background(WF.colors.card)
                .clickable(onClick = onRemove),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                Icons.Filled.Close,
                contentDescription = "Remove ${entry.displayTitle}",
                tint = WF.colors.ink3,
                modifier = Modifier.size(12.dp),
            )
        }
        MealRowMenu(
            expanded = menuOpen,
            onDismiss = { menuOpen = false },
            items = listOf(
                MenuAction("Change", Icons.Filled.Autorenew, onClick = onChange),
                MenuAction("Move…", Icons.Filled.SwapHoriz, onClick = onMove),
                MenuAction("Remove", Icons.Filled.Delete, onClick = onRemove, destructive = true),
            ),
        )
    }
}

@Composable
private fun KioskEmptyCell(label: String, onClick: () -> Unit, modifier: Modifier) {
    Box(
        modifier
            .clip(RoundedCornerShape(WF.radius.md))
            .background(WF.colors.card.copy(alpha = 0.35f))
            .wfDashedBorder(WF.colors.hair, WF.radius.md, 1.dp)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(Icons.Filled.Add, contentDescription = label, tint = WF.colors.ink3, modifier = Modifier.size(20.dp))
    }
}

/** The tablet month: six equal weeks that share the page height. */
@Composable
internal fun KioskMonthGrid(
    weeks: List<List<MonthCell>>,
    weekdaySymbols: List<String>,
    monthLabel: String,
    isCurrentMonth: Boolean,
    loading: Boolean,
    onRefresh: () -> Unit,
    moveError: String?,
    onDismissMoveError: () -> Unit,
    onPlanMonth: () -> Unit,
    onStep: (Int) -> Unit,
    onJump: () -> Unit,
    onTap: (MonthCell) -> Unit,
    modifier: Modifier = Modifier,
) {
    KioskPlannerPage(
        modifier = modifier,
        loading = loading,
        onRefresh = onRefresh,
        minGridHeight = (weeks.size * 88 + 24).dp,
        moveError = moveError,
        onDismissMoveError = onDismissMoveError,
        header = {
            KioskPlanPill("Plan my month", onPlanMonth)
            Spacer(Modifier.weight(1f))
            KioskPeriodNav(monthLabel, if (isCurrentMonth) null else "Jump to this month", onStep, onJump)
        },
    ) {
        Column(Modifier.fillMaxSize(), verticalArrangement = Arrangement.spacedBy(5.dp)) {
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                weekdaySymbols.forEach { symbol ->
                    Text(
                        symbol,
                        Modifier.weight(1f),
                        style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Black),
                        color = WF.colors.ink3,
                        textAlign = TextAlign.Center,
                    )
                }
            }
            weeks.forEach { week ->
                Row(Modifier.weight(1f).fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(5.dp)) {
                    week.forEach { cell ->
                        KioskMonthCell(cell, { onTap(cell) }, Modifier.weight(1f).fillMaxHeight())
                    }
                }
            }
        }
    }
}

/**
 * One night. The day number is laid OVER the centred dinner rather than above it: stacked,
 * they are taller than a landscape cell and the name would be cut.
 */
@Composable
private fun KioskMonthCell(cell: MonthCell, onTap: () -> Unit, modifier: Modifier) {
    val shape = RoundedCornerShape(10.dp)
    val today = cell.isToday && cell.inMonth
    Box(
        modifier
            .alpha(if (cell.inMonth) 1f else 0.4f)
            .clip(shape)
            .background(if (cell.inMonth) WF.colors.card else Color.Transparent)
            .border(if (today) 2.dp else 1.dp, if (today) WF.colors.primary else WF.colors.hair, shape)
            .clickable(enabled = cell.inMonth, onClick = onTap)
            .padding(horizontal = 4.dp, vertical = 5.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            cell.dayNumber,
            Modifier.align(Alignment.TopStart),
            style = TextStyle(
                fontSize = 14.sp,
                fontWeight = if (cell.isToday) FontWeight.Black else FontWeight.SemiBold,
            ),
            color = when {
                cell.isToday -> WF.colors.primary
                cell.inMonth -> WF.colors.ink2
                else -> WF.colors.ink3
            },
        )
        if (!cell.inMonth) return@Box
        if (cell.entry != null) {
            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text(cell.emoji, style = TextStyle(fontSize = 30.sp, lineHeight = 34.sp))
                Text(
                    cell.entry.displayTitle,
                    style = TextStyle(fontSize = 13.sp, lineHeight = 16.sp, fontWeight = FontWeight.SemiBold),
                    color = WF.colors.ink2,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                    textAlign = TextAlign.Center,
                )
            }
        } else {
            Icon(
                Icons.Filled.Add,
                contentDescription = "Plan dinner",
                tint = WF.colors.ink3.copy(alpha = 0.5f),
                modifier = Modifier.size(20.dp),
            )
        }
    }
}

/** The frame Week and Month share, so the plan pill and stepper stay put when switching. */
@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
private fun KioskPlannerPage(
    modifier: Modifier,
    loading: Boolean,
    onRefresh: () -> Unit,
    moveError: String?,
    onDismissMoveError: () -> Unit,
    /** Below this the grid scrolls instead of squeezing its cells. */
    minGridHeight: Dp,
    header: @Composable RowScope.() -> Unit,
    grid: @Composable () -> Unit,
) {
    Column(
        modifier
            .fillMaxSize()
            .background(WF.colors.canvas)
            // In portrait the kiosk's own bar already covers the navigation bar.
            .recalculateWindowInsets()
            .navigationBarsPadding()
            .padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        // Flows: on a small tablet the stepper takes a second line.
        FlowRow(
            Modifier.fillMaxWidth().heightIn(min = 38.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
        ) { header() }
        if (moveError != null) DismissibleErrorBanner(message = moveError, onDismiss = onDismissMoveError)
        PullToRefreshBox(loading, onRefresh, Modifier.weight(1f).fillMaxWidth()) {
            BoxWithConstraints(Modifier.fillMaxSize()) {
                val height = maxOf(maxHeight, minGridHeight)
                Box(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                    Box(Modifier.fillMaxWidth().height(height)) { grid() }
                }
            }
        }
    }
}

@Composable
private fun KioskPlanPill(label: String, onClick: () -> Unit) {
    Row(
        Modifier
            .clip(CircleShape)
            .background(WF.colors.ai)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("✨", style = TextStyle(fontSize = 14.sp))
        // White is correct on the saturated AI fill.
        Text(label, style = WF.type.fieldTitle, color = Color.White, maxLines = 1, softWrap = false)
    }
}

@Composable
private fun KioskPeriodNav(title: String, jumpLabel: String?, onStep: (Int) -> Unit, onJump: () -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        PeriodChevron(forward = false, contentDescription = "Previous", onClick = { onStep(-1) }, Modifier.size(34.dp))
        Column(Modifier.widthIn(min = 130.dp), horizontalAlignment = Alignment.CenterHorizontally) {
            Text(
                title,
                style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink,
                maxLines = 1,
            )
            if (jumpLabel != null) {
                Text(
                    jumpLabel,
                    Modifier.clip(CircleShape).clickable(onClick = onJump).padding(horizontal = 8.dp, vertical = 1.dp),
                    style = WF.type.micro,
                    color = WF.colors.primary,
                )
            }
        }
        PeriodChevron(forward = true, contentDescription = "Next", onClick = { onStep(1) }, Modifier.size(34.dp))
    }
}
