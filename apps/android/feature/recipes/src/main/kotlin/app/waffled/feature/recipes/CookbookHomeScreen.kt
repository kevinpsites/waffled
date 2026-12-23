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
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.MenuBook
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.outlined.CreateNewFolder
import androidx.compose.material.icons.outlined.GridView
import androidx.compose.material.icons.outlined.Layers
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.DashedAddTile
import app.waffled.core.design.DismissibleErrorBanner
import app.waffled.core.design.ShelfRowHeader
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledActionPill
import app.waffled.core.design.WaffledEmptyState
import app.waffled.core.design.WaffledFilterPill
import app.waffled.core.design.WaffledIconButton
import app.waffled.core.design.WaffledLoading
import app.waffled.core.food.CookbookCard
import app.waffled.core.food.CookbookMealCard
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.CookbookRow
import app.waffled.core.food.PlanSlotPick
import app.waffled.core.food.WeekEntryDTO
import kotlinx.coroutines.launch

/**
 * The Cookbook home: search, a filter row, this week's hero carousel, then one shelf per row
 * in the household's order. It has no title; the Meals tab draws its switch above.
 *
 * [onCook] suspends until Cook Mode is up, so the hero's button can say it is starting.
 */
@Composable
fun CookbookHomeScreen(
    model: CookbookModel,
    recipes: RecipesModel,
    kiosk: Boolean,
    onOpenRecipe: (RecipeSummary) -> Unit,
    onOpenMeal: (MealDTO) -> Unit,
    onCook: suspend (CookbookHeroContent.CookTarget, entryId: String?) -> Unit,
    onBrowse: (CookbookSet, query: String) -> Unit,
    onToTry: () -> Unit,
    onNewRecipe: () -> Unit,
    onNewMeal: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val state by model.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var editingRows by rememberSaveable { mutableStateOf(false) }
    var naming by rememberSaveable { mutableStateOf(false) }
    var filling by rememberSaveable { mutableStateOf<List<String>?>(null) }
    var message by remember { mutableStateOf<String?>(null) }
    var starting by remember { mutableStateOf(false) }
    var rerolling by remember { mutableStateOf<String?>(null) }

    fun recipe(id: String, title: String, fallback: CookbookRecipeCard?): RecipeSummary =
        recipes.recipes.firstOrNull { it.id == id } ?: fallback?.summary ?: RecipeSummary.placeholder(id, title)

    fun open(hero: CookbookHeroContent, open: CookbookHeroContent.Open) = when (open) {
        is CookbookHeroContent.Open.Meal -> onOpenMeal(hero.entry?.plate ?: MealDTO.placeholder(open.id, hero.title))
        is CookbookHeroContent.Open.Recipe -> onOpenRecipe(recipe(open.id, hero.title, hero.suggestion))
    }

    CookbookHomeContent(
        model = model,
        recipes = recipes,
        // On a tablet the page ends above the system bar; on a phone it runs under the tab bar.
        modifier = modifier.then(if (kiosk) Modifier.recalculateWindowInsets().navigationBarsPadding() else Modifier),
        bottomPadding = if (kiosk) 24.dp else WF.spacing.tabBarClearance,
        message = message,
        onDismissMessage = { message = null },
        onCard = { card ->
            when (card) {
                is CookbookRecipeCard -> onOpenRecipe(card.summary)
                is CookbookMealCard -> onOpenMeal(card.placeholder)
            }
        },
        // The To try page plans and keeps; its shelf as a grid is only for a picker.
        onSeeAll = { row, set -> if (row.key == "to_try") onToTry() else onBrowse(set, "") },
        onBrowse = onBrowse,
        onNewRecipe = onNewRecipe,
        onNewMeal = onNewMeal,
        onNewCollection = { naming = true },
        onEditRows = { editingRows = true },
        onFill = { id, name -> filling = arrayListOf(id, name) },
        hero = { edge, compact ->
            CookbookHeroCarousel(state.heroes, state.heroStart, edge, compact) { hero, cardModifier ->
                CookbookHeroCard(
                    hero = hero,
                    compact = compact,
                    starting = starting,
                    rerolling = rerolling,
                    onCook = {
                        val target = hero.cookTarget ?: return@CookbookHeroCard
                        starting = true
                        scope.launch {
                            // A planned night's entry id makes Mark cooked log the night.
                            try { onCook(target, hero.entry?.id) } finally { starting = false }
                        }
                    },
                    onReroll = { entryId ->
                        rerolling = entryId
                        scope.launch {
                            if (!model.reroll(entryId)) {
                                message = if (hero.isTonight) "Couldn’t reroll tonight’s picks." else "Couldn’t reroll these picks."
                            }
                            rerolling = null
                        }
                    },
                    onOpen = { open(hero, it) },
                    modifier = cardModifier,
                )
            }
        },
    )

    if (editingRows) {
        CookbookEditRowsSheet(state.rowOptions, onDismiss = { editingRows = false }) { model.saveRows(it) }
    }
    filling?.let { (id, name) ->
        CookbookCollectSheet(id, name, model.api, recipes, onAdded = model::invalidate) { filling = null }
    }
    if (naming) {
        NewCollectionDialog(
            "Group recipes and meals your way. Add to it from any collection row.",
            onDismiss = { naming = false },
        ) { name ->
            naming = false
            scope.launch {
                if (attempt { model.createCollection(name) } == null) message = COLLECTION_FAILED
            }
        }
    }
}

