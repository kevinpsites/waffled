package app.waffled.android.shell

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Port of `OfflineBannerGateTests.swift`, plus the strip's copy. Times are milliseconds. */
class OfflineBannerGateTest {
    private val t0 = 50_000L
    private val gate = OfflineBannerGate()

    @Test fun gracePeriodIsTenSeconds() = assertEquals(10_000L, OfflineBannerGate.GRACE_MS)

    @Test fun briefBlipNeverShows() {
        assertEquals(t0 + 10_000, gate.connectivityChanged(false, t0))
        gate.connectivityChanged(false, t0 + 9_000)
        assertFalse(gate.isShowing)
        assertNull(gate.connectivityChanged(true, t0 + 9_000))
        assertFalse(gate.isShowing)
    }

    @Test fun sustainedOutageShows() {
        gate.connectivityChanged(false, t0)
        assertFalse(gate.isShowing)
        assertNull(gate.connectivityChanged(false, t0 + 10_000))
        assertTrue(gate.isShowing)
    }

    @Test fun reconnectCancelsPendingShowAndRestartsGrace() {
        gate.connectivityChanged(false, t0)
        gate.connectivityChanged(true, t0 + 6_000)
        assertEquals(t0 + 17_000, gate.connectivityChanged(false, t0 + 7_000))
        gate.connectivityChanged(false, t0 + 12_000)
        assertFalse(gate.isShowing)
        gate.connectivityChanged(false, t0 + 17_000)
        assertTrue(gate.isShowing)
    }

    @Test fun shownBannerHidesImmediatelyOnReconnect() {
        gate.connectivityChanged(false, t0)
        gate.connectivityChanged(false, t0 + 10_000)
        assertNull(gate.connectivityChanged(true, t0 + 11_000))
        assertFalse(gate.isShowing)
    }

    @Test fun repeatedDisconnectEventsKeepTheOriginalDeadline() {
        val first = gate.connectivityChanged(false, t0)
        assertEquals(first, gate.connectivityChanged(false, t0 + 4_000))
    }

    /** iOS pauses its clock while suspended; here coming back to the front starts the wait over. */
    @Test fun timeInTheBackgroundDoesNotCountTowardTheGrace() {
        gate.connectivityChanged(false, t0)
        gate.returned(t0 + 32_000)
        assertEquals(t0 + 42_000, gate.connectivityChanged(false, t0 + 32_000))
        assertFalse(gate.isShowing)
    }

    @Test fun aShownBannerStaysUpAcrossATripToTheBackground() {
        gate.connectivityChanged(false, t0)
        gate.connectivityChanged(false, t0 + 10_000)
        gate.returned(t0 + 60_000)
        gate.connectivityChanged(false, t0 + 60_000)
        assertTrue(gate.isShowing)
    }

    @Test fun theStripSaysWhatIsWaiting() {
        assertNull(SyncStrip.of(offline = false, pending = 0))
        assertEquals(SyncStrip(true, "Offline · showing your saved data"), SyncStrip.of(true, 0))
        assertEquals(SyncStrip(true, "Offline · 1 change saved, will sync when you're back"), SyncStrip.of(true, 1))
        assertEquals(SyncStrip(false, "Syncing 1 change…"), SyncStrip.of(false, 1))
        assertEquals(SyncStrip(false, "Syncing 3 changes…"), SyncStrip.of(false, 3))
    }
}
