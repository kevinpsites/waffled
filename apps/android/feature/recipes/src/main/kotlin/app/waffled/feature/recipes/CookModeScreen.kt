package app.waffled.feature.recipes

import android.Manifest
import android.content.Context
import android.content.pm.PackageManager
import android.os.Build
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectHorizontalDragGestures
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.selection.selectableGroup
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.FormatListBulleted
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Pause
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Timer
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.repeatOnLifecycle
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledPrimaryCTA
import app.waffled.core.design.WaffledSecondaryCTA
import app.waffled.core.design.wfDashedBorder
import app.waffled.core.design.wfShadow3
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Full-screen, step-by-step Cook Mode, the twin of iOS `CookModeView`. [kiosk] is the
 * tablet: bigger type, and the step's ingredients in a sidebar when there is room.
 *
 * Timers are wall-clock instants the store persists; the ticker here only reads them.
 * Leaving the screen never cancels a pending alert, because this is also torn down when
 * the app goes to the background, and that alert is what reaches the cook.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CookModeScreen(
    store: CookSessionStore,
    modifier: Modifier = Modifier,
    kiosk: Boolean = false,
) {
    val state by store.state.collectAsStateWithLifecycle()
    val session = state.session ?: return
    val scope = rememberCoroutineScope()

    var showOverview by rememberSaveable { mutableStateOf(false) }
    var rating by rememberSaveable { mutableStateOf(false) }
    /** Bumped once a second purely to re-read the clock; the timers own their own truth. */
    var tickNow by remember { mutableLongStateOf(System.currentTimeMillis()) }

    val firing = state.timers.firstOrNull { it.firing }
    val dockTimers = state.timers.filterNot { it.firing }

    KeepScreenOn()
    RequestNotificationPermissionOnce()
    TimerRing(store, ringing = firing != null) { tickNow = System.currentTimeMillis() }
    LaunchedEffect(session.plateId, session.dishes.map { it.id }) { store.loadNotes() }

    Box(
        modifier
            .fillMaxSize()
            .background(WF.colors.canvas)
            // Covers whatever is behind it, for touch as well as sight.
            .pointerInput(Unit) {},
    ) {
        Column(
            Modifier
                .fillMaxSize()
                .statusBarsPadding()
                .recalculateWindowInsets()
                .navigationBarsPadding()
                // Only the alarm can be answered while it rings.
                .then(if (firing != null) Modifier.clearAndSetSemantics {} else Modifier),
        ) {
            CookTopBar(
                title = session.title,
                onClose = { store.end() },
                onOverview = { showOverview = true },
            )
            // A lone tab is noise.
            if (session.dishes.size > 1) {
                DishTabs(session, state.timers, tickNow, kiosk, onPick = store::switchToDish)
            }
            ReturnPill(
                mark = session.pendingReturn,
                title = session.pendingReturnTitle,
                onBack = { store.goBack() },
                onDismiss = { store.dismissReturn() },
            )
            ExactAlarmOffer(timerRunning = state.timers.any { it.running })
            LinearProgressIndicator(
                progress = { if (session.steps.isEmpty()) 0f else (session.index + 1f) / session.steps.size },
                color = WF.colors.primary,
                trackColor = WF.colors.line,
                gapSize = 0.dp,
                drawStopIndicator = {},
                modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 6.dp),
            )
            StepPane(
                store = store,
                session = session,
                note = state.lastNotes[session.activeDishId],
                kiosk = kiosk,
                dockRoom = if (dockTimers.isEmpty()) 0.dp else 96.dp,
                modifier = Modifier.weight(1f),
            )
            CookNavBar(
                canGoBack = session.index > 0,
                action = session.primaryAction,
                onBack = { store.index = session.index - 1 },
                onNext = { store.index = session.index + 1 },
                onNextDish = { store.finishDish() },
                onMarkCooked = { rating = true },
            )
        }

        if (dockTimers.isNotEmpty() && firing == null) {
            Column(
                Modifier
                    .align(Alignment.BottomEnd)
                    .recalculateWindowInsets()
                    .navigationBarsPadding()
                    .padding(horizontal = 16.dp)
                    .padding(bottom = 92.dp)
                    .widthIn(max = 360.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                for (t in dockTimers) {
                    key(t.id) {
                        TimerDockRow(
                            timer = t,
                            now = tickNow,
                            onJump = { store.jump(t) },
                            onTogglePause = { if (t.running) store.pauseTimer(t) else store.resumeTimer(t) },
                            onDismiss = { store.removeTimer(t) },
                        )
                    }
                }
            }
        }

        firing?.let { t ->
            AlarmOverlay(
                timer = t,
                onJump = {
                    store.jump(t)
                    store.removeTimer(t)
                },
                onAddMinute = { store.addMinute(t) },
                onDismiss = { store.removeTimer(t) },
            )
        }
    }

    if (showOverview) {
        ModalBottomSheet(
            onDismissRequest = { showOverview = false },
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = WF.colors.canvas,
        ) {
            CookOverviewSheet(
                title = session.activeDish?.title ?: session.title,
                steps = session.steps,
                ingredients = session.ingredients,
                currentIndex = session.index,
                isTicked = session::isTicked,
                tickedCount = session.tickedCount,
                onToggleTick = store::toggleTick,
                onPickStep = {
                    store.index = it
                    showOverview = false
                },
                onDone = { showOverview = false },
            )
        }
    }

    if (rating) {
        RateAndNoteSheet(
            title = session.title,
            onSave = store::logCook,
            onDismiss = {
                rating = false
                scope.launch { store.completeAfterLog() }
            },
        )
    }
}

