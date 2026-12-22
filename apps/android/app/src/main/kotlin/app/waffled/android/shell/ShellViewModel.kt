package app.waffled.android.shell

import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.ViewModel

/**
 * Holds the shell's navigation across configuration changes (a theme flip or a locale
 * change recreates the Activity). A ViewModel rather than `rememberSaveable`: routes carry
 * feature DTOs that aren't all `@Serializable`, and a Bundle would cap the stack's size.
 * A process death still lands on Today, as iOS does.
 */
class ShellViewModel : ViewModel() {
    private var owner: Any? = null

    /** Whoever signs in next, or the next household, starts on Today: the open pages are the last one's. */
    fun begin(session: Any) {
        if (owner === session) return
        if (owner != null) {
            nav = NavState(tab = TAB_TODAY)
            kioskStacks = KioskPageStacks()
            pendingEventId = null
            kioskNavRequest = null
        }
        owner = session
    }

    var nav by mutableStateOf(NavState<AppRoute>(tab = TAB_TODAY))

    /** An event the Calendar tab opens on arrival; cleared once its detail is showing. */
    var pendingEventId by mutableStateOf<String?>(null)

    /** A rail destination the tablet shell should jump to; cleared once it has. */
    var kioskNavRequest by mutableStateOf<app.waffled.feature.kiosk.KioskNav?>(null)

    /** The tablet's per-rail-page drill-in stacks. */
    var kioskStacks by mutableStateOf(KioskPageStacks<AppRoute>())
}
