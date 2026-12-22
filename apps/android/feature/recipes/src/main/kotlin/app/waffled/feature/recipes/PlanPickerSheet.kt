package app.waffled.feature.recipes

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import app.waffled.core.food.FoodApi
import app.waffled.core.food.PlanEntryKind
import app.waffled.core.food.PlanSlotPick
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** A full-screen creator inside a picker: call `onMade` with the new id, or `onCancel`. */
typealias PickerCreator = @Composable (onMade: (id: String) -> Unit, onCancel: () -> Unit) -> Unit

/**
 * The Plan's day picker: the Cookbook, choosing instead of opening. A card or a new recipe or
 * meal is chosen at once; a no-recipe night asks for its one optional line first, and Name it
 * yourself for the name.
 *
 * It calls [onChoose] or [onClear] and then [onDismiss] itself, so the caller must run its
 * write in a scope that outlives this sheet.
 *
 * [recipeEditor] and [mealBuilder] fill the page over the picker; without one, its button is
 * hidden. [recipesOnly] drops meals, the no-recipe nights and the type filter.
 */
@Composable
fun PlanPickerSheet(
    title: String,
    mealType: String,
    current: PlanSlotPick.Current?,
    api: FoodApi,
    recipes: RecipesModel,
    onChoose: (PlanSlotPick.Choice) -> Unit,
    onClear: (() -> Unit)?,
    onDismiss: () -> Unit,
    recipeEditor: PickerCreator? = null,
    mealBuilder: PickerCreator? = null,
    recipesOnly: Boolean = false,
) {
    val scope = rememberCoroutineScope()
    val model = rememberPickerModel(api, CookbookFilters.forSlot(mealType, recipesOnly))
    var question by rememberSaveable(stateSaver = questionSaver(current)) { mutableStateOf<PlanPickQuestion?>(null) }
    var creating by rememberSaveable { mutableStateOf<PickerCreation?>(null) }

    val finish by rememberUpdatedState { choice: PlanSlotPick.Choice -> onChoose(choice); onDismiss() }
    val clear by rememberUpdatedState { onClear?.invoke(); onDismiss() }
    val now by rememberUpdatedState(current)

    val pick = remember(recipesOnly, onClear == null, recipeEditor == null, mealBuilder == null) {
        CookbookPickMode(
            recipesOnly = recipesOnly,
            onNewRecipe = if (recipeEditor == null) null else ({ creating = PickerCreation.Recipe }),
            onNewMeal = if (mealBuilder == null || recipesOnly) null else ({ creating = PickerCreation.Meal }),
            onClear = if (onClear == null || recipesOnly) null else ({ clear() }),
            onChoose = { choice ->
                val ask = PlanPickQuestion.of(choice, now)
                if (ask == null) finish(choice) else question = ask
            },
        )
    }
    CookbookPickStack(title, model, recipes, pick, onDismiss)

    when (val q = question) {
        null -> Unit
        is PlanPickQuestion.Line -> PlanSlotPick.ask(q.kind).let { ask ->
            CookbookQuestionDialog(
                title = ask.label,
                message = "Optional. It shows on the night’s card.",
                hint = ask.hint,
                confirm = "Add to plan",
                start = q.start,
                required = false,
                onDismiss = { question = null },
            ) { finish(q.answer(it)) }
        }
        PlanPickQuestion.Name -> CookbookQuestionDialog(
            title = "What’s for ${mealType.lowercase()}?",
            message = "It shows on the plan as typed, with no recipe.",
            hint = "Tacos at Mom’s",
            confirm = "Add to plan",
            onDismiss = { question = null },
        ) { text -> PlanPickQuestion.Name.answer(text)?.let(finish) }
    }

    val creator = when (creating) {
        PickerCreation.Recipe -> recipeEditor
        PickerCreation.Meal -> mealBuilder
        null -> null
    }
    if (creator != null) {
        val made = creating
        CookbookPageDialog(onBack = { creating = null }) {
            creator(
                { id ->
                    creating = null
                    // The picker is about to close; the library behind it still has to hear.
                    scope.launch(start = CoroutineStart.UNDISPATCHED) { withContext(NonCancellable) { recipes.load() } }
                    finish(if (made == PickerCreation.Meal) PlanSlotPick.Choice.Meal(id) else PlanSlotPick.Choice.Recipe(id))
                },
                { creating = null },
            )
        }
    }
}

/** Swap once and a Meal Builder dish: the Cookbook held to recipes, with New recipe. */
@Composable
fun CookbookRecipePickSheet(
    title: String,
    api: FoodApi,
    recipes: RecipesModel,
    onPick: (recipeId: String) -> Unit,
    onDismiss: () -> Unit,
    recipeEditor: PickerCreator? = null,
) = PlanPickerSheet(
    title = title,
    mealType = "",
    current = null,
    api = api,
    recipes = recipes,
    onChoose = { if (it is PlanSlotPick.Choice.Recipe) onPick(it.id) },
    onClear = null,
    onDismiss = onDismiss,
    recipeEditor = recipeEditor,
    recipesOnly = true,
)

private enum class PickerCreation { Recipe, Meal }

/** The answer being typed is saved by its own field; this only reopens the question. */
private fun questionSaver(current: PlanSlotPick.Current?) = Saver<PlanPickQuestion?, String>(
    save = { q ->
        when (q) {
            null -> ""
            is PlanPickQuestion.Line -> q.kind.wire
            PlanPickQuestion.Name -> NAME
        }
    },
    restore = { raw ->
        if (raw == NAME) PlanPickQuestion.Name
        else PlanEntryKind.fromWire(raw)?.let { PlanPickQuestion.Line(it, PlanSlotPick.startingDetail(it, current)) }
    },
)

private const val NAME = "name"
