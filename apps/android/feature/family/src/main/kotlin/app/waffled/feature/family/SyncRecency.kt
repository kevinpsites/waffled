package app.waffled.feature.family

import java.time.Duration
import java.time.Instant

/** The sync sheet's "Last synced 5 minutes ago" line. */
object SyncRecency {
    fun label(at: Instant?, now: Instant): String {
        if (at == null) return "Not yet synced"
        val seconds = Duration.between(at, now).seconds
        val (count, unit) = when {
            seconds < 1 -> return "Last synced just now"
            seconds < 60 -> seconds to "second"
            seconds < 3_600 -> seconds / 60 to "minute"
            seconds < 86_400 -> seconds / 3_600 to "hour"
            else -> seconds / 86_400 to "day"
        }
        return "Last synced $count $unit${if (count == 1L) "" else "s"} ago"
    }
}
