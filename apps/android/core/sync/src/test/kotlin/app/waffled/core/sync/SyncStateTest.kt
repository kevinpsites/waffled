package app.waffled.core.sync

import kotlin.test.Test
import kotlin.test.assertEquals

class SyncStateTest {
    @Test fun `still reaching the server is not offline`() {
        assertEquals(SyncState.Connecting, syncStateOf(connected = false, connecting = true))
        assertEquals(SyncState.Connected, syncStateOf(connected = true, connecting = false))
        assertEquals(SyncState.Offline, syncStateOf(connected = false, connecting = false))
    }
}
