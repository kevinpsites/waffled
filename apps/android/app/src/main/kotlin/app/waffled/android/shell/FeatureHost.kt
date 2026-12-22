package app.waffled.android.shell

import app.waffled.feature.recipes.CookbookRecipePickSheet
import app.waffled.feature.recipes.RateAndNoteSheet
import app.waffled.feature.recipes.cookTarget
import android.widget.Toast
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.android.AppContainer
import app.waffled.feature.calendar.EventEditSheet
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledPageBar
import app.waffled.core.design.WaffledEmptyState
import app.waffled.core.model.WaffledModule
import app.waffled.feature.calendar.CalendarScreen
import app.waffled.feature.chores.ChoresScreen
import app.waffled.feature.goalcharts.GoalChartEntry
import app.waffled.feature.goalcharts.GoalChartPerson
import app.waffled.feature.goalcharts.GoalDataViewSwitcher
import app.waffled.feature.goalcharts.GoalViewKey
import app.waffled.feature.goals.GoalsApi
import app.waffled.feature.goals.GoalDetailModel
import app.waffled.feature.goals.GoalDetailScreen
import app.waffled.feature.goals.GoalsScreen
import app.waffled.feature.goals.ReviewEventsModel
import app.waffled.feature.goals.ReviewEventsScreen
import app.waffled.feature.lists.ListDetailModel
import app.waffled.feature.lists.ListDetailScreen
import app.waffled.feature.lists.ListsIndexScreen
import app.waffled.feature.meals.MealDTO as MealsMeal
import app.waffled.feature.meals.MealDetailModel
import app.waffled.feature.meals.MealDetailScreen
import app.waffled.feature.meals.MealsScreen
import app.waffled.feature.kiosk.ScreensaverView
import app.waffled.feature.pantry.CookConfirmSheet
import app.waffled.feature.pantry.CookHooks
import app.waffled.feature.pantry.PantryApi
import app.waffled.feature.pantry.PantryModuleGate
import app.waffled.feature.pantry.PantryScreen
import app.waffled.feature.pantry.PlannedLeftovers
import app.waffled.feature.pantry.PlannedNight
import app.waffled.feature.photos.PhotosScreen
import app.waffled.feature.recipes.MealBuilderModel
import app.waffled.feature.recipes.MealBuilderApi
import app.waffled.feature.recipes.MealBuilderScreen
import app.waffled.feature.recipes.PlateRole
import app.waffled.feature.recipes.RecipeDetailModel
import app.waffled.feature.recipes.RecipeDetailScreen
import app.waffled.feature.recipes.RecipeEditorScreen
import app.waffled.feature.recipes.RecipeMatch
import app.waffled.feature.recipes.RecipePickerSheet
import app.waffled.feature.recipes.RecipeScheduleSheet
import app.waffled.feature.recipes.RecipesLibraryScreen
import app.waffled.feature.recipes.toRef
import app.waffled.feature.rewards.RewardEditorSheet
import app.waffled.feature.rewards.RewardShopScreen
import app.waffled.feature.rewards.RewardsAccess
import app.waffled.feature.rewards.RewardsScreen
import app.waffled.feature.bites.WaffledBitesModel
import app.waffled.feature.bites.WaffledBitesScreen
import app.waffled.feature.rhythms.RhythmsScreen
import kotlinx.coroutines.launch
import androidx.lifecycle.viewmodel.compose.viewModel
import kotlinx.coroutines.CancellationException
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.feature.meals.MealsFormat
import app.waffled.feature.meals.PlanLeftoverSheet
import app.waffled.feature.meals.PlanWeekSheet
import app.waffled.feature.planning.PlanningShell
import java.time.LocalDate

/**
 * Maps a tab root or a pushed [AppRoute] to the feature screen that renders it.
 *
 * This file is why **device verification is the integrator's job, not a feature agent's**:
 * nothing reaches a feature until it is wired here, and the `app` module is outside every
 * feature's ownership.
 */
