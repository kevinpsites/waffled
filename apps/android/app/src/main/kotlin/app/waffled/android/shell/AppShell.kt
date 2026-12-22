package app.waffled.android.shell

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.statusBars
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.android.AppContainer
import app.waffled.core.design.OnReturn
import app.waffled.core.design.WF
import app.waffled.feature.recipes.CookModeScreen
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.lifecycle.viewmodel.compose.viewModel
import app.waffled.android.auth.SessionViewModel
import app.waffled.core.model.WaffledModule
import app.waffled.core.network.RefreshDomain
import app.waffled.feature.capture.CaptureEnvironment
import app.waffled.feature.capture.CaptureSheet
import app.waffled.feature.capture.rememberCaptureModel
import app.waffled.feature.settings.ServerUpdateModal
import kotlinx.coroutines.launch

/** Something the Activity's intent asks the shell to open. */
sealed interface LaunchRequest {
    /** A debug deep link: land on [tab] already pushed into [route]. */
    data class Route(val tab: String, val route: AppRoute) : LaunchRequest

    /** A tapped event reminder: the Calendar (phone tab or tablet rail page) opens it. */
    data class Event(val eventId: String) : LaunchRequest
}

/**
 * The phone shell: four tabs (+ the capture FAB), one push stack per tab, and Cook Mode
 * raised over everything — the iOS `AppRoot`.
 */