/**
 * Who makes the noise. On screen it is the app's own looping chime; away from the screen
 * it is the notification, which the phone keeps ringing even with the app asleep.
 */
@Composable
private fun TimerRing(store: CookSessionStore, ringing: Boolean, onTick: () -> Unit) {
    val context = LocalContext.current
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val chime = remember { CookChime(context.applicationContext) }
    val tick by rememberUpdatedState(onTick)

    // Stopped with the screen: a timer that comes due meanwhile belongs to its notification.
    LaunchedEffect(lifecycle) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            store.tick()
            // Back from Settings, perhaps, where exact alarms were just allowed.
            store.rescheduleTimers()
            while (true) {
                store.tick()
                if (store.timers.any { it.firing }) chime.start()
                tick()
                delay(1000)
            }
        }
    }
    LaunchedEffect(ringing) { if (!ringing) chime.stop() }
    DisposableEffect(lifecycle) {
        // Not through state: nothing recomposes once the app is in the background.
        val observer = LifecycleEventObserver { _, event ->
            if (event == Lifecycle.Event.ON_STOP && store.onHidden()) chime.stop()
        }
        lifecycle.addObserver(observer)
        onDispose {
            lifecycle.removeObserver(observer)
            chime.stop()
            // Covered in mid-ring by a kiosk's profile picker. Ending the cook drops its timers first.
            if (lifecycle.currentState.isAtLeast(Lifecycle.State.STARTED)) store.onHidden()
        }
    }
}

/**
 * Asked once, when a timer first runs on a phone that would let its alert slip. Either
 * answer is remembered; timers work without it, only less punctually.
 */
@Composable
private fun ExactAlarmOffer(timerRunning: Boolean) {
    val context = LocalContext.current
    val prefs = remember { context.getSharedPreferences("waffled.cook", Context.MODE_PRIVATE) }
    var answered by remember { mutableStateOf(prefs.getBoolean(EXACT_ALARM_ANSWERED, false)) }
    if (!timerRunning || answered) return
    val settings = remember { CookTimerAlarm.exactAlarmSettings(context) } ?: return
    fun answer() {
        answered = true
        prefs.edit().putBoolean(EXACT_ALARM_ANSWERED, true).apply()
    }
    Column(
        Modifier
            .padding(horizontal = 20.dp, vertical = 4.dp)
            .fillMaxWidth()
            .background(WF.colors.panel, RoundedCornerShape(WF.radius.md))
            .padding(start = 14.dp, end = 6.dp, top = 10.dp, bottom = 2.dp),
    ) {
        Text(
            "Timers can ring a few minutes late when the screen is off. To ring on time, allow alarms for Waffled.",
            style = WF.type.size(14.sp),
            color = WF.colors.ink,
        )
        Row(Modifier.align(Alignment.End)) {
            CookbookBarAction("Not now") { answer() }
            CookbookBarAction("Allow alarms", strong = true) {
                answer()
                runCatching { context.startActivity(settings) }
            }
        }
    }
}

