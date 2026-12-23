package app.waffled.android

import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.combine
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import app.waffled.android.session.PerSession
import app.waffled.android.shell.RecipePreviewSheet
import app.waffled.feature.recipes.ToTryModel
import app.waffled.feature.recipes.CookbookModel
import app.waffled.core.food.FoodApi
import android.content.Context
import android.content.SharedPreferences
import app.waffled.feature.capture.CaptureEventWriter
import java.time.Instant
import app.waffled.core.sync.EventWrite
import app.waffled.core.auth.AuthApi
import app.waffled.core.auth.EncryptedTokenStore
import app.waffled.core.auth.KtorRefreshBackend
import app.waffled.core.auth.TokenRefresher
import app.waffled.core.auth.WaffledAuth
import app.waffled.core.auth.KeyValueStore
import app.waffled.core.auth.KeystoreTokenCrypto
import app.waffled.core.auth.TokenPair
import app.waffled.core.auth.TokenStore
import app.waffled.android.auth.SessionPhase
import app.waffled.feature.kiosk.KioskApi
import app.waffled.feature.kiosk.KioskDeviceAuth
import app.waffled.feature.kiosk.KioskDeviceStore
import app.waffled.feature.kiosk.KioskFamilyModel
import app.waffled.feature.kiosk.KioskMode
import app.waffled.feature.kiosk.KioskRailStore
import app.waffled.feature.kiosk.KioskServerAddress
import app.waffled.feature.kiosk.KioskSessionHost
import app.waffled.feature.kiosk.ScreensaverModel
import app.waffled.feature.kioskcalendar.KioskCalendarApi
import app.waffled.feature.kiosktoday.KioskTodayModel
import app.waffled.feature.planning.PlanningEnvironment
import app.waffled.feature.settings.ServerAddressForm
import app.waffled.core.design.ThemePrefsStore
import app.waffled.core.design.ThemeStore
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RestFetch
import app.waffled.core.network.ServerAddressProvider
import app.waffled.core.network.ServerUrl
import app.waffled.core.network.ServerUrlVerdict
import app.waffled.core.network.WaffledHttp
import app.waffled.core.sync.KtorSyncBackend
import app.waffled.core.sync.SyncManager
import app.waffled.core.sync.WaffledConnector
import app.waffled.feature.calendar.CalendarApi
import app.waffled.feature.calendar.CalendarModel
import app.waffled.feature.calendar.CountdownsModel
import app.waffled.feature.chores.ChoresApi
import app.waffled.feature.chores.ChoresModel
import app.waffled.feature.lists.ListsApi
import app.waffled.feature.lists.ListsIndexModel
import app.waffled.feature.photos.PhotosApi
import app.waffled.feature.photos.PhotosModel
import app.waffled.feature.rewards.RewardsApi
import app.waffled.feature.rewards.RewardsModel
import app.waffled.android.session.HouseholdApi
import app.waffled.android.session.IdentityStore
import app.waffled.android.session.MirrorBoundary
import app.waffled.android.session.SignInAdoption
import app.waffled.feature.goals.GoalsApi
import app.waffled.feature.goals.GoalsModel
import app.waffled.feature.lists.TodayListModel
import app.waffled.feature.meals.MealsApi
import app.waffled.feature.meals.MonthPlannerModel
import app.waffled.feature.meals.WeekPlannerModel
import app.waffled.feature.pantry.PantryApi
import app.waffled.feature.pantry.PantryModel
import app.waffled.feature.recipes.CookApi
import app.waffled.feature.recipes.CookSessionStore
import app.waffled.feature.recipes.CookTimerAlarm
import app.waffled.feature.recipes.RecipesApi
import app.waffled.feature.recipes.RecipesModel
import app.waffled.feature.recipes.SharedPrefsCookStateStore
import app.waffled.feature.today.DashboardModel
import app.waffled.feature.today.TodayApi
import app.waffled.feature.today.TodayLayoutModel
import app.waffled.feature.bites.WaffledBitesApi
import app.waffled.feature.capture.CaptureApi
import app.waffled.feature.family.ApprovalsModel
import app.waffled.feature.family.FamilyApi
import app.waffled.feature.family.FamilyHubModel
import app.waffled.feature.familynight.FamilyNightApi
import app.waffled.feature.familynight.FamilyNightModel
import app.waffled.feature.rhythms.RhythmsApi
import app.waffled.feature.rhythms.RhythmsModel
import app.waffled.feature.settings.ServerChange
import app.waffled.feature.settings.ServerConnection
import app.waffled.feature.settings.SettingsApi
import app.waffled.feature.settings.UpdateDismissalStore
import app.waffled.feature.settingshousehold.EventReminders
import app.waffled.feature.settingshousehold.SettingsHouseholdApi
import app.waffled.feature.settingshousehold.create
import java.time.ZoneId
import io.ktor.client.HttpClient
import android.util.Log
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.LocalDate

