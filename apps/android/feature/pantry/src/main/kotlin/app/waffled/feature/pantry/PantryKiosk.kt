package app.waffled.feature.pantry

import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.SegmentedRow
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledLoading

/** The tablet pantry under the search bar: the filter sidebar, a hairline, then the items. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ColumnScope.KioskPantry(
    loaded: Boolean,
    failed: Boolean,
    refreshing: Boolean,
    onRefresh: () -> Unit,
    sidebar: @Composable () -> Unit,
    items: @Composable () -> Unit,
) {
    when {
        !loaded -> WaffledLoading()
        failed -> ErrorState(onRefresh)
        else -> Row(Modifier.weight(1f).fillMaxWidth().recalculateWindowInsets().navigationBarsPadding()) {
            Box(Modifier.width(234.dp).fillMaxHeight()) { sidebar() }
            Box(Modifier.width(1.dp).fillMaxHeight().background(WF.colors.hair))
            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = onRefresh,
                modifier = Modifier.weight(1f).fillMaxHeight(),
            ) { items() }
        }
    }
}

@Composable
internal fun PantrySidebar(
    counts: PantryCounts,
    sections: List<String>,
    icons: Map<String, String>,
    selected: PantryFilter,
    onSelect: (PantryFilter) -> Unit,
    avoid: Set<String>,
    cookCard: (@Composable () -> Unit)?,
) {
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        @Composable
        fun row(icon: String, count: Int, filter: PantryFilter) =
            SidebarRow(icon, filter.label(), count, on = filter == selected) { onSelect(filter) }

        row("🗂️", counts.all, PantryFilter.All)
        row("⏰", counts.useSoon, PantryFilter.UseSoon)
        row("📉", counts.runningLow, PantryFilter.RunningLow)
        if (counts.beenAWhile > 0) row("🕰️", counts.beenAWhile, PantryFilter.BeenAWhile)
        SidebarDivider()
        sections.forEach { section ->
            row(icons[section] ?: "📦", counts.byLocation[section] ?: 0, PantryFilter.Location(section))
        }
        if (avoid.isNotEmpty()) {
            SidebarDivider()
            AllergenKey(avoid)
        }
        if (cookCard != null) {
            SidebarDivider()
            cookCard()
        }
    }
}

@Composable
private fun SidebarDivider() = HorizontalDivider(Modifier.padding(vertical = 8.dp), color = WF.colors.hair)

@Composable
private fun SidebarRow(icon: String, label: String, count: Int, on: Boolean, onClick: () -> Unit) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        Modifier
            .fillMaxWidth()
            .clip(shape)
            .then(if (on) Modifier.background(WF.colors.primary.copy(alpha = 0.12f)) else Modifier)
            .clickable(onClick = onClick)
            .padding(horizontal = 11.dp, vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(icon, style = TextStyle(fontSize = 15.sp))
        Text(
            label,
            Modifier.weight(1f),
            style = TextStyle(fontSize = 14.sp, fontWeight = if (on) FontWeight.Bold else FontWeight.SemiBold),
            color = if (on) WF.colors.ink else WF.colors.ink2,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text(
            count.toString(),
            style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Bold),
            color = if (on) WF.colors.primaryD else WF.colors.ink3,
        )
    }
}

@Composable
internal fun PantryGrid(
    shown: List<PantryRow>,
    usedUp: List<PantryRow>,
    avoid: Set<String>,
    query: String,
    title: String,
    sort: PantrySort,
    onSort: (PantrySort) -> Unit,
    onOpen: (PantryRow) -> Unit,
    onEdit: (PantryRow) -> Unit,
    onDelete: (PantryRow) -> Unit,
    onStep: (PantryRow, Double) -> Unit,
    onRestock: ((PantryRow) -> Unit)?,
) {
    LazyVerticalGrid(
        columns = GridCells.Fixed(2),
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 24.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        fullWidth("head") { GridHead(title, shown.size, sort, onSort) }
        if (shown.isEmpty() && usedUp.isEmpty()) fullWidth("empty") { EmptyPantry(query) }
        items(shown, key = { it.id }) { row ->
            PantryItemCard(
                row = row,
                avoid = avoid,
                // The sidebar already pairs each section with its icon, and the card is narrow.
                sectionIcon = null,
                onOpen = { onOpen(row) },
                onEdit = { onEdit(row) },
                onDelete = { onDelete(row) },
                onStep = { onStep(row, it) },
            )
        }
        if (usedUp.isNotEmpty()) {
            fullWidth("usedUpHead") { UsedUpHead() }
            items(usedUp, key = { "used-" + it.id }, span = { GridItemSpan(maxLineSpan) }) { row ->
                UsedUpCard(row, onRestock = onRestock?.let { { it(row) } }, onRemove = { onDelete(row) })
            }
        }
    }
}

private fun LazyGridScope.fullWidth(key: String, content: @Composable () -> Unit) =
    item(key, span = { GridItemSpan(maxLineSpan) }) { content() }

@Composable
private fun GridHead(title: String, count: Int, sort: PantrySort, onSort: (PantrySort) -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        Row(Modifier.weight(1f), verticalAlignment = Alignment.CenterVertically) {
            Text(
                title,
                Modifier.weight(1f, fill = false),
                style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                "  · $count item" + if (count == 1) "" else "s",
                style = WF.type.bodySmall,
                color = WF.colors.ink3,
                maxLines = 1,
            )
        }
        SegmentedRow(
            options = PantrySort.entries.map { it.label },
            selectedIndex = sort.ordinal,
            onSelect = { onSort(PantrySort.entries[it]) },
            modifier = Modifier.width(290.dp),
        )
    }
}
