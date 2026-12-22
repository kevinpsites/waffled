package app.waffled.android.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.android.AppContainer
import app.waffled.android.today.TodayGoalPick
import app.waffled.core.design.rememberNow
import app.waffled.core.network.RefreshDomain
import app.waffled.feature.calendar.Agenda
import app.waffled.feature.calendar.AgendaRow
import app.waffled.feature.calendar.CountdownsCard
import app.waffled.feature.goals.GoalHeroCard
import app.waffled.feature.goals.GoalsApi
import app.waffled.feature.lists.TodayListCard
import app.waffled.feature.meals.MealDTO as MealsMeal
import app.waffled.feature.pantry.PantryTodayCard
import app.waffled.feature.recipes.RecipeSummary
import app.waffled.feature.today.TodayCards
import app.waffled.feature.today.TodayScreen
import app.waffled.feature.family.ApprovalsBanner
import app.waffled.feature.familynight.FamilyNightCard
import app.waffled.feature.rhythms.RhythmsTodayCard
import androidx.compose.runtime.rememberCoroutineScope
import kotlinx.coroutines.launch
import app.waffled.feature.goals.GoalLogHost
import app.waffled.feature.today.TodayGoalPickerSheet

/**
 * The phone home — `feature:today` with every card slot the other features own.
 *
 * The iOS `TodayView` + its `HubDestination` pushes; pushes land on the Today tab's own
 * stack so Back returns to the dashboard.
 */
