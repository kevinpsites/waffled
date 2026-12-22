package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.gestures.snapping.rememberSnapFlingBehavior
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.ProgressBarRangeInfo
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.progressBarRangeInfo
import androidx.compose.ui.semantics.setProgress
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import kotlinx.coroutines.launch
import kotlin.math.roundToInt

private val ROW = 38.dp

/**
 * A labelled number wheel: flick straight to any value, where a stepper would take forever
 * to reach 45 seconds. A screen reader gets it as one adjustable control.
 */
@Composable
internal fun NumberWheel(label: String, value: Int, range: IntRange, onChange: (Int) -> Unit) {
    val list = rememberLazyListState(initialFirstVisibleItemIndex = (value - range.first).coerceAtLeast(0))
    val scope = rememberCoroutineScope()
    val change by rememberUpdatedState(onChange)
    // One row above and below the middle, so the first visible row is the one in the middle.
    val middle by remember(list, range) {
        derivedStateOf {
            val info = list.layoutInfo
            val centre = (info.viewportStartOffset + info.viewportEndOffset) / 2
            val row = info.visibleItemsInfo.minByOrNull { kotlin.math.abs(it.offset + it.size / 2 - centre) }
            range.first + (row?.index ?: list.firstVisibleItemIndex)
        }
    }
    LaunchedEffect(middle) { change(middle) }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        SectionLabel(label)
        Box(
            Modifier
                .width(92.dp)
                .height(ROW * 3)
                .clearAndSetSemantics {
                    contentDescription = label
                    stateDescription = "$value"
                    progressBarRangeInfo = ProgressBarRangeInfo(
                        value.toFloat(), range.first.toFloat()..range.last.toFloat(), range.count() - 2,
                    )
                    setProgress { to ->
                        scope.launch { list.scrollToItem(to.roundToInt().coerceIn(range) - range.first) }
                        true
                    }
                },
            contentAlignment = Alignment.Center,
        ) {
            Box(Modifier.fillMaxWidth().height(ROW).background(WF.colors.panel, RoundedCornerShape(WF.radius.sm)))
            LazyColumn(
                Modifier.fillMaxWidth(),
                state = list,
                contentPadding = PaddingValues(vertical = ROW),
                flingBehavior = rememberSnapFlingBehavior(list),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                items(range.last - range.first + 1, key = { it }) { i ->
                    val n = range.first + i
                    Box(Modifier.fillMaxWidth().height(ROW), contentAlignment = Alignment.Center) {
                        Text(
                            "$n".padStart(2, '0'),
                            style = WF.type.size(24.sp, FontWeight.Black).copy(fontFeatureSettings = "tnum"),
                            color = if (n == middle) WF.colors.ink else WF.colors.ink3,
                        )
                    }
                }
            }
        }
    }
}
