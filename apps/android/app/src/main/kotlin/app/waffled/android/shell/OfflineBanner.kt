package app.waffled.android.shell

import android.os.SystemClock
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.expandVertically
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.shrinkVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material.icons.filled.WifiOff
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.waffled.core.design.FamilyColor
import app.waffled.core.design.WF
import app.waffled.core.sync.SyncManager
import app.waffled.core.sync.SyncState
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.collectLatest

/**
 * Decides when "Offline" may show: only after [GRACE_MS] of unbroken disconnect, so a
 * reconnect or a normal start never flashes the strip. Clock-free: the caller passes `now`
 * and checks again at the instant it is given back.
 */
class OfflineBannerGate {
    var isShowing = false
        private set
    private var offlineSince: Long? = null

    /** Returns when to check again if still disconnected, or null when nothing is pending. */
    fun connectivityChanged(connected: Boolean, now: Long): Long? {
        if (connected) {
            offlineSince = null
            isShowing = false
            return null
        }
        val since = offlineSince ?: now.also { offlineSince = it }
        if (now - since >= GRACE_MS) isShowing = true
        return if (isShowing) null else since + GRACE_MS
    }

    /** Back at the front: sync couldn't reconnect in the background, so that time isn't an outage. */
    fun returned(now: Long) {
        if (!isShowing && offlineSince != null) offlineSince = now
    }

    companion object {
        const val GRACE_MS = 10_000L
    }
}

data class SyncStrip(val offline: Boolean, val text: String) {
    companion object {
        /** Null when there is nothing to say. */
        fun of(offline: Boolean, pending: Int): SyncStrip? {
            val changes = "$pending change${if (pending == 1) "" else "s"}"
            return when {
                offline && pending > 0 -> SyncStrip(true, "Offline · $changes saved, will sync when you're back")
                offline -> SyncStrip(true, "Offline · showing your saved data")
                pending > 0 -> SyncStrip(false, "Syncing $changes…")
                else -> null
            }
        }
    }
}

/** What the strip should say now, or null for no strip. */
@Composable
fun rememberSyncStrip(sync: SyncManager): SyncStrip? {
    val gate = remember { OfflineBannerGate() }
    var offline by remember { mutableStateOf(false) }
    val pending by sync.pendingUploads.collectAsStateWithLifecycle()
    val owner = LocalLifecycleOwner.current
    LaunchedEffect(owner, sync) {
        owner.lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            gate.returned(SystemClock.uptimeMillis())
            sync.state.collectLatest { state ->
                val connected = state == SyncState.Connected
                var checkAt = gate.connectivityChanged(connected, SystemClock.uptimeMillis())
                offline = gate.isShowing
                while (checkAt != null) {
                    delay(checkAt - SystemClock.uptimeMillis())
                    checkAt = gate.connectivityChanged(connected, SystemClock.uptimeMillis())
                    offline = gate.isShowing
                }
            }
        }
    }
    return SyncStrip.of(offline, pending)
}

/** The app-wide "Offline" / "Syncing N changes…" strip that sits under the status bar. */
@Composable
fun OfflineBanner(strip: SyncStrip?, modifier: Modifier = Modifier) {
    // Kept so the words stay put while the strip folds away.
    var last by remember { mutableStateOf(strip) }
    if (strip != null) last = strip
    AnimatedVisibility(
        visible = strip != null,
        modifier = modifier,
        enter = expandVertically(tween(250)) + fadeIn(tween(250)),
        exit = shrinkVertically(tween(250)) + fadeOut(tween(250)),
    ) {
        val shown = last ?: return@AnimatedVisibility
        val ink = if (shown.offline) WF.colors.onInk else Color.White
        Row(
            Modifier
                .fillMaxWidth()
                .background(if (shown.offline) WF.colors.ink2 else FamilyColor.Person3.solid)
                .padding(horizontal = 16.dp, vertical = 7.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                if (shown.offline) Icons.Filled.WifiOff else Icons.Filled.Sync,
                contentDescription = null,
                tint = ink,
                modifier = Modifier.size(14.dp),
            )
            Text(
                shown.text,
                style = TextStyle(fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold),
                color = ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}
