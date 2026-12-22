package app.waffled.feature.chores

import androidx.compose.runtime.saveable.rememberSaveable
import app.waffled.core.design.OnReturn
import app.waffled.core.design.WaffledBarIcon
import app.waffled.core.design.WaffledPageBar
import android.Manifest
import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.RadioButtonUnchecked
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.PhotoCamera
import androidx.compose.material.icons.filled.PanTool
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.ApprovalActionPair
import app.waffled.core.design.AvatarFromHex
import app.waffled.core.design.DisclosureChevron
import app.waffled.core.design.DismissibleErrorBanner
import app.waffled.core.design.KioskHeaderButton
import app.waffled.core.design.KioskPageHeader
import app.waffled.core.design.WF
import app.waffled.core.design.horizontalFlick
import app.waffled.core.design.WaffledCard
import app.waffled.core.design.WaffledEmptyState
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.WaffledStatusBadge
import app.waffled.core.design.rememberToday
import app.waffled.core.model.Person
import app.waffled.core.network.MediaImageEncoder
import app.waffled.core.network.RefreshDomain
import java.time.ZoneId
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The chores board — the port of iOS `ChoresView`.
 *
 * A day stepper over a stack of per-person column cards, plus an "Up for grabs" column
 * anyone can claim from. Tick to complete; tap an up-for-grabs chore to say who did it;
 * a parent approves or rejects the ones awaiting an OK. Chores are **online-only**, so
 * the board loads over REST on appear, on pull-to-refresh, on every day step, and after
 * every write.
 *
 * On a tablet ([kiosk]) the columns sit side by side and chores drag between them; see
 * [ChoreBoard].
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ChoresScreen(
    model: ChoresModel,
    /** The household, in display order — the columns follow it. */
    members: List<Person>,
    /** The signed-in person; null on a shared device nobody has claimed. */
    viewer: Person?,
    modifier: Modifier = Modifier,
    kiosk: Boolean = false,
    onBack: (() -> Unit)? = null,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current

    val snapshot by model.state.collectAsStateWithLifecycle()
    val loading by model.loadingState.collectAsStateWithLifecycle()
    val failed by model.errorState.collectAsStateWithLifecycle()
    val date by model.date.collectAsStateWithLifecycle()
    val awaiting by model.awaiting.collectAsStateWithLifecycle()
    val currencies by model.currencies.collectAsStateWithLifecycle()
    val proofError by model.proofError.collectAsStateWithLifecycle()

    val rows = snapshot.value.orEmpty()
    val permissions = remember(viewer) { ChorePermissions.of(viewer) }
    val columns = remember(rows, members) { ChoreColumns.build(rows, members) }
    val claimCandidates = remember(permissions, members, viewer) {
        permissions.claimCandidates(members, viewer?.id)
    }
    val today = rememberToday(ZoneId.systemDefault())
    // Recomputed only when the day changes, never per row.
    val meta = remember(date, today) { model.meta() }

    var collapsed by remember { mutableStateOf(emptySet<String>()) }
    var claiming by remember { mutableStateOf<String?>(null) }
    var editor by remember { mutableStateOf<ChoreEditorTarget?>(null) }
    var reviewing by remember { mutableStateOf<ChoreRow?>(null) }
    var moving by remember { mutableStateOf<ChoreRow?>(null) }

    // Photo-proof capture, in three steps: choose a source, capture, confirm.
    var proofTarget by remember { mutableStateOf<ProofTarget?>(null) }
    var proofPreview by remember { mutableStateOf<ProofPreview?>(null) }
    var uploadingProof by remember { mutableStateOf(false) }
    var cameraUri by remember { mutableStateOf<Uri?>(null) }

    val libraryPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.PickVisualMedia(),
    ) { uri ->
        // Handled straight off the callback: routing it through a keyed LaunchedEffect
        // would need the key cleared to mark it consumed, cancelling the very coroutine
        // doing the work.
        val target = proofTarget
        proofTarget = null
        if (uri != null && target != null) proofPreview = ProofPreview(uri, target)
    }

    val cameraLauncher = rememberLauncherForActivityResult(
        ActivityResultContracts.TakePicture(),
    ) { saved ->
        val target = proofTarget
        val uri = cameraUri
        proofTarget = null
        cameraUri = null
        if (saved && uri != null && target != null) proofPreview = ProofPreview(uri, target)
    }

    fun openCamera() {
        val uri = ChoreProofCapture.newImageUri(context)
        cameraUri = uri
        cameraLauncher.launch(uri)
    }

    var cameraDenied by remember { mutableStateOf(false) }
    val cameraPermission = rememberLauncherForActivityResult(
        ActivityResultContracts.RequestPermission(),
    ) { granted ->
        cameraDenied = !granted
        if (granted && proofTarget != null) openCamera()
    }

    fun startProof(row: ChoreRow, claimFor: String? = null) {
        model.dismissProofError()
        cameraDenied = false
        proofTarget = ProofTarget(row, claimFor)
    }

    fun tick(row: ChoreRow, isGrabs: Boolean) {
        when {
            isGrabs -> claiming = if (claiming == row.id) null else row.id
            // A photo-required chore must capture one before it can finish — open the
            // picker instead of ticking.
            row.needsPhotoToFinish -> startProof(row)
            else -> scope.launch { model.toggle(row) }
        }
    }

    fun claim(row: ChoreRow, personId: String) {
        claiming = null
        if (row.requiresPhoto) {
            startProof(row, claimFor = personId)
        } else {
            scope.launch { model.claimComplete(row.id, personId) }
        }
    }

    fun openEditor(row: ChoreRow) {
        if (permissions.canEditChores) editor = ChoreEditorTarget.Edit(row)
    }

    fun openMove(row: ChoreRow) {
        if (permissions.canReassign(row.status)) moving = row
    }

    fun addTo(column: ChoreColumn) {
        editor = ChoreEditorTarget.New(personId = if (column.isGrabs) null else column.id)
    }

    fun rowCoin(row: ChoreRow): String? = choreRewardLabel(row.rewardAmount, model.currencySymbol(row.rewardCurrency))

    fun dropOn(choreId: String, columnId: String?) {
        ChoreDrop.resolve(choreId, columnId, model.rows, members, permissions)
            ?.let { scope.launch { model.move(it) } }
    }

    // Only a pull spins: a reload on return is silent.
    var refreshing by remember { mutableStateOf(false) }
    fun refresh() {
        refreshing = true
        scope.launch {
            model.load()
            model.loadAwaiting()
            refreshing = false
        }
    }

    // Saved with the page, so a tab switch keeps the chosen day and a fresh visit doesn't.
    var opened by rememberSaveable { mutableStateOf(false) }
    OnReturn(today) {
        if (opened) model.followToday() else model.openToday()
        opened = true
        launch { model.load() }
        launch { model.loadAwaiting() }
        launch { model.loadCurrencies() }
    }

    LaunchedEffect(model) {
        val bus = model.refreshBus ?: return@LaunchedEffect
        bus.state.map { it[RefreshDomain.Chores] }.distinctUntilChanged().drop(1).collect {
            // The board reloads after its own writes; the queue doesn't.
            if (model.isStale()) model.load()
            model.loadAwaiting()
        }
    }

    // The queue loads after the board and is inserted above it, and a keyed lazy list then
    // holds its place, hiding the card just off the top.
    val listState = rememberLazyListState()
    val showApprovals = permissions.canApprove && awaiting.isNotEmpty()
    LaunchedEffect(showApprovals) {
        if (showApprovals && listState.firstVisibleItemIndex <= 1 && listState.firstVisibleItemScrollOffset == 0) {
            listState.scrollToItem(0)
        }
    }

    if (kiosk) {
        Column(
            modifier.fillMaxSize().background(WF.colors.canvas).padding(start = 20.dp, end = 20.dp, top = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            KioskPageHeader("Chores", "Tick one off — or drag a chore to whoever did it.") {
                KioskHeaderButton(Icons.Filled.Add, "New chore") { editor = ChoreEditorTarget.New(personId = null) }
            }
            proofError?.let { message ->
                Box(Modifier.widthIn(max = 760.dp)) {
                    DismissibleErrorBanner(message = message, onDismiss = { model.dismissProofError() })
                }
            }
            if (showApprovals) {
                // Capped: a long queue scrolls instead of pushing the board off the page.
                Box(Modifier.widthIn(max = 760.dp).heightIn(max = 240.dp).verticalScroll(rememberScrollState())) {
                    ApprovalsCard(
                        rows = awaiting,
                        members = members,
                        coinFor = { row -> coinLabel(row, model) },
                        onOpenProof = { reviewing = it },
                        onApprove = { row -> scope.launch { model.approve(row.id) } },
                        onReject = { row -> scope.launch { model.reject(row.id) } },
                        kiosk = true,
                    )
                }
            }
            Box(Modifier.widthIn(max = 440.dp)) {
                DateNav(
                    meta = meta,
                    onPrevious = { scope.launch { model.shift(-1) } },
                    onNext = { scope.launch { model.shift(1) } },
                    onToday = { scope.launch { model.goToday() } },
                )
            }
            when {
                rows.isEmpty() && !snapshot.loaded -> WaffledLoading(top = 32.dp)

                rows.isEmpty() && failed -> Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    WaffledEmptyState(emoji = "😕", title = "Couldn’t load chores", top = 32.dp)
                    TextButton(onClick = ::refresh) {
                        Text("Try again", style = WF.type.label, color = WF.colors.primary)
                    }
                }

                else -> PullToRefreshBox(
                    isRefreshing = refreshing,
                    onRefresh = ::refresh,
                    modifier = Modifier.weight(1f).fillMaxWidth(),
                ) {
                    ChoreBoard(
                        columns = columns,
                        canDropOn = { ChoreDrop.accepts(it, members) },
                        onDrop = ::dropOn,
                    ) { column, isDropTarget ->
                        ChoreBoardColumn(
                            column = column,
                            isDropTarget = isDropTarget,
                            canAdd = permissions.canAddTo(column.isGrabs),
                            onAdd = { addTo(column) },
                        ) { row ->
                            ChoreRowItem(
                                row = row,
                                isGrabs = column.isGrabs,
                                permissions = permissions,
                                claimCandidates = claimCandidates,
                                coin = rowCoin(row),
                                isClaiming = claiming == row.id,
                                onTick = { tick(row, column.isGrabs) },
                                onClaim = { personId -> claim(row, personId) },
                                onCancelClaim = { claiming = null },
                                onOpen = { openEditor(row) },
                                onMove = { openMove(row) },
                                onOpenProof = { reviewing = row },
                                onApprove = { scope.launch { model.approve(row.id) } },
                                onReject = { scope.launch { model.reject(row.id) } },
                                kiosk = true,
                            )
                        }
                    }
                }
            }
        }
    } else Box(
        modifier
            .fillMaxSize()
            .background(WF.colors.canvas),
    ) {
        Column(Modifier.fillMaxSize()) {
            WaffledPageBar("Chores", onBack) {
                // Open to everyone: a new chore starts "Up for grabs", which anyone may add.
                // The editor's Who chips are what `chore.manage` gates.
                WaffledBarIcon(Icons.Filled.Add, "New chore", WF.colors.primary) {
                    editor = ChoreEditorTarget.New(personId = null)
                }
            }

            val navigationBar = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
            val drag = rememberChoreDragState(
                scroller = listState,
                slots = { listState.layoutInfo.slots() },
                onDrop = ::dropOn,
                bottomInset = WF.spacing.tabBarHeight + navigationBar,
            )
            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = ::refresh,
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    state = listState,
                    modifier = Modifier
                        .fillMaxSize()
                        .choreDropTarget(drag)
                        .horizontalFlick(guardBackEdge = true) { scope.launch { model.shift(it) } },
                    contentPadding = PaddingValues(
                        start = 16.dp,
                        end = 16.dp,
                        top = 8.dp,
                        // Content scrolls UNDER the tab bar.
                        bottom = WF.spacing.tabBarClearance,
                    ),
                    verticalArrangement = Arrangement.spacedBy(WF.spacing.xxl),
                ) {
                    proofError?.let { message ->
                        item(key = "proof-error") {
                            DismissibleErrorBanner(
                                message = message,
                                onDismiss = { model.dismissProofError() },
                            )
                        }
                    }

                    if (showApprovals) {
                        item(key = "approvals") {
                            ApprovalsCard(
                                rows = awaiting,
                                members = members,
                                coinFor = { row -> coinLabel(row, model) },
                                onOpenProof = { reviewing = it },
                                onApprove = { row -> scope.launch { model.approve(row.id) } },
                                onReject = { row -> scope.launch { model.reject(row.id) } },
                            )
                        }
                    }

                    item(key = "date-nav") {
                        DateNav(
                            meta = meta,
                            onPrevious = { scope.launch { model.shift(-1) } },
                            onNext = { scope.launch { model.shift(1) } },
                            onToday = { scope.launch { model.goToday() } },
                        )
                    }

                    if (rows.isEmpty()) {
                        item(key = "empty") {
                            if (loading && !model.loaded) {
                                WaffledLoading(top = 32.dp)
                            } else {
                                WaffledEmptyState(
                                    emoji = if (failed) "😕" else "✅",
                                    title = if (failed) {
                                        "Couldn’t load chores"
                                    } else {
                                        "Nothing scheduled ${if (meta.isToday) "today" else "this day"}"
                                    },
                                    message = if (failed) "Pull to refresh to try again." else null,
                                    top = 32.dp,
                                )
                            }
                        }
                    }

                    items(columns, key = { it.id }) { column ->
                        ChoreColumnCard(
                            column = column,
                            permissions = permissions,
                            claimCandidates = claimCandidates,
                            isCollapsed = column.id in collapsed,
                            claimingId = claiming,
                            isToday = meta.isToday,
                            isDropTarget = drag.hovered == column.id && ChoreDrop.accepts(column.id, members),
                            coinFor = ::rowCoin,
                            onToggleCollapsed = {
                                collapsed = if (column.id in collapsed) {
                                    collapsed - column.id
                                } else {
                                    collapsed + column.id
                                }
                            },
                            onTick = { row -> tick(row, column.isGrabs) },
                            onClaim = ::claim,
                            onCancelClaim = { claiming = null },
                            onOpenRow = ::openEditor,
                            onMoveRow = ::openMove,
                            onOpenProof = { reviewing = it },
                            onApprove = { row -> scope.launch { model.approve(row.id) } },
                            onReject = { row -> scope.launch { model.reject(row.id) } },
                            onAdd = { addTo(column) },
                        )
                    }
                }
            }
        }
    }

    // ---- sheets ----

    editor?.let { target ->
        ChoreEditSheet(
            target = target,
            // Managers can assign to anyone; everyone else only to themselves, which is
            // how the web behaves. Snapshotted here rather than read inside the sheet.
            assignableMembers = if (permissions.canManage) {
                members
            } else {
                members.filter { it.id == viewer?.id }
            },
            currencies = currencies,
            initialDate = date,
            canSetReward = permissions.canManage,
            onSave = { choreId, body -> model.save(choreId, body) },
            onDelete = { choreId, body -> model.delete(choreId, body) },
            onDismiss = { editor = null },
        )
    }

    reviewing?.let { row ->
        val member = members.firstOrNull { it.id == row.personId }
        ChoreProofReview(
            row = row,
            memberColorHex = member?.colorHex,
            memberEmoji = member?.displayEmoji,
            coin = coinLabel(row, model),
            canDecide = permissions.canDecide(row.status),
            onApprove = {
                reviewing = null
                scope.launch { model.approve(row.id) }
            },
            onReject = {
                reviewing = null
                scope.launch { model.reject(row.id) }
            },
            onDismiss = { reviewing = null },
        )
    }

    moving?.let { row ->
        MoveChoreSheet(
            row = row,
            members = members,
            onPick = { personId ->
                moving = null
                scope.launch { model.move(ChoreMove(row.id, personId)) }
            },
            onDismiss = { moving = null },
        )
    }

    // The source choice only shows while nothing has been captured yet.
    if (proofTarget != null && proofPreview == null) {
        ChoreProofChoiceSheet(
            cameraDenied = cameraDenied,
            onTakePhoto = {
                if (ChoreProofCapture.cameraGranted(context)) openCamera()
                else cameraPermission.launch(Manifest.permission.CAMERA)
            },
            onChooseFromLibrary = {
                libraryPicker.launch(
                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                )
            },
            onDismiss = { proofTarget = null },
        )
    }

    proofPreview?.let { preview ->
        ChoreProofConfirm(
            imageUri = preview.uri,
            row = preview.target.row,
            coin = coinLabel(preview.target.row, model),
            isBusy = uploadingProof,
            onUse = {
                scope.launch {
                    uploadingProof = true
                    // Encoding decodes a full-size bitmap, so it belongs off the main
                    // thread. `MediaImageEncoder` already downscales under the server cap.
                    val encoded = withContext(Dispatchers.IO) {
                        runCatching { MediaImageEncoder.encode(context, preview.uri) }
                    }
                    encoded.onSuccess {
                        model.completeWithProof(
                            id = preview.target.row.id,
                            base64 = it.base64,
                            contentType = it.contentType,
                            claimFor = preview.target.claimFor,
                        )
                    }.onFailure { model.proofUnreadable() }
                    uploadingProof = false
                    proofPreview = null
                }
            },
            onRetake = {
                // Drop the shot and reopen the source choice for the same chore.
                proofTarget = preview.target
                proofPreview = null
            },
            onDismiss = { proofPreview = null },
        )
    }
}