@Composable
fun TabRoot(
    tabId: String,
    container: AppContainer,
    actions: ShellActions,
    modifier: Modifier = Modifier,
) {
    val modules by container.syncManager.modules.collectAsStateWithLifecycle()
    when (tabId) {
        TAB_TODAY -> TodayHost(container, actions, modifier)
        TAB_CALENDAR -> {
            val shell: ShellViewModel = viewModel()
            CalendarScreen(
                model = container.calendarModel,
                countdowns = container.countdownsModel,
                api = container.calendarApi,
                // Month and Week don't scroll, so they end at the bar instead of running under it.
                modifier = modifier.navigationBarsPadding().padding(bottom = WF.spacing.tabBarHeight),
                bottomClearance = 40.dp,
                writer = container.syncManager,
                onCapture = { actions.capture(false) },
                onDictate = { actions.capture(true) },
                refreshBus = container.refreshBus,
                mealsEnabled = modules.isOn(WaffledModule.Meals),
                openEventId = shell.pendingEventId,
                onOpenEventConsumed = { shell.pendingEventId = null },
            )
        }
        // iOS self-corrects to Today when every flex candidate is off; the bar keeps a
        // placeholder here so the FAB stays centred, and the placeholder says why.
        TAB_FLEX -> when (FlexSlot.resolve(modules)) {
            WaffledModule.Meals -> MealsHost(container, actions, modifier)
            WaffledModule.Goals -> RouteHost(AppRoute.Goals, container, actions, modifier, showBack = false)
            WaffledModule.Chores -> RouteHost(AppRoute.Chores, container, actions, modifier, showBack = false)
            WaffledModule.Lists -> RouteHost(AppRoute.Lists, container, actions, modifier, showBack = false)
            WaffledModule.Pantry -> RouteHost(AppRoute.Pantry, container, actions, modifier, showBack = false)
            else -> WaffledEmptyState(
                emoji = "🧩",
                title = "No modules switched on",
                message = "Turn on Meals, Goals, Chores, Lists or Pantry to fill this tab.",
                modifier = modifier,
            )
        }
        else -> FamilyTab(container, actions, modifier)
    }
}

/** The Meals tab: week / month planners and the recipe library, sharing one recipes model. */
@Composable
internal fun MealsHost(container: AppContainer, actions: ShellActions, modifier: Modifier = Modifier) {
    val weekStart by container.identity.householdWeekStart.collectAsStateWithLifecycle()
    val members by container.syncManager.members.collectAsStateWithLifecycle()
    val library by container.recipesModel.state.collectAsStateWithLifecycle()
    val modules by container.syncManager.modules.collectAsStateWithLifecycle()
    val zone by container.syncManager.householdZone.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    MealsScreen(
        kiosk = actions.isKiosk,
        weekModel = container.weekPlannerModel,
        monthModel = container.monthPlannerModel,
        householdWeekStart = weekStart,
        familySize = members.size.coerceAtLeast(1),
        libraryRecipes = remember(library.recipes) { library.recipes.map { it.toRef() } },
        onOpenRecipe = { id ->
            val known = library.recipes.firstOrNull { it.id == id }
            actions.push(AppRoute.Recipe(known ?: Placeholders.recipe(id)))
        },
        onOpenMeal = { actions.push(AppRoute.Meal(it)) },
        cookbookTab = { CookbookHost(container, actions) },
        nightPicker = nightPicker(container),
        recipeOnlyPicker = { title, onPick, onDismiss ->
            CookbookRecipePickSheet(title, container.foodApi, container.recipesModel, onPick, onDismiss)
        },
        rateSheet = { title, date, onSave, onDismiss ->
            RateAndNoteSheet(
                title = title,
                onSave = onSave,
                onDismiss = onDismiss,
                initialDate = runCatching { LocalDate.parse(date) }.getOrNull(),
                today = LocalDate.now(zone),
            )
        },
        onCook = { entry -> entry.cookTarget?.let { cookNight(container, actions, it, entry.id) } },
        onOpenGrocery = { week, offset ->
            scope.launch { openGrocery(container, actions, week, offset) }
        },
        listsOn = modules.isOn(WaffledModule.Lists),
        recipePreview = { id, onDismiss -> RecipePreviewSheet(container, id, onDismiss) },
        modifier = modifier,
        refreshBus = container.refreshBus,
    )
}

