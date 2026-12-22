package app.waffled.feature.recipes

import android.content.Context
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.FavoriteBorder
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.SwapHoriz
import androidx.compose.material.icons.outlined.AddShoppingCart
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.Edit
import androidx.compose.material.icons.outlined.MoveToInbox
import androidx.compose.material.icons.outlined.Share
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.DisclosureChevron
import app.waffled.core.design.FullBleedBand
import app.waffled.core.design.Pill
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.ServingsStepper
import app.waffled.core.design.TimerPill
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledActionPill
import app.waffled.core.design.WaffledCard
import app.waffled.core.design.WaffledIcons
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.WaffledPillSwitch
import app.waffled.core.design.WaffledTextField
import app.waffled.core.design.wfDashedBorder
import app.waffled.core.food.CookbookMealCard
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.feature.recipes.RecipeDetailLayout.Section
import app.waffled.feature.recipes.RecipeDetailLayout.TopAction
import kotlinx.coroutines.launch

/**
 * The recipe page: a full-width photo, a title band with the page's actions, then ingredients,
 * method, notes with the cook log, pairings and meals. It lays itself out by width, so a phone,
 * a tablet and a tablet pane share it: two columns from 900dp ([RecipeDetailLayout]).
 *
 * The host shows the pantry sheet when `model.pantryReconcile` fills, which is only once the
 * rate-and-note sheet has closed.
 */
