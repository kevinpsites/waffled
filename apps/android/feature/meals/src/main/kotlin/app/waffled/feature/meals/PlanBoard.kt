package app.waffled.feature.meals

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.outlined.ShoppingCart
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledFilterPill
import app.waffled.core.design.WaffledIconButton
import app.waffled.core.food.PlanSlotPick
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.model.RecipeRef
import app.waffled.core.network.RefreshDomain
import app.waffled.core.network.RefreshBus
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.repeatOnLifecycle
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject

// The seams to other features, and the sheets the week and month share.

/**
 * The Cookbook opened to fill one night. The planner closes it after a choice or a clear.
 * [onClear] is null when the slot is empty; [current] is the night being changed.
 */
typealias NightPicker = @Composable (
    title: String,
    mealType: String,
    current: PlanSlotPick.Current?,
    onChoose: (PlanSlotPick.Choice) -> Unit,
    onClear: (() -> Unit)?,
    onDismiss: () -> Unit,
) -> Unit

/** A recipes-only picker (Swap once). The planner closes it after a pick. */
typealias RecipeOnlyPicker = @Composable (title: String, onPick: (recipeId: String) -> Unit, onDismiss: () -> Unit) -> Unit

/** The rate-and-note sheet for a night on [date]. It closes itself once [onSave] answers true. */
typealias NightRateSheet = @Composable (
    title: String,
    date: String,
    onSave: suspend (JsonObject) -> Boolean,
    onDismiss: () -> Unit,
) -> Unit

/** A recipe shown over the plan sheet, to look at a drafted dish. */
typealias RecipePreview = @Composable (recipeId: String, onDismiss: () -> Unit) -> Unit

/** Everything the planners get from the host. */
@Stable
internal class PlanHost(
    val householdWeekStart: HouseholdWeekStart?,
    val familySize: Int,
    val libraryRecipes: List<RecipeRef>,
    val nightPicker: NightPicker,
    val recipeOnlyPicker: RecipeOnlyPicker,
    val rateSheet: NightRateSheet,
    val recipePreview: RecipePreview?,
    val onOpenRecipe: (String) -> Unit,
    val onOpenMeal: (MealDTO) -> Unit,
    val onCook: (WeekEntryDTO) -> Unit,
    val onOpenGrocery: (weekStart: String, weekOffset: Int) -> Unit,
    val listsOn: Boolean,
    val refreshBus: RefreshBus?,
)

/** Which sheet is open, by date and id so a rotation or process death reopens it. */
@Stable
internal class PlanBoardState(
    private val pickingKey: MutableState<String?>,
    private val swappingKey: MutableState<String?>,
    private val cookingKey: MutableState<String?>,
    private val movingKey: MutableState<String?>,
    planningKey: MutableState<Boolean>,
) {
    data class Picking(val date: String, val mealType: String, val change: Boolean)
    data class Swapping(val entryId: String, val pickId: String)
    data class Slot(val date: String, val mealType: String)

    var planning by planningKey

    val picking: Picking? get() = pickingKey.value?.split('|')?.let { Picking(it[0], it[1], it[2] == "change") }
    val swapping: Swapping? get() = swappingKey.value?.let { Swapping(it.substringBefore('|'), it.substringAfter('|')) }
    val cooking: Slot? get() = cookingKey.value?.let(::slot)
    val moving: Slot? get() = movingKey.value?.let(::slot)

    fun pick(date: String, mealType: String, change: Boolean = false) {
        pickingKey.value = "$date|$mealType|${if (change) "change" else "add"}"
    }

    fun swap(night: PlanNight, pick: PlanPick) { swappingKey.value = "${night.entry.id}|${pick.id}" }
    fun cook(night: PlanNight) { cookingKey.value = "${night.entry.date}|${night.entry.mealType}" }
    fun move(night: PlanNight) { movingKey.value = "${night.entry.date}|${night.entry.mealType}" }

    fun closePicker() { pickingKey.value = null }
    fun closeSwap() { swappingKey.value = null }
    fun closeCook() { cookingKey.value = null }
    fun closeMove() { movingKey.value = null }

    private fun slot(key: String) = Slot(key.substringBefore('|'), key.substringAfter('|'))
}

@Composable
internal fun rememberPlanBoardState(): PlanBoardState {
    val picking = rememberSaveable { mutableStateOf<String?>(null) }
    val swapping = rememberSaveable { mutableStateOf<String?>(null) }
    val cooking = rememberSaveable { mutableStateOf<String?>(null) }
    val moving = rememberSaveable { mutableStateOf<String?>(null) }
    val planning = rememberSaveable { mutableStateOf(false) }
    return remember { PlanBoardState(picking, swapping, cooking, moving, planning) }
}

/** One set of card callbacks for the life of the screen, so a load doesn't recompose every card. */
@Composable
internal fun rememberNightActions(model: PlanBoardModel, state: PlanBoardState, host: PlanHost, scope: CoroutineScope): PlanNightActions {
    val current by rememberUpdatedState(host)
    return remember(model, state, scope) {
        PlanNightActions(
            open = { night ->
                val e = night.entry
                when {
                    e.mealId != null -> current.onOpenMeal(e.platePlaceholder ?: MealDTO.placeholder(e.mealId!!, e.displayTitle))
                    e.recipeId != null -> current.onOpenRecipe(e.recipeId!!)
                    // Nothing to open: change it instead of leaving the tap dead.
                    else -> state.pick(e.date, e.mealType, change = true)
                }
            },
            start = { current.onCook(it.entry) },
            markCooked = state::cook,
            reroll = { night, pick -> scope.launch { model.reroll(night.entry, pick) } },
            toggleLock = { night, pick -> scope.launch { model.toggleLock(night.entry, pick) } },
            swap = state::swap,
            change = { state.pick(it.entry.date, it.entry.mealType, change = true) },
            move = state::move,
            remove = { scope.launch { model.clear(it.entry.date, it.entry.mealType) } },
        )
    }
}

