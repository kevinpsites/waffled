package app.waffled.feature.meals

import app.waffled.core.model.HouseholdWeekStart
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.material3.BottomSheetDefaults
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.MutableState
import androidx.compose.runtime.Stable
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.text.style.TextAlign
import app.waffled.core.design.SegmentedRow
import app.waffled.core.food.PlanSlotPick
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Group
import androidx.compose.material.icons.filled.Person
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledFieldCard
import app.waffled.core.design.WaffledTextField
import app.waffled.core.design.WeekdayToggleChip
import app.waffled.core.model.RecipeRef
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.time.LocalDate
import app.waffled.core.design.RecipeGradient

/**
 * The AI "Plan my week ✨" flow: a short config, one draft call, then a review of per-night
 * cards the user curates (lock, swap, pick, move or drag, reshuffle). Nothing is saved until
 * Add. A wide tablet shows the config and the result side by side.
 */
@Composable
fun PlanWeekSheet(
    start: String,
    weekDays: List<LocalDate>,
    familySize: Int,
    libraryRecipes: List<RecipeRef>,
    householdWeekStart: HouseholdWeekStart?,
    api: MealsApi,
    /** Opened from a card's Pick; the sheet closes it after a choice. */
    nightPicker: NightPicker,
    onApplied: () -> Unit,
    onDismiss: () -> Unit,
    /** Shows a drafted recipe over the sheet when its card is tapped. */
    recipePreview: RecipePreview? = null,
    kiosk: Boolean = false,
    /** Arrives in "Use up first": Cook from your pantry's spoiling items. */
    seedUseUp: List<String> = emptyList(),
    // A host may reuse this planner for part of a week (Weekly Planning's Meals step); every
    // one of these defaults to the standalone behaviour.
    /** Which meals may be planned. One entry hides the picker. */
    mealTypes: List<String> = PlanWeekModel.DEFAULT_MEAL_TYPES,
    /** Nights to arrive selected, `yyyy-MM-dd` in the household zone; null keeps Mon-Fri. */
    initialDays: List<String>? = null,
    /** The host's narrowing, said out loud above the config. */
    note: String? = null,
    /**
     * Where an approved week goes INSTEAD of the per-slot writes. When set, [onApplied] is
     * not called: the host owns the write and its own refresh. False keeps the sheet open.
     */
    onApply: (suspend (List<PlanCardDTO>) -> Boolean)? = null,
) {
    // The model outlives recompositions, so it forwards to the host's LATEST hook rather than
    // capturing the first lambda it saw.
    val currentOnApply by rememberUpdatedState(onApply)
    val model = remember(start) {
        PlanWeekModel(
            api = api, libraryRecipes = libraryRecipes, householdWeekStart = householdWeekStart,
            familySize = familySize, start = start, weekDays = weekDays,
            seedUseUp = seedUseUp, mealTypes = mealTypes, initialDays = initialDays,
            onApply = onApply?.let { { cards -> currentOnApply?.invoke(cards) ?: false } },
        )
    }
    val scope = rememberCoroutineScope()

    PlanSheetFrame(
        title = "Plan my week",
        model = model,
        copy = PlanSheetCopy(
            idleTitle = "Draft your week",
            idle = "Set the meal, days, and any notes on the left, then tap Plan my week.",
            loadingTitle = "Drafting your week…",
            loading = "Asking the kitchen AI — this can take a moment on a local model.",
            emptyTitle = "Every night this week is already planned.",
            empty = "Nothing to suggest — you’re all set.",
            failedTitle = "Couldn’t plan the week",
        ),
        kiosk = kiosk,
        onDismiss = onDismiss,
        config = { WeekConfig(model, note) { scope.launch { model.suggest() } } },
        review = {
            WeekReview(model, nightPicker, recipePreview, kiosk) {
                scope.launch {
                    // Told even after a partial apply, or when the sheet is swiped away meanwhile.
                    val saved = withContext(NonCancellable) {
                        model.apply().also { if (onApply == null) onApplied() }
                    }
                    if (saved) onDismiss()
                }
            }
        },
    )
}

/** What one plan sheet says outside its config and review. */
internal data class PlanSheetCopy(
    val idleTitle: String,
    val idle: String,
    val loadingTitle: String,
    val loading: String,
    val emptyTitle: String,
    val empty: String,
    val failedTitle: String,
)

