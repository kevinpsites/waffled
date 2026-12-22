package app.waffled.feature.meals

import app.waffled.core.food.WeekEntryDTO
import app.waffled.core.model.HouseholdWeekStart
import androidx.compose.foundation.clickable
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.DisclosureChevron
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledFieldCard
import app.waffled.core.design.WaffledMenuPill
import app.waffled.core.design.WaffledTextField
import app.waffled.core.design.WeekdayToggleChip
import app.waffled.core.model.RecipeRef
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * The AI "Plan my month ✨" flow: guardrails (weeknights, rotation and gap, quick weeknights,
 * leftovers, theme nights), one draft of the whole month, then a review grouped into
 * collapsible weeks. Nothing is saved until Save.
 */
@Composable
fun PlanMonthSheet(
    monthStart: String,
    monthLabel: String,
    familySize: Int,
    libraryRecipes: List<RecipeRef>,
    householdWeekStart: HouseholdWeekStart?,
    api: MealsApi,
    nightPicker: NightPicker,
    onApplied: () -> Unit,
    onDismiss: () -> Unit,
    kiosk: Boolean = false,
    /** The plan behind the sheet, for what the draft leaves out of nights already planned. */
    planned: List<WeekEntryDTO> = emptyList(),
) {
    val currentPlanned by rememberUpdatedState(planned)
    val model = remember(monthStart) {
        PlanMonthModel(
            api = api, libraryRecipes = libraryRecipes, householdWeekStart = householdWeekStart,
            familySize = familySize, monthStart = monthStart,
            planned = { currentPlanned },
        )
    }
    val scope = rememberCoroutineScope()

    PlanSheetFrame(
        title = "Plan $monthLabel",
        model = model,
        copy = PlanSheetCopy(
            idleTitle = "Draft your month",
            idle = "Set your guardrails on the left, then tap Plan my month.",
            loadingTitle = "Drafting your month…",
            loading = "Asking the kitchen AI — a month can take a moment on a local model.",
            emptyTitle = "Every night this month is already planned.",
            empty = "Nothing to draft — you’re set.",
            failedTitle = "Couldn’t plan the month",
        ),
        kiosk = kiosk,
        onDismiss = onDismiss,
        config = { MonthConfig(model, monthLabel) { scope.launch { model.suggest() } } },
        review = {
            MonthReview(model, nightPicker, kiosk) {
                scope.launch {
                    // See PlanWeekSheet: the planner behind refreshes even after a partial apply.
                    val saved = withContext(NonCancellable) { model.apply().also { onApplied() } }
                    if (saved) onDismiss()
                }
            }
        },
    )
}

/** The theme-night options, mirroring the web's list. */
private val THEME_OPTIONS = listOf(
    "meatless" to "Meatless",
    "tacos" to "Taco night",
    "pizza" to "Pizza night",
    "pasta" to "Pasta night",
    "seafood" to "Seafood",
    "soup" to "Soup & salad",
    "breakfast" to "Breakfast for dinner",
    "grill" to "Grill night",
    "takeout" to "Takeout",
    "leftovers" to "Leftovers",
)

/** Sunday = 0, the server's weekday convention. */
private val DAY_NAMES = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")

