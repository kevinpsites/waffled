package app.waffled.feature.recipes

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