/**
 * Hand-rolled dependency container.
 *
 * Deliberately not Hilt: KSP's newest release lags Kotlin 2.4.10, and annotation
 * processors are exactly what breaks on a bleeding-edge Kotlin. This also keeps each
 * feature module's build file trivial, which matters with many parallel agents.
 *
 * Construct once in [WaffledApp] and pass down; feature ViewModels take what they need
 * as constructor arguments.
 */
class AppContainer(context: Context) {

    private val appContext: Context = context.applicationContext

    private val prefs: SharedPreferences =
        context.getSharedPreferences("waffled.prefs", Context.MODE_PRIVATE)

    val themeStore: ThemeStore = ThemeStore(
        object : ThemePrefsStore {
            override fun getString(key: String): String? = prefs.getString(key, null)
            override fun putString(key: String, value: String) {
                prefs.edit().putString(key, value).apply()
            }
        },
    )

    /** Bumped by writers so REST-backed screens know to re-fetch. */
    val refreshBus = RefreshBus()

    /** Long-lived glue (flow → model plumbing) that should live as long as the process. */
    private val appScope = CoroutineScope(SupervisorJob() + Dispatchers.Default)

    /** For a save that must finish after its screen has gone, and touches that screen's state. */
    val writeScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    // ---- Session scope -----------------------------------------------------------

    private val _sessionScope = MutableStateFlow(Any())

    /**
     * A fresh token per sign-in, household switch and server change. Every cached
     * feed is dropped when it changes, so one account never sees another's rows.
     */
    val sessionScope: StateFlow<Any> = _sessionScope.asStateFlow()

    // The same token as snapshot state, so a screen already showing a [perSession] model
    // recomposes onto the new one.
    private var sessionKey by mutableStateOf(_sessionScope.value)

    private fun <T : Any> perSession(build: () -> T) = PerSession({ sessionKey }, build)

    /**
     * [endCook] is false only where the household can't have changed: a shared kiosk going
     * to its profile picker and back must not stop the timer on the stove.
     */
    fun newSessionScope(endCook: Boolean = true) {
        if (endCook) cookStore.forget()
        _refusedWrite.value = null
        val fresh = Any()
        _sessionScope.value = fresh
        sessionKey = fresh
    }

    private val _refusedWrite = MutableStateFlow<String?>(null)

    /** What is wrong with sync now, or the last change this session had refused, for the Sync sheet. */
    val syncError: StateFlow<String?> by lazy {
        combine(syncManager.lastError, _refusedWrite) { broken, refused -> broken ?: refused }
            .stateIn(appScope, SharingStarted.Eagerly, null)
    }

    /** Per-device choices — the iOS `@AppStorage` keys, so the meaning matches. */
    val devicePrefs: DevicePrefs = DevicePrefs(prefs)

    val serverAddress: MutableServerAddress = MutableServerAddress(prefs)

    /** Per-device plain prefs — planning's "Leave for now", the kiosk rail, the device pairing. */
    val keyValueStore: KeyValueStore = SharedPrefsKeyValueStore(prefs)

    /**
     * Tokens encrypted at rest under a key held in the Android Keystore — the analogue
     * of the iOS Keychain.
     */
    val tokenStore: TokenStore = EncryptedTokenStore(
        prefs = keyValueStore,
        crypto = KeystoreTokenCrypto(),
    )

