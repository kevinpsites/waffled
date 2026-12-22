package app.waffled.android.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.android.AppContainer
import app.waffled.core.network.RefreshDomain
import app.waffled.feature.recipes.CookbookBrowseScreen
import app.waffled.feature.recipes.CookbookHeroContent.CookTarget
import app.waffled.feature.recipes.CookbookHomeScreen
import app.waffled.feature.recipes.CookbookSet
import app.waffled.feature.recipes.MealBuilderStart
import app.waffled.feature.recipes.RecipeScheduleSheet
import app.waffled.feature.recipes.RecipeSummary
import app.waffled.feature.recipes.RecipeImportStart
import app.waffled.feature.recipes.ToTryCapture
import app.waffled.feature.recipes.ToTryScreen
import kotlinx.coroutines.CancellationException

/** The Cookbook half of the Meals tab. */
@Composable
internal fun CookbookHost(container: AppContainer, actions: ShellActions, modifier: Modifier = Modifier) {
    CookbookHomeScreen(
        model = container.cookbookModel,
        recipes = container.recipesModel,
        kiosk = actions.isKiosk,
        onOpenRecipe = { actions.push(AppRoute.Recipe(it)) },
        onOpenMeal = { actions.push(AppRoute.Meal(Placeholders.meal(it))) },
        onCook = { target, _ ->
            when (target) {
                is CookTarget.Plate -> actions.cook { startPlate(target.meal) }
                is CookTarget.Meal -> actions.cook { startPlate(target.id) }
                is CookTarget.Recipe -> actions.push(AppRoute.Recipe(knownRecipe(container, target.id), autoCook = true))
            }
        },
        onBrowse = { set, query -> actions.push(AppRoute.CookbookBrowse(set, query)) },
        onToTry = { actions.push(AppRoute.ToTry) },
        onNewRecipe = { actions.push(AppRoute.RecipeEditor()) },
        onNewMeal = { actions.push(AppRoute.MealBuilder(MealBuilderStart.Fresh)) },
        modifier = modifier,
    )
}

@Composable
internal fun CookbookBrowseHost(
    set: CookbookSet,
    query: String,
    container: AppContainer,
    actions: ShellActions,
    modifier: Modifier = Modifier,
) {
    CookbookBrowseScreen(
        set = set,
        query = query,
        home = container.cookbookModel,
        recipes = container.recipesModel,
        api = container.foodApi,
        kiosk = actions.isKiosk,
        onOpenRecipe = { actions.push(AppRoute.Recipe(it)) },
        onOpenMeal = { actions.push(AppRoute.Meal(Placeholders.meal(it))) },
        onBack = actions.pop,
        modifier = modifier,
    )
}

@Composable
internal fun ToTryHost(container: AppContainer, actions: ShellActions, modifier: Modifier = Modifier) {
    val zone by container.syncManager.householdZone.collectAsStateWithLifecycle()
    val weekStart by container.identity.householdWeekStart.collectAsStateWithLifecycle()
    val model = remember(zone) { container.toTryModel(zone) }
    var planning by remember { mutableStateOf<RecipeSummary?>(null) }
    ToTryScreen(
        model = model,
        kiosk = actions.isKiosk,
        onPlan = { planning = it },
        onEdit = { actions.push(AppRoute.RecipeEditor(it, keepOnSave = true)) },
        onOpenRecipe = { actions.push(AppRoute.Recipe(it)) },
        onCapture = {
            val start = when (it) {
                ToTryCapture.Photo -> RecipeImportStart.Photo
                ToTryCapture.Describe -> RecipeImportStart.Describe
                ToTryCapture.Type -> null
            }
            actions.push(AppRoute.RecipeEditor(startImport = start))
        },
        onBack = actions.pop,
        modifier = modifier,
    )
    planning?.let { recipe ->
        RecipeScheduleSheet(
            title = recipe.title,
            onDismiss = { planning = null },
            onSchedule = { date, mealType ->
                try {
                    container.recipesApi.planRecipe(date, mealType, recipeId = recipe.id)
                    container.refreshBus.bump(RefreshDomain.Meals)
                    true
                } catch (e: CancellationException) {
                    throw e
                } catch (_: Exception) {
                    false
                }
            },
            householdWeekStart = weekStart,
        )
    }
}

/** The library's copy of a recipe, or a placeholder the detail screen fills in. */
internal fun knownRecipe(container: AppContainer, id: String, title: String = "", emoji: String? = null): RecipeSummary =
    container.recipesModel.state.value.recipes.firstOrNull { it.id == id } ?: Placeholders.recipe(id, title, emoji)