@Composable
fun RecipeDetailScreen(
    model: RecipeDetailModel,
    modifier: Modifier = Modifier,
    onBack: () -> Unit = {},
    /** Hand the loaded recipe to the app-level cook session. Null hides Start cooking. */
    onCook: ((RecipeDetailModel.State) -> Unit)? = null,
    /** Open the editor seeded with this recipe. */
    onEdit: ((RecipeDetailDTO) -> Unit)? = null,
    /** Open the Meal Builder with this recipe on the plate, in its own course's slot. */
    onBuildMealAround: ((RecipeSummary) -> Unit)? = null,
    /** Hand compiled Markdown to the platform share sheet. */
    onShare: ((RecipeMarkdown) -> Unit)? = null,
    /** Jump straight into Cook Mode once the steps load. */
    autoCook: Boolean = false,
    /** The household's `week_start`, so "This week" in the schedule sheet matches the planner. */
    householdWeekStart: HouseholdWeekStart? = null,
    /** Open a recipe this one pairs with. */
    onOpenRecipe: ((CookbookRecipeCard) -> Unit)? = null,
    /** Open a meal that includes this recipe. */
    onOpenMeal: ((CookbookMealCard) -> Unit)? = null,
) {
    // The host makes a new model when this page comes back from behind another one.
    rememberSaveable(
        model.id,
        saver = Saver<Unit, ArrayList<String>>(save = { model.progress() }, restore = { model.restoreProgress(it) }),
    ) { }
    val state by model.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val r = state.recipe

    var scheduling by rememberSaveable { mutableStateOf(false) }
    var pickingGrocery by rememberSaveable { mutableStateOf(false) }
    var confirmingDelete by rememberSaveable { mutableStateOf(false) }
    var confirmingDiscard by rememberSaveable { mutableStateOf(false) }
    var stepNoteFor by rememberSaveable { mutableStateOf<Int?>(null) }
    var subFor by rememberSaveable { mutableStateOf<String?>(null) }
    var loggingCook by rememberSaveable { mutableStateOf(false) }
    var editingCook by rememberSaveable { mutableStateOf<String?>(null) }
    var addingToCollection by rememberSaveable { mutableStateOf(false) }
    var editingPairings by rememberSaveable { mutableStateOf(false) }
    var sharePreparing by remember { mutableStateOf(false) }
    var autoStarted by rememberSaveable { mutableStateOf(false) }

    var notesDraft by rememberSaveable(r.id, stateSaver = NotesDraftSaver) { mutableStateOf(NotesDraft.of(r.userNotes)) }
    LaunchedEffect(r.userNotes) { notesDraft = notesDraft.synced(r.userNotes) }

    LaunchedEffect(model.id) {
        // Separate, so the cook log and pairings never hold up Cook Mode.
        launch { model.loadCooks() }
        launch { model.loadPairings() }
        model.load()
        if (autoCook && !autoStarted && model.state.value.steps.isNotEmpty()) {
            autoStarted = true
            onCook?.invoke(model.state.value)
        }
        // Feeds the "Recently viewed" rail.
        model.recordView()
    }

    val units = rememberRecipeUnits(state.ingredients)
    val actions = DetailActions(
        favorite = { scope.launch { model.toggleFavorite() } },
        grocery = { pickingGrocery = true },
        edit = onEdit?.let { open -> { state.editable?.let(open) } },
        canEdit = state.editable != null,
        schedule = { scheduling = true },
        share = onShare?.let { share ->
            {
                sharePreparing = true
                scope.launch {
                    model.shareMarkdown()?.let(share)
                    sharePreparing = false
                }
            }
        },
        delete = { confirmingDelete = true },
        canAddGrocery = RecipeGroceryPick.canAdd(state.ingredients),
        sharePreparing = sharePreparing,
    )

    BoxWithConstraints(modifier.fillMaxSize().background(WF.colors.canvas)) {
        val page = maxWidth
        val compact = page.value < RecipeDetailLayout.COMPACT_LIMIT
        val edge = if (compact) 16.dp else 24.dp
        val photoHeight = if (compact) 250.dp else 320.dp
        val scroll = rememberScrollState()

        Column(Modifier.fillMaxSize().verticalScroll(scroll).padding(bottom = WF.spacing.tabBarClearance)) {
            RecipeHero(
                imageUrl = model.heroUrl,
                cacheKey = model.heroCacheKey,
                emoji = r.emoji,
                category = r.category,
                height = photoHeight,
                emojiSize = 84,
            )
            TitleBand(
                state = state,
                servings = model.baseServings,
                edge = edge,
                page = page,
                onCook = onCook?.let { cook -> { cook(state) } },
                onMarkCooked = { loggingCook = true },
                onCollection = { addingToCollection = true },
                onKeep = { scope.launch { model.keep() } },
                onDiscard = { confirmingDiscard = true },
            )
            when {
                state.loading && state.ingredients.isEmpty() && state.steps.isEmpty() -> WaffledLoading(top = 50.dp)

                state.error && state.ingredients.isEmpty() && state.steps.isEmpty() -> Text(
                    "Couldn’t load this recipe.",
                    Modifier.fillMaxWidth().padding(vertical = 40.dp),
                    style = WF.type.size(14.sp),
                    color = WF.colors.ink3,
                    textAlign = TextAlign.Center,
                )

                else -> Sections(page, edge, showDelete = !compact, onDelete = actions.delete) { section, inset ->
                    when (section) {
                        Section.Ingredients -> if (state.ingredients.isNotEmpty()) {
                            Column(inset, verticalArrangement = Arrangement.spacedBy(20.dp)) {
                                IngredientsCard(model, state, units, onSub = { subFor = it.name })
                                OnHandBannerRow(model.banner()) { pickingGrocery = true }
                            }
                        }

                        Section.Method -> if (state.steps.isNotEmpty()) {
                            val notes = remember(r, state.steps) {
                                state.steps.associate { it.stepNumber to model.noteFor(it.stepNumber) }
                            }
                            MethodCard(state, notes, model.ratio, units.shown, inset) { stepNoteFor = it }
                        }

                        Section.Notes -> NotesCard(
                            source = r.notes,
                            draft = notesDraft.text,
                            saved = r.userNotes.orEmpty(),
                            cooks = state.cooks,
                            modifier = inset,
                            onDraft = { notesDraft = notesDraft.copy(text = it) },
                            onSave = { model.saveNotes(notesDraft.text) },
                            onEditCook = { editingCook = it },
                        )

                        Section.Pairings -> state.pairings?.let {
                            PairingsShelf(it, page, edge, onEdit = { editingPairings = true }, onOpen = onOpenRecipe)
                        }

                        Section.Meals -> IncludedMealsShelf(
                            meals = r.meals,
                            addLabel = RecipeDetailCopy.mealTileLabel(r.course),
                            page = page,
                            edge = edge,
                            onOpen = onOpenMeal,
                            onAdd = onBuildMealAround?.let { { it(r) } },
                        )
                    }
                }
            }
        }

        DetailTopBar(r.title, r.isFavorite, compact, scroll, photoHeight, onBack, actions)
    }

    // ---- sheets ----------------------------------------------------------------

    if (scheduling) {
        RecipeScheduleSheet(
            householdWeekStart = householdWeekStart,
            title = r.title,
            onDismiss = { scheduling = false },
            onSchedule = { date, mealType -> model.schedule(date, mealType) },
        )
    }
    if (pickingGrocery && state.ingredients.isNotEmpty()) {
        RecipeGrocerySheet(
            title = r.title,
            ingredients = state.ingredients,
            ratio = model.ratio,
            onDismiss = { pickingGrocery = false },
            onAdd = { ids -> scope.launch { model.addToGrocery(ids) } },
        )
    }
    stepNoteFor?.let { step ->
        StepNoteSheet(
            stepNumber = step,
            note = model.noteFor(step),
            onDismiss = { stepNoteFor = null },
            onSave = { text -> model.saveStepNote(step, text) },
        )
    }
    state.ingredients.firstOrNull { it.name == subFor }?.let { ing ->
        IngredientSubSheet(
            ingredientName = ing.name,
            sub = model.subFor(ing),
            onDismiss = { subFor = null },
            onSave = { text -> model.saveSub(ing.name, text) },
        )
    }
    if (loggingCook) {
        RateAndNoteSheet(
            title = r.title,
            onSave = model::logCook,
            onDismiss = { loggingCook = false; model.cookSheetClosed() },
        )
    }
    state.cooks?.firstOrNull { it.cook.id == editingCook }?.let { logged ->
        RateAndNoteSheet(
            title = r.title,
            editing = logged.cook,
            onSave = { body -> model.editCook(logged.cook.id, body) },
            onDelete = { model.deleteCook(logged.cook.id) },
            onDismiss = { editingCook = null },
        )
    }
    // Without the ids every row would read as unticked, and a tap would add instead of remove.
    r.collectionIds?.takeIf { addingToCollection }?.let { ids ->
        AddToCollectionSheet(
            food = model.food,
            recipeId = r.id,
            recipeTitle = r.title,
            selected = ids,
            onChange = model::collectionsChanged,
            onSaved = model::collectionsSaved,
            onDismiss = { addingToCollection = false },
        )
    }
    state.pairings?.takeIf { editingPairings }?.let { pairings ->
        EditPairingsSheet(
            food = model.food,
            recipeId = r.id,
            recipeTitle = r.title,
            pairings = pairings,
            onSaved = model::pairingsSaved,
            onDismiss = { editingPairings = false },
        )
    }

    val delete: () -> Unit = { scope.launch { if (model.delete()) onBack() } }
    if (confirmingDelete) {
        RecipeConfirmDialog(
            title = "Delete this recipe?",
            body = "This removes “${r.title}” from your recipe library. This can’t be undone.",
            confirm = "Delete recipe",
            onDismiss = { confirmingDelete = false },
            onConfirm = delete,
        )
    }
    if (confirmingDiscard) {
        RecipeConfirmDialog(
            title = "Discard this recipe?",
            body = "“${r.title}” leaves your To try shelf and your cookbook.",
            confirm = "Discard",
            cancel = "Keep it",
            onDismiss = { confirmingDiscard = false },
            onConfirm = delete,
        )
    }
}