    /** `/api/auth` — its own bare client; signing in must not itself need a token. */
    val authApi: AuthApi = AuthApi(serverAddress)

    /**
     * The one [app.waffled.core.network.TokenProvider] the app shares. Feature
     * ViewModels take this (or [httpClient]) rather than assembling their own auth.
     */
    val auth: WaffledAuth = WaffledAuth(
        store = tokenStore,
        refresher = TokenRefresher(
            store = tokenStore,
            backend = KtorRefreshBackend(AuthApi.defaultClient(serverAddress)),
        ),
    )

    /** The authenticated client every feature API slice should use. */
    val httpClient: HttpClient by lazy { WaffledHttp.client(auth, serverAddress) }

    /**
     * PowerSync — the five synced tables (Calendar + People). Started once the user is
     * signed in; everything else in the app is REST.
     */
    val syncManager: SyncManager by lazy {
        SyncManager(
            context = context.applicationContext,
            connector = WaffledConnector(KtorSyncBackend(httpClient, auth)),
            scope = CoroutineScope(SupervisorJob() + Dispatchers.Default),
        ).also { manager ->
            appScope.launch {
                manager.lastUploadRejection.collect { r ->
                    if (r == null) return@collect
                    Log.w("WaffledSync", "Dropped a write the server refused (${r.status}): ${r.message}")
                    _refusedWrite.value = r.message
                }
            }
        }
    }

    /**
     * Photos — the reference feature. One line per feature is the intended shape: build
     * the API slice from the shared client, hand it the base URL and the refresh bus.
     */
    val calendarApi: CalendarApi by lazy { CalendarApi(httpClient, auth) }

    /** One instance, so a new writer never makes the capture sheet's model start over. */
    val captureEventWriter: CaptureEventWriter by lazy {
        CaptureEventWriter { title, start, end, allDay, people, timezone ->
            syncManager.createEvent(
                EventWrite(
                    title = title,
                    startsAt = Instant.parse(start),
                    endsAt = end?.let(Instant::parse),
                    allDay = allDay,
                    personIds = people,
                    timezone = timezone,
                ),
            )
        }
    }

    val calendarModel: CalendarModel by lazy {
        CalendarModel(
            eventsByDay = syncManager.eventsByDay,
            scope = appScope,
            syncedWeekStart = syncManager.householdWeekStart,
        ).also { model ->
            // The model takes these as inputs rather than reading SyncManager itself.
            appScope.launch { syncManager.members.collect(model::setMembers) }
            appScope.launch { syncManager.householdZone.collect(model::setZone) }
            appScope.launch { identity.householdWeekStart.collect(model::setRestWeekStart) }
        }
    }

    val countdownsModel: CountdownsModel by perSession { CountdownsModel.backedBy(calendarApi) }

    val listsModel: ListsIndexModel by perSession {
        ListsIndexModel(api = listsApi, refreshBus = refreshBus)
    }

    val rewardsApi: RewardsApi by lazy { RewardsApi(httpClient, auth) }

    val choresModel: ChoresModel by perSession {
        ChoresModel(
            api = ChoresApi(httpClient, auth),
            baseUrl = serverAddress.baseUrl(),
            initialDate = java.time.LocalDate.now().toString(),
            refreshBus = refreshBus,
        )
    }

    val rewardsModel: RewardsModel by perSession {
        RewardsModel(
            api = rewardsApi,
            refreshBus = refreshBus,
        )
    }

    val photosApi: PhotosApi by lazy { PhotosApi(httpClient, auth) }

    val photosModel: PhotosModel by perSession {
        PhotosModel(
            api = photosApi,
            baseUrl = serverAddress.baseUrl(),
            refreshBus = refreshBus,
        )
    }

    // ---- session -----------------------------------------------------------------

    val identity: IdentityStore by lazy {
        IdentityStore(HouseholdApi(httpClient, auth), syncManager, appScope)
    }

