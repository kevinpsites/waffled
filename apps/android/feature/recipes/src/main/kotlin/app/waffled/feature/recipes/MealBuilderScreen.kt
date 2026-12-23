package app.waffled.feature.recipes

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.text.TextAutoSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledCard
import app.waffled.core.design.WaffledPageBar
import app.waffled.core.design.rememberReorderState
import app.waffled.core.design.reorderHandle
import app.waffled.core.design.reorderItem
import app.waffled.core.food.MealPool
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.model.Person
import app.waffled.core.model.RecipeRef
import java.time.LocalDate
import kotlinx.coroutines.CoroutineStart
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/** How the builder opened. */
sealed interface MealBuilderStart {
    /** A blank plate (the library's "New meal"). */
    data object Fresh : MealBuilderStart

    /** Seeded with one recipe in its course's role ("Build a meal around this"). */
    data class Around(val recipe: RecipeSummary) : MealBuilderStart

    /** Editing a plate that already exists. */
    data class Editing(val meal: MealDTO) : MealBuilderStart
}

/**
 * **Meal Builder** — the meal template editor: one ordered list of slots, each a fixed
 * recipe or a shuffle pool, over a pinned bar with the meal's stats and actions.
 *
 * The meal is created **lazily** ([MealBuilderModel]): opening this screen posts nothing.
 * A slot is dragged by its grip; a tap on the grip offers Move up and Move down.
 */