private val NotesDraftSaver = listSaver<NotesDraft, String>(
    save = { listOf(it.text, it.base) },
    restore = { (text, base) -> NotesDraft(text, base) },
)

/** What the unit switch shows, and how to flip it. */
private class RecipeUnitChoice(val shown: MeasureSystem, val choose: (MeasureSystem) -> Unit)

/** The switch is remembered on this device; until someone flips it, a recipe reads as written. */
@Composable
private fun rememberRecipeUnits(ingredients: List<RecipeIngredientDTO>): RecipeUnitChoice {
    val prefs = LocalContext.current.let { context ->
        remember(context) { context.getSharedPreferences(RecipeUnits.STORAGE_KEY, Context.MODE_PRIVATE) }
    }
    var stored by remember(prefs) { mutableStateOf(prefs.getString(UNITS, null).orEmpty()) }
    val shown = remember(stored, ingredients) { RecipeUnits.displayed(stored, ingredients.map { it.unit }) }
    return RecipeUnitChoice(shown) {
        stored = it.stored
        prefs.edit().putString(UNITS, it.stored).apply()
    }
}

private const val UNITS = "units"

// ---- top bar -------------------------------------------------------------------

/** A null action is one the host doesn't offer, so its button isn't drawn. */
private class DetailActions(
    val favorite: () -> Unit,
    val grocery: () -> Unit,
    val edit: (() -> Unit)?,
    val canEdit: Boolean,
    val schedule: () -> Unit,
    val share: (() -> Unit)?,
    val delete: () -> Unit,
    val canAddGrocery: Boolean,
    val sharePreparing: Boolean,
)

