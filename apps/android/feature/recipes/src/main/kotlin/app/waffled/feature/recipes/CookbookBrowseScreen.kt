package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyGridItemScope
import androidx.compose.foundation.lazy.grid.LazyGridScope
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.SwapVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.DashedAddTile
import app.waffled.core.design.DismissibleErrorBanner
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledEmptyState
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.WaffledPageBar
import app.waffled.core.food.CookbookCard
import app.waffled.core.food.CookbookMealCard
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.FoodApi
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Browse all / See all: one set as a grid. The title is a menu that switches set in place.
 * Pass [onBack] null when the host draws its own back row.
 */
@Composable
fun CookbookBrowseScreen(
    set: CookbookSet,
    query: String,
    home: CookbookModel,
    recipes: RecipesModel,
    api: FoodApi,
    kiosk: Boolean,
    onOpenRecipe: (RecipeSummary) -> Unit,
    onOpenMeal: (MealDTO) -> Unit,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    val model = rememberBrowseModel(api, home, set, query, recipesOnly = false)
    var naming by rememberSaveable { mutableStateOf(false) }
    var filling by rememberSaveable { mutableStateOf<List<String>?>(null) }
    var message by remember { mutableStateOf<String?>(null) }

    Column(
        modifier
            .fillMaxSize()
            .background(WF.colors.canvas)
            .then(if (kiosk) Modifier.recalculateWindowInsets().navigationBarsPadding() else Modifier),
    ) {
        if (onBack != null) WaffledPageBar(null, onBack)
        CookbookBrowseContent(
            model = model,
            home = home,
            bottomPadding = if (kiosk) 24.dp else WF.spacing.tabBarClearance,
            message = message,
            onDismissMessage = { message = null },
            onNewCollection = { naming = true },
            onFill = { id, name -> filling = arrayListOf(id, name) },
        ) { card ->
            when (card) {
                is CookbookRecipeCard -> onOpenRecipe(card.summary)
                is CookbookMealCard -> onOpenMeal(card.placeholder)
            }
        }
    }

    filling?.let { (id, name) ->
        CookbookCollectSheet(id, name, api, recipes, onAdded = home::invalidate) { filling = null }
    }
    if (naming) {
        NewCollectionDialog("It opens here, empty, ready to add to.", onDismiss = { naming = false }) { name ->
            naming = false
            scope.launch {
                val made = attempt { home.createCollection(name) }
                if (made == null) message = COLLECTION_FAILED else model.switchTo(CookbookSet.Collection(made.id))
            }
        }
    }
}

/** Saved as its request; the home holds the last answer, so Back finds the grid where it was. */
@Composable
internal fun rememberBrowseModel(
    api: FoodApi,
    home: CookbookModel,
    set: CookbookSet,
    query: String,
    recipesOnly: Boolean,
): CookbookBrowseModel = rememberSaveable(
    home,
    saver = Saver<CookbookBrowseModel, ArrayList<String?>>(
        save = { it.state.value.request.saved() },
        restore = { CookbookBrowseModel(api, home, CookbookBrowseRequest.restore(it)) },
    ),
) { CookbookBrowseModel(api, home, set, query, recipesOnly) }

