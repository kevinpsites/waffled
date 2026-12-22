package app.waffled.feature.kiosk

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import app.waffled.core.design.WF

/**
 * A page-sized card over the tablet's current page, which stays in view and in place behind
 * it — iOS `KioskSheetPresentation`. A tap outside or Back closes it.
 *
 * A null [title] draws no bar, for content that brings its own with a way to close.
 */
@Composable
fun KioskPageSheet(
    onDismiss: () -> Unit,
    title: String? = null,
    content: @Composable ColumnScope.() -> Unit,
) {
    Dialog(onDismissRequest = onDismiss, properties = DialogProperties(usePlatformDefaultWidth = false)) {
        Column(
            Modifier
                .padding(24.dp)
                .widthIn(max = 720.dp)
                .fillMaxWidth()
                .heightIn(max = 940.dp)
                .fillMaxHeight()
                .clip(RoundedCornerShape(WF.radius.xl))
                .background(WF.colors.canvas),
        ) {
            if (title != null) {
                Box(Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 12.dp)) {
                    Text(title, Modifier.align(Alignment.Center), style = WF.type.sectionTitle, color = WF.colors.ink)
                    CloseButton(Modifier.align(Alignment.CenterEnd), onClick = onDismiss)
                }
            }
            content()
        }
    }
}