@Composable
fun MealBuilderScreen(
    model: MealBuilderModel,
    modifier: Modifier = Modifier,
    start: MealBuilderStart = MealBuilderStart.Fresh,
    /** The household, for each dish's cook picker. Empty means no cook control. */
    members: List<Person> = emptyList(),
    baseUrl: String = "",
    onDone: () -> Unit = {},
    /** Open the recipe or saved-meal picker for one role; the host adds what it returns. */
    onAddDish: (PlateRole) -> Unit = {},
    /** Cook the whole meal. Called after [onDone], so Cook Mode isn't under this screen. */
    onCookPlate: ((MealDTO) -> Unit)? = null,
    /**
     * Set when the builder was opened from inside a picker: the bar offers only "Use this
     * meal", so the meal can't be planned here and again by the slot it is filling. Called
     * once the meal is saved.
     */
    onUse: ((MealDTO) -> Unit)? = null,
    /** The household's `week_start`, so "This week" in the schedule sheet matches the planner. */
    householdWeekStart: HouseholdWeekStart? = null,
    /** Open a slot's recipe page. Null leaves "Open recipe" out. */
    onOpenRecipe: ((RecipeRef) -> Unit)? = null,
) {
    val state by model.state.collectAsStateWithLifecycle()
    val message by model.messageState.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    val library = remember(model, baseUrl) { model.recipesApi?.let { RecipesModel(it, baseUrl) } }
    val today = remember { LocalDate.now() }

    var scheduling by rememberSaveable { mutableStateOf(false) }
    // Sheets name their slot by id, so they survive a rotation and outlive no slot.
    var changing by rememberSaveable { mutableStateOf<String?>(null) }
    var fixing by rememberSaveable { mutableStateOf<String?>(null) }
    var fixingFromLibrary by rememberSaveable { mutableStateOf<String?>(null) }
    var editingPool by rememberSaveable { mutableStateOf<String?>(null) }
    var newPoolRole by rememberSaveable { mutableStateOf<SlotRole?>(null) }
    fun slot(id: String?) = state.slots.firstOrNull { it.id == id }

    // A field left focused gets it back when the sheet closes, and the keyboard covers the new slot.
    val focus = LocalFocusManager.current
    val sheetUp = scheduling || newPoolRole != null || listOf(changing, fixing, fixingFromLibrary, editingPool).any { it != null }
    LaunchedEffect(sheetUp) { if (sheetUp) focus.clearFocus() }

    RestoreOrSeed(model, start)
    LaunchedEffect(model) { model.loadPoolChoices() }
    LaunchedEffect(state.meal?.id, MealTemplate.mainRecipeId(state.slots)) { model.loadExtras() }
    LaunchedEffect(message) {
        if (message != null) {
            delay(4000)
            model.message = null
        }
    }

    // Undispatched, so the write is on its way before the screen goes.
    fun send(write: suspend () -> Unit) {
        scope.launch(start = CoroutineStart.UNDISPATCHED) { write() }
    }
    fun leave() {
        send { model.commitRename() }
        onDone()
    }
    BackHandler(onBack = { leave() })

    val actions = SlotActions(
        onRole = { s, role -> send { model.setRole(s, role) } },
        onShuffle = { s, on ->
            when {
                on -> send { model.toShuffle(s) }
                s.poolRecipes.isEmpty() -> fixingFromLibrary = s.id
                else -> fixing = s.id
            }
        },
        onAssignCook = { s, person -> s.recipeId?.let { send { model.assignCook(it, person) } } },
        onOpen = onOpenRecipe?.let { open ->
            { s: TemplateSlot -> s.recipeId?.let { open(RecipeRef(id = it, title = s.title ?: "Recipe", emoji = s.emoji)) } }
        },
        onChange = { s: TemplateSlot -> changing = s.id }.takeIf { library != null },
        onRemove = { s -> send { model.removeSlot(s) } },
        onPool = { s, patch -> send { model.updatePool(s, patch) } },
        onEditPool = { editingPool = it.id },
    )

    Box(modifier.fillMaxSize().background(WF.colors.canvas)) {
        Column(Modifier.fillMaxSize()) {
            WaffledPageBar("Build a meal", onBack = null, sideRoom = 72.dp) {
                Spacer(Modifier.weight(1f))
                CookbookBarAction("Done", strong = true, onClick = { leave() })
            }
            BoxWithConstraints(Modifier.weight(1f).fillMaxWidth()) {
                val panels = state.suggestions.isNotEmpty() || state.instances.isNotEmpty()
                val beside = panels && maxWidth >= SIDE_BY_SIDE
                val sidePanels: @Composable () -> Unit = {
                    if (state.suggestions.isNotEmpty()) {
                        SuggestionsPanel(
                            state.suggestions,
                            onAddFixed = { id, role -> send { model.addFixed(id, role) } },
                            onAddShuffle = { role, pool -> send { model.addPoolSlot(role, pool) } },
                        )
                    }
                    if (state.instances.isNotEmpty()) InstancesPanel(state.instances, today)
                }
                Row(Modifier.fillMaxSize()) {
                    SlotList(
                        state = state,
                        model = model,
                        members = members,
                        baseUrl = baseUrl,
                        today = today,
                        actions = actions,
                        focusName = start !is MealBuilderStart.Editing,
                        onCommitName = { send { model.commitRename() } },
                        onAddFixed = { focus.clearFocus(); onAddDish(it.plateRole) },
                        onAddPool = { newPoolRole = it },
                        onReorder = { ids -> send { model.moveSlots(ids) } },
                        below = sidePanels.takeIf { panels && !beside },
                        modifier = Modifier.weight(1f),
                    )
                    if (beside) {
                        Column(
                            Modifier.width(340.dp).fillMaxHeight().verticalScroll(rememberScrollState()).padding(16.dp),
                            verticalArrangement = Arrangement.spacedBy(16.dp),
                        ) { sidePanels() }
                    }
                }
            }
            PlateBar(
                state = state,
                isEmpty = model.isEmpty,
                canCook = model.canCook,
                onServings = { send { model.changeServings(it) } },
                onToggleSaved = { send { model.toggleSaved() } },
                onAddToList = { send { model.addToGrocery() } },
                onSchedule = { scheduling = true },
                onCook = onCookPlate?.let { cook ->
                    {
                        // The typed name may still be on its way to the server.
                        val plate = model.meal?.copy(name = model.displayName)
                        leave()
                        plate?.let(cook)
                    }
                },
                onUse = onUse?.let { use ->
                    {
                        send {
                            model.commitRename()
                            if (model.saveForUse()) model.meal?.let(use)
                        }
                    }
                },
            )
        }

        message?.let { text ->
            Text(
                text = text,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .statusBarsPadding()
                    .padding(top = 8.dp, start = 16.dp, end = 16.dp)
                    .background(WF.colors.ink, RoundedCornerShape(WF.radius.lg))
                    .padding(horizontal = 14.dp, vertical = 10.dp)
                    .semantics { liveRegion = LiveRegionMode.Polite },
                style = WF.type.size(13.sp, FontWeight.SemiBold),
                color = WF.colors.onInk,
            )
        }
    }

    if (scheduling) {
        RecipeScheduleSheet(
            householdWeekStart = householdWeekStart,
            title = model.displayName,
            eyebrow = "Schedule this meal",
            onDismiss = { scheduling = false },
            onSchedule = { date, mealType ->
                model.schedule(date, mealType).also { ok ->
                    if (ok) model.message = MealTemplate.scheduledMessage(date, mealType)
                }
            },
        )
    }
    slot(fixing)?.let { s ->
        KeepWhichDialog(
            slot = s,
            onKeep = { id -> fixing = null; send { model.toFixed(s, id) } },
            onAnother = { fixing = null; fixingFromLibrary = s.id }.takeIf { library != null },
            onDismiss = { fixing = null },
        )
    }
    if (library != null) {
        val food = library.api.food
        slot(changing)?.let { s ->
            CookbookRecipePickSheet(
                "Change the ${s.role.label.lowercase()}", food, library,
                onPick = { id -> send { model.changeRecipe(s, id) } },
                onDismiss = { changing = null },
            )
        }
        slot(fixingFromLibrary)?.let { s ->
            CookbookRecipePickSheet(
                "Keep which ${s.role.label.lowercase()}?", food, library,
                onPick = { id -> send { model.toFixed(s, id) } },
                onDismiss = { fixingFromLibrary = null },
            )
        }
    }
    slot(editingPool)?.let { s ->
        PoolEditorSheet(
            s.role, s.pool, s.poolRecipes.associate { it.id to (it.title ?: "Recipe") }, model, library,
            onDismiss = { editingPool = null },
        ) { pool -> send { model.updatePool(s, PoolSlotPatch(pool = pool)) } }
    }
    newPoolRole?.let { role ->
        PoolEditorSheet(role, null, emptyMap(), model, library, onDismiss = { newPoolRole = null }) { pool ->
            send { model.addPoolSlot(role, pool) }
        }
    }
}