/** How often an open planner checks the household's clock; a wall tablet runs past midnight. */
private const val CLOCK_CHECK_MS = 30_000L

/**
 * Loads on arrival, whenever something else changes the plan, and when the day or the
 * household's week start moves the window on screen.
 */
@Composable
internal fun PlanAutoReload(model: PlanBoardModel, host: PlanHost, reload: suspend () -> Unit) {
    val lifecycle = LocalLifecycleOwner.current.lifecycle
    val refreshBus = host.refreshBus
    LaunchedEffect(model) { reload() }
    // Keyed on the week start too, so one that syncs late reloads at once.
    LaunchedEffect(model, lifecycle, host.householdWeekStart) {
        lifecycle.repeatOnLifecycle(Lifecycle.State.STARTED) {
            while (true) {
                model.reloadIfStale(reload)
                delay(CLOCK_CHECK_MS)
            }
        }
    }
    if (refreshBus != null) {
        LaunchedEffect(model, refreshBus) {
            refreshBus.state.map { it[RefreshDomain.Meals] ?: 0 }.distinctUntilChanged().drop(1).collect { reload() }
        }
    }
}

/** The night picker, Swap once, Mark cooked and Move sheets. */
@Composable
internal fun PlanBoardSheets(
    model: PlanBoardModel,
    state: PlanBoardState,
    host: PlanHost,
    scope: CoroutineScope,
    dayLabel: (String) -> String,
    moveTargets: (PlanBoardState.Slot) -> List<MoveTargets.Target>,
) {
    state.picking?.let { target ->
        val replaced = if (target.change) model.entryAt(target.date, target.mealType) else null
        host.nightPicker(
            PlanSlotPick.title(target.mealType, target.date, target.change),
            target.mealType,
            replaced?.let { PlanSlotPick.Current(it) },
            { choice ->
                state.closePicker()
                scope.launch { model.plan(target.date, target.mealType, choice) }
            },
            replaced?.let {
                {
                    state.closePicker()
                    scope.launch { model.clear(target.date, target.mealType) }
                }
            },
            state::closePicker,
        )
    }

    state.swapping?.let { target ->
        host.recipeOnlyPicker(
            "Swap once · this night only",
            { recipeId ->
                state.closeSwap()
                scope.launch { model.swapOnce(target.entryId, target.pickId, recipeId) }
            },
            state::closeSwap,
        )
    }

    state.cooking?.let { slot ->
        model.entryAt(slot.date, slot.mealType)?.let { entry ->
            host.rateSheet(entry.displayTitle, entry.date, { body -> model.markCooked(entry.id, body) }, state::closeCook)
        }
    }

    state.moving?.let { slot ->
        model.entryAt(slot.date, slot.mealType)?.let { entry ->
            val night = remember(entry) { PlanNight.of(entry, today = "") }
            MoveMealSheet(
                movingTitle = night.title,
                movingEmoji = night.chipEmoji,
                targets = remember(entry) { moveTargets(slot) },
                dayLabel = dayLabel,
                onPick = {
                    state.closeMove()
                    scope.launch { model.move(slot.date, slot.mealType, it.date, it.mealType) }
                },
                onDismiss = state::closeMove,
            )
        }
    }
}

// ---- header pieces ---------------------------------------------------------------

@Composable
internal fun PlanStepButton(forward: Boolean, period: String, onClick: () -> Unit) {
    WaffledIconButton(
        if (forward) Icons.Filled.ChevronRight else Icons.Filled.ChevronLeft,
        if (forward) "Next $period" else "Previous $period",
        size = 44.dp,
        onClick = onClick,
    )
}

/** The phone's date line: chevrons at the edges, the range and summary centred. */
@Composable
internal fun PlanPhoneHeader(
    title: String,
    subtitle: String,
    offNow: Boolean,
    period: String,
    onStep: (Int) -> Unit,
    onBack: () -> Unit,
) {
    Row(Modifier.fillMaxWidth().padding(top = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        PlanStepButton(forward = false, period) { onStep(-1) }
        PlanRangeTitle(
            title, subtitle, offNow, "this $period", onBack,
            Modifier.weight(1f).padding(horizontal = 6.dp), size = 22.sp, centred = true,
        )
        PlanStepButton(forward = true, period) { onStep(1) }
    }
}

@Composable
internal fun PlanGroceryPill(link: PlanGroceryLink?, text: (PlanGroceryLink) -> String, description: String?, host: PlanHost) {
    if (link == null || !host.listsOn) return
    WaffledFilterPill(
        text(link),
        Modifier.semantics { contentDescription = description ?: PlanText.groceryButton(link.toBuy) },
        icon = Icons.Outlined.ShoppingCart,
        chevron = false,
    ) { host.onOpenGrocery(link.weekStart, link.weekOffset) }
}

/** Pull to refresh whose spinner is for the pull alone, not for every reload behind it. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlanRefreshBox(onRefresh: suspend () -> Unit, modifier: Modifier = Modifier, content: @Composable () -> Unit) {
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            scope.launch {
                refreshing = true
                try { onRefresh() } finally { refreshing = false }
            }
        },
        modifier = modifier,
    ) { content() }
}

/** How much of a phone list the floating tab bar covers, so a drag scrolls before reaching it. */
@Composable
internal fun phoneBarInset(): Dp =
    WF.spacing.tabBarHeight + WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
