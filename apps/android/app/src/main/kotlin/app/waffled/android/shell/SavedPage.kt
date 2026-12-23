package app.waffled.android.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.SaveableStateHolder
import androidx.compose.runtime.setValue

/**
 * The page in [slot], with its scroll position, picks and models kept while it stays on a stack.
 * [pages] is every slot still on a stack: a closed page's state goes with it, or reopening
 * the page would bring back old drafts.
 */
@Composable
internal fun SavedPage(
    holder: SaveableStateHolder,
    models: PageModels,
    slot: String,
    pages: Set<String>,
    content: @Composable () -> Unit,
) {
    var lastPages by remember { mutableStateOf(pages) }
    LaunchedEffect(pages) {
        (lastPages - pages).forEach {
            holder.removeState(it)
            models.close(it)
        }
        lastPages = pages
    }
    key(slot) {
        holder.SaveableStateProvider(slot) {
            CompositionLocalProvider(LocalCurrentPage provides remember(models) { CurrentPage(models, slot) }, content)
        }
    }
}