internal const val COLLECTION_FAILED = "Couldn’t create that collection. Is the name already taken?"

/** The plate behind a planned night, enough to open its detail. */
private val WeekEntryDTO.plate: MealDTO?
    get() = meal?.let { m ->
        MealDTO.placeholder(
            m.id,
            m.name ?: title ?: "Meal",
            m.servings ?: 4,
            m.recipes.map { MealDishDTO(it.recipeId, it.title, it.emoji, role = it.role) },
        )
    }

/**
 * The page itself, for the tab and for every picker. With [pick] the cards choose themselves:
 * no hero, no editing, plus what that picker offers besides the cards.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun CookbookHomeContent(
    model: CookbookModel,
    recipes: RecipesModel,
    bottomPadding: Dp,
    onCard: (CookbookCard) -> Unit,
    onBrowse: (CookbookSet, query: String) -> Unit,
    modifier: Modifier = Modifier,
    pick: CookbookPickMode? = null,
    message: String? = null,
    onDismissMessage: () -> Unit = {},
    onSeeAll: (CookbookRow, CookbookSet) -> Unit = { _, set -> onBrowse(set, "") },
    onNewRecipe: (() -> Unit)? = null,
    onNewMeal: () -> Unit = {},
    onNewCollection: () -> Unit = {},
    onEditRows: () -> Unit = {},
    onFill: (collectionId: String, name: String) -> Unit = { _, _ -> },
    hero: @Composable (edge: Dp, compact: Boolean) -> Unit = { _, _ -> },
) {
    val state by model.state.collectAsStateWithLifecycle()
    val library by recipes.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var search by rememberSaveable { mutableStateOf("") }
    var refreshing by remember { mutableStateOf(false) }

    LaunchedEffect(model, state.filters) { model.load() }
    // The tab comes back from the recipe editor and detail, which change the library under it.
    LaunchedEffect(recipes) { if (pick == null || recipes.recipes.isEmpty()) recipes.load() }
    LaunchedEffect(model) {
        model.changes.collect {
            launch { recipes.load() }
            model.load()
        }
    }
    LaunchedEffect(library) { model.libraryLoaded(library) }

    val recipesOnly = pick?.recipesOnly == true
    // A picker held to recipes shows no meal row; one filling a collection doesn't offer it.
    val rows = remember(state.home, pick?.hiding, recipesOnly) {
        state.rows.filterNot { (recipesOnly && it.kind == "meals") || (pick?.hiding != null && it.collectionId == pick.hiding) }
    }
    val searchSet = state.filters.browseAllSet.limited(recipesOnly)

    PullToRefreshBox(
        isRefreshing = refreshing,
        onRefresh = {
            refreshing = true
            scope.launch {
                try { model.load() } finally { refreshing = false }
            }
        },
        modifier = modifier.fillMaxSize().background(WF.colors.canvas),
    ) {
        BoxWithConstraints(Modifier.fillMaxSize()) {
            val width = maxWidth
            val compact = CookbookLayout.isCompact(width)
            val edge = CookbookLayout.edge(width)
            val inset = Modifier.padding(horizontal = edge)
            LazyColumn(
                Modifier.fillMaxSize(),
                contentPadding = PaddingValues(top = if (compact) 8.dp else 4.dp, bottom = bottomPadding),
                verticalArrangement = Arrangement.spacedBy(if (compact) 22.dp else 28.dp),
            ) {
                if (pick != null) item("pick") { PickExtras(pick, edge) }
                item("search") {
                    CookbookSearchField(
                        search,
                        searchPrompt(searchSet),
                        inset.widthIn(max = if (compact) Dp.Unspecified else 420.dp),
                        onText = { search = it },
                        onSubmit = {
                            val q = search.trim()
                            if (q.isNotEmpty()) {
                                search = ""
                                onBrowse(searchSet, q)
                            }
                        },
                    )
                }
                item("filters") {
                    FilterRow(
                        state, pick, width, compact, edge,
                        browseCount = state.counts[searchSet.queryValue],
                        onFilters = model::setFilters,
                        onBrowseAll = { onBrowse(searchSet, "") },
                        onEditRows = onEditRows,
                        newMenu = { NewMenu(onNewRecipe ?: {}, onNewMeal, onNewCollection) },
                    )
                }
                if (message != null) item("message") { DismissibleErrorBanner(message, onDismissMessage, inset) }
                if (pick == null && state.heroes.isNotEmpty()) item("hero") { hero(edge, compact) }
                when {
                    state.loading && state.home == null -> item("loading") { WaffledLoading() }
                    state.error -> item("error") {
                        WaffledEmptyState("📡", "Couldn’t load your cookbook", message = "Pull down to try again.")
                    }
                    rows.isEmpty() -> item("empty") {
                        EmptyCookbook(
                            narrowed = state.filters.isNarrowed(pick?.locked),
                            onClear = { model.setFilters(state.filters.cleared(pick?.locked)) },
                            onNewRecipe = if (pick != null) pick.onNewRecipe else onNewRecipe,
                        )
                    }
                    else -> {
                        items(rows, key = { "row:${it.key}" }, contentType = { "shelf" }) { row ->
                            Shelf(
                                row, width, edge, pick?.collect,
                                onSeeAll = row.set?.let { set -> { onSeeAll(row, set) } },
                                onFill = row.collectionId?.takeIf { pick == null }?.let { id -> { onFill(id, row.title) } },
                                onCard = onCard,
                            )
                        }
                        if (pick == null) item("footer") { Footer(state.hiddenRowTitles, inset, onNewCollection) }
                    }
                }
            }
        }
    }
}

private fun searchPrompt(set: CookbookSet): String = when (set) {
    CookbookSet.All -> "Search recipes and meals"
    CookbookSet.Meals -> "Search meals by name or dish"
    else -> "Search recipes by name or tag"
}

@Composable
private fun FilterRow(
    state: CookbookModel.State,
    pick: CookbookPickMode?,
    width: Dp,
    compact: Boolean,
    edge: Dp,
    browseCount: Int?,
    onFilters: (CookbookFilters) -> Unit,
    onBrowseAll: () -> Unit,
    onEditRows: () -> Unit,
    newMenu: @Composable () -> Unit,
) {
    val types = pick?.recipesOnly != true
    val gap = Arrangement.spacedBy(8.dp)
    val typePicker: @Composable (Modifier) -> Unit = { m ->
        CookbookTypePicker(state.filters.type, m) { onFilters(state.filters.copy(type = it)) }
    }
    val browseAll: @Composable () -> Unit = {
        WaffledFilterPill(
            browseCount?.let { "Browse all $it" } ?: "Browse all",
            icon = Icons.Outlined.GridView,
            chevron = false,
            onClick = onBrowseAll,
        )
    }
    val narrowing: @Composable () -> Unit = {
        CookbookFilterMenus(state.filters, state.facets, onFilters)
        CookbookClearPill(state.filters, pick?.locked, onFilters)
    }
    val editRows: @Composable () -> Unit = {
        if (state.rowOptions.isNotEmpty()) WaffledFilterPill("Edit rows", chevron = false, onClick = onEditRows)
    }

    if (compact) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            if (types) {
                Row(
                    Modifier.fillMaxWidth().padding(horizontal = edge),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    typePicker(Modifier.weight(1f))
                    if (pick == null) newMenu()
                }
            }
            Row(Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = edge), horizontalArrangement = gap) {
                browseAll()
                narrowing()
                if (pick == null) editRows()
            }
        }
    } else {
        Row(
            Modifier.horizontalScroll(rememberScrollState()).widthIn(min = width).padding(horizontal = edge),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Row(Modifier.padding(end = 24.dp), horizontalArrangement = gap, verticalAlignment = Alignment.CenterVertically) {
                if (types) typePicker(Modifier.width(290.dp))
                narrowing()
            }
            Row(horizontalArrangement = gap, verticalAlignment = Alignment.CenterVertically) {
                browseAll()
                if (pick == null) {
                    editRows()
                    newMenu()
                }
            }
        }
    }
}

@Composable
private fun NewMenu(onNewRecipe: () -> Unit, onNewMeal: () -> Unit, onNewCollection: () -> Unit) {
    var open by remember { mutableStateOf(false) }
    Box {
        WaffledIconButton(Icons.Filled.Add, "New recipe, meal or collection", size = 44.dp) { open = true }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            CookbookMenuItem("New recipe", icon = Icons.AutoMirrored.Outlined.MenuBook) { open = false; onNewRecipe() }
            CookbookMenuItem("New meal", icon = Icons.Outlined.Layers) { open = false; onNewMeal() }
            CookbookMenuItem("New collection", icon = Icons.Outlined.CreateNewFolder) { open = false; onNewCollection() }
        }
    }
}

/**
 * What a picker offers besides the cards: the Plan's no-recipe nights and New recipe / New
 * meal; New recipe alone when held to recipes; what just happened when filling a collection.
 */