/** A chore awaiting a photo, plus the person to claim it for first (up-for-grabs). */
private data class ProofTarget(val row: ChoreRow, val claimFor: String?)

/** A captured photo held for the confirm step, before it uploads. */
private data class ProofPreview(val uri: Uri, val target: ProofTarget)

/** A board row's reward, "⭐ 3"; null when there is none, as a zero must not read as "⭐ 0". */
internal fun choreRewardLabel(amount: Int, symbol: String): String? = if (amount > 0) "$symbol $amount" else null

/** The same reward as a badge on a proof or an approval, "3⭐". */
private fun coinLabel(row: ChoreRow, model: ChoresModel): String? =
    if (row.rewardAmount > 0) "${row.rewardAmount}${model.currencySymbol(row.rewardCurrency)}" else null

// ---------------------------------------------------------------------------
// Date stepper
// ---------------------------------------------------------------------------

@Composable
private fun DateNav(
    meta: ChoreDates.DayMeta,
    onPrevious: () -> Unit,
    onNext: () -> Unit,
    onToday: () -> Unit,
) {
    Column(
        Modifier.fillMaxWidth(),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(WF.spacing.sm),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            NavArrow(Icons.AutoMirrored.Filled.KeyboardArrowLeft, "Previous day", onPrevious)
            Column(
                Modifier.weight(1f),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Text(meta.full, style = WF.type.cardTitle, color = WF.colors.ink)
                Text(meta.relative, style = WF.type.micro, color = WF.colors.ink3)
            }
            NavArrow(Icons.AutoMirrored.Filled.KeyboardArrowRight, "Next day", onNext)
        }
        if (!meta.isToday) {
            Text(
                text = "Jump to today",
                modifier = Modifier
                    .background(
                        WF.colors.primary.copy(alpha = 0.10f),
                        RoundedCornerShape(WF.radius.pill),
                    )
                    .clip(RoundedCornerShape(WF.radius.pill))
                    .clickable(onClick = onToday)
                    .padding(horizontal = 12.dp, vertical = 5.dp),
                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.primary,
            )
        }
    }
}