/** Clear over the photo; once that has scrolled away it is a bar that names the recipe. */
@Composable
private fun DetailTopBar(
    title: String,
    isFavorite: Boolean,
    compact: Boolean,
    scroll: ScrollState,
    photoHeight: Dp,
    onBack: () -> Unit,
    actions: DetailActions,
) {
    // Early by about the bar's own height, so the title band never slides under a clear bar.
    val past = with(LocalDensity.current) { (photoHeight - 90.dp).toPx() }
    val solid by remember(past) { derivedStateOf { scroll.value > past } }
    var menu by remember { mutableStateOf(false) }

    Row(
        Modifier
            .fillMaxWidth()
            .background(if (solid) WF.colors.canvas else Color.Transparent)
            .statusBarsPadding()
            .padding(horizontal = 12.dp, vertical = 6.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BarButton(Icons.AutoMirrored.Filled.ArrowBack, "Back", solid, onClick = onBack)
        Text(
            if (solid) title else "",
            Modifier.weight(1f).padding(horizontal = 4.dp),
            style = WF.type.size(16.sp, FontWeight.SemiBold),
            color = WF.colors.ink,
            textAlign = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        for (action in RecipeDetailLayout.topActions(compact)) when (action) {
            TopAction.Favorite -> BarButton(
                if (isFavorite) Icons.Filled.Favorite else Icons.Filled.FavoriteBorder,
                if (isFavorite) "Unfavorite" else "Favorite",
                solid,
                tint = if (isFavorite) WF.colors.primary else WF.colors.ink,
                onClick = actions.favorite,
            )
            TopAction.Grocery -> BarButton(
                Icons.Outlined.AddShoppingCart, "Add to grocery list", solid, enabled = actions.canAddGrocery, onClick = actions.grocery,
            )
            TopAction.Edit -> actions.edit?.let { BarButton(Icons.Outlined.Edit, "Edit recipe", solid, enabled = actions.canEdit, onClick = it) }
            TopAction.Schedule -> BarButton(Icons.Outlined.CalendarMonth, "Schedule", solid, onClick = actions.schedule)
            TopAction.Share -> actions.share?.let {
                BarButton(Icons.Outlined.Share, "Share recipe", solid, enabled = !actions.sharePreparing, onClick = it)
            }
            TopAction.More -> Box {
                BarButton(Icons.Filled.MoreHoriz, "More", solid) { menu = true }
                DropdownMenu(menu, onDismissRequest = { menu = false }, containerColor = WF.colors.card) {
                    val pick: (() -> Unit) -> () -> Unit = { action -> { menu = false; action() } }
                    // Disabled until the ingredients land: the sheet builds its state from them.
                    MenuRow("Add to grocery list", Icons.Outlined.AddShoppingCart, actions.canAddGrocery, onClick = pick(actions.grocery))
                    actions.edit?.let { MenuRow("Edit recipe", Icons.Outlined.Edit, actions.canEdit, onClick = pick(it)) }
                    MenuRow("Schedule…", Icons.Outlined.CalendarMonth, onClick = pick(actions.schedule))
                    actions.share?.let {
                        MenuRow(
                            if (actions.sharePreparing) "Preparing…" else "Share recipe",
                            Icons.Outlined.Share,
                            !actions.sharePreparing,
                            onClick = pick(it),
                        )
                    }
                    MenuRow("Delete recipe", Icons.Outlined.Delete, destructive = true, onClick = pick(actions.delete))
                }
            }
        }
    }
}

/** Over the photo it carries its own disc, since any picture may be behind it. */
@Composable
private fun BarButton(
    icon: ImageVector,
    label: String,
    solid: Boolean,
    tint: Color = WF.colors.ink,
    enabled: Boolean = true,
    onClick: () -> Unit,
) = Box(
    Modifier
        .size(42.dp)
        .background(if (solid) Color.Transparent else WF.colors.card.copy(alpha = 0.88f), CircleShape)
        .clip(CircleShape)
        .clickable(enabled = enabled, onClick = onClick),
    contentAlignment = Alignment.Center,
) {
    Icon(icon, label, Modifier.size(22.dp).alpha(if (enabled) 1f else 0.4f), tint = tint)
}

@Composable
private fun MenuRow(
    label: String,
    icon: ImageVector,
    enabled: Boolean = true,
    destructive: Boolean = false,
    onClick: () -> Unit,
) {
    val color = when {
        !enabled -> WF.colors.ink3
        destructive -> WF.colors.danger
        else -> WF.colors.ink
    }
    DropdownMenuItem(
        text = { Text(label, color = color) },
        leadingIcon = { Icon(icon, null, tint = if (enabled && !destructive) WF.colors.primary else color, modifier = Modifier.size(20.dp)) },
        enabled = enabled,
        onClick = onClick,
    )
}

// ---- title band ----------------------------------------------------------------

@Composable
private fun TitleBand(
    state: RecipeDetailModel.State,
    servings: Int,
    edge: Dp,
    page: Dp,
    onCook: (() -> Unit)?,
    onMarkCooked: () -> Unit,
    onCollection: () -> Unit,
    onKeep: () -> Unit,
    onDiscard: () -> Unit,
) {
    val r = state.recipe
    val wide = page.value >= RecipeDetailLayout.TWO_COLUMN_MIN_WIDTH
    val cook = onCook.takeIf { state.steps.isNotEmpty() }
    val canCollect = r.collectionIds != null
    FullBleedBand(horizontalPadding = edge) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            RecipeDetailCopy.toTry(r.toTry, r.cookedCount)?.let { ToTryBand(it, onKeep, onDiscard) }
            if (wide) {
                Row(horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.Bottom) {
                    TitleBlock(state, servings, 34, Modifier.weight(1f))
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        WaffledActionPill("Mark cooked", icon = Icons.Filled.Check, onClick = onMarkCooked)
                        WaffledActionPill("Add to collection", enabled = canCollect, onClick = onCollection)
                        if (cook != null) WaffledActionPill("Start cooking", icon = Icons.Filled.PlayArrow, prominent = true, onClick = cook)
                    }
                }
            } else {
                // At phone widths both labels only fit side by side in the smaller pill.
                val small = page.value < RecipeDetailLayout.COMPACT_LIMIT
                TitleBlock(state, servings, 28)
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    if (cook != null) {
                        WaffledActionPill(
                            "Start cooking", Modifier.fillMaxWidth(), Icons.Filled.PlayArrow, prominent = true, onClick = cook,
                        )
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        WaffledActionPill("Mark cooked", Modifier.weight(1f), Icons.Filled.Check, compact = small, onClick = onMarkCooked)
                        WaffledActionPill("Add to collection", Modifier.weight(1f), compact = small, enabled = canCollect, onClick = onCollection)
                    }
                }
            }
            state.message?.let {
                Text(it, style = WF.type.size(13.sp, FontWeight.SemiBold), color = WF.colors.primaryD)
            }
        }
    }
}

