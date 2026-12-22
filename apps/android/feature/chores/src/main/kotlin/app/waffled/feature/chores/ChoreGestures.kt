package app.waffled.feature.chores

import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.interaction.collectIsDraggedAsState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.input.nestedscroll.NestedScrollConnection
import androidx.compose.ui.input.nestedscroll.NestedScrollSource
import androidx.compose.ui.input.nestedscroll.nestedScroll

/**
 * `verticalScroll` for a form inside a bottom sheet, where only a finger may drag the sheet.
 *
 * Focusing a field scrolls it into view, and the sheet takes the leftover of that scroll as
 * a drag that nothing settles. Displaced far enough, it counts as closing, and the resize
 * for the keyboard then parks it off screen, still open.
 */
@Composable
internal fun Modifier.sheetFormScroll(state: ScrollState): Modifier {
    val dragged by state.interactionSource.collectIsDraggedAsState()
    val guard = remember {
        object : NestedScrollConnection {
            override fun onPostScroll(consumed: Offset, available: Offset, source: NestedScrollSource): Offset =
                if (dragged) Offset.Zero else available
        }
    }
    return nestedScroll(guard).verticalScroll(state)
}