@Composable
fun AppShell(
    container: AppContainer,
    launch: LaunchRequest?,
    onLaunchHandled: () -> Unit,
    /** The tablet kiosk shell instead of the phone's four tabs (see `KioskShellLayout.isTablet`). */
    isTablet: Boolean = false,
) {
    val sync = container.syncManager
    val modules by sync.modules.collectAsStateWithLifecycle()
    val members by sync.members.collectAsStateWithLifecycle()
    val zone by sync.householdZone.collectAsStateWithLifecycle()
    val viewer by container.identity.viewer.collectAsStateWithLifecycle()
    val rewardsSub by container.identity.rewardsEnabled.collectAsStateWithLifecycle()
    val sessionScope by container.sessionScope.collectAsStateWithLifecycle()
    val revisions by container.refreshBus.state.collectAsStateWithLifecycle()
    val tabs = remember(modules) { FlexSlot.tabs(modules) }
    val shell: ShellViewModel = viewModel()
    remember(sessionScope) { shell.begin(sessionScope) }
    var nav by shell::nav
    // null = closed; otherwise whether the mic starts on open.
    var capture by rememberSaveable { mutableStateOf<Boolean?>(null) }
    // A screen inside a tab (the barcode scanner, a pantry item) is drawing edge to edge.
    var shellCovered by remember { mutableStateOf(false) }
    val activity = LocalActivity.current
    val cook by container.cookStore.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val saveable = rememberSaveableStateHolder()
    val pageModels = remember(sessionScope) { PageModels() }

    // Only the synced tables go through PowerSync; identity + module flags are REST.
    LaunchedEffect(Unit) { container.startSync() }
    LaunchedEffect(Unit) { container.refreshSurfaces() }
    // Touching it binds reminders to sync once per process; notifications may have been allowed since.
    OnReturn { container.eventReminders.refresh() }
    // A theme flip recreates the Activity; only a real exit (sign-out, session end) clears.
    DisposableEffect(Unit) {
        onDispose { if (activity?.isChangingConfigurations != true) container.identity.clear() }
    }

    val choresOn = modules.isOn(WaffledModule.Chores)
    val rewardsOn = modules.rewardsOn(rewardsSub)
    val approvals by container.approvals.state.collectAsStateWithLifecycle()
    suspend fun loadApprovals() = container.approvals.load(sessionScope, choresOn, rewardsOn)
    // The one approvals queue feeds the hub badges, Today's banner and the screen — load
    // it here so none of them waits for a pull-to-refresh. surfaceRev is Today's pull-down.
    val surfaceRev by container.surfaceRev.collectAsStateWithLifecycle()
    OnReturn(sessionScope, choresOn, rewardsOn, revisions[RefreshDomain.Chores], revisions[RefreshDomain.Rewards], surfaceRev) {
        loadApprovals()
    }

    fun openEvent(id: String) {
        shell.pendingEventId = id
        if (isTablet) {
            shell.kioskNavRequest = app.waffled.feature.kiosk.KioskNav.Calendar
            return
        }
        if (nav.tab != TAB_CALENDAR) nav = nav.copy(tab = TAB_CALENDAR)
    }

    LaunchedEffect(launch) {
        when (launch) {
            // The tablet's rail selection lives inside KioskShell, so a deep link lands on
            // Today's page stack (Today is where the shell starts).
            is LaunchRequest.Route ->
                if (isTablet) shell.kioskStacks = shell.kioskStacks.push(app.waffled.feature.kiosk.KioskNav.Today, launch.route)
                else nav = nav.open(launch.tab, launch.route)
            is LaunchRequest.Event -> openEvent(launch.eventId)
            null -> return@LaunchedEffect
        }
        onLaunchHandled()
    }

    val actions = remember(sessionScope, choresOn, rewardsOn) {
        ShellActions(
            push = { nav = nav.push(it) },
            pop = { nav = nav.pop() ?: nav },
            replaceTop = { nav = nav.replaceTop(it) },
            selectTab = { nav = nav.select(it) },
            cook = { start ->
                scope.launch { container.cookStore.start() }
            },
            capture = { capture = it },
            signOut = container::signOut,
            reloadApprovals = { loadApprovals() },
            openEvent = { id -> openEvent(id) },
            coverShell = { shellCovered = it },
        )
    }

    // On screen exactly while there is a session; only its own ✕ or finishing ends that.
    val cooking = cook.session != null
    BackHandler(enabled = !isTablet && !cooking && nav.top != null) { actions.pop() }

    // Cook Mode covers the shell, so TalkBack must not reach what is under it.
    val behindCook = if (cooking) Modifier.clearAndSetSemantics {} else Modifier
    if (isTablet) {
        Box(Modifier.fillMaxSize().background(WF.colors.canvas)) {
            Box(behindCook) { KioskHost(container, shell, actions, onCapture = { capture = false }) }
            if (cooking) CookCover(container, kiosk = true, page = shell.kioskStacks)
        }
    } else Box(
        Modifier
            .fillMaxSize()
            .background(WF.colors.canvas),
    ) {
        // Full-screen editors, like the iOS covers: their own footer sits where the bar would be.
        val coversTabBar = nav.top is AppRoute.MealBuilder || nav.top is AppRoute.RecipeEditor
        val strip = rememberSyncStrip(sync).takeUnless { shellCovered || coversTabBar }
        // A recipe's photo runs up behind the status bar; its own bar clears it. Under a strip
        // it starts below, like every other page.
        val padsTop = strip != null || !(shellCovered || nav.top is AppRoute.Recipe)
        Column(behindCook.fillMaxSize()) {
        Box(if (padsTop) Modifier.statusBarsPadding() else Modifier) { OfflineBanner(strip) }
        Box(
            Modifier.weight(1f).fillMaxWidth()
                .then(if (padsTop) Modifier.consumeWindowInsets(WindowInsets.statusBars) else Modifier)
                // The meal builder's dark bar runs to the bottom edge and pads itself.
                .then(if (nav.top is AppRoute.RecipeEditor) Modifier.navigationBarsPadding() else Modifier),
        ) {
            val top = nav.top
            // Each tab root and each pushed screen gets its own saveable-state slot, so the
            // Meals segment, a list's scroll position… survive a push/pop or a tab switch
            // the way an iOS NavigationStack keeps them. Keyed by the route too, so a new
            // screen at the same depth never inherits a popped one's state.
            SavedPage(saveable, pageModels, nav.slot, nav.pageSlots) {
                if (top == null) TabRoot(nav.tab, container, actions) else RouteHost(top, container, actions)
            }
        }
        }

        if (!coversTabBar && !shellCovered) WaffledTabBar(
            tabs = tabs,
            selected = tabs.firstOrNull { it.id == nav.tab } ?: tabs.first(),
            onSelect = { actions.selectTab(it.id) },
            onCapture = { capture = false },
            modifier = behindCook.align(Alignment.BottomCenter),
            familyBadge = approvalBadgeCount(approvals, modules, rewardsOn, viewer),
        )

        if (cooking) CookCover(container, kiosk = false, page = nav)
    }

    val captureModel = rememberCaptureModel(container.captureApi, container.refreshBus, container.captureEventWriter)
    capture?.let { dictate ->
        CaptureSheet(
            model = captureModel,
            environment = CaptureEnvironment(
                members = members,
                currentPersonId = viewer?.id,
                viewer = viewer,
                zone = zone,
                goalsOn = modules.isOn(WaffledModule.Goals),
                pantryOn = modules.isOn(WaffledModule.Pantry),
                rewardsOn = rewardsOn,
            ),
            // A captured event can be a countdown, and the capture path has no countdown signal.
            onDismiss = {
                capture = null
                container.bumpCountdowns()
            },
            autoDictate = dictate,
        )
    }

    val usedInCookMode by container.cookStore.pendingPantryReconcile.collectAsStateWithLifecycle()
    usedInCookMode?.let {
        PantryUsedSheet(container, it.title, it.matches, onDismiss = container.cookStore::clearPantryReconcile)
    }

    // App-wide: the "newer server available" modal can appear over any screen.
    ServerUpdateModal(container.settingsApi, container.updateDismissal)
}

/**
 * Cook Mode over the whole shell. Back leaves the app rather than the cook, so it is still
 * there on return and its timers ring from their notifications. The newest Back wins, so
 * this one is set again whenever a [page] opens underneath (a tapped event reminder).
 */
@Composable
private fun CookCover(container: AppContainer, kiosk: Boolean, page: Any) {
    val activity = LocalActivity.current
    key(page) { BackHandler { activity?.moveTaskToBack(true) } }
    CookModeScreen(
        store = container.cookStore,
        modifier = Modifier.fillMaxSize().background(WF.colors.canvas),
        kiosk = kiosk,
    )
}