@Composable
private fun ToTryBand(band: RecipeDetailCopy.Band, onKeep: () -> Unit, onDiscard: () -> Unit) = Row(
    Modifier.fillMaxWidth().background(WF.colors.warnT, RoundedCornerShape(WF.radius.md)).padding(12.dp),
    horizontalArrangement = Arrangement.spacedBy(12.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    Icon(Icons.Outlined.MoveToInbox, null, Modifier.size(20.dp), tint = WF.colors.warn)
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(band.title, style = WF.type.size(15.sp, FontWeight.Bold), color = WF.colors.ink)
        Text(band.body, style = WF.type.bodySmall, color = WF.colors.ink2)
    }
    RecipePillButton("Keep", WF.colors.success, filled = true, onClick = onKeep)
    RecipePillButton("Discard", WF.colors.danger, onClick = onDiscard)
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TitleBlock(state: RecipeDetailModel.State, servings: Int, titleSize: Int, modifier: Modifier = Modifier) {
    val r = state.recipe
    Column(modifier, verticalArrangement = Arrangement.spacedBy(8.dp)) {
        DetailTags(remember(r) { RecipeDetailChips.chips(r) }, r.tags.orEmpty())
        Text(r.title, style = WF.type.serif(titleSize.sp, FontWeight.Bold), color = WF.colors.ink)
        // The log's newest day, so a back-dated cook reads the same here and in the log.
        val last = state.cooks?.firstOrNull()?.dateLabel ?: state.lastCooked
        FlowRow(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            RecipeTitleMeta.parts(servings, r.totalTimeMinutes, r.cookedCount, last, r.ratings).forEach { part ->
                Row(horizontalArrangement = Arrangement.spacedBy(3.dp), verticalAlignment = Alignment.CenterVertically) {
                    if (part.startsWith("Taste")) Icon(Icons.Filled.Star, null, Modifier.size(14.dp), tint = WF.colors.gold)
                    Text(part, style = WF.type.size(14.sp), color = WF.colors.ink2)
                }
            }
        }
    }
}

/** Four chips and a "+N more", then the free-text tags on one quiet line. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DetailTags(chips: List<RecipeChip>, hashtags: List<String>) {
    var expanded by rememberSaveable { mutableStateOf(false) }
    val shown = if (expanded) chips else chips.take(4)
    if (chips.isNotEmpty()) {
        FlowRow(horizontalArrangement = Arrangement.spacedBy(7.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            shown.forEach { TagChip(it.text, style = it.style) }
            if (chips.size > 4) {
                Text(
                    if (expanded) "Show less" else "+${chips.size - shown.size} more",
                    Modifier
                        .wfDashedBorder(WF.colors.hair, WF.radius.pill)
                        .clip(CircleShape)
                        .clickable { expanded = !expanded }
                        .padding(horizontal = 11.dp, vertical = 6.dp),
                    style = WF.type.size(12.5.sp, FontWeight.SemiBold),
                    color = WF.colors.ink3,
                )
            }
        }
    }
    if (hashtags.isNotEmpty()) {
        Text(
            hashtags.joinToString(" · ") { "#$it" },
            style = WF.type.size(12.sp, FontWeight.SemiBold),
            color = WF.colors.ink3,
        )
    }
}

// ---- sections ------------------------------------------------------------------

/** Lays the sections out by width. A card gets its side inset; a shelf runs edge to edge. */
@Composable
private fun Sections(
    page: Dp,
    edge: Dp,
    showDelete: Boolean,
    onDelete: () -> Unit,
    section: @Composable (Section, Modifier) -> Unit,
) {
    val plan = remember(page) { RecipeDetailLayout.plan(page.value) }
    val inset = Modifier.padding(horizontal = edge)
    Column(Modifier.padding(top = 20.dp), verticalArrangement = Arrangement.spacedBy(28.dp)) {
        if (plan.columns.size > 1) {
            Row(inset, horizontalArrangement = Arrangement.spacedBy(20.dp), verticalAlignment = Alignment.Top) {
                plan.columns.forEachIndexed { i, column ->
                    Column(Modifier.weight(if (i == 0) 0.38f else 0.62f), verticalArrangement = Arrangement.spacedBy(20.dp)) {
                        column.forEach { section(it, Modifier) }
                    }
                }
            }
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(20.dp)) {
                plan.columns.first().forEach { section(it, inset) }
            }
        }
        plan.below.forEach { section(it, inset) }
        // The wide bar has no "more" menu to hold it.
        if (showDelete) SheetTextButton("Delete recipe", WF.colors.danger, onClick = onDelete)
    }
}

