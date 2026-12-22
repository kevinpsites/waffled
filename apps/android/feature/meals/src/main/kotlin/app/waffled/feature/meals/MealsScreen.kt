package app.waffled.feature.meals

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.KioskPageHeader
import app.waffled.core.design.SegmentedRow
import app.waffled.core.design.WF
import app.waffled.core.food.WeekEntryDTO
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.model.RecipeRef
import app.waffled.core.network.RefreshBus

/** The Meals tab's two halves. */
enum class MealsDestination { Plan, Cookbook }

/** How the Plan is drawn. */
enum class PlanMode { Week, Month }

/** Below this the tablet header has no room for the full Grocery label beside the switch. */
private val RoomyHeader = 720.dp

/**
 * The Meals tab: a **Plan | Cookbook** switch over the planner and the host's cookbook.
 *
 * The recipe side is slots, not a dependency: the Cookbook, the night picker, Swap once's
 * recipes-only picker and the rate-and-note sheet all belong to the recipes feature, and the
 * host injects them. See [NightPicker], [RecipeOnlyPicker] and [NightRateSheet].
 */
@Composable
fun MealsScreen(
    weekModel: WeekPlannerModel,
    monthModel: MonthPlannerModel,
    /**
     * The household's `week_start`, or null when no household row has synced yet. Null is not
     * "Sunday": see [GroceryWeeks.weekStarts].
     */
    householdWeekStart: HouseholdWeekStart?,
    familySize: Int,
    /** The pool the plan sheets fall back to when the AI repeats or skips a night. */
    libraryRecipes: List<RecipeRef>,
    cookbookTab: @Composable () -> Unit,
    nightPicker: NightPicker,
    recipeOnlyPicker: RecipeOnlyPicker,
    rateSheet: NightRateSheet,
    onOpenRecipe: (recipeId: String) -> Unit,
    onOpenMeal: (MealDTO) -> Unit,
    /** Start cooking tonight's entry; a plate has a `mealId`, a recipe a `recipeId`. */
    onCook: (WeekEntryDTO) -> Unit,
    /** The grocery list on the planned week, 0 being this one. */
    onOpenGrocery: (weekStart: String, weekOffset: Int) -> Unit,
    modifier: Modifier = Modifier,
    /** The Lists module: off hides the Grocery button. */
    listsOn: Boolean = true,
    /** A drafted recipe shown over Plan my week. Null leaves those cards inert. */
    recipePreview: RecipePreview? = null,
    refreshBus: RefreshBus? = null,
    initialDestination: MealsDestination = MealsDestination.Plan,
    /** The wall-tablet layout. */
    kiosk: Boolean = false,
) {
    var destination by rememberSaveable { mutableStateOf(initialDestination) }
    var mode by rememberSaveable { mutableStateOf(PlanMode.Week) }
    val host = PlanHost(
        householdWeekStart, familySize, libraryRecipes, nightPicker, recipeOnlyPicker, rateSheet, recipePreview,
        onOpenRecipe, onOpenMeal, onCook, onOpenGrocery, listsOn, refreshBus,
    )
    val switch = @Composable { switchModifier: Modifier ->
        SegmentedRow(
            options = remember { MealsDestination.entries.map { it.name } },
            selectedIndex = destination.ordinal,
            onSelect = { destination = MealsDestination.entries[it] },
            modifier = switchModifier.width(240.dp),
        )
    }

    Column(modifier.fillMaxSize().background(WF.colors.canvas)) {
        if (kiosk) {
            BoxWithConstraints(Modifier.padding(start = 24.dp, end = 24.dp, top = 20.dp, bottom = 12.dp)) {
                val roomy = maxWidth >= RoomyHeader
                // The Plan has no title but keeps the header's height, so the switch never moves.
                Box(Modifier.fillMaxWidth().heightIn(min = 62.dp), contentAlignment = Alignment.CenterEnd) {
                    if (destination == MealsDestination.Cookbook) {
                        KioskPageHeader("Cookbook", "Find something to cook", Modifier.align(Alignment.CenterStart))
                    } else {
                        val model: PlanBoardModel = if (mode == PlanMode.Week) weekModel else monthModel
                        val grocery by model.grocery.collectAsStateWithLifecycle()
                        PlanGroceryPill(
                            grocery, { if (roomy) PlanText.groceryButton(it.toBuy) else "${it.toBuy}" },
                            description = null, host,
                        )
                    }
                    switch(Modifier.align(Alignment.Center))
                }
            }
        } else {
            Box(Modifier.statusBarsPadding().fillMaxWidth().padding(vertical = 8.dp), contentAlignment = Alignment.Center) {
                switch(Modifier)
            }
        }
        when {
            destination == MealsDestination.Cookbook -> cookbookTab()
            mode == PlanMode.Week -> WeekPlannerScreen(weekModel, host, onMode = { mode = it }, kiosk)
            else -> MonthPlannerScreen(monthModel, host, onMode = { mode = it }, kiosk)
        }
    }
}