/** The grid, for the page and for every picker: in a picker nothing is created or added. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CookbookBrowseContent(
    model: CookbookBrowseModel,
    home: CookbookModel,
    bottomPadding: Dp,
    modifier: Modifier = Modifier,
    pick: CookbookPickMode? = null,
    message: String? = null,
    onDismissMessage: () -> Unit = {},
    onNewCollection: () -> Unit = {},
    onFill: (collectionId: String, name: String) -> Unit = { _, _ -> },
    onCard: (CookbookCard) -> Unit,
) {
    val state by model.state.collectAsStateWithLifecycle()
    val homeState by home.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    val request = state.request
    val sections = remember(homeState.home, homeState.counts, pick) {
        CookbookBrowseMenu.sections(homeState.rowOptions, homeState.counts, pick?.recipesOnly == true, pick?.hiding)
    }
    val title = state.title(sections)
    // The field's own copy: a value that comes back through the model's flow can drop fast typing.
    var typed by rememberSaveable(request.set) { mutableStateOf(request.query) }

    LaunchedEffect(request) {
        // Typing waits a beat before asking.
        if (request.query.isNotEmpty()) delay(250)
        model.load()
    }
    LaunchedEffect(home) { home.changes.collect { model.load() } }

    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            refreshing = true
            scope.launch {
                try { model.load() } finally { refreshing = false }
            }
        },
        modifier = modifier.fillMaxSize(),
    ) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val compact = CookbookLayout.isCompact(maxWidth)
            val edge = CookbookLayout.edge(maxWidth)
            val imageHeight = CookbookLayout.cardImageHeight(maxWidth)
            LazyVerticalGrid(
                GridCells.Fixed(CookbookLayout.gridColumns(maxWidth)),
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(start = edge, end = edge, top = 6.dp, bottom = bottomPadding),
                horizontalArrangement = Arrangement.spacedBy(CookbookLayout.gap),
                verticalArrangement = Arrangement.spacedBy(16.dp),
            ) {
                wide("header") {
                    BrowseHeader(state, title, sections, compact, model::switchTo, onNewCollection.takeIf { pick == null })
                }
                if (message != null) wide("message") { DismissibleErrorBanner(message, onDismissMessage) }
                wide("search") {
                    // The outer box lets the field stop at its own width inside a full-width item.
                    Box {
                        CookbookSearchField(
                            typed,
                            "Search ${title.lowercase()}",
                            Modifier.widthIn(max = if (compact) Dp.Unspecified else 420.dp),
                            onText = { typed = it; model.setQuery(it) },
                        )
                    }
                }
                wide("controls") {
                    Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        BrowseControls(request, state.facets ?: homeState.facets, pick, model)
                    }
                }
                val filtered = request.filters.isNarrowed(pick?.locked)
                when {
                    state.items.isEmpty() && state.loading -> wide("loading") { WaffledLoading() }
                    state.items.isEmpty() && state.failed -> wide("failed") {
                        WaffledEmptyState("📡", "Couldn’t load this shelf", message = "Pull down to try again.")
                    }
                    state.items.isEmpty() && (request.set.collectionId == null || pick != null) -> wide("empty") {
                        NothingHere(request, filtered)
                    }
                    else -> {
                        if (state.items.isEmpty()) wide("empty") {
                            Text(
                                if (request.query.isEmpty() && !filtered) "This collection is empty. Add recipes or meals to start it off."
                                else "Nothing in this collection matches.",
                                style = WF.type.size(14.sp),
                                color = WF.colors.ink3,
                            )
                        }
                        items(state.items, key = { it.key }, contentType = { it is CookbookMealCard }) { card ->
                            CookbookCardTile(card, imageHeight, mark = pick?.collect?.mark(card)) { onCard(card) }
                        }
                        val collection = request.set.collectionId
                        if (collection != null && pick == null) {
                            item("add") {
                                DashedAddTile("Add to collection", Modifier.height(if (compact) 220.dp else 240.dp)) {
                                    onFill(collection, title)
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

private fun LazyGridScope.wide(key: String, content: @Composable LazyGridItemScope.() -> Unit) =
    item(key, span = { GridItemSpan(maxLineSpan) }, contentType = key, content = content)

@Composable
private fun NothingHere(request: CookbookBrowseRequest, filtered: Boolean) {
    val searching = request.query.isNotEmpty()
    val bare = !searching && !filtered
    WaffledEmptyState(
        emoji = if (searching) "🔍" else "🍽️",
        title = if (bare) "Nothing here yet" else "Nothing matches",
        message = if (bare) emptyMessage(request.set) else "Try another search or clear the filters.",
    )
}

private fun emptyMessage(set: CookbookSet): String = when (set) {
    CookbookSet.Shelf("to_try") -> "Captured recipes land here until you decide to keep them."
    CookbookSet.Shelf("never_cooked") -> "Everything you’ve kept has been cooked at least once."
    CookbookSet.Shelf("not_lately") -> "Nothing’s been waiting long. You’ve cooked it all recently."
    CookbookSet.Shelf("recently_viewed") -> "Recipes you open show up here."
    CookbookSet.Meals -> "Build a meal from the + on the Cookbook home."
    is CookbookSet.Collection -> "This collection is empty."
    else -> "Add a recipe from the + on the Cookbook home."
}

@Composable
private fun BrowseHeader(
    state: CookbookBrowseModel.State,
    title: String,
    sections: List<CookbookBrowseMenu.Section>,
    compact: Boolean,
    onSwitch: (CookbookSet) -> Unit,
    onNewCollection: (() -> Unit)?,
) {
    var open by remember { mutableStateOf(false) }
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        SectionLabel(state.eyebrow)
        Box {
            Row(
                Modifier
                    .clip(RoundedCornerShape(WF.radius.xs))
                    .clickable(role = Role.DropdownList) { open = true }
                    .semantics(mergeDescendants = true) { contentDescription = "$title. Switch shelf or collection" }
                    .heightIn(min = 44.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    title,
                    Modifier.weight(1f, fill = false),
                    style = WF.type.serif(if (compact) 30.sp else 40.sp),
                    color = WF.colors.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Icon(Icons.Filled.KeyboardArrowDown, null, tint = WF.colors.ink2)
            }
            DropdownMenu(open, onDismissRequest = { open = false }) {
                sections.forEachIndexed { i, section ->
                    if (i > 0) HorizontalDivider(color = WF.colors.hair)
                    section.title?.let {
                        SectionLabel(it, Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 4.dp))
                    }
                    section.items.forEach { item ->
                        CookbookMenuItem(
                            item.count?.let { "${item.title}  $it" } ?: item.title,
                            chosen = item.set == state.request.set,
                        ) { open = false; onSwitch(item.set) }
                    }
                }
                if (onNewCollection != null) {
                    HorizontalDivider(color = WF.colors.hair)
                    CookbookMenuItem("New collection", icon = Icons.Filled.Add) { open = false; onNewCollection() }
                }
            }
        }
        state.countLine?.let { Text(it, style = WF.type.size(14.sp), color = WF.colors.ink2) }
    }
}

@Composable
private fun BrowseControls(
    request: CookbookBrowseRequest,
    facets: CookbookFacets,
    pick: CookbookPickMode?,
    model: CookbookBrowseModel,
) {
    val filters = request.filters
    if (pick?.recipesOnly != true) {
        CookbookMenuPill(
            filters.type.label,
            CookbookFilters.Kind.entries.map { it to it.label },
            filters.type,
            active = filters.type != CookbookFilters.Kind.Everything,
        ) { model.setFilters(filters.copy(type = it)) }
    }
    CookbookFilterMenus(filters, facets, model::setFilters)
    CookbookMenuPill(
        request.sort?.label ?: request.set.defaultSortLabel,
        listOf<Pair<CookbookSort?, String>>(null to request.set.defaultSortLabel) + CookbookSort.entries.map { it to it.label },
        request.sort,
        icon = Icons.Filled.SwapVert,
        onSelect = model::setSort,
    )
    CookbookClearPill(filters, pick?.locked, model::setFilters)
}
