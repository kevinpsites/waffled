package app.waffled.core.design

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

/**
 * A phone page's one-row bar: Back, a centred title, and the page's own actions — the iOS
 * inline navigation bar. A sheet puts its Cancel in [leading] instead of Back. [sideRoom] keeps a long title clear of whichever side is wider.
 */
@Composable
fun WaffledPageBar(
    title: String?,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
    sideRoom: Dp = 48.dp,
    leading: @Composable () -> Unit = {},
    actions: @Composable () -> Unit = {},
) {
    Box(
        modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 12.dp, vertical = 4.dp).heightIn(min = 40.dp),
        contentAlignment = Alignment.Center,
    ) {
        title?.let {
            Text(
                it,
                color = WF.colors.ink,
                style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.SemiBold),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.padding(horizontal = sideRoom),
            )
        }
        onBack?.let {
            WaffledBarIcon(
                Icons.AutoMirrored.Filled.ArrowBack,
                "Back",
                WF.colors.ink,
                modifier = Modifier.align(Alignment.CenterStart),
                size = 20.dp,
                onClick = it,
            )
        }
        Box(Modifier.align(Alignment.CenterStart)) { leading() }
        Row(Modifier.align(Alignment.CenterEnd), verticalAlignment = Alignment.CenterVertically) { actions() }
    }
}

/** An icon button for [WaffledPageBar]. */
@Composable
fun WaffledBarIcon(
    icon: ImageVector,
    label: String,
    tint: Color,
    modifier: Modifier = Modifier,
    size: Dp = 22.dp,
    onClick: () -> Unit,
) {
    Box(modifier.size(40.dp).clip(CircleShape).clickable(onClick = onClick), contentAlignment = Alignment.Center) {
        Icon(icon, label, tint = tint, modifier = Modifier.size(size))
    }
}