@Composable
private fun NavArrow(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    description: String,
    onClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .size(38.dp)
            .background(WF.colors.panel, CircleShape)
            .clip(CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = description, tint = WF.colors.ink2, modifier = Modifier.size(20.dp))
    }
}

// ---------------------------------------------------------------------------
// "Needs your OK"
// ---------------------------------------------------------------------------

/**
 * Chore check-offs waiting on a parent, surfaced inline at the top so they can be decided
 * in place. Pulls **every** awaiting instance, across all dates, so it is independent of
 * the day being viewed — an approval queue that hid yesterday's submissions would quietly
 * strand them.
 *
 * The caller gates this on `chore.approve`.
 */
@Composable
private fun ApprovalsCard(
    rows: List<ChoreRow>,
    members: List<Person>,
    coinFor: (ChoreRow) -> String?,
    onOpenProof: (ChoreRow) -> Unit,
    onApprove: (ChoreRow) -> Unit,
    onReject: (ChoreRow) -> Unit,
    /** One line per chore, with the buttons at its end. */
    kiosk: Boolean = false,
) {
    WaffledCard(padding = 14.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.lg)) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(WF.spacing.xs),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text("Needs your OK", style = WF.type.cardTitle, color = WF.colors.ink)
                WaffledStatusBadge(
                    text = "${rows.size}",
                    color = WF.colors.primary,
                    size = 12.sp,
                    weight = FontWeight.Black,
                )
            }
            rows.forEachIndexed { index, row ->
                if (index > 0) HairlineDivider()
                val decision: @Composable () -> Unit = {
                    ApprovalActionPair(
                        denyLabel = "Not yet",
                        isKiosk = kiosk,
                        onDeny = { onReject(row) },
                        onApprove = { onApprove(row) },
                    )
                }
                Column(verticalArrangement = Arrangement.spacedBy(WF.spacing.md)) {
                    Row(
                        Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.spacedBy(WF.spacing.md),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        val member = members.firstOrNull { it.id == row.personId }
                        AvatarFromHex(
                            colorHex = member?.colorHex,
                            emoji = member?.displayEmoji ?: "🙂",
                            size = if (kiosk) 34.dp else 36.dp,
                        )
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                            Text(
                                text = "${row.personName ?: "Someone"} finished",
                                style = WF.type.caption,
                                color = WF.colors.ink3,
                            )
                            Row(
                                horizontalArrangement = Arrangement.spacedBy(WF.spacing.xs),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Text(
                                    text = "${row.emoji ?: "🧹"} ${row.title}",
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                    style = WF.type.label,
                                    color = WF.colors.ink,
                                )
                                coinFor(row)?.let {
                                    WaffledStatusBadge(it, WF.colors.gold, size = 12.5.sp, weight = FontWeight.Black)
                                }
                            }
                        }
                        ChoreProofThumb(row = row, onTap = { onOpenProof(row) })
                        if (kiosk) decision()
                    }
                    if (!kiosk) decision()
                }
            }
        }
    }
}