    /**
     * Bumped on every deliberate refresh (pull-down, return to foreground) — the iOS
     * `SyncManager.refreshRev`. Self-loading Today cards key their load on it.
     */
    private val _surfaceRev = MutableStateFlow(0)
    val surfaceRev: StateFlow<Int> = _surfaceRev.asStateFlow()

    /** iOS `refreshRestSurfaces()`: wake the self-loading cards, then re-read identity. */
    suspend fun refreshSurfaces() {
        _surfaceRev.value += 1
        householdChanged()
    }

    /** Re-read what Settings can change: modules, rewards, week start, and how events are coloured. */
    suspend fun householdChanged() {
        identity.load()
        RestFetch.result { calendarApi.householdDisplay() }.getOrNull()?.let(calendarModel::setDisplay)
    }

    // ---- Today -------------------------------------------------------------------

    val todayApi: TodayApi by lazy { TodayApi(httpClient, auth) }
    val dashboardModel: DashboardModel by perSession { DashboardModel.from(todayApi) }
    val todayLayoutModel: TodayLayoutModel by perSession { TodayLayoutModel(todayApi) }

    val listsApi: ListsApi by lazy { ListsApi(httpClient, auth) }

    val todayListModel: TodayListModel by perSession {
        TodayListModel(
            api = listsApi,
            refreshBus = refreshBus,
            pinStore = object : TodayListModel.PinStore {
                override fun pinnedListId(): String? = devicePrefs.todayListPick.ifEmpty { null }
                override fun setPinnedListId(id: String) {
                    devicePrefs.todayListPick = id
                }
            },
        )
    }

    // ---- Goals -------------------------------------------------------------------

    val goalsApi: GoalsApi by lazy { GoalsApi(httpClient, auth) }
    val goalsModel: GoalsModel by perSession { GoalsModel(goalsApi, refreshBus) }

    // ---- Meals + Recipes ---------------------------------------------------------

    val mealsApi: MealsApi by lazy { MealsApi(httpClient, auth) }

    /** "Today" for the planners — the household's day, not the device's. */
    private fun householdToday(): LocalDate = LocalDate.now(syncManager.householdZone.value)

    val weekPlannerModel: WeekPlannerModel by perSession {
        WeekPlannerModel(
            api = mealsApi,
            food = foodApi,
            firstDay = { identity.householdWeekStart.value },
            refreshBus = refreshBus,
            today = ::householdToday,
        )
    }

    val monthPlannerModel: MonthPlannerModel by perSession {
        MonthPlannerModel(
            api = mealsApi,
            food = foodApi,
            firstDay = { identity.householdWeekStart.value },
            refreshBus = refreshBus,
            today = ::householdToday,
        )
    }

    val recipesApi: RecipesApi by lazy { RecipesApi(httpClient, auth) }

    /** In [appScope], because the screen that asks is usually closing. */
    fun reloadRecipes() {
        appScope.launch { recipesModel.load() }
    }

    val foodApi: FoodApi by lazy { FoodApi(httpClient, auth) }

    /** One instance, so home and browse share filters and the home keeps its place. */
    val cookbookModel: CookbookModel by perSession { CookbookModel(foodApi, refreshBus) }

    fun toTryModel(zone: ZoneId): ToTryModel =
        ToTryModel(foodApi, recipesApi, refreshBus, library = recipesModel, zone = zone)

    val recipesModel: RecipesModel by perSession {
        RecipesModel(api = recipesApi, baseUrl = serverAddress.baseUrl(), refreshBus = refreshBus)
    }

    /** App-wide, like iOS: one cook session survives navigation and process death. */
    val cookStore: CookSessionStore by lazy {
        CookSessionStore(
            api = CookApi.live(recipesApi),
            alarm = CookTimerAlarm(appContext),
            persistence = SharedPrefsCookStateStore(appContext),
            refreshBus = refreshBus,
        ).also { it.restore() }
    }

    // ---- Pantry ------------------------------------------------------------------

    private var pantryCache: Pair<List<Any>, PantryModel>? = null