@Composable
private fun PickExtras(pick: CookbookPickMode, edge: Dp) {
    pick.collect?.let { collect ->
        Text(
            collect.status,
            Modifier.padding(horizontal = edge).semantics { liveRegion = LiveRegionMode.Polite },
            style = TextStyle(fontSize = 14.sp),
            color = if (collect.failed) WF.colors.danger else WF.colors.ink2,
        )
        return
    }
    Row(
        Modifier.horizontalScroll(rememberScrollState()).padding(horizontal = edge),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (!pick.recipesOnly) {
            PlanSlotPick.placeholders.forEach { kind ->
                Row(
                    Modifier
                        .clip(RoundedCornerShape(WF.radius.lg))
                        .background(WF.colors.panel)
                        .clickable(role = Role.Button) { pick.onChoose(PlanSlotPick.Choice.Placeholder(kind, null)) }
                        .heightIn(min = 50.dp)
                        .padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(kind.emoji, style = TextStyle(fontSize = 22.sp))
                    Text(kind.label, style = WF.type.size(15.sp, FontWeight.SemiBold), color = WF.colors.ink)
                }
            }
            WaffledFilterPill("Name it yourself", icon = Icons.Filled.Edit, chevron = false) {
                pick.onChoose(PlanSlotPick.Choice.Typed(""))
            }
        }
        pick.onNewRecipe?.let { WaffledFilterPill("New recipe", icon = Icons.Filled.Add, chevron = false, onClick = it) }
        pick.onNewMeal?.let { WaffledFilterPill("New meal", icon = Icons.Filled.Add, chevron = false, onClick = it) }
        pick.onClear?.let {
            Box(
                Modifier.clip(CircleShape).clickable(role = Role.Button, onClick = it).heightIn(min = 44.dp).padding(horizontal = 8.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text("Clear this night", style = WF.type.size(15.sp, FontWeight.SemiBold), color = WF.colors.danger, maxLines = 1)
            }
        }
    }
}

@Composable
private fun EmptyCookbook(narrowed: Boolean, onClear: () -> Unit, onNewRecipe: (() -> Unit)?) {
    Column(
        Modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        if (narrowed) {
            WaffledEmptyState("🔍", "Nothing matches", message = "No recipe or meal fits these filters.")
            WaffledActionPill("Clear filters", prominent = true, onClick = onClear)
        } else {
            WaffledEmptyState(
                "📖",
                "Your cookbook is empty",
                message = "Add a recipe and it shows up here, along with shelves like To try and Never cooked.",
            )
            if (onNewRecipe != null) WaffledActionPill("New recipe", prominent = true, onClick = onNewRecipe)
        }
    }
}

@Composable
private fun Shelf(
    row: CookbookRow,
    width: Dp,
    edge: Dp,
    collect: CookbookCollectState?,
    onSeeAll: (() -> Unit)?,
    onFill: (() -> Unit)?,
    onCard: (CookbookCard) -> Unit,
) {
    val recipeWidth = CookbookLayout.recipeCardWidth(width)
    val mealWidth = CookbookLayout.mealCardWidth(width)
    val imageHeight = CookbookLayout.cardImageHeight(width)
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        ShelfRowHeader(
            row.title,
            Modifier.padding(horizontal = edge),
            eyebrow = CookbookRowEditor.kindLabel(row.kind),
            count = row.count,
            onSeeAll = onSeeAll,
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = edge, vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(CookbookLayout.gap),
        ) {
            items(row.items, key = { it.key }, contentType = { it is CookbookMealCard }) { card ->
                CookbookCardTile(
                    card,
                    imageHeight,
                    Modifier.width(if (card is CookbookMealCard) mealWidth else recipeWidth),
                    mark = collect?.mark(card),
                ) { onCard(card) }
            }
            if (onFill != null) {
                item("add") {
                    DashedAddTile("Add to collection", Modifier.width(recipeWidth).height(imageHeight + 110.dp), onClick = onFill)
                }
            } else if (row.items.isEmpty()) {
                item("none") { Text("Nothing here yet.", style = WF.type.bodySmall, color = WF.colors.ink3) }
            }
        }
    }
}

@Composable
private fun Footer(hidden: List<String>, modifier: Modifier, onNewCollection: () -> Unit) {
    Row(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            if (hidden.isEmpty()) "" else "Hidden rows: ${hidden.joinToString(" · ")}",
            Modifier.weight(1f),
            style = WF.type.bodySmall,
            color = WF.colors.ink3,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        WaffledFilterPill("New collection", icon = Icons.Filled.Add, chevron = false, onClick = onNewCollection)
    }
}