@Composable
private fun LibraryHost(
    container: AppContainer,
    actions: ShellActions,
    protein: String?,
    newOnly: Boolean,
    modifier: Modifier = Modifier,
) {
    RecipesLibraryScreen(
        kiosk = actions.isKiosk,
        model = container.recipesModel,
        modifier = modifier,
        onOpenRecipe = { actions.push(AppRoute.Recipe(it)) },
        onOpenMeal = { actions.push(AppRoute.Meal(Placeholders.meal(it))) },
        onNewRecipe = { actions.push(AppRoute.RecipeEditor()) },
        onNewMeal = { actions.push(AppRoute.MealBuilder(app.waffled.feature.recipes.MealBuilderStart.Fresh)) },
        initialProtein = protein,
        initialNewOnly = newOnly,
    )
}

/**
 * One pushed screen. [showBack] draws the shell's back row for features that don't draw
 * their own; at a tab root it is off.
 */
@Composable
fun RouteHost(
    route: AppRoute,
    container: AppContainer,
    actions: ShellActions,
    modifier: Modifier = Modifier,
    showBack: Boolean = true,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val members by container.syncManager.members.collectAsStateWithLifecycle()
    val viewer by container.identity.viewer.collectAsStateWithLifecycle()
    val weekStart by container.identity.householdWeekStart.collectAsStateWithLifecycle()
    val modules by container.syncManager.modules.collectAsStateWithLifecycle()
    val zone by container.syncManager.householdZone.collectAsStateWithLifecycle()
    val surfaceRev by container.surfaceRev.collectAsStateWithLifecycle()
    val clearance = if (actions.isKiosk) 0.dp else WF.spacing.tabBarClearance

    // These pages draw their own bar on a phone; on a tablet their header has no Back.
    val ownsBar = !actions.isKiosk
    val barBack = if (showBack && ownsBar) actions.pop else null
    val pageModifier = if (showBack && !ownsBar) Modifier else modifier

    @Composable
    fun withBack(content: @Composable () -> Unit) {
        if (!showBack) {
            content()
            return
        }
        Column(modifier.fillMaxSize()) {
            BackRow(onBack = actions.pop)
            content()
        }
    }

    @Composable
    fun withOwnBar(content: @Composable () -> Unit) {
        if (ownsBar) content() else withBack(content)
    }

    when (route) {
        AppRoute.Goals -> withOwnBar {
            GoalsScreen(
                kiosk = actions.isKiosk,
                model = container.goalsModel,
                me = viewer,
                members = members,
                onOpenGoal = { actions.push(AppRoute.Goal(it)) },
                modifier = pageModifier,
                onBack = barBack,
                zone = zone,
            )
        }

        is AppRoute.Goal -> {
            val model = rememberOnPage(route.goal.id) {
                GoalDetailModel(container.goalsApi, route.goal, container.refreshBus)
            }
            val names = remember(members) { members.associate { it.id to it.name } }
            val emoji = remember(members) { members.associate { it.id to it.displayEmoji } }
            val goalState by model.state.collectAsStateWithLifecycle()
            val entries = remember(goalState.detail) { goalState.detail?.recent.orEmpty().mapNotNull(::chartEntry) }
            var chartKey by remember(route.goal.id) { mutableStateOf(container.devicePrefs.goalView(route.goal.id)) }
            var scheduling by remember { mutableStateOf<Pair<String, List<String>>?>(null) }
            scheduling?.let { (goalId, people) ->
                EventEditSheet(
                    api = container.calendarApi,
                    zone = zone,
                    members = members,
                    event = null,
                    initialDate = LocalDate.now(zone),
                    initialParticipantIds = people,
                    initialGoalId = goalId,
                    writer = container.syncManager,
                    refreshBus = container.refreshBus,
                    onDismiss = { scheduling = null },
                    onSaved = { scheduling = null },
                )
            }
            GoalDetailScreen(
                onScheduleEvent = { goalId, people -> scheduling = goalId to people },
                kiosk = actions.isKiosk,
                model = model,
                me = viewer,
                members = members,
                onBack = actions.pop,
                modifier = modifier,
                householdWeekStart = weekStart,
                dataView = { series, firstDay ->
                    GoalDataViewSwitcher(
                        series = series,
                        title = route.goal.title,
                        goalType = route.goal.goalType,
                        personNames = names,
                        personEmoji = emoji,
                        firstDay = firstDay,
                        selectedView = GoalViewKey.fromKey(chartKey),
                        onSelectView = {
                            chartKey = it.key
                            container.devicePrefs.setGoalView(route.goal.id, it.key)
                        },
                        entries = entries,
                    )
                },
            )
        }

        AppRoute.ReviewEvents -> {
            val model = remember { ReviewEventsModel(container.goalsApi, container.refreshBus) }
            ReviewEventsScreen(
                model = model,
                members = members,
                onBack = actions.pop,
                modifier = modifier,
                zone = zone,
                kiosk = actions.isKiosk,
            )
        }

        AppRoute.Chores -> withOwnBar {
            ChoresScreen(
                kiosk = actions.isKiosk,
                model = container.choresModel,
                members = members,
                viewer = viewer,
                modifier = pageModifier,
                onBack = barBack,
            )
        }

        AppRoute.Rewards -> withOwnBar {
            RewardsScreen(
                kiosk = actions.isKiosk,
                model = container.rewardsModel,
                me = viewer,
                modifier = pageModifier,
                onBack = barBack,
            )
        }

        AppRoute.Lists -> withOwnBar {
            ListsIndexScreen(
                model = container.listsModel,
                onOpen = { actions.push(AppRoute.ListDetail(it)) },
                modifier = pageModifier,
                onBack = barBack,
            )
        }

        is AppRoute.ListDetail -> {
            val model = rememberOnPage(route.list.id to route.weekStart) {
                ListDetailModel(route.list, container.listsApi, container.refreshBus, route.weekStart, route.weekOffset)
            }
            ListDetailScreen(
                kiosk = actions.isKiosk,
                model = model,
                onBack = actions.pop,
                bottomBarHeight = if (actions.isKiosk) 0.dp else WF.spacing.tabBarHeight,
                members = members,
                onOpenRecipe = { id, title, emoji -> actions.push(AppRoute.Recipe(Placeholders.recipe(id, title, emoji))) },
                onOpenMeal = { id, name -> actions.push(AppRoute.Meal(MealsMeal.placeholder(id = id, name = name))) },
                modifier = modifier,
                onShare = { subject, text -> shareText(context, subject, text) },
                onCopy = { copyText(context, it) },
            )
        }

        AppRoute.Pantry -> {
            // An item and the scanner fill the screen and draw their own way back. The Column
            // stays put while they do, or PantryScreen would be rebuilt and close them.
            var covered by remember { mutableStateOf(false) }
            var planWeek by remember { mutableStateOf<List<String>?>(null) }
            var leftover by remember { mutableStateOf<String?>(null) }
            val revisions by container.refreshBus.state.collectAsStateWithLifecycle()
            Column(modifier.fillMaxSize()) {
                when {
                    covered -> Unit
                    ownsBar -> WaffledPageBar("Pantry", barBack)
                    showBack -> BackRow(onBack = actions.pop)
                }
                PantryModuleGate(gate = modules) {
                    PantryScreen(
                        kiosk = actions.isKiosk,
                        model = container.pantryModel(zone),
                        onFullScreen = {
                            covered = it
                            actions.coverShell(it)
                        },
                        mealsEnabled = modules.isOn(WaffledModule.Meals),
                        hooks = CookHooks(
                            onOpenRecipe = { id, title, emoji, startCooking ->
                                actions.push(AppRoute.Recipe(Placeholders.recipe(id, title, emoji), autoCook = startCooking))
                            },
                            onOpenProteinLibrary = { actions.push(AppRoute.RecipesLibrary(protein = it)) },
                            onPlanWeek = if (modules.isOn(WaffledModule.Meals)) ({ names -> planWeek = names }) else null,
                            onPlanLeftover = if (modules.isOn(WaffledModule.Meals)) ({ row -> leftover = row.item.name }) else null,
                            loadPlanned = { from ->
                                container.mealsApi.mealsWeek(from.toString(), PlannedLeftovers.DAYS)
                                    .map { PlannedNight(it.title, LocalDate.parse(it.date)) }
                            },
                            planRevision = revisions[app.waffled.core.network.RefreshDomain.Meals] ?: 0,
                            onAddToGroceryList = { name ->
                                container.listsApi.addGroceryItem(name)
                                container.refreshBus.bump(app.waffled.core.network.RefreshDomain.Lists)
                            },
                        ),
                    )
                }
            }
            planWeek?.let { names -> PantryPlanWeek(container, names, onDone = { planWeek = null }) }
            leftover?.let { title ->
                PlanLeftoverSheet(
                    title = title,
                    today = LocalDate.now(zone),
                    api = container.mealsApi,
                    onPlanned = { leftover = null },
                    onDismiss = { leftover = null },
                    refreshBus = container.refreshBus,
                )
            }
        }

        AppRoute.Planning -> PlanningShell(
            env = container.planningEnv(actions.isKiosk),
            onBack = if (showBack) actions.pop else null,
            modifier = modifier,
            refreshKey = surfaceRev,
            bottomClearance = clearance,
            footerClearance = if (actions.isKiosk) 0.dp else WF.spacing.tabBarHeight,
        )

        AppRoute.Photos -> {
            val motion by container.devicePrefs.screensaverMotion.collectAsStateWithLifecycle()
            PhotosScreen(
                kiosk = actions.isKiosk,
                model = container.photosModel,
                modifier = modifier,
                onBack = if (showBack) actions.pop else null,
                slideshow = { photos, close ->
                    Dialog(
                        onDismissRequest = close,
                        properties = DialogProperties(usePlatformDefaultWidth = false, decorFitsSystemWindows = false),
                    ) {
                        ScreensaverView(
                            content = "photos",
                            photos = photos,
                            weather = null,
                            nextEvent = null,
                            zone = zone,
                            dimmed = false,
                            interval = 8,
                            baseUrl = container.serverAddress.baseUrl(),
                            onWake = close,
                            bare = true,
                            motion = motion,
                        )
                    }
                },
            )
        }

        is AppRoute.Settings -> SettingsRoute(
            container = container,
            actions = actions,
            modifier = modifier,
            initialPanel = route.panel,
            onBack = if (showBack) actions.pop else null,
        )

        AppRoute.Approvals -> PageWithBack(onBack = actions.pop, modifier = modifier, title = "Needs your OK") {
            ApprovalsHost(container, kiosk = actions.isKiosk)
        }

        AppRoute.Rhythms -> RhythmsScreen(
            model = container.rhythmsModel,
            members = members,
            modifier = modifier,
            refreshKey = surfaceRev,
            onBack = if (showBack) actions.pop else null,
            onRefreshModules = { container.identity.load() },
            onChanged = container::bumpCountdowns,
        )

        is AppRoute.Person -> PageWithBack(
            onBack = actions.pop,
            modifier = modifier,
            title = members.firstOrNull { it.id == route.personId }?.name?.substringBefore(' '),
        ) {
            PersonHost(route.personId, container, actions)
        }

        is AppRoute.RewardShop -> PageWithBack(onBack = actions.pop, modifier = modifier) {
            RewardShopHost(route.personId, container, viewer)
        }

        is AppRoute.WaffledBites -> PageWithBack(onBack = actions.pop, modifier = modifier, title = route.personName.ifEmpty { null }) {
            val model = rememberOnPage(route.personId) { WaffledBitesModel(route.personId, container.bitesApi) }
            WaffledBitesScreen(model = model, personName = route.personName, onUnpaired = actions.pop)
        }

        is AppRoute.Recipe -> {
            val model = rememberOnPage(route.summary.id) {
                RecipeDetailModel(
                    api = container.recipesApi,
                    summary = route.summary,
                    baseUrl = container.serverAddress.baseUrl(),
                    refreshBus = container.refreshBus,
                    library = container.recipesModel,
                )
            }
            val used by model.pantryReconcile.collectAsStateWithLifecycle()
            if (used.isNotEmpty()) {
                PantryUsedSheet(
                    container = container,
                    title = route.summary.title,
                    matches = used,
                    onDismiss = model::clearPantryReconcile,
                    onApplied = model::pantryUpdated,
                )
            }
            RecipeDetailScreen(
                model = model,
                modifier = modifier,
                onBack = actions.pop,
                onCook = { s ->
                    actions.cook { start(s.recipe.id, s.recipe.title, s.steps, s.ingredients, route.cookEntryId) }
                },
                onEdit = { actions.push(AppRoute.RecipeEditor(it)) },
                onBuildMealAround = {
                    actions.push(AppRoute.MealBuilder(app.waffled.feature.recipes.MealBuilderStart.Around(it)))
                },
                onShare = { md -> shareText(context, md.filename, md.markdown) },
                autoCook = route.autoCook,
                householdWeekStart = weekStart,
                onOpenRecipe = { actions.push(AppRoute.Recipe(knownRecipe(container, it.id, it.title, it.emoji))) },
                onOpenMeal = { actions.push(AppRoute.Meal(MealsMeal.placeholder(id = it.id, name = it.title))) },
            )
        }

        is AppRoute.Meal -> {
            val model = rememberOnPage(route.meal.id) {
                MealDetailModel(container.mealsApi, route.meal, container.refreshBus)
            }
            MealDetailScreen(
                model = model,
                onBack = if (showBack) actions.pop else null,
                modifier = modifier,
                onOpenRecipe = { id ->
                    val known = container.recipesModel.state.value.recipes.firstOrNull { it.id == id }
                    actions.push(AppRoute.Recipe(known ?: Placeholders.recipe(id)))
                },
                onCookMeal = { meal -> actions.cook { startPlate(meal.id) } },
                onEdit = { meal ->
                    scope.launch {
                        runCatching { container.recipesApi.meal(meal.id) }
                            .onSuccess { actions.push(AppRoute.MealBuilder(app.waffled.feature.recipes.MealBuilderStart.Editing(it))) }
                            .onFailure {
                                if (it is CancellationException) throw it
                                Toast.makeText(context, "Couldn’t open this meal. Try again.", Toast.LENGTH_SHORT).show()
                            }
                    }
                },
                scheduleSheet = { title, onSchedule, onDismiss ->
                    RecipeScheduleSheet(
                        title = title,
                        onDismiss = onDismiss,
                        onSchedule = onSchedule,
                        eyebrow = "Schedule this meal",
                        householdWeekStart = weekStart,
                    )
                },
                onCookDish = { dish ->
                    val recipe = container.recipesApi.detail(dish.recipeId)
                    if (recipe.steps.isNotEmpty()) {
                        actions.cook { start(recipe.recipe.id, recipe.recipe.title, recipe.steps, recipe.ingredients) }
                    }
                    recipe.steps.isNotEmpty()
                },
            )
        }

        is AppRoute.RecipesLibrary -> withBack {
            LibraryHost(container, actions, route.protein, route.newOnly)
        }

        is AppRoute.CookbookBrowse ->
            CookbookBrowseHost(route.set, route.query, container, actions, modifier)

        AppRoute.ToTry -> ToTryHost(container, actions, modifier)

        is AppRoute.RecipeEditor -> RecipeEditorScreen(
            api = container.recipesApi,
            modifier = modifier,
            editing = route.editing,
            keepOnSave = route.keepOnSave,
            startImport = route.startImport,
            refreshBus = container.refreshBus,
            baseUrl = container.serverAddress.baseUrl(),
            onCancel = actions.pop,
            onSaved = { saved ->
                container.reloadRecipes()
                // An edit goes back to the page it came from; only a new recipe opens its own.
                if (route.editing != null) actions.pop() else actions.replaceTop(AppRoute.Recipe(saved))
            },
        )

        is AppRoute.MealBuilder -> {
            val existing = (route.start as? app.waffled.feature.recipes.MealBuilderStart.Editing)?.meal
            val model = remember(route) {
                MealBuilderModel(MealBuilderApi.live(container.recipesApi), existing, container.refreshBus)
            }
            var picking by remember { mutableStateOf<PlateRole?>(null) }
            MealBuilderScreen(
                model = model,
                modifier = modifier,
                start = route.start,
                members = members,
                baseUrl = container.serverAddress.baseUrl(),
                onDone = actions.pop,
                onAddDish = { picking = it },
                onCookPlate = { meal -> actions.cook { startPlate(meal) } },
                householdWeekStart = weekStart,
                onOpenRecipe = { actions.push(AppRoute.Recipe(knownRecipe(container, it.id, it.title.orEmpty(), it.emoji))) },
            )
            picking?.let { role ->
                RecipePickerSheet(
                    model = container.recipesModel,
                    title = role.addLabel,
                    onDismiss = { picking = null },
                    onPickRecipe = { ref -> scope.launch { model.addRecipe(ref.id, role) } },
                    onPickMeal = { id, _ -> scope.launch { model.addSavedMeal(id) } },
                    excludeMealId = model.state.value.meal?.id,
                )
            }
        }
    }
}