private val ConfigPane = 300.dp

/** Narrower than this and the panes get in each other's way, so the phases take turns. */
private val TwoPaneMin = 760.dp

/** The sheet both planners share: config then result, side by side when there is room. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun PlanSheetFrame(
    title: String,
    model: PlanSheetModel,
    copy: PlanSheetCopy,
    kiosk: Boolean,
    onDismiss: () -> Unit,
    config: @Composable () -> Unit,
    review: @Composable () -> Unit,
) {
    val phase by model.phase.collectAsStateWithLifecycle()
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        sheetMaxWidth = if (kiosk) 1100.dp else BottomSheetDefaults.SheetMaxWidth,
        containerColor = WF.colors.canvas,
        dragHandle = null,
    ) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val twoPane = kiosk && maxWidth >= TwoPaneMin
            Column(Modifier.fillMaxSize()) {
                SheetHeader(title, onDismiss)
                if (twoPane) {
                    Row(Modifier.weight(1f)) {
                        Box(Modifier.width(ConfigPane).fillMaxHeight()) { config() }
                        VerticalDivider(color = WF.colors.hair)
                        Box(Modifier.weight(1f).fillMaxHeight()) {
                            PlanResult(phase, model, copy, review) { PlanMessageView("✨", copy.idleTitle, copy.idle) }
                        }
                    }
                } else {
                    Box(Modifier.weight(1f)) { PlanResult(phase, model, copy, review, config) }
                }
            }
        }
    }
}

@Composable
private fun PlanResult(
    phase: PlanPhase,
    model: PlanSheetModel,
    copy: PlanSheetCopy,
    review: @Composable () -> Unit,
    idle: @Composable () -> Unit,
) {
    when (phase) {
        PlanPhase.Config -> idle()
        PlanPhase.Loading -> PlanLoadingView(copy.loadingTitle, copy.loading)
        PlanPhase.Review -> review()
        PlanPhase.Empty -> PlanMessageView("🎉", copy.emptyTitle, copy.empty)
        PlanPhase.Failed -> {
            val message by model.errorMessage.collectAsStateWithLifecycle()
            PlanMessageView(
                "😕", copy.failedTitle, message ?: "The AI provider didn’t respond. Try again.",
                onRetry = model::backToConfig,
            )
        }
    }
}

/** The Cancel · title bar every plan sheet shares. */
@Composable
internal fun SheetHeader(title: String, onDismiss: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(top = 12.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "Cancel",
            style = WF.type.label,
            color = WF.colors.primary,
            modifier = Modifier
                .clip(RoundedCornerShape(WF.radius.pill))
                .clickable(onClick = onDismiss)
                .padding(horizontal = 8.dp, vertical = 6.dp),
        )
        Spacer(Modifier.weight(1f))
        Text(title, style = WF.type.cardTitle, color = WF.colors.ink)
        Spacer(Modifier.weight(1f))
        // Balances the Cancel label so the title stays centred.
        Spacer(Modifier.size(56.dp))
    }
}

