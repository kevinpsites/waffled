package app.waffled.android.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf

/**
 * The models of every page still on a stack. A page under another one leaves composition;
 * rebuilding its model on Back would show it empty for a moment, and an empty page cannot
 * hold a scroll position.
 */
class PageModels {
    private val bySlot = HashMap<String, HashMap<Any, Any>>()

    @Suppress("UNCHECKED_CAST")
    fun <T : Any> get(slot: String, key: Any, build: () -> T): T =
        bySlot.getOrPut(slot) { HashMap() }.getOrPut(key, build) as T

    fun close(slot: String) {
        bySlot.remove(slot)
    }
}

internal class CurrentPage(val models: PageModels, val slot: String)

internal val LocalCurrentPage = staticCompositionLocalOf<CurrentPage> { error("Not inside a SavedPage") }

/** [build]'s model, kept while this page is on a stack. It must not hold a composition's scope. */
@Composable
internal inline fun <reified T : Any> rememberOnPage(key: Any, noinline build: () -> T): T {
    val page = LocalCurrentPage.current
    return remember(page, key) { page.models.get(page.slot, T::class to key, build) }
}