    /**
     * Pantry's expiry labels are formatted in the zone it was built with, and the household
     * zone arrives after first use — so the model is rebuilt when the zone or the session changes.
     */
    @Synchronized
    fun pantryModel(zone: ZoneId): PantryModel =
        pantryCache?.takeIf { it.first == listOf(zone, sessionKey) }?.second
            ?: PantryModel(
                api = PantryApi(httpClient, auth),
                baseUrl = serverAddress.baseUrl(),
                zone = zone,
                refreshBus = refreshBus,
                clock = ::householdToday,
            ).also { pantryCache = listOf(zone, sessionKey) to it }

    // ---- Settings ----------------------------------------------------------------

    val settingsApi: SettingsApi by lazy { SettingsApi(httpClient, auth) }
    val householdSettingsApi: SettingsHouseholdApi by lazy { SettingsHouseholdApi(httpClient, auth) }

    /** Local event reminders, kept in step with the synced calendar for the process's life. */
    val eventReminders: EventReminders by lazy {
        EventReminders.create(appContext).also { it.bind(appScope, syncManager) }
    }

    val updateDismissal: UpdateDismissalStore = object : UpdateDismissalStore {
        override fun dismissedTag(): String? = prefs.getString(UPDATE_DISMISSED, null)
        override fun dismiss(tag: String) {
            prefs.edit().putString(UPDATE_DISMISSED, tag).apply()
        }

        // The container lives as long as the process, so this survives Activity recreation.
        @Volatile private var snoozed: String? = null
        override fun snoozedTag(): String? = snoozed
        override fun snooze(tag: String) {
            snoozed = tag
        }
    }

    /**
     * About → Server. A new server must never inherit the old one's local mirror: the
     * address is swapped inside a clearing re-scope, which refuses while uploads are queued.
     */
    val serverConnection: ServerConnection = object : ServerConnection {
        override fun currentUrl(): String = serverAddress.baseUrl()
        override val defaultUrl: String = BuildConfig.DEFAULT_SERVER_URL
        override suspend fun change(input: String): ServerChange {
            val verdict = ServerUrl.validate(input)
            if (verdict !is ServerUrlVerdict.Ok) return ServerChange.Rejected(verdict)
            val pending = syncManager.pendingUploadCount()
            if (pending > 0) return ServerChange.PendingUploads(pending)
            if (!syncManager.rescope(clearLocal = true) { serverAddress.set(verdict.url) }) {
                return ServerChange.TeardownFailed
            }
            kioskMode.serverChanged()
            newSessionScope()
            return ServerChange.Updated(verdict.url)
        }
    }

    /**
     * A single sign-on return (`waffled://auth/callback?…`) the Activity received, waiting
     * for the sign-in gate to consume it. A StateFlow so a cold start that delivers the
     * deep link before the gate composes still finds it.
     */
    val pendingOidcCallback = MutableStateFlow<String?>(null)

    /** The sign-in screen's server field: the About path, reduced to the refusal to show. */
    suspend fun changeServerFromLogin(input: String): String? =
        when (val change = serverConnection.change(input)) {
            is ServerChange.Updated -> null
            else -> ServerAddressForm.message(change).error ?: "Couldn't switch servers. Try again."
        }

    /**
     * Settings → Households: adopt the other household's tokens inside a clearing
     * re-scope, then re-read identity at once — the wipe resets the module gate, and the
     * tab bar would otherwise read "no modules" until the next refresh.
     */
    suspend fun adoptHouseholdSession(accessToken: String, refreshToken: String): Boolean {
        val ok = syncManager.rescope(clearLocal = true) { auth.adopt(TokenPair(accessToken, refreshToken)) }
        if (!ok) return false
        mirrorBoundary.record(currentPrincipal())
        identity.clear()
        newSessionScope()
        identity.load()
        return true
    }

    // ---- Mirror ownership -----------------------------------------------------------

    val mirrorBoundary: MirrorBoundary by lazy {
        MirrorBoundary(
            store = keyValueStore,
            stopAndClear = { syncManager.stopAndClear() },
            rescope = { clear, adopt -> syncManager.rescope(clear, adopt) },
        )
    }