@Composable
private fun WeekConfig(model: PlanWeekModel, note: String?, onSuggest: () -> Unit) {
    val mealType by model.mealType.collectAsStateWithLifecycle()
    val selectedDays by model.selectedDays.collectAsStateWithLifecycle()
    val cookingFor by model.cookingFor.collectAsStateWithLifecycle()
    val useUp by model.useUp.collectAsStateWithLifecycle()
    val useUpInput by model.useUpInput.collectAsStateWithLifecycle()
    val wantToTry by model.wantToTry.collectAsStateWithLifecycle()
    val wantToTryInput by model.wantToTryInput.collectAsStateWithLifecycle()
    val trySomethingNew by model.trySomethingNew.collectAsStateWithLifecycle()
    val keepInMind by model.keepInMind.collectAsStateWithLifecycle()
    val busy = rememberPlanBusy(model)

    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            if (note != null) {
                Text(
                    note,
                    style = WF.type.label,
                    color = WF.colors.ai,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(WF.colors.aiT, RoundedCornerShape(WF.radius.sm))
                        .padding(horizontal = 12.dp, vertical = 9.dp),
                )
            }

            Text(
                "Tell Waffled the guardrails — it drafts the meals and the grocery list in one go.",
                style = WF.type.body,
                color = WF.colors.ink3,
            )

            // Only when there is a choice: one option is a claim, not a control.
            if (model.mealTypes.size > 1) {
                WaffledFieldCard(title = "Plan which meal?") {
                    SegmentedRow(
                        options = model.mealTypes.map(MealsFormat::slotLabel),
                        selectedIndex = model.mealTypes.indexOf(mealType),
                        onSelect = { model.mealType.value = model.mealTypes[it] },
                    )
                }
            }

            WaffledFieldCard(title = "Which days?") {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    model.days.forEach { day ->
                        val key = MealsFormat.ymd(day)
                        WeekdayToggleChip(
                            label = MealsFormat.weekdayShort(day).lowercase().replaceFirstChar { it.uppercase() },
                            isOn = key in selectedDays,
                            onClick = { model.toggleDay(key) },
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }

            PlanConfigCard {
                CookingForRow(cookingFor, model.familySize) { model.cookingFor.value = it }
            }

            UseUpCard(
                items = useUp,
                input = useUpInput,
                onInputChange = { model.useUpInput.value = it },
                onAdd = model::addUseUp,
                onRemove = model::removeUseUp,
            )

            PlanConfigCard {
                PlanConfigRow(
                    label = "Try something new",
                    subtitle = "Work at least one brand-new dish into the week.",
                ) {
                    WaffledSwitch(trySomethingNew) { model.trySomethingNew.value = it }
                }
            }

            UseUpCard(
                items = wantToTry,
                input = wantToTryInput,
                onInputChange = { model.wantToTryInput.value = it },
                onAdd = model::addWantToTry,
                onRemove = model::removeWantToTry,
                title = "Dishes to try",
                placeholder = "+ Dish to try",
            )

            WaffledFieldCard(title = "Keep in mind") {
                WaffledTextField(
                    value = keepInMind,
                    onValueChange = { model.keepInMind.value = it },
                    placeholder = "e.g. Lottie skips spicy · Tue & Thu are busy — keep under 30 min",
                    fill = WF.colors.panel,
                    singleLine = false,
                )
            }
            Spacer(Modifier.size(WF.spacing.xxl))
        }
        PlanApplyBar(
            isBusy = false,
            isDisabled = selectedDays.isEmpty() || busy,
            label = "✨ Plan my week",
            onClick = onSuggest,
        )
    }
}

/** True while a draft or an apply runs. Beside the review, the config's button is still in reach. */
@Composable
internal fun rememberPlanBusy(model: PlanSheetModel): Boolean {
    val phase by model.phase.collectAsStateWithLifecycle()
    val redrafting by model.redrafting.collectAsStateWithLifecycle()
    val applying by model.applying.collectAsStateWithLifecycle()
    return phase == PlanPhase.Loading || redrafting || applying
}

@Composable
private fun WeekReview(
    model: PlanWeekModel,
    nightPicker: NightPicker,
    recipePreview: RecipePreview?,
    kiosk: Boolean,
    onApply: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val suggestions by model.suggestions.collectAsStateWithLifecycle()
    val locked by model.locked.collectAsStateWithLifecycle()
    val drafting by model.draftingDates.collectAsStateWithLifecycle()
    val redrafting by model.redrafting.collectAsStateWithLifecycle()
    val applying by model.applying.collectAsStateWithLifecycle()
    val via by model.via.collectAsStateWithLifecycle()
    val sheets = rememberReviewSheets()
    val drag = remember { PlanDragState() }
    val cards = remember(suggestions) { suggestions.map { PlanReviewNight.week(it) } }

    PlanReviewFrame(
        model = model,
        title = "Here’s your week",
        subtitle = via?.let { "Drafted via ${MealPlanText.viaLabel(it)}" },
        hint = "Lock the nights you love, swap or pick the rest.",
        applyLabel = if (applying) "Adding…" else "Add ${suggestions.size} & build list",
        kiosk = kiosk,
        drag = drag,
        onReshuffle = { scope.launch { model.reshuffle() } },
        onApply = onApply,
    ) {
        items(cards, key = { it.card.date }) { night ->
            val card = night.card
            val isLocked = card.date in locked
            MealPlanReviewCard(
                card = card,
                dayLabel = night.day,
                isLocked = isLocked,
                isBusy = card.date in drafting,
                metaTags = night.tags,
                belowTitleNote = card.note,
                actionsDisabled = redrafting || applying || isLocked,
                onSwap = { scope.launch { model.swap(card) } },
                onPick = { sheets.pick = card.date },
                onMove = { sheets.move = card.date },
                onToggleLock = { model.toggleLock(card.date) },
                modifier = Modifier.reviewCard(drag, card.date),
                onOpen = when {
                    // A night with no recipe reopens the picker on its own line.
                    card.recipeId == null && card.kind != null -> ({ sheets.pick = card.date })
                    card.recipeId != null && recipePreview != null -> ({ sheets.preview = card.recipeId })
                    else -> null
                },
                drag = drag.takeUnless { isLocked || redrafting || applying },
                isDragTarget = drag.hovered == card.date && !isLocked,
            )
        }
    }

    PlanReviewSheets(model, sheets, suggestions, locked, nightPicker)
    sheets.preview?.let { id -> recipePreview?.invoke(id) { sheets.preview = null } }
}