/** Below this the slots would be squeezed by the 340dp column beside them. */
private val SIDE_BY_SIDE = 720.dp

/**
 * "Build a meal around this" opens with that recipe added, which is what creates the meal.
 * The meal's id and the name being typed are saved, so a host that rebuilds [model] (a
 * rotation, a recipe page opened on top) comes back to the same meal.
 */
@Composable
private fun RestoreOrSeed(model: MealBuilderModel, start: MealBuilderStart) {
    val state by model.state.collectAsStateWithLifecycle()
    val name by model.nameState.collectAsStateWithLifecycle()
    var savedId by rememberSaveable { mutableStateOf<String?>(null) }
    var savedName by rememberSaveable { mutableStateOf("") }
    LaunchedEffect(model) {
        val id = savedId
        if (id != null) model.resume(id, savedName) else if (savedName.isNotBlank()) model.name = savedName
        // Collected beside the seeding, so the id is kept as soon as the meal has one.
        launch {
            snapshotFlow { state.meal?.id to name }.collect { (meal, typed) ->
                if (meal != null) savedId = meal
                savedName = typed
            }
        }
        if (id == null && start is MealBuilderStart.Around && model.meal == null) {
            model.addRecipe(start.recipe.id, PlateRoles.forCourse(start.recipe.course))
        }
    }
}