// ---------------------------------------------------------------------------
// A column of chores
// ---------------------------------------------------------------------------

@Composable
private fun ChoreColumnCard(
    column: ChoreColumn,
    permissions: ChorePermissions,
    claimCandidates: List<Person>,
    isCollapsed: Boolean,
    claimingId: String?,
    isToday: Boolean,
    isDropTarget: Boolean,
    coinFor: (ChoreRow) -> String?,
    onToggleCollapsed: () -> Unit,
    onTick: (ChoreRow) -> Unit,
    onClaim: (ChoreRow, String) -> Unit,
    onCancelClaim: () -> Unit,
    onOpenRow: (ChoreRow) -> Unit,
    onMoveRow: (ChoreRow) -> Unit,
    onOpenProof: (ChoreRow) -> Unit,
    onApprove: (ChoreRow) -> Unit,
    onReject: (ChoreRow) -> Unit,
    onAdd: () -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.md)
    Column(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.card, shape)
            .border(
                width = if (isDropTarget) 2.dp else 1.dp,
                // Up for grabs is marked out in gold so it reads as the shared pile.
                color = when {
                    isDropTarget -> WF.colors.primary
                    column.isGrabs -> WF.colors.gold.copy(alpha = 0.4f)
                    else -> WF.colors.hair
                },
                shape = shape,
            )
            .clip(shape)
            .padding(14.dp),
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .clickable(onClick = onToggleCollapsed),
            horizontalArrangement = Arrangement.spacedBy(9.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ColumnAvatar(column, size = 30.dp)
            Text(
                text = column.name,
                modifier = Modifier.weight(1f),
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                style = WF.type.cardTitle,
                color = WF.colors.ink,
            )
            ColumnTally(column)
            DisclosureChevron(isOpen = !isCollapsed)
        }

        if (isCollapsed) return@Column

        if (column.isGrabs && column.items.isNotEmpty()) {
            Text(
                text = if (permissions.canManage) {
                    "Tap to claim it, or drag it into someone’s column to assign it."
                } else {
                    "Tap to claim it."
                },
                modifier = Modifier.padding(top = WF.spacing.xxs, bottom = 2.dp),
                style = WF.type.micro,
                color = WF.colors.ink3,
            )
        }

        column.items.forEachIndexed { index, row ->
            if (index > 0) HairlineDivider()
            ChoreRowItem(
                row = row,
                isGrabs = column.isGrabs,
                permissions = permissions,
                claimCandidates = claimCandidates,
                coin = coinFor(row),
                isClaiming = claimingId == row.id,
                onTick = { onTick(row) },
                onClaim = { personId -> onClaim(row, personId) },
                onCancelClaim = onCancelClaim,
                onOpen = { onOpenRow(row) },
                onMove = { onMoveRow(row) },
                onOpenProof = { onOpenProof(row) },
                onApprove = { onApprove(row) },
                onReject = { onReject(row) },
            )
        }

        if (column.items.isEmpty()) {
            Text(
                text = if (column.isGrabs) {
                    "Nothing up for grabs — add one anyone can claim."
                } else {
                    "Nothing for ${column.name} ${if (isToday) "today" else "this day"}."
                },
                modifier = Modifier.padding(vertical = WF.spacing.xs),
                style = WF.type.caption,
                color = WF.colors.ink3,
            )
        }

        // Assigning work to someone else is manage-only; anyone may add to Up for grabs.
        if (permissions.canAddTo(column.isGrabs)) {
            AddChoreRow(onAdd, topPadding = WF.spacing.sm)
        }
    }
}