@Composable
private fun CardTitle(text: String, modifier: Modifier = Modifier) =
    Text(text, modifier, style = WF.type.size(20.sp, FontWeight.Bold), color = WF.colors.ink)

@Composable
private fun IngredientsCard(
    model: RecipeDetailModel,
    state: RecipeDetailModel.State,
    units: RecipeUnitChoice,
    onSub: (RecipeIngredientDTO) -> Unit,
) = WaffledCard(padding = 20.dp) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            CardTitle("Ingredients", Modifier.weight(1f))
            ServingsStepper(model.currentServings, onChange = model::setServings)
        }
        state.ingredients.forEachIndexed { i, ing ->
            if (i > 0) HorizontalDivider(color = WF.colors.hair)
            IngredientRow(
                ing = ing,
                amount = model.amountText(ing, units.shown),
                sub = model.subFor(ing),
                checked = ing.id in state.checked,
                onToggle = { model.toggleChecked(ing.id) },
                onSub = { onSub(ing) },
            )
        }
        Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Amounts follow servings", Modifier.weight(1f), style = WF.type.bodySmall, color = WF.colors.ink2)
            WaffledPillSwitch(MeasureSystem.entries.map { it to it.label }, units.shown, onSelect = units.choose)
        }
    }
}

@Composable
private fun IngredientRow(
    ing: RecipeIngredientDTO,
    amount: String,
    sub: String?,
    checked: Boolean,
    onToggle: () -> Unit,
    onSub: () -> Unit,
) = Row(
    Modifier.fillMaxWidth().alpha(if (checked) 0.6f else 1f),
    horizontalArrangement = Arrangement.spacedBy(11.dp),
    verticalAlignment = Alignment.Top,
) {
    // The whole line toggles, not only the circle.
    Row(
        Modifier.weight(1f).clickable(onClick = onToggle),
        horizontalArrangement = Arrangement.spacedBy(11.dp),
        verticalAlignment = Alignment.Top,
    ) {
        Icon(
            if (checked) Icons.Filled.CheckCircle else Icons.Filled.RadioButtonUnchecked,
            if (checked) "Checked off" else "Not checked off",
            Modifier.size(22.dp),
            tint = if (checked) WF.colors.primary else WF.colors.ink3.copy(alpha = 0.55f),
        )
        Text(amount, Modifier.width(70.dp), style = WF.type.size(15.sp, FontWeight.SemiBold), color = WF.colors.ink)
        Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text(
                buildAnnotatedString {
                    append(ing.name)
                    ing.prepNote?.takeIf { it.isNotEmpty() }?.let {
                        withStyle(SpanStyle(color = WF.colors.ink2)) { append(", $it") }
                    }
                },
                style = WF.type.body.copy(textDecoration = if (checked) TextDecoration.LineThrough else null),
                color = WF.colors.ink,
            )
            if (sub != null) Text("Swap: $sub", style = WF.type.size(13.sp, FontWeight.Medium), color = WF.colors.ink2)
        }
    }
    Box(
        Modifier
            .size(32.dp)
            .background(if (sub != null) WF.colors.ai.copy(alpha = 0.12f) else WF.colors.panel, CircleShape)
            .clip(CircleShape)
            .clickable(onClick = onSub),
        contentAlignment = Alignment.Center,
    ) {
        Icon(Icons.Filled.SwapHoriz, "Swap ${ing.name}", Modifier.size(16.dp), tint = if (sub != null) WF.colors.ai else WF.colors.ink3)
    }
}

