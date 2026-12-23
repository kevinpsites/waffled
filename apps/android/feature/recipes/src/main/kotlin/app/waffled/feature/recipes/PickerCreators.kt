package app.waffled.feature.recipes

import androidx.compose.runtime.compositionLocalOf
import app.waffled.core.model.Person

/**
 * Everyone in the household, for a Meal Builder opened inside a picker: pickers open from
 * places that have no reason to know who can cook. The app provides it around the shell.
 */
val LocalHouseholdMembers = compositionLocalOf<List<Person>> { emptyList() }

/** "New recipe" inside a picker: the editor, handing the saved recipe straight to the slot. */
fun recipeCreator(recipes: RecipesModel): PickerCreator = { onMade, onCancel ->
    RecipeEditorScreen(
        api = recipes.api,
        baseUrl = recipes.baseUrl,
        onCancel = onCancel,
        onSaved = { onMade(it.id) },
    )
}

/** "Build a meal" inside a picker: the Meal Builder, whose Use this meal fills the slot. */
fun mealCreator(recipes: RecipesModel): PickerCreator = { onMade, onCancel ->
    PickerMealBuilder(library = recipes, onCancel = onCancel, onUse = { onMade(it.id) })
}
