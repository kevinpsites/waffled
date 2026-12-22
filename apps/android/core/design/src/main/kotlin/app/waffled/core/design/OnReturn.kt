package app.waffled.core.design

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId

/**
 * Runs [block] each time the screen comes into view: when it opens, when the app returns to
 * the front, and when one of [keys] changes. Leaving cancels it, so load through
 * `RestFetch.result`, which doesn't mistake that for a failed load.
 */
@Composable
fun OnReturn(vararg keys: Any?, block: suspend CoroutineScope.() -> Unit) {
    val owner = LocalLifecycleOwner.current
    val current by rememberUpdatedState(block)
    LaunchedEffect(owner, *keys) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.RESUMED) { current() }
    }
}

/** The time, moving on at each minute and whenever the app returns to the front. */
@Composable
fun rememberNow(): Instant {
    var now by remember { mutableStateOf(Instant.now()) }
    OnReturn {
        while (true) {
            now = Instant.now()
            delay(millisToNextMinute(now))
        }
    }
    return now
}

/** The date in [zone]. Recomposes only when the day changes. */
@Composable
fun rememberToday(zone: ZoneId): LocalDate {
    var today by remember(zone) { mutableStateOf(LocalDate.now(zone)) }
    OnReturn(zone) {
        while (true) {
            val now = Instant.now()
            today = now.atZone(zone).toLocalDate()
            delay(millisToNextMinute(now))
        }
    }
    return today
}

internal fun millisToNextMinute(now: Instant): Long = 60_000 - Math.floorMod(now.toEpochMilli(), 60_000L)