@Composable
internal fun ColumnAvatar(column: ChoreColumn, size: Dp) {
    if (column.isGrabs) {
        Box(
            Modifier
                .size(size)
                .background(WF.colors.gold.copy(alpha = 0.15f), CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text("🙌", style = TextStyle(fontSize = 16.sp))
        }
    } else {
        AvatarFromHex(colorHex = column.colorHex, emoji = column.emoji ?: "🙂", size = size)
    }
}

/** "2/5" done, with a filled check once the column is finished. */
@Composable
internal fun ColumnTally(column: ChoreColumn) {
    Row(
        horizontalArrangement = Arrangement.spacedBy(3.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = if (column.allDone) Icons.Filled.CheckCircle else Icons.Outlined.CheckCircle,
            contentDescription = null,
            // `success` is the finished-work colour across the app.
            tint = if (column.allDone) WF.colors.success else WF.colors.ink3,
            modifier = Modifier.size(14.dp),
        )
        Text(
            text = "${column.done}/${column.items.size}",
            style = WF.type.micro,
            color = WF.colors.ink2,
        )
    }
}

@Composable
internal fun AddChoreRow(onAdd: () -> Unit, topPadding: Dp) {
    Row(
        Modifier
            .fillMaxWidth()
            .clickable(onClick = onAdd)
            .padding(top = topPadding),
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(
            imageVector = Icons.Filled.Add,
            contentDescription = null,
            tint = WF.colors.ink3,
            modifier = Modifier.size(14.dp),
        )
        Text("Add chore", style = WF.type.bodySmall, color = WF.colors.ink3)
    }
}

@Composable
internal fun ChoreRowItem(
    row: ChoreRow,
    isGrabs: Boolean,
    permissions: ChorePermissions,
    claimCandidates: List<Person>,
    coin: String?,
    isClaiming: Boolean,
    onTick: () -> Unit,
    onClaim: (String) -> Unit,
    onCancelClaim: () -> Unit,
    onOpen: () -> Unit,
    onMove: () -> Unit,
    onOpenProof: () -> Unit,
    onApprove: () -> Unit,
    onReject: () -> Unit,
    /** The tablet's columns sit side by side, so its rows draw no move button. */
    kiosk: Boolean = false,
) {
    val canDecide = permissions.canDecide(row.status)
    val canReassign = permissions.canReassign(row.status)
    Column(Modifier.fillMaxWidth()) {
        Row(
            Modifier
                .fillMaxWidth()
                // Tapping the row edits the chore — a manage-only act, so without the
                // capability the tap is a no-op rather than a dead end.
                .then(
                    if (canReassign) Modifier.choreDragHandle(row, onOpen, onMove)
                    else Modifier.clickable(onClick = onOpen),
                )
                .padding(top = 9.dp, bottom = if (canDecide) 4.dp else 9.dp),
            horizontalArrangement = Arrangement.spacedBy(11.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            ChoreTick(row = row, isGrabs = isGrabs, onClick = onTick)

            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Row(
                    horizontalArrangement = Arrangement.spacedBy(WF.spacing.xs),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        text = row.emoji?.let { "$it ${row.title}" } ?: row.title,
                        modifier = if (kiosk) Modifier.weight(1f, fill = false) else Modifier,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                        style = TextStyle(
                            fontSize = 15.sp,
                            fontWeight = FontWeight.SemiBold,
                            textDecoration = if (row.isDone) TextDecoration.LineThrough else null,
                        ),
                        color = if (row.isDone) WF.colors.ink3 else WF.colors.ink,
                    )
                    if (row.streak >= 2) {
                        Text("🔥 ${row.streak}", style = WF.type.micro, color = WF.colors.ink2)
                    }
                    if (!kiosk) DueBadge(row)
                }
                if (kiosk) {
                    // A board column is too narrow for the due badge beside the title.
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                        verticalArrangement = Arrangement.spacedBy(2.dp),
                        itemVerticalAlignment = Alignment.CenterVertically,
                    ) {
                        RowFacts(row, coin)
                        DueBadge(row)
                    }
                } else {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(5.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) { RowFacts(row, coin) }
                }
            }

            // The submitted photo, on awaiting AND done chores, so the child can see the
            // proof is attached even when the chore needed no separate approval.
            if (row.isAwaiting || row.isDone) {
                ChoreProofThumb(row = row, onTap = onOpenProof)
            }

            if (canReassign && !kiosk) {
                // For a chore whose new owner is a long way down the list.
                Icon(
                    imageVector = Icons.Filled.SwapHoriz,
                    contentDescription = "Move to someone else",
                    tint = WF.colors.ink3,
                    modifier = Modifier
                        .size(18.dp)
                        .clickable(onClick = onMove),
                )
            }
        }

        // Approve / Not yet sit on their own line beneath the row, so the row above stays
        // tick · title · photo instead of cramming until the labels wrap.
        if (canDecide && kiosk) {
            ColumnDecision(onReject, onApprove, Modifier.padding(bottom = 9.dp))
        } else if (canDecide) {
            ApprovalActionPair(
                denyLabel = "Not yet",
                isKiosk = false,
                onDeny = onReject,
                onApprove = onApprove,
                modifier = Modifier.padding(bottom = 9.dp),
            )
        }

        if (isGrabs && isClaiming) {
            ClaimPicker(members = claimCandidates, onPick = onClaim, onCancel = onCancelClaim, kiosk = kiosk)
        }
    }
}