@Composable
fun TodayHost(container: AppContainer, actions: ShellActions, modifier: Modifier = Modifier) {
    val sync = container.syncManager
    val eventsByDay by sync.eventsByDay.collectAsStateWithLifecycle()
    val zone by sync.householdZone.collectAsStateWithLifecycle()
    val modules by sync.modules.collectAsStateWithLifecycle()
    val members by sync.members.collectAsStateWithLifecycle()
    val viewer by container.identity.viewer.collectAsStateWithLifecycle()
    val surfaceRev by container.surfaceRev.collectAsStateWithLifecycle()
    val revisions by container.refreshBus.state.collectAsStateWithLifecycle()
    val countdownsRev by container.countdownsRev.collectAsStateWithLifecycle()
    val rowsByDay by container.calendarModel.rowsByDay.collectAsStateWithLifecycle()
    val economy by container.rewardsModel.state.collectAsStateWithLifecycle()
    val currencies = economy.value?.currencies.orEmpty()
    val scope = rememberCoroutineScope()
    val now = rememberNow()
    val openEvent = rememberEventOverlay(container, actions)

    // Chore rows show each reward in its own currency.
    LaunchedEffect(Unit) { if (economy.value == null) container.rewardsModel.load() }

    var chorePick by remember { mutableStateOf(container.devicePrefs.todayChorePersonId) }
    var goalPin by remember { mutableStateOf(container.devicePrefs.todayGoalId) }
    var logging by remember { mutableStateOf<String?>(null) }
    var pickingGoal by remember { mutableStateOf(false) }
    val memberIds = remember(members) { members.mapTo(HashSet()) { it.id } }

    // The goals hero draws a goals-feature Goal; Today's own fetch is a thinner shape, so
    // the host reads the full list for the card (re-read on pull-down and on a goals write).
    val heroGoals by produceState<List<GoalsApi.Goal>?>(null, surfaceRev, revisions[RefreshDomain.Goals]) {
        value = runCatching { container.goalsApi.goalsIn(null) }.getOrNull() ?: value
    }

    val cards: Map<String, @Composable () -> Unit> = mapOf(
        TodayCards.COUNTDOWNS to {
            CountdownsCard(
                model = container.countdownsModel,
                onOpenEvent = openEvent,
                refreshKey = surfaceRev to countdownsRev,
            )
        },
        TodayCards.FAMILY_NIGHT to {
            FamilyNightCard(container.familyNightModel, refreshKey = surfaceRev)
        },
        TodayCards.RHYTHMS to {
            RhythmsTodayCard(
                model = container.rhythmsModel,
                onOpen = { actions.push(AppRoute.Rhythms) },
                refreshKey = surfaceRev,
                onChanged = container::bumpCountdowns,
            )
        },
        TodayCards.LISTS to {
            TodayListCard(
                model = container.todayListModel,
                onOpen = { actions.push(AppRoute.ListDetail(it)) },
                refreshKey = surfaceRev to revisions[RefreshDomain.Lists],
            )
        },
        TodayCards.PANTRY to {
            PantryTodayCard(
                model = container.pantryModel(zone),
                onOpen = { actions.push(AppRoute.Pantry) },
                refreshKey = surfaceRev to revisions[RefreshDomain.Pantry],
            )
        },
        TodayCards.GOALS to {
            val goals = heroGoals.orEmpty()
            GoalHeroCard(
                goal = TodayGoalPick.featured(goals, goalPin, memberIds),
                goalsLoaded = heroGoals != null,
                householdMemberIds = memberIds,
                myPersonId = viewer?.id,
                onOpen = { actions.push(AppRoute.Goal(it)) },
                onSeeAll = { actions.push(AppRoute.Goals) },
                onLog = { logging = it.id },
                onSwitch = if (goals.size > 1) ({ pickingGoal = true }) else null,
            )
        },
    )

    logging?.let { id ->
        GoalLogHost(
            goalId = id,
            api = container.goalsApi,
            onDone = { logging = null },
            meId = viewer?.id,
            refreshBus = container.refreshBus,
        )
    }
    if (pickingGoal) {
        TodayGoalPickerSheet(
            goals = remember(heroGoals) { heroGoals.orEmpty().map(TodayGoalPick::toToday) },
            myPersonId = viewer?.id,
            selectedId = goalPin,
            onSelect = {
                goalPin = it
                container.devicePrefs.todayGoalId = it
                pickingGoal = false
            },
            onDismiss = { pickingGoal = false },
            loadLists = { container.goalsApi.goalLists().map(TodayGoalPick::toToday) },
        )
    }

    TodayScreen(
        dash = container.dashboardModel,
        layout = container.todayLayoutModel,
        eventsByDay = eventsByDay,
        zone = zone,
        modules = modules,
        members = members,
        currentPersonId = viewer?.id,
        currencySymbol = { key -> currencySymbol(currencies, key) },
        eventRow = { event, rowModifier ->
            rowsByDay[now.atZone(zone).toLocalDate()]?.firstOrNull { it.id == event.id }
                ?.let { AgendaRow(it, isPast = Agenda.isPast(it, zone, now), modifier = rowModifier) }
        },
        modifier = modifier,
        refreshBus = container.refreshBus,
        cardContent = cards,
        approvalsBanner = {
            ApprovalsBanner(
                model = container.approvals,
                me = viewer,
                onOpen = { actions.push(AppRoute.Approvals) },
                onRetry = { scope.launch { actions.reloadApprovals() } },
            )
        },
        onCapture = { actions.capture(false) },
        onDictate = { actions.capture(true) },
        onOpenPerson = { actions.push(AppRoute.Person(it)) },
        onOpenCalendar = { actions.selectTab(TAB_CALENDAR) },
        onOpenEvent = { openEvent(it.id) },
        onOpenChores = { actions.push(AppRoute.Chores) },
        onOpenGrocery = { actions.push(AppRoute.GROCERY) },
        onOpenReviewEvents = { actions.push(AppRoute.ReviewEvents) },
        onOpenRecipe = { r ->
            actions.push(AppRoute.Recipe(r.asSummary()))
        },
        onCookRecipe = { r -> actions.push(AppRoute.Recipe(r.asSummary(), autoCook = true, cookEntryId = r.entryId)) },
        onOpenMeal = { m ->
            m.mealId?.let { actions.push(AppRoute.Meal(MealsMeal.placeholder(id = it, name = m.title, servings = m.servings ?: 4))) }
        },
        onCookMeal = { m -> m.mealId?.let { id -> actions.cook { startPlate(id, m.entryId) } } },
        chorePick = chorePick,
        onChorePick = {
            chorePick = it
            container.devicePrefs.todayChorePersonId = it
        },
        onRefreshSurfaces = { container.refreshSurfaces() },
    )
}

private fun app.waffled.feature.today.TonightRecipe.asSummary() = RecipeSummary(
    id = id,
    title = title,
    emoji = emoji,
    category = category,
    cookTimeMinutes = cookTimeMinutes,
    servings = servings,
)
