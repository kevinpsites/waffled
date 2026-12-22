package app.waffled.feature.meals

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.FlowRowScope
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp

internal val KioskPlanPadding = 24.dp

/**
 * The tablet frame the week and month share, so the date and the AI button stay put when
 * switching. The header flows: on a small tablet it takes a second line.
 */
@Composable
internal fun KioskPlanPage(
    header: @Composable FlowRowScope.() -> Unit,
    banner: @Composable () -> Unit,
    onRefresh: suspend () -> Unit,
    modifier: Modifier = Modifier,
    body: @Composable () -> Unit,
) {
    Column(
        modifier
            .fillMaxSize()
            // In portrait the kiosk's own bar already covers the navigation bar.
            .recalculateWindowInsets()
            .navigationBarsPadding()
            .padding(start = KioskPlanPadding, end = KioskPlanPadding, top = 4.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        FlowRow(
            Modifier.fillMaxWidth().heightIn(min = 44.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
            itemVerticalAlignment = Alignment.CenterVertically,
            content = header,
        )
        banner()
        PlanRefreshBox(onRefresh, Modifier.weight(1f).fillMaxWidth()) { Box(Modifier.fillMaxSize()) { body() } }
    }
}