/**
 * A carried-forward one-off gets a loud pill; a not-yet-due one gets a calm hint. Both
 * labels are precomputed on the row.
 */
@Composable
private fun DueBadge(row: ChoreRow) {
    if (row.isDone || row.isAwaiting) return
    row.overdueLabel?.let {
        WaffledStatusBadge(
            text = "overdue · $it",
            color = WF.colors.primaryD,
            size = 10.5.sp,
            weight = FontWeight.Black,
        )
    } ?: row.upcomingLabel?.let {
        WaffledStatusBadge(
            text = it,
            color = WF.colors.ink3,
            size = 10.5.sp,
            weight = FontWeight.Black,
        )
    }
}

/** The line under a chore's title: its reward, its time, and whether it waits on a parent. */
@Composable
private fun RowFacts(row: ChoreRow, coin: String?) {
    coin?.let { Text(it, style = WF.type.micro, color = WF.colors.ink3) }
    row.dueTimeLabel?.let {
        Text("🕒 $it", style = WF.type.micro, color = WF.colors.ink3)
    }
    if (row.isAwaiting) {
        WaffledStatusBadge(
            text = "Needs OK",
            color = WF.colors.primary,
            size = 10.sp,
            weight = FontWeight.Black,
        )
    }
}

/** The tick: a check, an hourglass, a camera, or the hand that opens the claim picker. */
@Composable
private fun ChoreTick(row: ChoreRow, isGrabs: Boolean, onClick: () -> Unit) {
    Box(
        modifier = Modifier
            .size(30.dp)
            .clip(CircleShape)
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        when {
            row.isAwaiting -> Text("⏳", style = TextStyle(fontSize = 16.sp))
            row.isDone -> Icon(
                imageVector = Icons.Filled.CheckCircle,
                contentDescription = "Done",
                tint = WF.colors.success,
                modifier = Modifier.size(22.dp),
            )
            // The camera affordance, matching web: a photo-required chore says so on its
            // tick, so it is clear a snapshot is what finishes it.
            row.needsPhotoToFinish && !isGrabs -> Icon(
                imageVector = Icons.Filled.PhotoCamera,
                contentDescription = "Needs a photo",
                tint = WF.colors.primary,
                modifier = Modifier.size(22.dp),
            )
            isGrabs -> Icon(
                imageVector = Icons.Filled.PanTool,
                contentDescription = "Claim this chore",
                tint = WF.colors.gold,
                modifier = Modifier.size(20.dp),
            )
            else -> Icon(
                imageVector = Icons.Outlined.RadioButtonUnchecked,
                contentDescription = "Mark done",
                tint = WF.colors.ink3,
                modifier = Modifier.size(22.dp),
            )
        }
    }
}