@Composable
private fun SlotList(
    state: MealBuilderModel.State,
    model: MealBuilderModel,
    members: List<Person>,
    baseUrl: String,
    today: LocalDate,
    actions: SlotActions,
    focusName: Boolean,
    onCommitName: () -> Unit,
    onAddFixed: (SlotRole) -> Unit,
    onAddPool: (SlotRole) -> Unit,
    onReorder: (List<String>) -> Unit,
    below: (@Composable () -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val dishes = remember(state.meal) { state.meal?.recipes.orEmpty().associateBy { it.recipeId } }
    val collections = remember(state.collections) { state.collections.orEmpty().associate { it.id to it.name } }
    val slots by rememberUpdatedState(state.slots)

    // The order under the finger; the write goes out once, on the drop.
    var dragged by remember { mutableStateOf<List<String>?>(null) }
    val shown = dragged?.let { ids -> ids.mapNotNull { id -> slots.firstOrNull { it.id == id } } } ?: slots
    val list = rememberLazyListState()
    val reorder = rememberReorderState(
        list,
        canPass = { (it as? String)?.startsWith(SLOT) == true },
        onDrop = {
            dragged?.let(onReorder)
            dragged = null
        },
    ) { from, to ->
        val ids = dragged ?: slots.map { it.id }
        fun at(key: Any) = ids.indexOf((key as String).removePrefix(SLOT))
        MealTemplate.reorder(ids.mapNotNull { id -> slots.firstOrNull { it.id == id } }, at(from), at(to))
            ?.let { dragged = it.ids }
    }

    LazyColumn(
        modifier.fillMaxHeight(),
        state = list,
        contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 4.dp, bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item("name") { NameCard(model, state.meal, today, focusName, onCommitName) }
        if (shown.isNotEmpty()) item("heading") { 
            Text(
                "Slots",
                Modifier.padding(top = 10.dp, start = 4.dp),
                style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink3,
            )
         }
        items(shown, key = { SLOT + it.id }) { slot ->
            val key = SLOT + slot.id
            val at = shown.indexOf(slot)
            SwipeToRemove(
                onRemove = { actions.onRemove(slot) },
                enabled = reorder.draggingKey == null,
                shape = RoundedCornerShape(WF.radius.md),
                modifier = Modifier
                    // The dragged row is placed by the finger; animating it too would fight that.
                    .then(if (reorder.draggingKey == key) Modifier else Modifier.animateItem())
                    .reorderItem(reorder, key),
            ) {
                SlotRow(
                    slot = slot,
                    dish = dishes[slot.recipeId],
                    members = members,
                    baseUrl = baseUrl,
                    collectionName = (slot.pool as? MealPool.Collection)?.let { collections[it.id] },
                    actions = actions,
                    grip = Modifier.reorderHandle(reorder, key, longPress = false),
                    canMoveUp = at > 0,
                    canMoveDown = at < shown.lastIndex,
                    onNudge = { by ->
                        // A lazy list holds on to its first row by key, so moving that row would scroll it.
                        val first = list.layoutInfo.visibleItemsInfo.firstOrNull()?.key
                        if (first == key || first == shown.getOrNull(at + by)?.let { SLOT + it.id }) {
                            list.requestScrollToItem(list.firstVisibleItemIndex, list.firstVisibleItemScrollOffset)
                        }
                        MealTemplate.reorder(slots, at, at + by)?.let { onReorder(it.ids) }
                    },
                )
            }
        }
        item("add") { AddSlotRow(onAddFixed, onAddPool) }
        if (below != null) {
            item("panels") {
                Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(16.dp)) { below() }
            }
        }
    }
}

private const val SLOT = "slot:"