@Composable
private fun MonthConfig(model: PlanMonthModel, monthLabel: String, onSuggest: () -> Unit) {
    val weekdays by model.weekdays.collectAsStateWithLifecycle()
    val cookingFor by model.cookingFor.collectAsStateWithLifecycle()
    val allowRepeats by model.allowRepeats.collectAsStateWithLifecycle()
    val repeatGapDays by model.repeatGapDays.collectAsStateWithLifecycle()
    val quickWeeknights by model.quickWeeknights.collectAsStateWithLifecycle()
    val weeknightMax by model.weeknightMax.collectAsStateWithLifecycle()
    val leftovers by model.leftovers.collectAsStateWithLifecycle()
    val themes by model.themes.collectAsStateWithLifecycle()
    val useUp by model.useUp.collectAsStateWithLifecycle()
    val useUpInput by model.useUpInput.collectAsStateWithLifecycle()
    val keepInMind by model.keepInMind.collectAsStateWithLifecycle()

    Column(Modifier.fillMaxSize()) {
        Column(
            Modifier
                .weight(1f)
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            Text(
                "Waffled drafts a dinner rotation for the month from your recipe library, " +
                    "then you tweak it.",
                style = WF.type.body,
                color = WF.colors.ink3,
            )

            WaffledFieldCard(title = "Which days?") {
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    DAY_NAMES.forEachIndexed { dow, name ->
                        WeekdayToggleChip(
                            label = name,
                            isOn = dow in weekdays,
                            onClick = { model.toggleWeekday(dow) },
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }

            PlanConfigCard {
                CookingForRow(cookingFor, model.familySize) { model.cookingFor.value = it }
            }

            PlanConfigCard {
                PlanConfigRow(label = "Allow repeat meals (a rotation)") {
                    WaffledSwitch(allowRepeats) { model.allowRepeats.value = it }
                }
                if (allowRepeats) {
                    Spacer(Modifier.size(12.dp))
                    PlanConfigRow(label = "No closer than") {
                        OptionPill(
                            label = "$repeatGapDays days",
                            options = listOf(3, 5, 7, 10, 14).map { it to "$it days" },
                            onSelect = { model.repeatGapDays.value = it },
                        )
                    }
                }
            }

            PlanConfigCard {
                PlanConfigRow(label = "Quick weeknights") {
                    WaffledSwitch(quickWeeknights) { model.quickWeeknights.value = it }
                }
                if (quickWeeknights) {
                    Spacer(Modifier.size(12.dp))
                    PlanConfigRow(label = "Under") {
                        OptionPill(
                            label = "$weeknightMax min",
                            options = listOf(20, 30, 45).map { it to "$it min" },
                            onSelect = { model.weeknightMax.value = it },
                        )
                    }
                }
                Spacer(Modifier.size(12.dp))
                PlanConfigRow(label = "Leftover nights after a big cook") {
                    WaffledSwitch(leftovers) { model.leftovers.value = it }
                }
            }

            if (weekdays.isNotEmpty()) {
                WaffledFieldCard(title = "Theme nights · optional") {
                    val sorted = weekdays.sorted()
                    sorted.forEachIndexed { index, dow ->
                        PlanConfigRow(
                            label = DAY_NAMES[dow],
                            modifier = Modifier.padding(vertical = 9.dp),
                        ) {
                            OptionPill(
                                label = themes[dow]?.let { key ->
                                    THEME_OPTIONS.firstOrNull { it.first == key }?.second
                                } ?: "No theme",
                                options = listOf<String?>(null).plus(THEME_OPTIONS.map { it.first })
                                    .map { key ->
                                        key to (THEME_OPTIONS.firstOrNull { it.first == key }?.second ?: "No theme")
                                    },
                                onSelect = { model.setTheme(dow, it) },
                            )
                        }
                        if (index < sorted.size - 1) HorizontalDivider(color = WF.colors.hair)
                    }
                }
            }

            UseUpCard(
                items = useUp,
                input = useUpInput,
                onInputChange = { model.useUpInput.value = it },
                onAdd = model::addUseUp,
                onRemove = model::removeUseUp,
            )

            WaffledFieldCard(title = "Keep in mind") {
                WaffledTextField(
                    value = keepInMind,
                    onValueChange = { model.keepInMind.value = it },
                    placeholder = "e.g. school nights are hectic · no pork",
                    fill = WF.colors.panel,
                    singleLine = false,
                )
            }
            Spacer(Modifier.size(WF.spacing.xxl))
        }
        PlanApplyBar(
            isBusy = false,
            isDisabled = weekdays.isEmpty() || rememberPlanBusy(model),
            label = "✨ Plan $monthLabel",
            onClick = onSuggest,
        )
    }
}

@Composable
private fun MonthReview(model: PlanMonthModel, nightPicker: NightPicker, kiosk: Boolean, onApply: () -> Unit) {
    val scope = rememberCoroutineScope()
    val suggestions by model.suggestions.collectAsStateWithLifecycle()
    val locked by model.locked.collectAsStateWithLifecycle()
    val drafting by model.draftingDates.collectAsStateWithLifecycle()
    val redrafting by model.redrafting.collectAsStateWithLifecycle()
    val applying by model.applying.collectAsStateWithLifecycle()
    val via by model.via.collectAsStateWithLifecycle()
    val plannedDates by model.plannedDates.collectAsStateWithLifecycle()
    val dirty by model.dirty.collectAsStateWithLifecycle()
    val collapsed by model.collapsedWeeks.collectAsStateWithLifecycle()
    val sheets = rememberReviewSheets()
    val drag = remember { PlanDragState() }
    val weeks = remember(suggestions, plannedDates, dirty) {
        model.weekGroups(suggestions).map { (key, cards) ->
            Triple(
                key,
                "Week of ${MealsFormat.reviewWeekLabel(key)}",
                cards.map { PlanReviewNight.month(it, wasPlanned = it.date in plannedDates && it.date !in dirty) },
            )
        }
    }

    PlanReviewFrame(
        model = model,
        title = "Your month",
        subtitle = buildList {
            via?.let { add("Drafted via ${MealPlanText.viaLabel(it)}") }
            if (plannedDates.isNotEmpty()) add("${plannedDates.size} already planned")
        }.joinToString(" · "),
        hint = "Tap a week to collapse it · lock / swap / pick · drag a night onto another to swap · ✕ to skip.",
        applyLabel = if (applying) "Saving…" else "Save month & build list",
        kiosk = kiosk,
        drag = drag,
        onReshuffle = { scope.launch { model.reshuffle() } },
        onApply = onApply,
    ) {
        weeks.forEach { (key, label, nights) ->
            val isCollapsed = key in collapsed
            item(key = "week-$key", span = { GridItemSpan(maxLineSpan) }) {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(WF.radius.sm))
                        .clickable { model.toggleWeek(key) }
                        .padding(horizontal = 4.dp, vertical = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(7.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    DisclosureChevron(isOpen = !isCollapsed)
                    Text(label, style = WF.type.sectionLabel, color = WF.colors.ink2)
                    Spacer(Modifier.weight(1f))
                    Text("${nights.size}", style = WF.type.micro, color = WF.colors.ink3)
                }
            }
            if (!isCollapsed) {
                items(nights, key = { it.card.date }) { night ->
                    val card = night.card
                    val isLocked = card.date in locked
                    MealPlanReviewCard(
                        card = card,
                        dayLabel = night.day,
                        isLocked = isLocked,
                        isBusy = card.date in drafting,
                        metaTags = night.tags,
                        belowTitleNote = null,
                        actionsDisabled = redrafting || applying || isLocked,
                        onSwap = { scope.launch { model.swap(card) } },
                        onPick = { sheets.pick = card.date },
                        onMove = { sheets.move = card.date },
                        onToggleLock = { model.toggleLock(card.date) },
                        modifier = Modifier.reviewCard(drag, card.date),
                        onSkip = { if (!applying) model.skip(card) },
                        drag = drag.takeUnless { isLocked || redrafting || applying },
                        isDragTarget = drag.hovered == card.date && !isLocked,
                    )
                }
            }
        }
    }

    PlanReviewSheets(model, sheets, suggestions, locked, nightPicker)
}

/** A menu pill backed by a list of options. */
@Composable
private fun <T> OptionPill(
    label: String,
    options: List<Pair<T, String>>,
    onSelect: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        WaffledMenuPill(
            text = label,
            modifier = Modifier
                .clip(RoundedCornerShape(WF.radius.pill))
                .clickable { open = true },
        )
        MealRowMenu(
            expanded = open,
            onDismiss = { open = false },
            items = options.map { (value, text) ->
                MenuAction(text, if (text == label) Icons.Filled.Check else null, onClick = { onSelect(value) })
            },
        )
    }
}
