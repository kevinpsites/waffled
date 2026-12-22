package app.waffled.android.shell

import app.waffled.core.model.Capability
import app.waffled.core.network.MediaUrl
import app.waffled.core.sync.SyncedEvent
import app.waffled.feature.calendar.EventEditSheet
import app.waffled.feature.chores.ChoreProofReview
import app.waffled.feature.chores.ChoreProofThumb
import app.waffled.feature.chores.ChoreRow
import app.waffled.feature.chores.ChoresApi
import app.waffled.feature.family.FamilyApi
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.android.AppContainer
import app.waffled.core.design.WF
import app.waffled.core.model.WaffledModule
import app.waffled.core.network.RefreshDomain
import app.waffled.core.network.WaffledJson
import app.waffled.feature.bites.WaffledBiteEntryCard
import app.waffled.feature.planning.PlanningFocusCard
import app.waffled.feature.family.ApprovalsScreen
import app.waffled.feature.family.FamilyHubGates
import app.waffled.feature.family.FamilyScreen
import app.waffled.feature.family.PersonOverviewModel
import app.waffled.feature.family.PersonScreen
import app.waffled.feature.family.PersonSpotlightSlots
import app.waffled.feature.family.SyncRecency
import app.waffled.feature.family.SyncStatusSheet
import app.waffled.feature.goals.goalCategoryColor
import app.waffled.feature.rewards.AwardStarsPickerSheet
import app.waffled.feature.rewards.KeepRewardsFresh
import app.waffled.feature.rewards.RedeemFailedDialog
import app.waffled.feature.rewards.RewardsAccess
import app.waffled.feature.rewards.RewardsApi
import app.waffled.feature.rewards.SavingTowardCard
import app.waffled.feature.rewards.SavingTowardPickerSheet
import app.waffled.feature.rewards.TradeSheet
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.time.Instant
import java.time.LocalDate

/** The Family tab root — the iOS `FamilyView` hub. Every tile pushes on this tab's stack. */
@Composable
fun FamilyTab(container: AppContainer, actions: ShellActions, modifier: Modifier = Modifier) {
    val sync = container.syncManager
    val modules by sync.modules.collectAsStateWithLifecycle()
    val members by sync.members.collectAsStateWithLifecycle()
    val syncState by sync.state.collectAsStateWithLifecycle()
    val events by sync.visibleEvents.collectAsStateWithLifecycle()
    val viewer by container.identity.viewer.collectAsStateWithLifecycle()
    val rewardsSub by container.identity.rewardsEnabled.collectAsStateWithLifecycle()
    val scope by container.sessionScope.collectAsStateWithLifecycle()
    var showSync by rememberSaveable { mutableStateOf(false) }

    FamilyScreen(
        hub = container.familyHub,
        approvals = container.approvals,
        gates = familyGates(modules, rewardsSub),
        members = members,
        me = viewer,
        syncState = syncState,
        scope = scope,
        onOpen = { hub -> actions.push(AppRoute.fromHub(hub)) },
        onOpenSync = { showSync = true },
        modifier = modifier,
        refreshBus = container.refreshBus,
    )

    if (showSync) {
        val pending by sync.pendingUploads.collectAsStateWithLifecycle()
        val lastError by container.syncError.collectAsStateWithLifecycle()
        val lastSynced by sync.lastSyncedAt.collectAsStateWithLifecycle()
        SyncStatusSheet(
            state = syncState,
            members = members,
            eventCount = events.size,
            onDismiss = { showSync = false },
            lastError = lastError,
            pendingUploads = pending,
            lastSyncedLabel = SyncRecency.label(lastSynced, Instant.now()),
        )
    }
}

internal fun familyGates(modules: app.waffled.core.sync.ModuleGate, rewardsSub: Boolean) = FamilyHubGates(
    chores = modules.isOn(WaffledModule.Chores),
    goals = modules.isOn(WaffledModule.Goals),
    rewards = modules.rewardsOn(rewardsSub),
    lists = modules.isOn(WaffledModule.Lists),
    pantry = modules.isOn(WaffledModule.Pantry),
    rhythms = modules.isOn(WaffledModule.Rhythms),
    weeklyPlanning = modules.isOn(WaffledModule.WeeklyPlanning),
)

