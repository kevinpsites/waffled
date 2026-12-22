package app.waffled.feature.recipes

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.saveable.rememberSaveableStateHolder
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledPageBar
import app.waffled.core.food.CookbookCard
import app.waffled.core.food.CookbookMealCard
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.FoodApi
import app.waffled.core.food.PlanSlotPick
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.launch

/**
 * How the Cookbook behaves as a picker: filling a night, choosing one recipe
 * ([recipesOnly]), or filling a collection ([collect]).
 */
@Stable
internal class CookbookPickMode(
    val recipesOnly: Boolean = false,
    val collect: CookbookCollectState? = null,
    /** The collection being filled: not offered as a shelf. */
    val hiding: String? = null,
    val onNewRecipe: (() -> Unit)? = null,
    val onNewMeal: (() -> Unit)? = null,
    /** Shown only when the night already has something. */
    val onClear: (() -> Unit)? = null,
    val onChoose: (PlanSlotPick.Choice) -> Unit = {},
    val onCard: (CookbookCard) -> Unit = { onChoose(PlanSlotPick.Choice.of(it)) },
) {
    val locked: CookbookFilters.Kind? get() = CookbookFilters.Kind.Recipes.takeIf { recipesOnly }
}

/** A picker's own Cookbook: the tab's filters stay as they were. */
@Composable
internal fun rememberPickerModel(api: FoodApi, start: CookbookFilters): CookbookModel = rememberSaveable(
    saver = Saver<CookbookModel, ArrayList<String?>>(
        save = { ArrayList(it.state.value.filters.saved()) },
        restore = { CookbookModel(api, filters = CookbookFilters.restore(it)) },
    ),
) { CookbookModel(api, filters = start) }

/**
 * The Cookbook home in pick mode with a stack of its own, so See all and a search open the
 * grid in pick mode too. Back closes the grid first, then the picker. Filling a collection
 * ends with Done; every other picker with Cancel.
 */
@Composable
internal fun CookbookPickStack(
    title: String,
    model: CookbookModel,
    recipes: RecipesModel,
    pick: CookbookPickMode,
    onDismiss: () -> Unit,
) {
    /** The open grid's set and search. */
    var browsing by rememberSaveable { mutableStateOf<List<String>?>(null) }
    val pages = rememberSaveableStateHolder()
    val back = {
        if (browsing == null) onDismiss()
        else {
            browsing = null
            pages.removeState(GRID)
        }
    }

    CookbookPageDialog(onBack = back) {
        val grid = browsing
        if (grid == null) {
            // Not WaffledPageBar: centring the title would cut its date off on a phone.
            Row(
                Modifier.fillMaxWidth().statusBarsPadding().padding(start = 16.dp, end = 6.dp, top = 4.dp, bottom = 4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    title,
                    Modifier.weight(1f),
                    style = WF.type.size(17.sp, FontWeight.SemiBold),
                    color = WF.colors.ink,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (pick.collect != null) CookbookBarAction("Done", strong = true, onClick = onDismiss)
                else CookbookBarAction("Cancel", onClick = onDismiss)
            }
        } else {
            WaffledPageBar(null, onBack = back)
        }
        Box(Modifier.fillMaxSize()) {
            if (grid == null) {
                pages.SaveableStateProvider(HOME) {
                    CookbookHomeContent(
                        model = model,
                        recipes = recipes,
                        bottomPadding = 24.dp,
                        pick = pick,
                        onCard = pick.onCard,
                        onBrowse = { set, query -> browsing = arrayListOf(set.queryValue, query) },
                    )
                }
            } else {
                pages.SaveableStateProvider(GRID) {
                    val set = CookbookSet.parse(grid[0]) ?: CookbookSet.All
                    CookbookBrowseContent(
                        model = rememberBrowseModel(model.api, model, set, grid[1], pick.recipesOnly),
                        home = model,
                        bottomPadding = 24.dp,
                        pick = pick,
                        onCard = pick.onCard,
                    )
                }
            }
        }
    }
}

private const val HOME = "home"
private const val GRID = "grid"

/**
 * Add to collection: the whole Cookbook (shelves, other collections, search), each tap adding
 * at once. [onAdded] runs once, after the picker closes and the last add has landed.
 */
@Composable
internal fun CookbookCollectSheet(
    collectionId: String,
    name: String,
    api: FoodApi,
    recipes: RecipesModel,
    onAdded: () -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    val model = rememberPickerModel(api, CookbookFilters())
    val collect = remember(collectionId) { CookbookCollectState(name, onAdded) }
    DisposableEffect(collect) { onDispose { collect.close() } }
    LaunchedEffect(collect) {
        val inside = attempt {
            api.cookbookBrowse(CookbookRequest.browse(CookbookSet.Collection(collectionId), "", null, CookbookFilters()))
        }
        if (inside == null) collect.lookupFailed() else collect.loaded(inside.items)
    }
    val pick = remember(collect) {
        CookbookPickMode(
            collect = collect,
            hiding = collectionId,
            onCard = { card ->
                // Undispatched, so an add tapped just before Done has already begun.
                scope.launch(start = CoroutineStart.UNDISPATCHED) {
                    collect.add(card) {
                        when (it) {
                            is CookbookRecipeCard -> api.addToCollection(collectionId, recipeIds = listOf(it.id))
                            is CookbookMealCard -> api.addToCollection(collectionId, mealIds = listOf(it.id))
                        }
                    }
                }
            },
        )
    }
    CookbookPickStack("Add to $name", model, recipes, pick, onDismiss)
}