/** "Who did it?" — the inline avatars under an up-for-grabs chore. */
@Composable
private fun ClaimPicker(
    members: List<Person>,
    onPick: (String) -> Unit,
    onCancel: () -> Unit,
    /** Faces go below the question and wrap, so a whole family fits a board column. */
    kiosk: Boolean,
) {
    val faces: @Composable () -> Unit = {
        members.forEach { member ->
            Box(Modifier.clickable(onClickLabel = member.name) { onPick(member.id) }) {
                AvatarFromHex(
                    colorHex = member.colorHex,
                    emoji = member.displayEmoji,
                    size = 30.dp,
                )
            }
        }
    }
    Column(
        Modifier
            .fillMaxWidth()
            .padding(vertical = WF.spacing.sm, horizontal = WF.spacing.xxs),
        verticalArrangement = Arrangement.spacedBy(WF.spacing.sm),
    ) {
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(WF.spacing.sm),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Who did it?", style = WF.type.micro, color = WF.colors.ink2)
            if (!kiosk) faces()
            Spacer(Modifier.weight(1f))
            Icon(
                imageVector = Icons.Filled.Close,
                contentDescription = "Cancel",
                tint = WF.colors.ink3,
                modifier = Modifier
                    .size(18.dp)
                    .clickable(onClick = onCancel),
            )
        }
        if (kiosk) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(WF.spacing.sm),
                verticalArrangement = Arrangement.spacedBy(WF.spacing.sm),
            ) { faces() }
        }
    }
}