@Composable
fun ApprovalsHost(container: AppContainer, modifier: Modifier = Modifier, kiosk: Boolean = false) {
    val modules by container.syncManager.modules.collectAsStateWithLifecycle()
    val viewer by container.identity.viewer.collectAsStateWithLifecycle()
    val rewardsSub by container.identity.rewardsEnabled.collectAsStateWithLifecycle()
    val scope by container.sessionScope.collectAsStateWithLifecycle()
    val economy by container.rewardsModel.state.collectAsStateWithLifecycle()
    val currencies = economy.value?.currencies.orEmpty()
    val coroutines = rememberCoroutineScope()
    var reviewing by remember { mutableStateOf<FamilyApi.ChoreInstance?>(null) }
    ApprovalsScreen(
        model = container.approvals,
        me = viewer,
        choresEnabled = modules.isOn(WaffledModule.Chores),
        rewardsEnabled = modules.rewardsOn(rewardsSub),
        scope = scope,
        currencySymbol = { key -> currencySymbol(currencies, key) },
        modifier = modifier,
        proofThumb = { c ->
            ChoreProofThumb(remember(c) { approvalChoreRow(c, container.serverAddress.baseUrl()) }, onTap = { reviewing = c })
        },
        kiosk = kiosk,
    )
    reviewing?.let { c ->
        ChoreProofReview(
            row = remember(c) { approvalChoreRow(c, container.serverAddress.baseUrl()) },
            memberColorHex = null,
            memberEmoji = null,
            coin = if (c.rewardAmount > 0) "${c.rewardAmount}${currencySymbol(currencies, c.rewardCurrency)}" else null,
            canDecide = viewer?.can(Capability.CHORE_APPROVE) == true,
            onApprove = { coroutines.launch { container.approvals.decideChore(c.id, approve = true) } },
            onReject = { coroutines.launch { container.approvals.decideChore(c.id, approve = false) } },
            onDismiss = { reviewing = null },
        )
    }
}

/** The Chores module's row for a check-off in the approvals queue, which has its own wire type. */
internal fun approvalChoreRow(c: FamilyApi.ChoreInstance, baseUrl: String) = ChoreRow(
    instance = ChoresApi.ChoreInstance(
        id = c.id,
        choreId = c.choreId,
        choreTitle = c.choreTitle,
        emoji = c.emoji,
        personId = c.personId,
        personName = c.personName,
        status = c.status,
        rewardAmount = c.rewardAmount,
        rewardCurrency = c.rewardCurrency,
        rrule = c.rrule,
        dueOn = c.dueOn,
        dueTime = c.dueTime,
        requiresApproval = c.requiresApproval,
        streak = c.streak,
        requiresPhoto = c.requiresPhoto,
        proofUrl = c.proofUrl,
        hadProof = c.hadProof,
    ),
    proofImageUrl = MediaUrl.resolve(c.proofUrl, baseUrl),
    proofCacheKey = MediaUrl.cacheKey(c.proofUrl),
    dueTimeLabel = null,
    overdueLabel = null,
    upcomingLabel = null,
)

internal fun currencySymbol(currencies: List<RewardsApi.Currency>, key: String?): String {
    val c = currencies.firstOrNull { it.key == key } ?: currencies.firstOrNull { it.isDefault }
    return c?.symbol?.takeIf { it.isNotBlank() } ?: "⭐"
}

/** One person's spotlight — iOS `PersonView`. */
@Composable
fun PersonHost(personId: String, container: AppContainer, actions: ShellActions, modifier: Modifier = Modifier) {
    val sync = container.syncManager
    val zone by sync.householdZone.collectAsStateWithLifecycle()
    val eventsByDay by sync.eventsByDay.collectAsStateWithLifecycle()
    val modules by sync.modules.collectAsStateWithLifecycle()
    val viewer by container.identity.viewer.collectAsStateWithLifecycle()
    val scope by container.sessionScope.collectAsStateWithLifecycle()
    val revisions by container.refreshBus.state.collectAsStateWithLifecycle()
    val coroutines = rememberCoroutineScope()
    var awarding by remember { mutableStateOf(false) }

    val model = rememberOnPage(personId to scope) {
        PersonOverviewModel.backedBy(
            personId = personId,
            api = container.familyApi,
            today = { LocalDate.now(sync.householdZone.value).toString() },
            refreshBus = container.refreshBus,
        )
    }
    val bitesOn = modules.isOn(WaffledModule.WaffledBites)
    val members by sync.members.collectAsStateWithLifecycle()
    val name = members.firstOrNull { it.id == personId }?.name.orEmpty()
    var trading by remember { mutableStateOf(false) }
    var editing by remember { mutableStateOf<SyncedEvent?>(null) }
    val conversions by container.rewardsModel.conversionsState.collectAsStateWithLifecycle()
    // The Trade sheet spends from these balances.
    KeepRewardsFresh(container.rewardsModel)

    PersonScreen(
        model = model,
        me = viewer,
        eventsByDay = eventsByDay,
        zone = zone,
        onOpen = { hub -> actions.push(AppRoute.fromHub(hub)) },
        onOpenEvent = { editing = it },
        onAdd = { actions.capture(false) },
        modifier = modifier,
        kiosk = actions.isKiosk,
        // Not Chores: this page's own ticks bump it, and a reload would undo one still being saved.
        refreshKey = revisions[RefreshDomain.Goals] to revisions[RefreshDomain.Rewards],
        onTrade = if (conversions.isNotEmpty() && RewardsAccess.maySpend(viewer, personId)) ({ trading = true }) else null,
        onAward = if (RewardsAccess.canGrant(viewer)) ({ awarding = true }) else null,
        slots = PersonSpotlightSlots(
            savingToward = { raw, canRedeem, _ ->
                SavingTowardSlot(container, personId, raw, canRedeem, reload = { model.load() })
            },
            goalTint = { goalCategoryColor(it) },
            planningFocus = { PlanningFocusCard(label = it.label, emoji = it.emoji, detail = it.detail) },
            waffledBite = if (bitesOn) {
                { id, firstName ->
                    WaffledBiteEntryCard(
                        api = container.bitesApi,
                        personId = id,
                        firstName = firstName,
                        onOpenControls = { actions.push(AppRoute.WaffledBites(id, firstName)) },
                    )
                }
            } else {
                null
            },
        ),
    )

    editing?.let { event ->
        EventEditSheet(
            api = container.calendarApi,
            zone = zone,
            members = members,
            event = event,
            initialDate = LocalDate.now(zone),
            writer = sync,
            refreshBus = container.refreshBus,
            onDismiss = { editing = null },
            onSaved = {
                editing = null
                coroutines.launch { container.countdownsModel.loadAfterQueuedWrite() }
                coroutines.launch { model.load() }
            },
        )
    }

    if (trading) {
        TradeSheet(personId, name.substringBefore(' '), conversions, container.rewardsModel, onDismiss = {
            trading = false
            coroutines.launch { model.load() }
        })
    }

    if (awarding) {
        val economy by container.rewardsModel.state.collectAsStateWithLifecycle()
        val e = economy.value
        LaunchedEffect(Unit) { if (e == null) container.rewardsModel.load() }
        if (e != null) {
            val recipient = e.people.firstOrNull { it.personId == personId }
                ?: RewardsApi.PersonBalance(personId = personId, name = name)
            AwardStarsPickerSheet(
                people = listOf(recipient),
                recipient = recipient,
                currencies = e.currencies,
                model = container.rewardsModel,
                onDismiss = {
                    awarding = false
                    coroutines.launch { model.load() }
                },
            )
        }
    }
}