/** The name, edited in place. Committed on Done and on leaving the field, never per keystroke. */
@Composable
private fun NameCard(
    model: MealBuilderModel,
    meal: MealDTO?,
    today: LocalDate,
    focusName: Boolean,
    onCommit: () -> Unit,
) {
    val name by model.nameState.collectAsStateWithLifecycle()
    val inherits = remember(meal, today) { meal?.let { MealTemplate.inheritsLine(it, today) } }
    var asked by rememberSaveable { mutableStateOf(false) }
    val focus = if (focusName && !asked) rememberInitialFocus() else remember { FocusRequester() }
    var focused by remember { mutableStateOf(false) }
    val keyboard = LocalFocusManager.current
    WaffledCard(padding = 14.dp) {
        val style = WF.type.serif(22.sp, FontWeight.Bold)
        BasicTextField(
            value = name,
            onValueChange = { model.name = it },
            modifier = Modifier
                .fillMaxWidth()
                .focusRequester(focus)
                .onFocusChanged {
                    if (it.isFocused) asked = true
                    // It also reports "not focused" when the field first appears.
                    if (focused && !it.isFocused) onCommit()
                    focused = it.isFocused
                }
                .semantics { contentDescription = "Meal name" },
            singleLine = true,
            textStyle = style.copy(color = WF.colors.ink),
            cursorBrush = SolidColor(WF.colors.primary),
            keyboardOptions = KeyboardOptions(KeyboardCapitalization.Sentences, imeAction = ImeAction.Done),
            keyboardActions = KeyboardActions(onDone = { keyboard.clearFocus() }),
            decorationBox = { field ->
                Box {
                    if (name.isEmpty()) Text(MealBuilderModel.NEW_NAME, style = style, color = WF.colors.ink3)
                    // A field can't end in "…", so the label stands in until it is edited.
                    Box(Modifier.alpha(if (focused) 1f else 0f)) { field() }
                    if (!focused && name.isNotEmpty()) {
                        Text(name, style = style, color = WF.colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                }
            },
        )
        Text(
            "Tap the name to rename this meal.",
            Modifier.padding(top = 4.dp),
            style = WF.type.caption,
            color = WF.colors.ink3,
        )
        if (inherits != null) {
            Text(
                "Inherits from its recipes: $inherits",
                Modifier.padding(top = 8.dp),
                style = WF.type.size(12.5.sp),
                color = WF.colors.ink2,
            )
        }
    }
}

/**
 * The pinned stats + actions bar.
 *
 * `WF.colors.ink` is the repo's inverted-fill idiom and flips in both themes — which is
 * exactly why every label on it is `onInk` and never a literal white (ink becomes a warm
 * off-white in dark mode). The one exception is the coral action, which stays saturated
 * across themes, so white is right on it.
 */
@Composable
private fun PlateBar(
    state: MealBuilderModel.State,
    isEmpty: Boolean,
    onServings: (Int) -> Unit,
    onToggleSaved: () -> Unit,
    canCook: Boolean,
    onAddToList: () -> Unit,
    onSchedule: () -> Unit,
    onCook: (() -> Unit)?,
    onUse: (() -> Unit)?,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.ink)
            .recalculateWindowInsets()
            .navigationBarsPadding()
            .imePadding()
            .padding(horizontal = 16.dp)
            .padding(top = 12.dp, bottom = 10.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(16.dp), verticalAlignment = Alignment.Bottom) {
            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                BarLabel("SERVES")
                Row(Modifier.offset(x = (-7).dp), verticalAlignment = Alignment.CenterVertically) {
                    // Hand-rolled rather than a Material stepper: the native control draws
                    // its own scheme colours, which read as a disabled system widget
                    // dropped onto the ink bar.
                    StepGlyph(Icons.Filled.Remove, "Fewer servings") { onServings(state.servings - 1) }
                    Text(
                        "${state.servings}",
                        Modifier.widthIn(min = 20.dp),
                        style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Bold),
                        color = WF.colors.onInk,
                        textAlign = TextAlign.Center,
                    )
                    StepGlyph(Icons.Filled.Add, "More servings") { onServings(state.servings + 1) }
                }
            }
            Spacer(Modifier.weight(1f))
            BarStat("Hands-on", "≈ ${MealBuilderModel.hoursMinutes(state.meal?.totalMinutes)}")
            BarStat("Groceries", "${state.meal?.toBuy ?: 0} to buy")
        }

        Row(
            Modifier.alpha(if (isEmpty) 0.5f else 1f),
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            // Disabled on a blank plate, like both bar buttons: flipping it there triggers
            // the lazy create and leaves a dishless "New meal" card in the library
            // forever, which is nobody's intent.
            // Not WaffledSwitch: its off track is drawn for a card, and vanishes on ink.
            Switch(
                checked = state.isSaved,
                onCheckedChange = { onToggleSaved() },
                enabled = !isEmpty,
                modifier = Modifier.semantics { contentDescription = "Keep in library" },
                thumbContent = { Spacer(Modifier.size(SwitchDefaults.IconSize)) },
                colors = SwitchDefaults.colors(
                    // White on the coral track.
                    checkedThumbColor = Color.White,
                    checkedTrackColor = WF.colors.primary,
                    uncheckedThumbColor = WF.colors.onInk,
                    uncheckedTrackColor = WF.colors.onInk.copy(alpha = 0.20f),
                    uncheckedBorderColor = Color.Transparent,
                ),
            )
            Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(
                    "Keep in library",
                    style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                    color = WF.colors.onInk,
                )
                // It applies the moment it's flipped — a state, not a pending action
                // waiting on Schedule or Add-to-list.
                Text(
                    if (state.isSaved) "Saved — it’s in your library" else "One-off — not saved",
                    style = TextStyle(fontSize = 11.sp),
                    color = WF.colors.onInk.copy(alpha = 0.6f),
                )
            }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (onUse != null) {
                BarButton("Use this meal", filled = true, enabled = !isEmpty && !state.busy, Modifier.weight(1f), onUse)
            } else {
                BarButton("Add to list", filled = false, enabled = !isEmpty && !state.busy, Modifier.weight(1f), onAddToList)
                BarButton("Add to plan", filled = false, enabled = !isEmpty && !state.busy, Modifier.weight(1f), onSchedule)
                if (onCook != null) {
                    BarButton("Start cooking", filled = true, enabled = canCook && !state.busy, Modifier.weight(1f), onCook)
                }
            }
        }
    }
}