    private fun currentPrincipal(): String? =
        tokenStore.load()?.let { MirrorBoundary.principalOf(serverAddress.baseUrl(), it.accessToken) }

    /** The shell's sync start: whoever is signed in now is who fills the mirror. */
    suspend fun startSync() {
        mirrorBoundary.record(currentPrincipal())
        syncManager.start()
    }

    /**
     * Password sign-in's adopt. A different principal than the mirror's wipes it first;
     * returns the message to show when that has to be refused.
     */
    suspend fun adoptSignIn(tokens: TokenPair): String? {
        val principal = MirrorBoundary.principalOf(serverAddress.baseUrl(), tokens.accessToken)
        return when (mirrorBoundary.adopt(principal) { auth.adopt(tokens) }) {
            SignInAdoption.Adopted -> null
            SignInAdoption.TeardownFailed -> "Couldn't clear the previous account's data from this device. Try again."
        }
    }

    // ---- Session phase -------------------------------------------------------------

    /**
     * `loading → login → shell`, owned here rather than by the gate's ViewModel: a kiosk
     * claim (outside the gate's composition) must flip it before `KioskMode` shows the shell.
     */
    val sessionPhase = MutableStateFlow<SessionPhase>(SessionPhase.Loading)

    /**
     * A full sign-out: drop reminders and identity, clear the tokens, flip to login, then
     * stop sync and revoke in the background. In [appScope], because the shell leaves
     * composition the moment the phase flips.
     */
    fun signOut() {
        eventReminders.clearEventReminders()
        identity.clear()
        newSessionScope()
        val refresh = auth.signOutAndReturnRefreshToken()
        sessionPhase.value = SessionPhase.SignedOut(null)
        appScope.launch {
            mirrorBoundary.signOut()
            refresh?.let { runCatching { authApi.logout(it) } }
            if (sessionPhase.value is SessionPhase.SignedOut) {
                sessionPhase.value = SessionPhase.SignedOut(runCatching { authApi.status() }.getOrNull())
            }
        }
    }

    /** The kiosk boot cover's Retry: reconnect sync and re-read identity. */
    fun restartSync() {
        appScope.launch {
            syncManager.stop()
            syncManager.start()
            identity.load()
        }
    }

    // ---- Tablet kiosk --------------------------------------------------------------

    val kioskDeviceStore: KioskDeviceStore by lazy {
        KioskDeviceStore(keyValueStore, KeystoreTokenCrypto("waffled.kiosk.key"))
    }

    /** ONE device credential, shared by the API slice and the mode, so a re-pair invalidates both. */
    val kioskDeviceAuth: KioskDeviceAuth by lazy { KioskDeviceAuth(httpClient, kioskDeviceStore) }

    val kioskApi: KioskApi by lazy { KioskApi(httpClient, auth, kioskDeviceAuth) }

    /**
     * The picker changed the server without wiping the mirror (its setter is synchronous),
     * so the next claim's re-scope must clear it. Persisted: a restart in between must not
     * forget the old server's rows are still there.
     */
    private var kioskServerChanged: Boolean
        get() = prefs.getBoolean(KIOSK_NEEDS_CLEAR, false)
        set(value) = prefs.edit().putBoolean(KIOSK_NEEDS_CLEAR, value).apply()

    private val kioskSessionHost = object : KioskSessionHost {
        override fun isSignedIn(): Boolean = auth.isSignedIn()

        override suspend fun adopt(accessToken: String, refreshToken: String): Boolean {
            val clear = kioskServerChanged
            val ok = syncManager.rescope(clearLocal = clear) { auth.adopt(TokenPair(accessToken, refreshToken)) }
            if (!ok) return false
            if (clear) kioskServerChanged = false
            // Re-paired since the last profile, perhaps, and to another household.
            val sameHousehold = MirrorBoundary.sameHousehold(mirrorBoundary.owner(), currentPrincipal())
            mirrorBoundary.record(currentPrincipal())
            identity.clear()
            newSessionScope(endCook = !sameHousehold)
            sessionPhase.value = SessionPhase.SignedIn(emptyList())
            identity.load()
            return true
        }

        override suspend fun dropSession() {
            if (!auth.isSignedIn()) return
            eventReminders.clearEventReminders()
            auth.signOut()
            identity.clear()
            newSessionScope(endCook = false)
            syncManager.stop()
            sessionPhase.value = SessionPhase.SignedOut(null)
        }

        override suspend fun signOut() = this@AppContainer.signOut()
    }