/** The Rewards module's saving-toward card, fed from the spotlight's raw `/overview`. */
@Composable
private fun SavingTowardSlot(
    container: AppContainer,
    personId: String,
    raw: JsonObject,
    canRedeem: Boolean,
    reload: suspend () -> Unit,
) {
    val overview = remember(raw) {
        runCatching { WaffledJson.decodeFromJsonElement(RewardsApi.PersonRewardOverview.serializer(), raw) }.getOrNull()
    } ?: return
    val coroutines = rememberCoroutineScope()
    var picking by remember { mutableStateOf(false) }
    var redeeming by remember { mutableStateOf(false) }
    var redeemError by remember { mutableStateOf<String?>(null) }
    val saving = overview.savingToward
    val economy by container.rewardsModel.state.collectAsStateWithLifecycle()
    val requested = saving != null && economy.value?.isRequested(saving.id, personId) == true
    val currency = overview.currencies.firstOrNull { it.key == saving?.currency }
        ?: overview.currencies.firstOrNull { it.isDefault }
    val symbolFor = { key: String ->
        overview.currencies.firstOrNull { it.key == key }?.symbol?.takeIf { it.isNotBlank() } ?: "⭐"
    }

    SavingTowardCard(
        saving = saving,
        colorHex = currency?.color,
        symbol = currency?.symbol?.takeIf { it.isNotBlank() } ?: "⭐",
        // The pin is a personal nudge, not spending, so anyone may set it.
        canPick = overview.rewardShop.isNotEmpty(),
        // Not until the waiting requests are known, or one already made could be sent again.
        canRedeem = canRedeem && economy.value != null,
        requested = requested,
        onChange = { picking = true },
        onRedeem = {
            // Held until both reloads land: the button still looks affordable until then.
            if (saving != null && !redeeming && !requested) {
                redeeming = true
                coroutines.launch {
                    redeemError = container.rewardsModel.redeem(rewardId = saving.id, personId = personId)
                    container.rewardsModel.load()
                    reload()
                    redeeming = false
                }
            }
        },
    )

    redeemError?.let { RedeemFailedDialog(it) { redeemError = null } }

    if (picking) {
        SavingTowardPickerSheet(
            options = overview.rewardShop,
            currentId = saving?.id,
            symbolFor = symbolFor,
            colorHexFor = { key -> overview.currencies.firstOrNull { it.key == key }?.color },
            onPick = { id ->
                picking = false
                coroutines.launch {
                    container.rewardsModel.setSavingToward(personId, id)
                    reload()
                }
            },
            onDismiss = { picking = false },
        )
    }
}

/**
 * A pushed page whose screen draws no header: the shell's back row above a BOUNDED slot.
 * The slot is weighted, never scrolled — these screens scroll themselves, and a scrolling
 * parent would hand them infinite height.
 */
@Composable
fun PageWithBack(
    onBack: () -> Unit,
    modifier: Modifier = Modifier,
    title: String? = null,
    content: @Composable () -> Unit,
) {
    Column(modifier.fillMaxSize().background(WF.colors.canvas)) {
        BackRow(onBack = onBack, title = title)
        Box(Modifier.weight(1f).fillMaxWidth()) { content() }
    }
}
