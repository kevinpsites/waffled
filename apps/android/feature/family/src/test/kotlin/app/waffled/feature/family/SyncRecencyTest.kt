package app.waffled.feature.family

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals

class SyncRecencyTest {
    private val now = Instant.parse("2026-10-07T12:00:00Z")
    private fun ago(seconds: Long) = SyncRecency.label(now.minusSeconds(seconds), now)

    @Test fun neverSyncedSaysSo() = assertEquals("Not yet synced", SyncRecency.label(null, now))

    @Test fun countsInTheLargestWholeUnit() {
        assertEquals("Last synced 12 seconds ago", ago(12))
        assertEquals("Last synced 1 minute ago", ago(60))
        assertEquals("Last synced 59 minutes ago", ago(3599))
        assertEquals("Last synced 1 hour ago", ago(3600))
        assertEquals("Last synced 2 days ago", ago(2 * 86_400L + 5))
    }

    @Test fun aSyncThisSecondOrAheadOfTheClockIsJustNow() {
        assertEquals("Last synced just now", ago(0))
        assertEquals("Last synced just now", ago(-30))
    }
}