    /** One instance for the gate, the shell and Settings → This device, so they agree. */
    val kioskMode: KioskMode by lazy { KioskMode(kioskDeviceStore, kioskApi, kioskDeviceAuth, kioskSessionHost) }

    /**
     * The picker's escape hatch. Synchronous by contract, so it cannot run the clearing
     * re-scope the About form does: it refuses while uploads are queued instead.
     */
    val kioskServerAddress: KioskServerAddress = object : KioskServerAddress {
        override fun current(): String = serverAddress.baseUrl()
        override fun set(input: String): String? {
            ServerAddressForm.shapeError(input)?.let { return it }
            val pending = syncManager.pendingUploads.value
            if (pending > 0) return ServerAddressForm.message(ServerChange.PendingUploads(pending)).error
            val verdict = serverAddress.set(input)
            if (verdict !is ServerUrlVerdict.Ok) return ServerAddressForm.message(ServerChange.Rejected(verdict)).error
            kioskServerChanged = true
            kioskMode.serverChanged()
            newSessionScope()
            return null
        }
    }

    val kioskRailStore: KioskRailStore by lazy { KioskRailStore(keyValueStore) }

    val screensaverModel: ScreensaverModel by perSession {
        ScreensaverModel.backedBy(householdSettingsApi, todayApi, photosApi)
    }

    val kioskCalendarApi: KioskCalendarApi by lazy { KioskCalendarApi(httpClient, auth) }
    val kioskTodayModel: KioskTodayModel by perSession { KioskTodayModel.from(todayApi, listsApi, goalsApi) }
    val kioskFamilyModel: KioskFamilyModel by perSession {
        KioskFamilyModel(fetchChores = familyApi::choresToday, fetchStars = familyApi::familyStars)
    }

    // ---- Weekly Planning -----------------------------------------------------------

    private var planningCache: Triple<Any, Boolean, PlanningEnvironment>? = null

    /**
     * Stable within a session (the shell remembers its model by env identity) and rebuilt
     * on a new session scope, since it captures the server's base URL.
     */
    @Synchronized
    fun planningEnv(isKiosk: Boolean): PlanningEnvironment {
        val scope = sessionScope.value
        planningCache?.let { (s, k, env) -> if (s === scope && k == isKiosk) return env }
        return PlanningEnvironment(
            client = httpClient,
            tokens = auth,
            sync = syncManager,
            refreshBus = refreshBus,
            baseUrl = serverAddress.baseUrl(),
            store = keyValueStore,
            isKiosk = isKiosk,
            recipePreview = { id, close -> RecipePreviewSheet(this, id, close) },
        ).also { planningCache = Triple(scope, isKiosk, it) }
    }

    // ---- Family ------------------------------------------------------------------

    val familyApi: FamilyApi by lazy { FamilyApi(httpClient, auth) }
    val familyHub: FamilyHubModel by lazy { FamilyHubModel.backedBy(familyApi) }

    /** ONE queue for the hub badges, the banner and the screen, so all three agree. */
    val approvals: ApprovalsModel by lazy { ApprovalsModel.backedBy(familyApi, refreshBus) }

    // ---- Capture, Waffled-Bites, Family Night, Rhythms ---------------------------

    val captureApi: CaptureApi by lazy { CaptureApi(httpClient, auth) }
    val bitesApi: WaffledBitesApi by lazy { WaffledBitesApi(httpClient, auth) }
    val familyNightApi: FamilyNightApi by lazy { FamilyNightApi(httpClient, auth) }
    val familyNightModel: FamilyNightModel by perSession { FamilyNightModel(familyNightApi) }

    val rhythmsModel: RhythmsModel by perSession {
        RhythmsModel.from(RhythmsApi(httpClient, auth), zone = { syncManager.householdZone.value })
    }