@Composable
private fun BarLabel(text: String) {
    Text(
        text,
        style = TextStyle(fontSize = 10.sp, fontWeight = FontWeight.Black, letterSpacing = 0.4.sp),
        color = WF.colors.onInk.copy(alpha = 0.55f),
    )
}

@Composable
private fun BarStat(label: String, value: String) {
    Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(1.dp)) {
        BarLabel(label.uppercase())
        Text(
            value,
            style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold),
            color = WF.colors.onInk,
        )
    }
}

@Composable
private fun StepGlyph(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .size(40.dp)
            .clip(CircleShape)
            .clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(26.dp).background(WF.colors.onInk.copy(alpha = 0.14f), CircleShape),
            contentAlignment = Alignment.Center,
        ) { Icon(icon, label, tint = WF.colors.onInk, modifier = Modifier.size(12.dp)) }
    }
}

@Composable
private fun BarButton(
    label: String,
    filled: Boolean,
    enabled: Boolean,
    modifier: Modifier,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.sm)
    Box(
        modifier
            .alpha(if (enabled) 1f else 0.5f)
            .background(if (filled) WF.colors.primary else WF.colors.onInk.copy(alpha = 0.14f), shape)
            .clip(shape)
            .clickable(enabled = enabled, onClick = onClick)
            .padding(horizontal = 6.dp, vertical = 12.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
            // Three of these share a phone's width; one that wrapped would be taller.
            maxLines = 1,
            autoSize = TextAutoSize.StepBased(minFontSize = 11.sp, maxFontSize = 15.sp),
            // Coral stays saturated in both themes, so white is correct on it; the ghost
            // button sits on ink and must use onInk.
            color = if (filled) Color.White else WF.colors.onInk,
        )
    }
}