/** One quiet line: how many are on hand + what's missing, with a single add action. */
@Composable
private fun OnHandBannerRow(copy: OnHandBanner.Copy, onAdd: () -> Unit) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.card2, shape)
            .border(1.dp, WF.colors.hair, shape)
            .clip(shape)
            .padding(13.dp),
        horizontalArrangement = Arrangement.spacedBy(11.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            Modifier.size(28.dp).background(WF.colors.ai, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                WaffledIcons.Sparkles,
                null,
                // White on a saturated coloured fill is the one case the rule allows.
                tint = Color.White,
                modifier = Modifier.size(13.dp),
            )
        }
        val lead = SpanStyle(color = WF.colors.ai, fontWeight = FontWeight.Black)
        Text(
            buildAnnotatedString {
                copy.lead?.let { withStyle(lead) { append(it) } }
                append(copy.tail)
            },
            Modifier.weight(1f),
            style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Medium),
            color = WF.colors.ink2,
        )
        if (copy.showsAddButton) {
            Text(
                "Add to grocery",
                modifier = Modifier.clickable(onClick = onAdd),
                style = TextStyle(fontSize = 12.5.sp, fontWeight = FontWeight.Black),
                color = WF.colors.primaryD,
            )
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun MethodCard(
    state: RecipeDetailModel.State,
    /** By step number. A value, so a saved note redraws the card. */
    notes: Map<Int, String?>,
    ratio: Double,
    units: MeasureSystem,
    modifier: Modifier,
    onEditNote: (Int) -> Unit,
) = WaffledCard(modifier, padding = 20.dp) {
    CardTitle("Method", Modifier.padding(bottom = 6.dp))
    state.steps.forEachIndexed { i, step ->
        if (i > 0) HorizontalDivider(color = WF.colors.hair)
        val chips = remember(step, state.ingredients, ratio, units) {
            step.ingredients.map { StepChipText.label(it, state.ingredients, ratio, units) }
        }
        Row(
            Modifier.fillMaxWidth().padding(vertical = 14.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.Top,
        ) {
            Box(Modifier.size(32.dp).background(WF.colors.panel, CircleShape), contentAlignment = Alignment.Center) {
                Text("${step.stepNumber}", style = WF.type.size(15.sp, FontWeight.Bold), color = WF.colors.ink)
            }
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(9.dp)) {
                Text(step.instruction, style = TextStyle(fontSize = 16.sp, lineHeight = 22.sp), color = WF.colors.ink)
                val timer = step.timerSeconds?.takeIf { it > 0 }
                if (chips.isNotEmpty() || timer != null) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                        chips.forEach { Pill(it) }
                        timer?.let { TimerPill(RecipeDetailCopy.timerLabel(it)) }
                    }
                }
                notes[step.stepNumber]?.let { Text("📝 $it", style = WF.type.bodySmall, color = WF.colors.ink2) }
                Text(
                    if (notes[step.stepNumber] == null) "＋ Add note" else "Edit note",
                    Modifier.clickable { onEditNote(step.stepNumber) }.padding(vertical = 4.dp),
                    style = WF.type.size(12.sp, FontWeight.SemiBold),
                    color = WF.colors.ai,
                )
            }
        }
    }
}