    private val _countdownsRev = MutableStateFlow(0)

    /** Bumped after a rhythm write: completion rhythms feed the countdown chips. */
    val countdownsRev: StateFlow<Int> = _countdownsRev.asStateFlow()

    fun bumpCountdowns() {
        _countdownsRev.value += 1
    }

    private companion object {
        const val UPDATE_DISMISSED = "waffled.update.dismissed"
        const val KIOSK_NEEDS_CLEAR = "waffled.kiosk.needsLocalClear"
    }
}

/** Per-device UI choices, under the same keys iOS keeps in `@AppStorage`. */
class DevicePrefs(private val prefs: SharedPreferences) {

    /** Today chores card: "" = me, "family" = the summary, else a person id. */
    var todayChorePersonId: String
        get() = prefs.getString("waffled.todayChorePersonId", null).orEmpty()
        set(value) = prefs.edit().putString("waffled.todayChorePersonId", value).apply()

    /** Today goal hero: the pinned goal id, "" = automatic. */
    var todayGoalId: String
        get() = prefs.getString("waffled.todayGoalId", null).orEmpty()
        set(value) = prefs.edit().putString("waffled.todayGoalId", value).apply()

    /** Kiosk Today layout preset (iOS `waffled.kioskDashLayout`); "" = default. */
    var kioskDashLayout: String
        get() = prefs.getString("waffled.kioskDashLayout", null).orEmpty()
        set(value) = prefs.edit().putString("waffled.kioskDashLayout", value).apply()

    /** Kiosk Today's pinned goal (iOS `waffled.kioskGoalId`); "" = automatic. */
    var kioskGoalId: String
        get() = prefs.getString("waffled.kioskGoalId", null).orEmpty()
        set(value) = prefs.edit().putString("waffled.kioskGoalId", value).apply()

    /** The chart last picked on each goal's page (iOS `waffled.goalView.<id>`); null = automatic. */
    fun goalView(goalId: String): String? = prefs.getString("waffled.goalView.$goalId", null)
    fun setGoalView(goalId: String, key: String) = prefs.edit().putString("waffled.goalView.$goalId", key).apply()

    /** The screensaver's slow drift on photos (iOS `waffled.screensaverMotion`), on by default. */
    val screensaverMotion = MutableStateFlow(prefs.getBoolean("waffled.screensaverMotion", true))
    fun setScreensaverMotion(on: Boolean) {
        prefs.edit().putBoolean("waffled.screensaverMotion", on).apply()
        screensaverMotion.value = on
    }

    /** Today lists card: the pinned list id. */
    var todayListPick: String
        get() = prefs.getString("waffled.todayListPick", null).orEmpty()
        set(value) = prefs.edit().putString("waffled.todayListPick", value).apply()
}

/** Plain (unencrypted) per-device prefs behind the `core:auth` [KeyValueStore] seam. */
internal class SharedPrefsKeyValueStore(
    private val prefs: SharedPreferences,
) : KeyValueStore {
    override fun getString(key: String): String? = prefs.getString(key, null)
    override fun putString(key: String, value: String) {
        prefs.edit().putString(key, value).apply()
    }
    override fun remove(key: String) {
        prefs.edit().remove(key).apply()
    }
}

/** Server address, user-editable at runtime because Waffled is self-hosted. */
class MutableServerAddress(private val prefs: SharedPreferences) : ServerAddressProvider {

    override fun baseUrl(): String =
        prefs.getString(KEY, null) ?: BuildConfig.DEFAULT_SERVER_URL

    /**
     * Validate and store. Returns the verdict so the settings screen can explain a
     * refusal — notably plain HTTP to a public host (see ServerUrl).
     */
    fun set(input: String): ServerUrlVerdict {
        val verdict = ServerUrl.validate(input)
        if (verdict is ServerUrlVerdict.Ok) {
            prefs.edit().putString(KEY, verdict.url).apply()
        }
        return verdict
    }

    private companion object {
        const val KEY = "waffled.serverUrl"
    }
}