// ---------------------------------------------------------------------------
// Reassigning
// ---------------------------------------------------------------------------

/**
 * "Move this chore" — the phone's answer to the board's drag between columns, and the
 * tablet's for anyone who can't drag. Manage-gated by
 * the caller; picking "Up for grabs" unassigns.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun MoveChoreSheet(
    row: ChoreRow,
    members: List<Person>,
    onPick: (String?) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(),
        containerColor = WF.colors.canvas,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
                .padding(bottom = 40.dp),
            verticalArrangement = Arrangement.spacedBy(WF.spacing.lg),
        ) {
            Text("Move “${row.title}”", style = WF.type.cardTitle, color = WF.colors.ink)
            MoveTargetRow(
                emoji = "🙌",
                label = "Up for grabs",
                selected = row.personId == null,
                onClick = { onPick(null) },
            )
            members.forEach { member ->
                MoveTargetRow(
                    emoji = member.displayEmoji,
                    label = member.name,
                    colorHex = member.colorHex,
                    selected = row.personId == member.id,
                    onClick = { onPick(member.id) },
                )
            }
        }
    }
}

@Composable
private fun MoveTargetRow(
    emoji: String,
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    colorHex: String? = null,
) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(WF.colors.card, shape)
            .clip(shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.lg),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        AvatarFromHex(colorHex = colorHex, emoji = emoji, size = 32.dp)
        Text(label, modifier = Modifier.weight(1f), style = WF.type.label, color = WF.colors.ink)
        if (selected) {
            Icon(
                imageVector = Icons.Filled.CheckCircle,
                contentDescription = "Where it is now",
                tint = WF.colors.success,
                modifier = Modifier.size(18.dp),
            )
        }
    }
}

/** The hairline between rows — Material3's divider, tinted with the shared hairline. */
@Composable
internal fun HairlineDivider() {
    HorizontalDivider(thickness = 1.dp, color = WF.colors.hair)
}