@Composable
private fun NotesCard(
    source: String?,
    draft: String,
    saved: String,
    cooks: List<LoggedCook>?,
    modifier: Modifier,
    onDraft: (String) -> Unit,
    onSave: suspend () -> Boolean,
    onEditCook: (String) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var showSource by rememberSaveable { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var failed by remember { mutableStateOf(false) }
    WaffledCard(modifier, padding = 20.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                CardTitle("Your notes")
                Text("Kept with this recipe", style = WF.type.bodySmall, color = WF.colors.ink2)
            }
            WaffledTextField(
                value = draft,
                onValueChange = onDraft,
                placeholder = "e.g. doubles well · use less salt · the kids love this one…",
                singleLine = false,
                minHeight = 76.dp,
                fill = WF.colors.card2,
            )
            if (draft != saved) {
                if (failed) SheetError("Couldn’t save that — try again.")
                // Not coral: Start cooking is the page's one primary action.
                RecipePillButton(if (saving) "Saving…" else "Save notes", WF.colors.ink, enabled = !saving) {
                    saving = true
                    scope.launch {
                        failed = !onSave()
                        saving = false
                    }
                }
            }
            if (!source.isNullOrEmpty()) {
                Row(
                    Modifier.fillMaxWidth().clickable { showSource = !showSource }.heightIn(min = 40.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Text(
                        "Recipe notes (from the source)",
                        Modifier.weight(1f),
                        style = WF.type.size(13.sp, FontWeight.SemiBold),
                        color = WF.colors.ink2,
                    )
                    DisclosureChevron(isOpen = showSource)
                }
                if (showSource) Text(source, style = WF.type.bodySmall, color = WF.colors.ink2)
            }
            if (cooks != null) {
                SectionLabel("Cook log", Modifier.padding(top = 8.dp))
                if (cooks.isEmpty()) {
                    Text("Nothing logged yet. Mark cooked adds a line here.", style = WF.type.bodySmall, color = WF.colors.ink3)
                }
                cooks.forEach { CookLogLine(it.row) { onEditCook(it.row.id) } }
            }
        }
    }
}

@Composable
private fun CookLogLine(row: CookLogRow, onClick: () -> Unit) = Row(
    Modifier.fillMaxWidth().clickable(onClickLabel = "Edit or delete this cook", onClick = onClick).heightIn(min = 44.dp),
    horizontalArrangement = Arrangement.spacedBy(8.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
        Text(row.line, style = WF.type.size(14.sp), color = WF.colors.ink2)
        row.ratings?.let { Text(it, style = WF.type.size(12.5.sp, FontWeight.Medium), color = WF.colors.ink3) }
    }
    Icon(Icons.Outlined.Edit, null, Modifier.size(16.dp), tint = WF.colors.ink3)
}
