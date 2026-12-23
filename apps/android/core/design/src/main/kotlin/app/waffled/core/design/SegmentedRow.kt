package app.waffled.core.design

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.shadow
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * A segmented control: a grey track with a raised card-coloured thumb, like the iOS one.
 *
 * Hand-drawn rather than M3's `SegmentedButton`, which is form-sized and outlined.
 */
@Composable
fun SegmentedRow(
    options: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    val outer = RoundedCornerShape(WF.radius.pill)
    Row(
        modifier = modifier
            .fillMaxWidth()
            .background(if (WF.colors.isDark) WF.colors.panel else WF.colors.rail, outer)
            .clip(outer)
            .padding(3.dp),
    ) {
        options.forEachIndexed { index, label ->
            val selected = index == selectedIndex
            val inner = RoundedCornerShape(WF.radius.pill)
            Box(
                modifier = Modifier
                    .weight(1f)
                    .then(
                        if (selected) Modifier.shadow(1.dp, inner).background(WF.colors.card, inner) else Modifier,
                    )
                    .clip(inner)
                    .clickable { onSelect(index) }
                    .padding(vertical = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = label,
                    style = TextStyle(
                        fontSize = 14.sp,
                        fontWeight = if (selected) FontWeight.Bold else FontWeight.SemiBold,
                    ),
                    color = if (selected) WF.colors.ink else WF.colors.ink2,
                    maxLines = 1,
                )
            }
        }
    }
}
