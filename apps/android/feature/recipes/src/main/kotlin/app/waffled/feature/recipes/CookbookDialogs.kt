package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledTextField

/**
 * A full-height page over the current one. A dialog and not a bottom sheet: a sheet's own
 * drag would fight the page's pull to refresh and the Edit rows drag. System Back arrives as
 * [onBack], so a page with a stack of its own decides what it closes.
 */
@Composable
internal fun CookbookPageDialog(onBack: () -> Unit, content: @Composable ColumnScope.() -> Unit) {
    Dialog(
        onDismissRequest = onBack,
        properties = DialogProperties(
            dismissOnClickOutside = false,
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        val view = LocalView.current
        val dark = WF.colors.isDark
        SideEffect {
            // The dialog has its own window, so the app's status bar icon colour doesn't reach it.
            val window = (view.parent as? DialogWindowProvider)?.window ?: return@SideEffect
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
        Column(
            Modifier
                .fillMaxSize()
                .background(WF.colors.canvas)
                .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)),
            content = content,
        )
    }
}

/** A text action for a page bar: Cancel, Done, Save. */
@Composable
internal fun CookbookBarAction(label: String, strong: Boolean = false, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        Modifier
            .alpha(if (enabled) 1f else 0.4f)
            .clip(CircleShape)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .heightIn(min = 40.dp)
            .padding(horizontal = 10.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            style = WF.type.size(16.sp, if (strong) FontWeight.SemiBold else FontWeight.Normal),
            color = WF.colors.primary,
            maxLines = 1,
        )
    }
}

/** One question with one line for an answer. */
@Composable
internal fun CookbookQuestionDialog(
    title: String,
    message: String,
    hint: String,
    confirm: String,
    start: String = "",
    required: Boolean = true,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var text by rememberSaveable { mutableStateOf(start) }
    val ready = !required || text.isNotBlank()
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = WF.colors.card,
        title = { Text(title, style = WF.type.sectionTitle, color = WF.colors.ink) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(message, style = WF.type.label.copy(fontWeight = FontWeight.Normal), color = WF.colors.ink2)
                WaffledTextField(
                    text,
                    { text = it },
                    Modifier.focusRequester(rememberInitialFocus()),
                    placeholder = hint,
                    keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
                    keyboardActions = KeyboardActions(onDone = { if (ready) onConfirm(text) }),
                    fill = WF.colors.panel,
                )
            }
        },
        confirmButton = {
            TextButton({ onConfirm(text) }, enabled = ready) { Text(confirm, fontWeight = FontWeight.SemiBold) }
        },
        dismissButton = { TextButton(onDismiss) { Text("Cancel", color = WF.colors.ink2) } },
    )
}

/** "New collection", from the home and from the browse grid's title menu. */
@Composable
internal fun NewCollectionDialog(message: String, onDismiss: () -> Unit, onCreate: (String) -> Unit) =
    CookbookQuestionDialog("New collection", message, "Rice dishes", "Create", onDismiss = onDismiss) { onCreate(it.trim()) }
