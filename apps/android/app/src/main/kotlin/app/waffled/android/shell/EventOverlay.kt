package app.waffled.android.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.android.AppContainer
import app.waffled.feature.calendar.EventDetailSheet
import app.waffled.feature.calendar.EventRow
import kotlinx.coroutines.launch

/**
 * Opens an event over the page you are on, so closing it leaves you there. An event this
 * device hasn't synced yet goes to the Calendar, which can wait for it.
 */
@Composable
internal fun rememberEventOverlay(container: AppContainer, actions: ShellActions): (String) -> Unit {
    val sync = container.syncManager
    val zone by sync.householdZone.collectAsStateWithLifecycle()
    val members by sync.members.collectAsStateWithLifecycle()
    val rowsByDay by container.calendarModel.rowsByDay.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var openRow by remember { mutableStateOf<EventRow?>(null) }

    openRow?.let { row ->
        EventDetailSheet(
            api = container.calendarApi,
            opened = row,
            zone = zone,
            members = members,
            rows = rowsByDay,
            writer = sync,
            refreshBus = container.refreshBus,
            onChanged = { scope.launch { container.countdownsModel.loadAfterQueuedWrite() } },
            onDismiss = { openRow = null },
        )
    }
    return { id -> container.calendarModel.rowFor(id)?.let { openRow = it } ?: actions.openEvent(id) }
}
