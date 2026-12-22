package app.waffled.android.shell

import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import app.waffled.android.AppContainer
import app.waffled.feature.meals.NightPicker
import app.waffled.feature.recipes.CookbookHeroContent.CookTarget
import app.waffled.feature.recipes.CookbookPageDialog
import app.waffled.feature.recipes.PlanPickerSheet
import app.waffled.feature.recipes.RecipeDetailModel
import app.waffled.feature.recipes.RecipeDetailScreen
import kotlinx.coroutines.CancellationException

// What the Plan borrows from the Cookbook, Lists and Cook Mode; features can't see each other.

/** The Cookbook opened to fill a night, wherever a night is planned. */
internal fun nightPicker(container: AppContainer): NightPicker =
    { title, mealType, current, onChoose, onClear, onDismiss ->
        PlanPickerSheet(
            title, mealType, current, container.foodApi, container.recipesModel, onChoose, onClear, onDismiss,
        )
    }

/** Cook a planned night; [entryId] is what lets finishing mark that night cooked. */
internal fun cookNight(container: AppContainer, actions: ShellActions, target: CookTarget, entryId: String?) {
    when (target) {
        is CookTarget.Plate -> actions.cook { startPlate(target.meal, entryId) }
        is CookTarget.Meal -> actions.cook { startPlate(target.id, entryId) }
        is CookTarget.Recipe -> actions.push(
            AppRoute.Recipe(knownRecipe(container, target.id), autoCook = true, cookEntryId = entryId),
        )
    }
}

/** The grocery list on a planned week, or the lists page when it can't be found. */
internal suspend fun openGrocery(container: AppContainer, actions: ShellActions, weekStart: String, weekOffset: Int) {
    val grocery = try {
        container.listsApi.lists().firstOrNull { it.isGrocery }
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        null
    }
    actions.push(grocery?.let { AppRoute.ListDetail(it, weekStart, weekOffset) } ?: AppRoute.Lists)
}

/** A drafted dish's recipe, looked at without leaving the plan sheet. */
@Composable
internal fun RecipePreviewSheet(container: AppContainer, recipeId: String, onDismiss: () -> Unit) {
    val model = remember(recipeId) {
        RecipeDetailModel(
            api = container.recipesApi,
            summary = knownRecipe(container, recipeId),
            baseUrl = container.serverAddress.baseUrl(),
            refreshBus = container.refreshBus,
            library = container.recipesModel,
        )
    }
    CookbookPageDialog(onBack = onDismiss) { RecipeDetailScreen(model = model, onBack = onDismiss) }
}