private const val EXACT_ALARM_ANSWERED = "exactAlarmAnswered"

/** The dish, its progress and its soonest running timer, so a simmering side still says so. */
@Composable
private fun DishTabs(
    session: CookSession,
    timers: List<CookTimer>,
    now: Long,
    kiosk: Boolean,
    onPick: (String) -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .selectableGroup()
            .padding(start = 20.dp, end = 20.dp, bottom = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        for (dish in session.dishes) {
            val on = dish.id == session.activeDishId
            val soonest = CookSession.timers(timers, dish.id).filter { it.running && !it.firing }.minByOrNull { it.fireAtMillis }
            val shape = RoundedCornerShape(WF.radius.md)
            // `onInk`, never white: `ink` flips to a warm off-white in dark mode.
            val tint = if (on) WF.colors.onInk else WF.colors.ink2
            Column(
                Modifier
                    .clip(shape)
                    .background(if (on) WF.colors.ink else WF.colors.panel)
                    .selectable(selected = on, role = Role.Tab) { onPick(dish.id) }
                    .padding(horizontal = 14.dp, vertical = 7.dp),
                verticalArrangement = Arrangement.spacedBy(2.dp),
            ) {
                Text(
                    dish.title,
                    Modifier.widthIn(max = 260.dp),
                    style = WF.type.size(if (kiosk) 16.sp else 14.sp, FontWeight.Bold),
                    color = tint,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Row(
                    horizontalArrangement = Arrangement.spacedBy(5.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(session.status(dish.id), style = WF.type.size(12.sp, FontWeight.Medium), color = tint.copy(alpha = 0.85f))
                    if (soonest != null) {
                        val timerTint = if (on) WF.colors.onInk else WF.colors.primaryD
                        Icon(Icons.Filled.Timer, "Timer", Modifier.size(11.dp), tint = timerTint)
                        Text(
                            CookTimer.mmss(soonest.remaining(now)),
                            style = WF.type.size(12.sp, FontWeight.Black).copy(fontFeatureSettings = "tnum"),
                            color = timerTint,
                        )
                    }
                }
            }
        }
    }
}

/** Below this the sidebar would leave the instruction a few words a line. */
private val SIDEBAR_ROOM = 840.dp

/** The step, centred when short and scrolling when long. A sideways swipe turns the page. */
@Composable
private fun StepPane(
    store: CookSessionStore,
    session: CookSession,
    note: LastCookNote?,
    kiosk: Boolean,
    dockRoom: Dp,
    modifier: Modifier = Modifier,
) {
    val step = session.steps.getOrNull(session.index)
    val chips = step?.ingredients.orEmpty()
    BoxWithConstraints(
        modifier.fillMaxWidth().pointerInput(session.activeDishId) {
            var from = Offset.Zero
            var to = Offset.Zero
            detectHorizontalDragGestures(
                onDragStart = { from = it; to = it },
                onDragEnd = {
                    val by = CookSession.swipe(to.x - from.x, to.y - from.y, 44.dp.toPx())
                    val next = store.index + by
                    if (by != 0 && next in store.steps.indices) store.index = next
                },
            ) { change, _ -> to = change.position }
        },
    ) {
        val sidebar = kiosk && chips.isNotEmpty() && maxWidth >= SIDEBAR_ROOM
        val height = maxHeight
        Row(Modifier.fillMaxSize()) {
            if (sidebar) IngredientsSidebar(session, chips, onToggle = store::toggleTick)
            // Its own scroll per step, so the next one starts at the top.
            key(session.activeDishId, session.index) {
                Column(
                    Modifier
                        .weight(1f)
                        .fillMaxHeight()
                        .verticalScroll(rememberScrollState())
                        .heightIn(min = height)
                        .padding(horizontal = if (kiosk) 56.dp else 28.dp, vertical = 24.dp)
                        .padding(bottom = dockRoom),
                    verticalArrangement = Arrangement.spacedBy(24.dp, Alignment.CenterVertically),
                ) {
                    val number = step?.stepNumber ?: (session.index + 1)
                    Text(
                        text = "STEP $number OF ${session.steps.size}",
                        style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Black, letterSpacing = 1.4.sp),
                        color = WF.colors.success,
                    )
                    Text(
                        text = step?.instruction.orEmpty(),
                        style = WF.type.serif(if (kiosk) 56.sp else 38.sp, FontWeight.SemiBold)
                            .copy(lineHeight = if (kiosk) 66.sp else 46.sp),
                        color = WF.colors.ink,
                    )
                    val secs = step?.timerSeconds ?: 0
                    if (secs > 0) StartTimerButton(secs) { store.startTimer(secs, session.index, number) }
                    else AddTimerControl { store.startTimer(it, session.index, number) }
                    if (chips.isNotEmpty() && !sidebar) IngredientChips(session, chips, kiosk, store::toggleTick)
                    step?.note?.let { StepNoteCard { Text("📝 $it", style = noteStyle(kiosk), color = WF.colors.ink2) } }
                    if (session.index == 0 && note != null) {
                        StepNoteCard {
                            SectionLabel("Note from last time")
                            Text("${note.dateLabel}: ${note.text}", style = noteStyle(kiosk), color = WF.colors.ink)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun noteStyle(kiosk: Boolean) = WF.type.size(if (kiosk) 19.sp else 16.sp)

@Composable
private fun StepNoteCard(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxWidth().background(WF.colors.panel, RoundedCornerShape(WF.radius.md)).padding(14.dp),
    verticalArrangement = Arrangement.spacedBy(6.dp),
    content = content,
)

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun IngredientChips(session: CookSession, chips: List<String>, kiosk: Boolean, onToggle: (String) -> Unit) = FlowRow(
    horizontalArrangement = Arrangement.spacedBy(8.dp),
    verticalArrangement = Arrangement.spacedBy(8.dp),
) {
    for (chip in chips) {
        val tickKey = CookSession.ingredientKey(chip, session.ingredients)
        val on = session.isTicked(tickKey)
        Row(
            Modifier
                .clip(RoundedCornerShape(WF.radius.pill))
                .background(WF.colors.success.copy(alpha = if (on) 0.05f else 0.12f))
                .toggleable(value = on, role = Role.Checkbox) { onToggle(tickKey) }
                .padding(horizontal = 12.dp, vertical = 7.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TickBox(on)
            Text(
                CookSession.chipLabel(chip, session.ingredients),
                style = WF.type.size(if (kiosk) 18.sp else 15.sp, FontWeight.Medium)
                    .copy(textDecoration = if (on) TextDecoration.LineThrough else null),
                color = WF.colors.success,
            )
        }
    }
}

/** The tablet's step ingredients: they stay put beside the big type, long names wrapping. */
@Composable
private fun IngredientsSidebar(session: CookSession, chips: List<String>, onToggle: (String) -> Unit) = Column(
    Modifier
        .width(300.dp)
        .fillMaxHeight()
        .background(WF.colors.panel)
        .verticalScroll(rememberScrollState())
        .padding(horizontal = 24.dp, vertical = 28.dp),
    verticalArrangement = Arrangement.spacedBy(10.dp),
) {
    SectionLabel("Ingredients", Modifier.padding(bottom = 4.dp))
    for (chip in chips) {
        val tickKey = CookSession.ingredientKey(chip, session.ingredients)
        val on = session.isTicked(tickKey)
        Row(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(WF.radius.sm))
                .background(WF.colors.success.copy(alpha = if (on) 0.04f else 0.10f))
                .toggleable(value = on, role = Role.Checkbox) { onToggle(tickKey) }
                .padding(horizontal = 12.dp, vertical = 9.dp),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Box(Modifier.padding(top = 2.dp)) { TickBox(on) }
            Text(
                CookSession.chipLabel(chip, session.ingredients),
                Modifier.weight(1f),
                style = WF.type.size(17.sp, FontWeight.Medium)
                    .copy(textDecoration = if (on) TextDecoration.LineThrough else null),
                color = if (on) WF.colors.ink3 else WF.colors.ink,
            )
        }
    }
}

/**
 * Hold the display awake while cooking — the Android twin of iOS's `isIdleTimerDisabled`.
 *
 * `View.keepScreenOn` rather than a window flag, so no Activity cast is needed from a
 * feature module. `DisposableEffect` releases it, including on a backgrounded teardown.
 */
@Composable
private fun KeepScreenOn() {
    val view = LocalView.current
    DisposableEffect(view) {
        view.keepScreenOn = true
        onDispose { view.keepScreenOn = false }
    }
}

/**
 * Ask for `POST_NOTIFICATIONS` the first time Cook Mode opens on API 33+.
 *
 * Denied, everything else still works — the alarm fires and the in-app overlay rings; the
 * OS simply drops the out-of-app post. So this asks once and never blocks.
 */
@Composable
private fun RequestNotificationPermissionOnce() {
    val context = LocalContext.current
    val launcher = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { /* Granted or not, Cook Mode carries on. */ }

    LaunchedEffect(Unit) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU && !hasNotificationPermission(context)) {
            launcher.launch(Manifest.permission.POST_NOTIFICATIONS)
        }
    }
}

private fun hasNotificationPermission(context: Context): Boolean =
    Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU ||
        context.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED

@Composable
private fun CookTopBar(title: String, onClose: () -> Unit, onOverview: () -> Unit) = Row(
    Modifier.fillMaxWidth().padding(horizontal = 8.dp, vertical = 2.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    BarGlyph(Icons.Filled.Close, "Leave cook mode", onClose)
    Text(
        text = title,
        modifier = Modifier.weight(1f).padding(horizontal = 4.dp),
        style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
        color = WF.colors.ink,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        textAlign = TextAlign.Center,
    )
    BarGlyph(Icons.AutoMirrored.Filled.FormatListBulleted, "The whole recipe", onOverview)
}

@Composable
private fun BarGlyph(icon: ImageVector, label: String, onClick: () -> Unit) = Box(
    Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button, onClick = onClick),
    contentAlignment = Alignment.Center,
) { Icon(icon, label, Modifier.size(20.dp), tint = WF.colors.ink2) }

/**
 * "Back to step 6 · Chicken" — where a fired timer pulled you off.
 *
 * Step FIRST, dish second: recipe titles run long, and when the title led it ate the pill
 * and pushed the step number — the part you actually need — off the end.
 */
@Composable
private fun ReturnPill(
    mark: CookSession.Mark?,
    title: String?,
    onBack: () -> Unit,
    onDismiss: () -> Unit,
) {
    if (mark == null || title == null) return
    val shape = RoundedCornerShape(WF.radius.pill)
    Row(
        Modifier
            .padding(horizontal = 20.dp, vertical = 4.dp)
            .fillMaxWidth()
            .background(WF.colors.panel, shape)
            .clip(shape)
            .padding(start = 14.dp, end = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f).clickable(onClick = onBack).padding(vertical = 9.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                imageVector = Icons.AutoMirrored.Filled.Undo,
                contentDescription = null,
                tint = WF.colors.ink,
                modifier = Modifier.size(14.dp),
            )
            Text(
                text = "Back to step ${mark.step + 1}",
                style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink,
                maxLines = 1,
            )
            Text(
                text = "· $title",
                style = TextStyle(fontSize = 14.sp),
                color = WF.colors.ink2,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
        Icon(
            imageVector = Icons.Filled.Close,
            contentDescription = "Dismiss",
            tint = WF.colors.ink3,
            modifier = Modifier.size(36.dp).clickable(onClick = onDismiss).padding(12.dp),
        )
    }
}

@Composable
private fun StartTimerButton(secs: Int, onStart: () -> Unit) {
    val shape = RoundedCornerShape(WF.radius.pill)
    Row(
        Modifier
            .background(WF.colors.primary, shape)
            .clip(shape)
            .clickable(onClick = onStart)
            .padding(horizontal = 18.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.Timer, null, tint = Color.White, modifier = Modifier.size(16.dp))
        Text(
            text = "Start ${CookTimer.mmss(secs)}",
            style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.Bold),
            // White is correct on a saturated coloured fill — the one case the `onInk`
            // rule allows it.
            color = Color.White,
        )
    }
}

/**
 * On-the-spot timer for a step the author never gave one: a dashed "Add timer" pill that
 * opens onto two wheels. It is tied to its step like any other, and never saved to it.
 */
@Composable
private fun AddTimerControl(onStart: (Int) -> Unit) {
    var open by rememberSaveable { mutableStateOf(false) }
    var minutes by rememberSaveable { mutableIntStateOf(0) }
    var seconds by rememberSaveable { mutableIntStateOf(0) }
    val total = minutes * 60 + seconds
    fun reset() {
        open = false
        minutes = 0
        seconds = 0
    }

    if (!open) {
        Row(
            Modifier
                .wfDashedBorder(WF.colors.primary.copy(alpha = 0.6f), WF.radius.pill, 2.dp)
                .clip(CircleShape)
                .clickable(role = Role.Button) { open = true }
                .padding(horizontal = 18.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.Timer, null, tint = WF.colors.primaryD, modifier = Modifier.size(16.dp))
            Text("Add timer", style = WF.type.size(17.sp, FontWeight.Bold), color = WF.colors.primaryD)
        }
        return
    }

    Column(
        Modifier
            .background(WF.colors.card, RoundedCornerShape(WF.radius.md))
            .border(1.dp, WF.colors.hair, RoundedCornerShape(WF.radius.md))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(18.dp)) {
            NumberWheel("Minutes", minutes, 0..600) { minutes = it }
            NumberWheel("Seconds", seconds, 0..59) { seconds = it }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            TimerPill(
                "Start ${CookTimer.mmss(total)}",
                // White is correct on a saturated coloured fill.
                fill = if (total > 0) WF.colors.primary else WF.colors.ink3,
                tint = Color.White,
                enabled = total > 0,
            ) {
                onStart(total)
                reset()
            }
            TimerPill("Cancel", WF.colors.panel, WF.colors.ink2, onClick = { reset() })
        }
    }
}

@Composable
private fun TimerPill(label: String, fill: Color, tint: Color, enabled: Boolean = true, onClick: () -> Unit) = Text(
    label,
    Modifier
        .clip(CircleShape)
        .background(fill)
        .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
        .padding(horizontal = 18.dp, vertical = 12.dp),
    style = WF.type.size(17.sp, FontWeight.Bold),
    color = tint,
)

/** One row of the floating dock: tap the time to jump to its step, pause, or drop it. */
@Composable
private fun TimerDockRow(
    timer: CookTimer,
    now: Long,
    onJump: () -> Unit,
    onTogglePause: () -> Unit,
    onDismiss: () -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        Modifier
            .fillMaxWidth()
            .wfShadow3(shape)
            .background(WF.colors.card, shape)
            .border(1.dp, WF.colors.hair, shape)
            .clip(shape)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Row(
            Modifier.weight(1f).clickable(onClick = onJump),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(Icons.Filled.Timer, null, tint = WF.colors.primaryD, modifier = Modifier.size(15.dp))
            Column {
                // Dish-qualified on a plate ("Potato Salad · Step 2"), so the dock names
                // what is beeping across every dish.
                Text(
                    text = timer.label,
                    style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Black, letterSpacing = 0.6.sp),
                    color = WF.colors.ink2,
                    maxLines = 1,
                )
                Text(
                    text = CookTimer.mmss(timer.remaining(now)),
                    style = TextStyle(fontSize = 22.sp, fontWeight = FontWeight.Black),
                    color = WF.colors.ink,
                )
            }
        }
        CircleButton(
            icon = if (timer.running) Icons.Filled.Pause else Icons.Filled.PlayArrow,
            label = if (timer.running) "Pause" else "Resume",
            onClick = onTogglePause,
            tint = WF.colors.ink,
        )
        CircleButton(Icons.Filled.Close, "Dismiss timer", onDismiss, WF.colors.ink2)
    }
}

@Composable
private fun CircleButton(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    tint: Color,
) {
    Box(
        Modifier
            .size(34.dp)
            .background(WF.colors.panel, CircleShape)
            .clip(CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(14.dp))
    }
}

/** Full-screen "Timer done" alarm — Jump to step / +1:00 / Dismiss. */
@Composable
private fun AlarmOverlay(
    timer: CookTimer,
    onJump: () -> Unit,
    onAddMinute: () -> Unit,
    onDismiss: () -> Unit,
) {
    Box(
        Modifier
            .fillMaxSize()
            // The scrim token, not a hand-picked black: this is the same darkening layer
            // media captions sit on.
            .background(WF.colors.scrim)
            .clickable(enabled = false) {},
        contentAlignment = Alignment.Center,
    ) {
        val shape = RoundedCornerShape(WF.radius.lg)
        Column(
            Modifier
                .padding(28.dp)
                .widthIn(max = 360.dp)
                .wfShadow3(shape)
                .background(WF.colors.card, shape)
                .clip(shape)
                .padding(26.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Icon(Icons.Filled.Timer, null, tint = WF.colors.primary, modifier = Modifier.size(44.dp))
            Text("Timer done", Modifier.semantics { liveRegion = LiveRegionMode.Assertive }, style = WF.type.serif(28.sp, FontWeight.Bold), color = WF.colors.ink)
            Text(
                text = timer.displayName,
                style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink2,
                textAlign = TextAlign.Center,
            )
            InkButton("Jump to ${timer.stepLabel}", onJump)
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Box(Modifier.weight(1f)) {
                    TintButton("+1:00", WF.colors.primary.copy(alpha = 0.14f), WF.colors.primaryD, onAddMinute)
                }
                Box(Modifier.weight(1f)) {
                    TintButton("Dismiss", WF.colors.panel, WF.colors.ink2, onDismiss)
                }
            }
        }
    }
}

/** A solid-`ink` button. Text on `ink` is `onInk` — white would vanish in dark. */
@Composable
private fun InkButton(label: String, onClick: () -> Unit) {
    val shape = RoundedCornerShape(WF.radius.md)
    Box(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.ink, shape)
            .clip(shape)
            .clickable(onClick = onClick)
            .padding(vertical = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.Bold), color = WF.colors.onInk)
    }
}

@Composable
private fun TintButton(
    label: String,
    fill: Color,
    fg: Color,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.md)
    Box(
        Modifier
            .fillMaxWidth()
            .background(fill, shape)
            .clip(shape)
            .clickable(onClick = onClick)
            .padding(vertical = 14.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.Bold), color = fg)
    }
}