/** "Used from your pantry" after a dish is cooked, from the recipe page or from Cook Mode. */
@Composable
internal fun PantryUsedSheet(
    container: AppContainer,
    title: String,
    matches: List<RecipeMatch>,
    onDismiss: () -> Unit,
    onApplied: (Int) -> Unit = {},
) {
    val zone by container.syncManager.householdZone.collectAsStateWithLifecycle()
    CookConfirmSheet(
        recipeTitle = title,
        matches = remember(matches) {
            matches.map { PantryApi.RecipeMatch(it.id, it.name, it.amount, it.unit, it.isStaple, it.suggested) }
        },
        api = container.pantryModel(zone).api,
        onDismiss = onDismiss,
        refreshBus = container.refreshBus,
        onApplied = onApplied,
    )
}

private fun chartEntry(e: GoalsApi.GoalDetail.LogEntry): GoalChartEntry? = runCatching {
    GoalChartEntry(
        day = LocalDate.parse(e.dateKey.take(10)),
        amount = e.amount,
        note = e.note,
        people = e.participants.map { GoalChartPerson(it.colorHex, it.avatarEmoji) },
    )
}.getOrNull()

/** The shell's header for pushed screens that draw none: a back arrow and a centred title, as in Settings. */
@Composable
internal fun BackRow(onBack: () -> Unit, title: String? = null) = WaffledPageBar(title, onBack)