internal fun Modifier.reviewCard(drag: PlanDragState, date: String): Modifier =
    widthIn(max = 460.dp).planDropCell(drag, date)

/** Which sheet is open over a review, by date or recipe id. */
@Stable
internal class PlanReviewSheetState(
    pick: MutableState<String?>,
    move: MutableState<String?>,
    preview: MutableState<String?>,
) {
    var pick by pick
    var move by move
    var preview by preview
}

@Composable
internal fun rememberReviewSheets(): PlanReviewSheetState {
    val pick = rememberSaveable { mutableStateOf<String?>(null) }
    val move = rememberSaveable { mutableStateOf<String?>(null) }
    val preview = rememberSaveable { mutableStateOf<String?>(null) }
    return remember { PlanReviewSheetState(pick, move, preview) }
}

/** The night picker and the Move list, over either review. */
@Composable
internal fun PlanReviewSheets(
    model: PlanSheetModel,
    sheets: PlanReviewSheetState,
    suggestions: List<PlanCardDTO>,
    locked: Set<String>,
    nightPicker: NightPicker,
) {
    val scope = rememberCoroutineScope()
    sheets.pick?.let { date ->
        suggestions.firstOrNull { it.date == date }?.let { card ->
            nightPicker(
                PlanSlotPick.title(card.mealType, date, change = true),
                card.mealType,
                card.slotCurrent,
                { choice ->
                    sheets.pick = null
                    scope.launch { model.choose(date, choice) }
                },
                null,
                { sheets.pick = null },
            )
        }
    }
    sheets.move?.let { date ->
        suggestions.firstOrNull { it.date == date }?.let { card ->
            MovePlanCardSheet(
                card = card,
                others = suggestions.filterNot { it.date == date || it.date in locked },
                onPick = { target ->
                    model.moveCard(date, target.date)
                    sheets.move = null
                },
                onDismiss = { sheets.move = null },
            )
        }
    }
}

/**
 * A review's header, notice, cards, hint and apply bar. The cards sit in a grid that is one
 * column on a phone and as many as fit on a tablet.
 */