@Composable
private fun CookNavBar(
    canGoBack: Boolean,
    action: CookSession.PrimaryAction,
    onBack: () -> Unit,
    onNext: () -> Unit,
    onNextDish: () -> Unit,
    onMarkCooked: () -> Unit,
) = Row(
    Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(top = 8.dp, bottom = 16.dp),
    horizontalArrangement = Arrangement.spacedBy(12.dp),
) {
    Box(Modifier.weight(1f)) { WaffledSecondaryCTA("Back", onBack, isDisabled = !canGoBack) }
    Box(Modifier.weight(1f)) {
        when (action) {
            CookSession.PrimaryAction.Next -> InkButton("Next", onNext)
            CookSession.PrimaryAction.NextDish -> InkButton("Next dish", onNextDish)
            CookSession.PrimaryAction.MarkCooked -> WaffledPrimaryCTA("Mark cooked", onMarkCooked)
        }
    }
}

/**
 * The whole recipe in one sheet: every step (tap to jump) and the full ingredient list —
 * so the list button means "see the whole recipe", not just ingredients.
 */
@Composable
private fun CookOverviewSheet(
    title: String,
    steps: List<RecipeStepDTO>,
    ingredients: List<RecipeIngredientDTO>,
    currentIndex: Int,
    isTicked: (String) -> Boolean,
    tickedCount: Int,
    onToggleTick: (String) -> Unit,
    onPickStep: (Int) -> Unit,
    onDone: () -> Unit,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
        verticalArrangement = Arrangement.spacedBy(28.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(title, Modifier.weight(1f), style = WF.type.title, color = WF.colors.ink)
            Text(
                "Done",
                Modifier.clickable(onClick = onDone).padding(start = 12.dp, top = 8.dp, bottom = 8.dp),
                style = WF.type.label,
                color = WF.colors.primary,
            )
        }

        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            SectionLabel("Steps")
            steps.forEachIndexed { i, st ->
                val isCurrent = i == currentIndex
                if (i > 0) HorizontalDivider(color = WF.colors.hair)
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { onPickStep(i) }
                        .padding(vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    Box(
                        Modifier
                            .size(28.dp)
                            .background(
                                if (isCurrent) WF.colors.success else WF.colors.success.copy(alpha = 0.12f),
                                CircleShape,
                            ),
                        contentAlignment = Alignment.Center,
                    ) {
                        Text(
                            text = "${st.stepNumber}",
                            style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Black),
                            // White on the saturated success fill; the tinted one keeps
                            // the coloured text.
                            color = if (isCurrent) Color.White else WF.colors.success,
                        )
                    }
                    Text(
                        text = st.instruction,
                        modifier = Modifier.weight(1f),
                        style = TextStyle(
                            fontSize = 16.sp,
                            fontWeight = if (isCurrent) FontWeight.SemiBold else FontWeight.Normal,
                        ),
                        color = WF.colors.ink,
                    )
                    Icon(
                        Icons.AutoMirrored.Filled.KeyboardArrowRight,
                        null,
                        tint = WF.colors.ink3,
                        modifier = Modifier.size(16.dp),
                    )
                }
            }
        }

        if (ingredients.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    SectionLabel("Ingredients")
                    Spacer(Modifier.weight(1f))
                    Text(
                        text = "$tickedCount of ${ingredients.size}",
                        style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Black, letterSpacing = 0.6.sp),
                        color = WF.colors.ink3,
                    )
                }
                ingredients.forEachIndexed { i, ing ->
                    val on = isTicked(ing.id)
                    if (i > 0) HorizontalDivider(color = WF.colors.hair)
                    val strike = if (on) TextDecoration.LineThrough else null
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .toggleable(value = on, role = Role.Checkbox) { onToggleTick(ing.id) }
                            .padding(vertical = 8.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                    ) {
                        TickBox(on)
                        Text(
                            text = CookSession.amountText(ing),
                            modifier = Modifier.widthIn(min = 70.dp),
                            style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold, textDecoration = strike),
                            color = if (on) WF.colors.ink3 else WF.colors.ink2,
                            textAlign = TextAlign.End,
                        )
                        Text(
                            text = CookSession.listName(ing),
                            style = TextStyle(fontSize = 16.sp, textDecoration = strike),
                            color = if (on) WF.colors.ink3 else WF.colors.ink,
                        )
                    }
                }
            }
        }
    }
}

/** The tick shared by the step chips and the overview list; the row owns the toggle. */
@Composable
private fun TickBox(on: Boolean) {
    androidx.compose.material3.Checkbox(
        checked = on,
        onCheckedChange = null,
        colors = androidx.compose.material3.CheckboxDefaults.colors(
            checkedColor = WF.colors.success,
            uncheckedColor = WF.colors.success,
            // White on the saturated success fill.
            checkmarkColor = Color.White,
        ),
        modifier = Modifier.size(20.dp),
    )
}