/** One person's reward shop — `canManage` is load-bearing: without it a parent can't redeem in a kid's shop. */
@Composable
private fun RewardShopHost(personId: String, container: AppContainer, viewer: app.waffled.core.model.Person?) {
    var editing by remember { mutableStateOf<app.waffled.feature.rewards.RewardsApi.Reward?>(null) }
    RewardShopScreen(
        personId = personId,
        model = container.rewardsModel,
        canManage = RewardsAccess.canManage(viewer),
        maySpend = RewardsAccess.maySpend(viewer, personId),
        onEdit = { editing = it },
    )
    editing?.let { reward ->
        RewardEditorSheet(
            editing = reward,
            currencies = container.rewardsModel.spendableCurrencies,
            model = container.rewardsModel,
            onDismiss = { editing = null },
        )
    }
}

/**
 * Pantry's "Plan a week around these": the meals planner's sheet for the HOUSEHOLD's
 * current week, with the spoiling names arriving in "Use up first".
 */
@Composable
private fun PantryPlanWeek(container: AppContainer, names: List<String>, onDone: () -> Unit) {
    val weekStart by container.identity.householdWeekStart.collectAsStateWithLifecycle()
    val zone by container.syncManager.householdZone.collectAsStateWithLifecycle()
    val members by container.syncManager.members.collectAsStateWithLifecycle()
    val library by container.recipesModel.state.collectAsStateWithLifecycle()
    // Held while open: a new week starting underneath would drop the draft.
    val start = remember(weekStart, zone) { (weekStart ?: HouseholdWeekStart.parse(null)).weekStart(LocalDate.now(zone)) }
    PlanWeekSheet(
        start = MealsFormat.ymd(start),
        weekDays = MealsFormat.weekDays(start),
        familySize = members.size.coerceAtLeast(1),
        libraryRecipes = remember(library.recipes) { library.recipes.map { it.toRef() } },
        householdWeekStart = weekStart,
        api = container.mealsApi,
        nightPicker = nightPicker(container),
        onApplied = { container.refreshBus.bump(app.waffled.core.network.RefreshDomain.Meals) },
        onDismiss = onDone,
        seedUseUp = names,
    )
}

const val TAB_TODAY = "today"
const val TAB_CALENDAR = "calendar"
const val TAB_FLEX = "flex"
const val TAB_FAMILY = "family"