@Composable
internal fun PlanReviewFrame(
    model: PlanSheetModel,
    title: String,
    subtitle: String?,
    hint: String,
    applyLabel: String,
    kiosk: Boolean,
    drag: PlanDragState,
    onReshuffle: () -> Unit,
    onApply: () -> Unit,
    cards: LazyGridScope.() -> Unit,
) {
    val suggestions by model.suggestions.collectAsStateWithLifecycle()
    val locked by model.locked.collectAsStateWithLifecycle()
    val drafting by model.draftingDates.collectAsStateWithLifecycle()
    val redrafting by model.redrafting.collectAsStateWithLifecycle()
    val applying by model.applying.collectAsStateWithLifecycle()
    val notice by model.notice.collectAsStateWithLifecycle()
    val applyError by model.applyError.collectAsStateWithLifecycle()
    val grid = rememberLazyGridState()

    Column(Modifier.fillMaxSize()) {
        LazyVerticalGrid(
            columns = if (kiosk) GridCells.Adaptive(300.dp) else GridCells.Fixed(1),
            state = grid,
            modifier = Modifier.weight(1f).planDropArea(drag, grid) { source, date -> model.moveCard(source.date, date) },
            contentPadding = PaddingValues(16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            verticalArrangement = Arrangement.spacedBy(if (kiosk) 12.dp else 10.dp),
        ) {
            item(key = "review-header", span = { GridItemSpan(maxLineSpan) }) {
                Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                    Column(Modifier.weight(1f)) {
                        Text(title, style = WF.type.sectionTitle, color = WF.colors.ink)
                        if (!subtitle.isNullOrEmpty()) Text(subtitle, style = WF.type.micro, color = WF.colors.ink3)
                    }
                    PlanReshuffleButton(
                        isBusy = redrafting && drafting.size > 1,
                        isDisabled = redrafting || applying || suggestions.all { it.date in locked },
                        onClick = onReshuffle,
                    )
                }
            }
            notice?.let { text ->
                item(key = "notice", span = { GridItemSpan(maxLineSpan) }) { PlanNotice(text) }
            }
            cards()
            item(key = "review-hint", span = { GridItemSpan(maxLineSpan) }) {
                Text(
                    hint,
                    style = WF.type.caption,
                    color = WF.colors.ink3,
                    textAlign = TextAlign.Center,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
        applyError?.let { PlanNotice(it, Modifier.padding(start = 16.dp, end = 16.dp, bottom = 8.dp)) }
        PlanApplyBar(
            isBusy = applying,
            isDisabled = !model.canApply || applying || redrafting,
            label = applyLabel,
            onClick = onApply,
        )
    }
}

/**
 * Move a review card onto another night: the drag's counterpart for TalkBack.
 *
 * Locked nights are filtered out by the caller rather than shown and refused, so the list
 * only offers moves that will actually happen.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun MovePlanCardSheet(
    card: PlanCardDTO,
    others: List<PlanCardDTO>,
    onPick: (PlanCardDTO) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = WF.colors.canvas,
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
            Text("Swap with…", style = WF.type.sectionTitle, color = WF.colors.ink)
            Spacer(Modifier.size(8.dp))
            PlanCardChip(card.emoji, card.title)
            Spacer(Modifier.size(14.dp))
            LazyColumn(
                Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(bottom = 20.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(others, key = { it.date }) { other ->
                    MoveTargetCard(other.emoji ?: "🍽️", RecipeGradient.brush(other.mealType), { onPick(other) }) {
                        Column(Modifier.weight(1f)) {
                            Text(MealsFormat.reviewDayLabel(other.date), style = WF.type.micro, color = WF.colors.ink3)
                            Text(other.title, style = WF.type.label, color = WF.colors.ink)
                        }
                    }
                }
            }
        }
    }
}

/** M3's `Switch`, with the colours the app's own theme would have supplied. */
@Composable
internal fun WaffledSwitch(checked: Boolean, onChange: (Boolean) -> Unit) {
    app.waffled.core.design.WaffledSwitch(
        checked = checked,
        onCheckedChange = onChange,
        tint = WF.colors.ai,
    )
}

/** "Cooking for" — the whole family, or an explicit head count. */
@Composable
internal fun CookingForRow(cookingFor: Int, familySize: Int, onSelect: (Int) -> Unit) {
    var open by remember { mutableStateOf(false) }
    PlanConfigRow(label = "Cooking for") {
        Box {
            app.waffled.core.design.WaffledMenuPill(
                text = if (cookingFor == 0) "$familySize · whole family" else "$cookingFor",
                modifier = Modifier
                    .clip(RoundedCornerShape(WF.radius.pill))
                    .clickable { open = true },
            )
            MealRowMenu(
                expanded = open,
                onDismiss = { open = false },
                items = buildList {
                    add(
                        MenuAction(
                            "$familySize · whole family",
                            Icons.Filled.Group,
                            onClick = { onSelect(0) },
                        ),
                    )
                    (1..8).forEach { n ->
                        add(
                            MenuAction(
                                "$n",
                                Icons.Filled.Person,
                                onClick = { onSelect(n) },
                            ),
                        )
                    }
                },
            )
        }
    }
}
