package app.waffled.feature.lists

import androidx.compose.material.icons.filled.MoreHoriz
import app.waffled.core.design.WaffledBarIcon
import app.waffled.core.design.WaffledPageBar
import kotlinx.coroutines.CoroutineStart
import app.waffled.core.design.reorderItem
import app.waffled.core.design.reorderHandle
import app.waffled.core.design.rememberReorderState
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.foundation.layout.heightIn
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.combinedClickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.add
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.ime
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.union
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowLeft
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.AddCircle
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.Checklist
import androidx.compose.material.icons.filled.ContentCopy
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Share
import androidx.compose.material.icons.filled.Tune
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.AvatarFromHex
import app.waffled.core.design.DisclosureChevron
import app.waffled.core.design.SegmentedRow
import app.waffled.core.design.SwipeAction
import app.waffled.core.design.SwipeActionsRow
import app.waffled.core.design.OnReturn
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledEmptyState
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.colorFromHex
import app.waffled.core.design.wfField
import app.waffled.core.design.wfShadow1
import app.waffled.core.model.Person
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * One list's items — the port of iOS `ListDetailView`.
 *
 * Works for any list. Grocery additionally gets the board: a week switcher, the
 * aisle / store / meal grouping toggle, per-row meal dots, the pantry-staples panel and
 * the pantry badges.
 *
 * On a tablet ([kiosk]) the items keep the main column and grocery's meals and pantry
 * staples move to a panel on the right. The iOS test-rig deep links are deliberately absent.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ListDetailScreen(
    model: ListDetailModel,
    /** Null where the screen is a page root (the tablet's Lists pane): no arrow is drawn. */
    onBack: (() -> Unit)? = null,
    modifier: Modifier = Modifier,
    /** Hands the shared text to the system share sheet; the host owns the Intent. */
    onShare: (subject: String, text: String) -> Unit = { _, _ -> },
    /** Copies the Markdown checklist to the clipboard. */
    onCopy: (text: String) -> Unit = {},
    /** The household, for assigning items; empty hides the assignee picker. */
    members: List<Person> = emptyList(),
    onOpenRecipe: ((id: String, title: String, emoji: String?) -> Unit)? = null,
    onOpenMeal: ((id: String, name: String) -> Unit)? = null,
    /** The bar the add field must clear. A page root sits in the tablet shell, which has none. */
    bottomBarHeight: Dp = if (onBack == null) 0.dp else WF.spacing.tabBarHeight,
    kiosk: Boolean = false,
) {
    // A small tablet held upright has no room for the side panel.
    val twoPane = kiosk && LocalConfiguration.current.screenWidthDp >= TWO_PANE_MIN_WIDTH
    val scope = rememberCoroutineScope()
    val list by model.listState.collectAsStateWithLifecycle()
    val items by model.itemsState.collectAsStateWithLifecycle()
    val settling by model.settlingState.collectAsStateWithLifecycle()
    val loading by model.loadingState.collectAsStateWithLifecycle()
    val failed by model.errorState.collectAsStateWithLifecycle()
    val board by model.boardState.collectAsStateWithLifecycle()
    val query by model.searchState.collectAsStateWithLifecycle()
    val shareText by model.shareTextState.collectAsStateWithLifecycle()
    val shareMarkdown by model.shareMarkdownState.collectAsStateWithLifecycle()

    var mode by remember { mutableStateOf(GroceryViewMode.Aisle) }
    var collapsed by remember { mutableStateOf(setOf<String>()) }
    var showCompleted by remember { mutableStateOf(false) }
    val editing = model.editing
    val editingId = editing?.id
    val draft = model.draft
    var detailItem by remember { mutableStateOf<ListItemDTO?>(null) }
    var addingWithDetails by remember { mutableStateOf<String?>(null) }
    var editingStaples by remember { mutableStateOf(false) }
    var editingList by remember { mutableStateOf(false) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var newSectionPrompt by remember { mutableStateOf(false) }
    var toast by remember { mutableStateOf<String?>(null) }
    var selecting by remember { mutableStateOf(false) }
    var selectedIds by remember { mutableStateOf(setOf<String>()) }
    var bulkEdit by remember { mutableStateOf(BulkEdit()) }
    var bulkSectionPrompt by remember { mutableStateOf(false) }
    // The sections as they look mid-drag; null when nothing is being dragged.
    var dragGroups by remember { mutableStateOf<List<ListSectionGroup>?>(null) }
    val rebuilding by model.rebuildingState.collectAsStateWithLifecycle()

    fun setSelecting(on: Boolean) {
        selecting = on
        selectedIds = emptySet()
        bulkEdit = BulkEdit()
    }

    val revision = listsRevision(model.refreshBus)
    OnReturn(model, revision) {
        if (editingId == null && !selecting && dragGroups == null) model.refresh()
    }
    DisposableEffect(model) { onDispose { model.leave() } }
    var refreshing by remember { mutableStateOf(false) }

    // The cross-device liveness poll: another family member's tick shows up without a
    // manual pull-to-refresh. Silent (no spinner), and skipped while a row is being
    // edited or rows are being picked so it can't clobber an in-progress change.
    LaunchedEffect(list.id, editingId, selecting, dragGroups != null) {
        while (editingId == null && !selecting && dragGroups == null) {
            delay(POLL_INTERVAL_MS)
            model.load(silent = true)
        }
    }

    // A checked row lingers in place, then drops into Completed.
    LaunchedEffect(settling) {
        val pending = settling.toList()
        if (pending.isEmpty()) return@LaunchedEffect
        delay(SETTLE_DELAY_MS)
        pending.forEach(model::settle)
    }

    toast?.let { message ->
        LaunchedEffect(message) {
            delay(TOAST_MS)
            toast = null
        }
    }

    val searchActive = query.isNotBlank()
    val showSearch = items.size > SEARCH_THRESHOLD

    // The model derives these from plain `.value`s, which Compose can't observe — least of
    // all from inside the lazy list — so they are keyed here on everything they read.
    val groups: List<Pair<ListSectionGroup?, MealGroup?>> =
        remember(items, query, settling, board, mode, list) {
            when {
                model.isGrocery && mode == GroceryViewMode.Store -> model.storeSections.map { it to null }
                model.isGrocery && mode == GroceryViewMode.Meal -> model.mealSections.map { null to it }
                else -> model.activeSections.map { it to null }
            }
        }
    val sectioned = !model.isGrocery || mode == GroceryViewMode.Aisle
    val shownGroups = dragGroups?.map { it to null } ?: groups
    val listState = rememberLazyListState()
    var draggedId by remember { mutableStateOf<String?>(null) }
    val reorder = rememberReorderState(
        list = listState,
        canPass = { key -> key is String && (key.startsWith("h:") || key.startsWith("i:")) },
        onDrop = {
            val id = draggedId
            val target = id?.let { ListReorder.sectionOf(dragGroups.orEmpty(), it) }
            // Undispatched, so the item is in its new section before the drag view goes away.
            if (target != null) scope.launch(start = CoroutineStart.UNDISPATCHED) { model.moveToSection(id, target.sectionValue) }
            draggedId = null
            dragGroups = null
        },
    ) { from, to ->
        val id = (from as String).removePrefix("i:")
        draggedId = id
        dragGroups = ListReorder.dragged(dragGroups ?: groups.mapNotNull { it.first }, id, to as String)
    }
    val pickRoles = remember(board) { GroceryProvenance.pickRoles(board.meals) }
    val provenance = remember(items, pickRoles) {
        buildMap { items.forEach { item -> GroceryProvenance.line(item.sources, pickRoles)?.let { put(item.id, it) } } }
    }
    val countsLine = remember(items, board) {
        if (model.isGrocery) GroceryProvenance.header(board.meals.size, items.count { it.checked }, items.size) else null
    }
    val canStartOver = remember(items) { MealsRecap.canStartOver(items) }
    val completed = remember(items, query, settling) { model.completed }
    val sectionSuggestions = remember(items, list) { model.sectionSuggestions }

    val showGroceryExtras = model.isGrocery && !searchActive
    val mealsPanel: (@Composable () -> Unit)? = if (
        showGroceryExtras &&
        (board.meals.isNotEmpty() || board.unscheduled.isNotEmpty() || board.unscheduledMeals.isNotEmpty())
    ) {
        {
            MealsRecapPanel(
                board = board,
                title = MealsRecap.title(model.weekOffset, board.weekStart),
                canStartOver = canStartOver,
                rebuilding = rebuilding,
                onOpenRecipe = onOpenRecipe,
                onOpenMeal = onOpenMeal,
                onRebuild = { model.write { rebuild() } },
                onStartOver = { model.write { startOver() } },
                onRemoveRecipe = { model.write { removeRecipe(it) } },
                onRemoveMeal = { model.write { removeMeal(it) } },
            )
        }
    } else {
        null
    }
    val staplesPanel: (@Composable () -> Unit)? = if (showGroceryExtras && board.staples.isNotEmpty()) {
        {
            PantryStaplesPanel(
                staples = board.staples,
                onEdit = { editingStaples = true },
                onAdd = { name ->
                    model.write {
                        val aisle = addStaple(name)
                        toast = "Added $name" + (aisle?.let { " to $it" } ?: "")
                    }
                },
            )
        }
    } else {
        null
    }

    ListPanes(
        modifier = modifier,
        kiosk = kiosk,
        side = if (twoPane && (mealsPanel != null || staplesPanel != null)) {
            {
                mealsPanel?.invoke()
                staplesPanel?.invoke()
            }
        } else {
            null
        },
    ) {
        ListDetailAppBar(
            // A page root sits under the tablet's list picker, which already names the list.
            showTitle = !kiosk || onBack != null,
            list = list,
            shareText = shareText,
            shareMarkdown = shareMarkdown,
            onBack = onBack,
            onShare = onShare,
            onCopy = onCopy,
            onCopied = { toast = "Copied as Markdown" },
            onSelect = {
                model.commitEdit()
                setSelecting(true)
            },
            onEditList = { editingList = true },
            onDelete = { confirmingDelete = true },
            onConvert = {
                model.write {
                    if (convertToTemplate()) toast = "Turned “${list.name}” into a template"
                }
            },
            onUseTemplate = {
                model.write {
                    useTemplate()?.let { toast = "Made “${it.name}” from this template" }
                }
            },
            onMoveToLists = {
                model.write {
                    if (moveToLists()) toast = "Moved “${list.name}” back to Lists"
                }
            },
        )

        if (list.isTemplate) TemplateBanner()

        // Pinned controls: search (long lists only), then the grocery week + grouping.
        if (showSearch) {
            ListSearchField(
                value = query,
                onValueChange = model::setSearch,
                modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
            )
        }
        if (selecting) {
            BulkEditBar(
                count = selectedIds.size,
                edit = bulkEdit,
                sections = sectionSuggestions,
                members = members,
                onEdit = { bulkEdit = it },
                onNewSection = { bulkSectionPrompt = true },
                onCancel = { setSelecting(false) },
                onDone = {
                    val ids = selectedIds.toList()
                    val edit = bulkEdit
                    if (ids.isNotEmpty() && edit.hasChange) {
                        model.write { bulkPatch(ids, edit.section, edit.assignee, edit.priority) }
                    }
                    setSelecting(false)
                },
            )
        }
        if (model.isGrocery && !searchActive) {
            GroceryWeekSwitcher(
                label = groceryWeekLabel(model.weekOffset, board.weekStart),
                showReset = model.weekOffset != 0,
                onStep = { scope.launch { model.stepWeek(it) } },
                onThisWeek = { scope.launch { model.thisWeek() } },
            )
            countsLine?.let {
                Text(
                    it,
                    style = TextStyle(fontSize = 12.5.sp),
                    color = WF.colors.ink3,
                    textAlign = androidx.compose.ui.text.style.TextAlign.Center,
                    modifier = Modifier.fillMaxWidth().padding(horizontal = 16.dp).padding(bottom = 4.dp),
                )
            }
        }
        if (model.isGrocery) {
            GroceryModeToggle(mode = mode, onMode = { mode = it })
        }

        Box(Modifier.weight(1f)) {
            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = {
                    scope.launch {
                        refreshing = true
                        try {
                            model.load()
                        } finally {
                            refreshing = false
                        }
                    }
                },
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    state = listState,
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(bottom = 12.dp),
                ) {
                    if (items.isEmpty() && !loading) {
                        item {
                            WaffledEmptyState(
                                emoji = if (failed) "😕" else "🗒️",
                                title = if (failed) "Couldn’t load this list." else "Nothing here yet.",
                                message = if (failed) "Pull to refresh to try again." else "Add something below.",
                            )
                        }
                    } else if (items.isEmpty() && loading) {
                        item { WaffledLoading() }
                    }

                    if (!twoPane && mealsPanel != null) item { mealsPanel() }

                    for ((section, mealGroup) in shownGroups) {
                        val id = section?.id ?: mealGroup!!.id
                        val open = id !in collapsed
                        item(key = "h:$id") {
                            if (section != null) {
                                SectionHeaderRow(
                                    title = section.title,
                                    leading = when {
                                        !model.isGrocery || mode != GroceryViewMode.Store -> null
                                        section.sectionValue == null -> "🛒"
                                        else -> "🏬"
                                    },
                                    count = section.items.size,
                                    isOpen = open,
                                    onToggle = { collapsed = if (open) collapsed + id else collapsed - id },
                                )
                            } else {
                                MealHeaderRow(
                                    group = mealGroup!!,
                                    onRemoveRecipe = { model.write { removeRecipe(it) } },
                                    onRemoveMeal = { model.write { removeMeal(it) } },
                                    isOpen = open,
                                    onToggle = { collapsed = if (open) collapsed + id else collapsed - id },
                                )
                            }
                        }
                        // A row dragged into a closed section stays drawn, or the drag would end there.
                        val rows = (section?.items ?: mealGroup!!.items).filter { open || it.id == draggedId }
                        items(rows, key = { "i:${it.id}" }) { item ->
                            ListItemRow(
                                item = item,
                                isTemplate = list.isTemplate,
                                showStoreTag = mode != GroceryViewMode.Store,
                                provenance = provenance[item.id],
                                modifier = Modifier
                                    .reorderItem(reorder, "i:${item.id}")
                                    .reorderHandle(
                                        reorder,
                                        "i:${item.id}",
                                        enabled = sectioned && !selecting && editingId != item.id,
                                    ),
                                dots = if (model.isGrocery) model.dotColors(item) else emptyList(),
                                editing = editing?.takeIf { it.id == item.id },
                                selected = if (selecting) item.id in selectedIds else null,
                                onSelect = { selectedIds = selectedIds.toggled(item.id) },
                                sections = sectionSuggestions,
                                onStartEdit = { model.startEdit(item) },
                                onChangeEdit = model::changeEdit,
                                onCommitEdit = model::commitEdit,
                                onEditDetails = {
                                    model.takeEdit()?.let {
                                        detailItem = item.copy(name = it.name, quantity = it.quantity, quantityInput = it.quantity)
                                    }
                                },
                                onToggle = { model.commitEdit(); model.write { toggle(item.id) } },
                                onDetails = {
                                    model.commitEdit()
                                    detailItem = item
                                },
                                onDelete = { model.write { remove(item.id) } },
                                onMoveToSection = { model.write { moveToSection(item.id, it) } },
                            )
                        }
                        if (open && mealGroup?.isFullyCovered == true) {
                            item(key = "covered:$id") {
                                Text(
                                    "Everything this plate needs is already on the list above.",
                                    style = WF.type.caption,
                                    color = WF.colors.ink3,
                                    modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                                )
                            }
                        }
                    }

                    if (completed.isNotEmpty()) {
                        item(key = "completed-header") {
                            CompletedHeaderRow(
                                count = completed.size,
                                isOpen = showCompleted,
                                onToggle = { showCompleted = !showCompleted },
                                // On grocery, `checked` means "in cart" and clear-completed
                                // is a server-side no-op, so offering it there would wipe
                                // rows optimistically that come straight back.
                                onClear = if (list.isGrocery || list.isTemplate) null
                                else ({ model.write { clearCompleted() } }),
                            )
                        }
                        if (showCompleted) {
                            items(completed, key = { "c:${it.id}" }) { item ->
                                ListItemRow(
                                    item = item,
                                    isTemplate = list.isTemplate,
                                    showStoreTag = mode != GroceryViewMode.Store,
                                    provenance = provenance[item.id],
                                    dots = emptyList(),
                                    selected = if (selecting) item.id in selectedIds else null,
                                    onSelect = { selectedIds = selectedIds.toggled(item.id) },
                                    sections = sectionSuggestions,
                                    onToggle = { model.commitEdit(); model.write { toggle(item.id) } },
                                    onDetails = { detailItem = item },
                                    onDelete = { model.write { remove(item.id) } },
                                    onMoveToSection = { model.write { moveToSection(item.id, it) } },
                                )
                            }
                        }
                    }

                    if (!twoPane && staplesPanel != null) item(key = "staples") { staplesPanel() }
                }
            }

            toast?.let { ToastBanner(it, Modifier.align(Alignment.BottomCenter)) }
        }

        AddItemBar(
            bottomBarHeight = bottomBarHeight,
            name = draft.name,
            onName = { model.draft = model.draft.copy(name = it) },
            quantity = draft.quantity,
            onQuantity = { model.draft = model.draft.copy(quantity = it) },
            section = draft.section,
            sections = sectionSuggestions,
            onSection = { model.draft = model.draft.copy(section = it) },
            onNewSection = { newSectionPrompt = true },
            onSubmit = model::submitDraft,
            onDetails = {
                addingWithDetails = draft.name
                model.draft = AddDraft(section = draft.section)
            },
        )
    }

    // ---- sheets & dialogs ------------------------------------------------------

    detailItem?.let { item ->
        ItemDetailEditor(
            item = item,
            members = members,
            sections = sectionSuggestions,
            stores = model.storeSuggestions,
            showStore = model.isGrocery,
            onDismiss = { detailItem = null },
            onSave = { name, qty, assignee, section, store, priority ->
                detailItem = null
                model.write { editDetails(item.id, name, qty, assignee, section, store, priority) }
            },
        )
    }

    addingWithDetails?.let { seed ->
        ItemDetailEditor(
            newItemName = seed,
            members = members,
            sections = sectionSuggestions,
            stores = model.storeSuggestions,
            showStore = model.isGrocery,
            onDismiss = { addingWithDetails = null },
            onSave = { name, qty, assignee, section, store, priority ->
                addingWithDetails = null
                model.write {
                    add(name, qty, section)?.let { created ->
                        editDetails(created.id, name, qty, assignee, section, store, priority)
                    }
                }
            },
        )
    }

    if (editingStaples) {
        PantryStaplesEditor(
            initial = board.staples,
            api = model.api,
            onDismiss = { editingStaples = false },
            onChange = { model.write { reloadStaples() } },
        )
    }

    if (editingList) {
        EditListSheet(
            list = list,
            onDismiss = { editingList = false },
            onSave = { name, emoji ->
                editingList = false
                model.write { editList(name, emoji) }
            },
        )
    }

    if (newSectionPrompt) {
        NewSectionDialog(
            message = "New items will be added to this section.",
            onDismiss = { newSectionPrompt = false },
            onUse = {
                model.draft = model.draft.copy(section = it)
                newSectionPrompt = false
            },
        )
    }

    if (bulkSectionPrompt) {
        NewSectionDialog(
            message = "Move the selected items into this new section.",
            onDismiss = { bulkSectionPrompt = false },
            onUse = {
                bulkEdit = bulkEdit.copy(section = Field.Set(it))
                bulkSectionPrompt = false
            },
        )
    }

    if (confirmingDelete) {
        AlertDialog(
            onDismissRequest = { confirmingDelete = false },
            containerColor = WF.colors.card,
            title = { Text("Delete “${list.name}”?", style = WF.type.sectionTitle, color = WF.colors.ink) },
            text = {
                Text(
                    "This deletes the list and its items. This can’t be undone.",
                    style = WF.type.bodySmall,
                    color = WF.colors.ink2,
                )
            },
            confirmButton = {
                TextButton(onClick = {
                    confirmingDelete = false
                    scope.launch { if (model.deleteList()) onBack?.invoke() }
                }) {
                    Text(
                        if (list.isTemplate) "Delete template" else "Delete list",
                        color = WF.colors.danger,
                        style = WF.type.label,
                    )
                }
            },
            dismissButton = {
                TextButton(onClick = { confirmingDelete = false }) {
                    Text("Cancel", color = WF.colors.ink2, style = WF.type.label)
                }
            },
        )
    }
}

/**
 * The items column, with [side] beside it when there is one.
 *
 * In portrait the tablet's bar sits below this page, so part of the keyboard and navigation
 * insets is already behind it; recalculating keeps the add field from rising by both.
 */
@Composable
private fun ListPanes(
    kiosk: Boolean,
    side: (@Composable () -> Unit)?,
    modifier: Modifier = Modifier,
    items: @Composable ColumnScope.() -> Unit,
) {
    Row(modifier.fillMaxSize().then(if (kiosk) Modifier.recalculateWindowInsets() else Modifier)) {
        Column(Modifier.weight(1f).fillMaxHeight(), content = items)
        if (side != null) {
            Box(Modifier.width(1.dp).fillMaxHeight().background(WF.colors.hair))
            Column(
                Modifier
                    .width(340.dp)
                    .fillMaxHeight()
                    .background(WF.colors.panel.copy(alpha = 0.3f))
                    .verticalScroll(rememberScrollState())
                    // The panels bring their own side margins.
                    .padding(vertical = 10.dp),
            ) { side() }
        }
    }
}

private fun Set<String>.toggled(id: String): Set<String> = if (id in this) this - id else this + id

private const val TWO_PANE_MIN_WIDTH = 720
private const val POLL_INTERVAL_MS = 20_000L
private const val SETTLE_DELAY_MS = 2_000L
private const val TOAST_MS = 2_500L

/** Only worth the space once a list is long. */
private const val SEARCH_THRESHOLD = 6

/**
 * The week's label.
 *
 * Beyond ±1 the label is derived from the SERVER's own `weekStart`, so the heading can
 * never name a different week from the one on screen.
 */
internal fun groceryWeekLabel(offset: Int, serverWeekStart: String): String = when (offset) {
    0 -> "This week"
    1 -> "Next week"
    -1 -> "Last week"
    else -> runCatching {
        val d = java.time.LocalDate.parse(serverWeekStart)
        "Week of " + d.format(java.time.format.DateTimeFormatter.ofPattern("MMM d"))
    }.getOrDefault("Another week")
}

@Composable
private fun ListDetailAppBar(
    showTitle: Boolean,
    list: ListSummary,
    shareText: String,
    shareMarkdown: String,
    onBack: (() -> Unit)?,
    onShare: (String, String) -> Unit,
    onCopy: (String) -> Unit,
    onCopied: () -> Unit,
    onSelect: () -> Unit,
    onEditList: () -> Unit,
    onDelete: () -> Unit,
    onConvert: () -> Unit,
    onUseTemplate: () -> Unit,
    onMoveToLists: () -> Unit,
) {
    val menuButton: @Composable () -> Unit = {
        ListActionsMenu(
            list = list,
            shareText = shareText,
            shareMarkdown = shareMarkdown,
            onShare = onShare,
            onCopy = onCopy,
            onCopied = onCopied,
            onSelect = onSelect,
            onEditList = onEditList,
            onDelete = onDelete,
            onConvert = onConvert,
            onUseTemplate = onUseTemplate,
            onMoveToLists = onMoveToLists,
        )
    }
    if (!showTitle) {
        // Grocery's one action is sharing, so with nothing to share the strip goes too.
        if (!list.isGrocery || shareText.isNotEmpty()) {
            Row(
                Modifier.fillMaxWidth().padding(start = 16.dp, end = 4.dp, top = 8.dp),
                horizontalArrangement = Arrangement.End,
            ) { menuButton() }
        }
        return
    }
    WaffledPageBar(list.name, onBack) { menuButton() }
}

@Composable
private fun ListActionsMenu(
    list: ListSummary,
    shareText: String,
    shareMarkdown: String,
    onShare: (String, String) -> Unit,
    onCopy: (String) -> Unit,
    onCopied: () -> Unit,
    onSelect: () -> Unit,
    onEditList: () -> Unit,
    onDelete: () -> Unit,
    onConvert: () -> Unit,
    onUseTemplate: () -> Unit,
    onMoveToLists: () -> Unit,
) {
    var menu by remember { mutableStateOf(false) }
    Box {
        // Grocery is auto-built, so sharing is all its menu offers and the glyph says so.
        WaffledBarIcon(
            if (list.isGrocery) Icons.Filled.Share else Icons.Filled.MoreHoriz,
            if (list.isGrocery) "Share list" else "List actions",
            WF.colors.ink,
        ) { menu = true }
        ListRowMenu(
            expanded = menu,
            onDismiss = { menu = false },
            items = buildList {
                if (shareText.isNotEmpty()) {
                    add(MenuAction("Share list", Icons.Filled.Share, onClick = { onShare(list.name, shareText) }))
                    // Beside Share rather than replacing it: the share sheet hands
                    // the list to a person, this hands it to a document.
                    add(MenuAction("Copy as Markdown", Icons.Filled.ContentCopy, onClick = { onCopy(shareMarkdown); onCopied() }))
                }
                if (!list.isGrocery) {
                    add(MenuAction("Select items to edit", Icons.Filled.Checklist, onSelect))
                    add(MenuAction("Edit list", Icons.Filled.Edit, onEditList))
                    if (list.isTemplate) {
                        add(MenuAction("Use template", Icons.Filled.Checklist, onUseTemplate))
                        add(MenuAction("Move to Lists", Icons.AutoMirrored.Filled.Undo, onMoveToLists))
                        add(MenuAction("Delete template", Icons.Filled.Delete, onDelete, destructive = true))
                    } else {
                        add(MenuAction("Save as template", Icons.Filled.ContentCopy, onConvert))
                        add(MenuAction("Delete list", Icons.Filled.Delete, onDelete, destructive = true))
                    }
                }
            },
        )
    }
}

@Composable
private fun TemplateBanner() {
    Row(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.aiT)
            .padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            "TEMPLATE",
            style = TextStyle(fontSize = 10.sp, fontWeight = FontWeight.ExtraBold),
            color = WF.colors.primary,
            modifier = Modifier
                .background(WF.colors.primary.copy(alpha = 0.14f), RoundedCornerShape(WF.radius.pill))
                .padding(horizontal = 8.dp, vertical = 3.dp),
        )
        Text(
            "Edit its items — every list you make from it uses the latest.",
            style = WF.type.caption,
            color = WF.colors.ink2,
        )
    }
}

@Composable
private fun GroceryWeekSwitcher(
    label: String,
    showReset: Boolean,
    onStep: (Int) -> Unit,
    onThisWeek: () -> Unit,
) {
    Row(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 6.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        WeekStepButton(Icons.AutoMirrored.Filled.KeyboardArrowLeft, "Previous week") { onStep(-1) }
        Text(
            label,
            style = WF.type.label,
            color = WF.colors.ink,
            modifier = Modifier.weight(1f),
            textAlign = androidx.compose.ui.text.style.TextAlign.Center,
        )
        if (showReset) {
            Text(
                "This week",
                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ai,
                modifier = Modifier.clickable(onClick = onThisWeek),
            )
        }
        WeekStepButton(Icons.AutoMirrored.Filled.KeyboardArrowRight, "Next week") { onStep(1) }
    }
}

@Composable
private fun WeekStepButton(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    description: String,
    onClick: () -> Unit,
) {
    Box(
        Modifier
            .size(width = 36.dp, height = 30.dp)
            .background(WF.colors.panel, RoundedCornerShape(WF.radius.pill))
            .clickable(onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = description, tint = WF.colors.ink2, modifier = Modifier.size(18.dp))
    }
}

@Composable
private fun GroceryModeToggle(mode: GroceryViewMode, onMode: (GroceryViewMode) -> Unit) {
    val modes = listOf(GroceryViewMode.Aisle, GroceryViewMode.Store, GroceryViewMode.Meal)
    SegmentedRow(
        options = listOf("By aisle", "By store", "By meal"),
        selectedIndex = modes.indexOf(mode),
        onSelect = { onMode(modes[it]) },
        modifier = Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
    )
}

@Composable
private fun SectionHeaderRow(title: String?, leading: String?, count: Int, isOpen: Boolean, onToggle: () -> Unit) {
    // The untitled group keeps its old look — no visible header — but still holds a slot,
    // so a list with no sections at all reads as one plain run of rows.
    if (title == null) {
        Spacer(Modifier.height(2.dp))
        return
    }
    Row(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.canvas)
            .clickable(onClick = onToggle)
            .padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        DisclosureChevron(isOpen = isOpen, size = 10.dp)
        if (leading != null) Text(leading, style = TextStyle(fontSize = 12.sp))
        Text(
            title.uppercase(),
            style = WF.type.sectionLabel,
            color = WF.colors.ink3,
            modifier = Modifier.weight(1f),
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Text("$count", style = WF.type.micro, color = WF.colors.ink3)
    }
}

/**
 * "By meal" header — the pill takes the meal's own colour, so it doubles as the legend for
 * the per-row dots. Off-plan rows survive the weekly rebuild, so the long-press menu is how
 * they come off the list.
 */
@OptIn(ExperimentalFoundationApi::class)
@Composable
private fun MealHeaderRow(
    group: MealGroup,
    isOpen: Boolean,
    onToggle: () -> Unit,
    onRemoveRecipe: (String) -> Unit,
    onRemoveMeal: (String) -> Unit,
) {
    val header = MealHeader.of(group)
    val tint = colorFromHex(header.color) ?: WF.colors.ink3
    var menu by remember { mutableStateOf(false) }
    val remove = group.unscheduled?.let { r ->
        MenuAction("Remove from list", Icons.Filled.Delete, { onRemoveRecipe(r.recipeId) }, destructive = true)
    } ?: group.unscheduledMeal?.let { p ->
        MenuAction("Remove plate from list", Icons.Filled.Delete, { onRemoveMeal(p.mealId) }, destructive = true)
    }
    Column(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.canvas)
            .combinedClickable(
                onClick = onToggle,
                onLongClickLabel = remove?.label,
                onLongClick = remove?.let { { menu = true } },
            )
            .padding(start = 16.dp, end = 16.dp, top = 10.dp, bottom = 4.dp),
        verticalArrangement = Arrangement.spacedBy(3.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            DisclosureChevron(isOpen = isOpen, size = 10.dp)
            if (header.tag != null) {
                Text(
                    header.tag,
                    style = TextStyle(fontSize = 9.5.sp, fontWeight = FontWeight.ExtraBold),
                    color = tint,
                    maxLines = 1,
                    modifier = Modifier
                        .background(tint.copy(alpha = 0.15f), RoundedCornerShape(WF.radius.pill))
                        .padding(horizontal = 7.dp, vertical = 3.dp),
                )
            }
            Row(
                Modifier.weight(1f),
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                Text(
                    header.title.uppercase(),
                    style = WF.type.sectionLabel,
                    color = WF.colors.ink3,
                    modifier = Modifier.weight(1f, fill = false),
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (header.dishes != null) {
                    Text(header.dishes, style = TextStyle(fontSize = 10.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink3)
                }
            }
            Text("${group.items.size}", style = WF.type.micro, color = WF.colors.ink3)
        }
        // The night's dishes, its shuffled picks marked as this week's.
        group.meal?.let(GroceryProvenance::dishLine)?.let {
            Text(
                it,
                Modifier.padding(start = 16.dp),
                style = TextStyle(fontSize = 12.sp),
                color = WF.colors.ink3,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
        }
        ListRowMenu(expanded = menu, onDismiss = { menu = false }, items = listOfNotNull(remove))
    }
}

@Composable
private fun CompletedHeaderRow(count: Int, isOpen: Boolean, onToggle: () -> Unit, onClear: (() -> Unit)?) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.canvas)
            .padding(start = 16.dp, end = 16.dp, top = 14.dp, bottom = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(
            Modifier.weight(1f).clickable(onClick = onToggle),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            DisclosureChevron(isOpen = isOpen, size = 10.dp)
            Text("COMPLETED ($count)", style = WF.type.sectionLabel, color = WF.colors.ink3)
        }
        if (onClear != null) {
            Text(
                "CLEAR",
                style = WF.type.sectionLabel,
                color = WF.colors.primary,
                modifier = Modifier.clickable(onClick = onClear),
            )
        }
    }
}

/**
 * One item row. A non-null [selected] means rows are being picked for a bulk edit: the
 * whole row toggles, and ticking, editing and the overflow are off.
 *
 * Tapping the circle ticks it off; tapping the body opens the inline editor (name plus a
 * quantity field on the right). A long-press drags it, across section headers too; the ⋮
 * overflow has Details, Move to section and Delete.
 *
 * The overflow is a menu because moving to a section needs a second choice.
 */
@Composable
private fun ListItemRow(
    item: ListItemDTO,
    isTemplate: Boolean,
    showStoreTag: Boolean,
    dots: List<String>,
    selected: Boolean?,
    onSelect: () -> Unit,
    sections: List<String>,
    onToggle: () -> Unit,
    onDetails: () -> Unit,
    onDelete: () -> Unit,
    onMoveToSection: (String?) -> Unit,
    provenance: GroceryProvenance.Line?,
    modifier: Modifier = Modifier,
    /** What is typed so far, while this row is edited in place. */
    editing: ItemEdit? = null,
    onStartEdit: () -> Unit = {},
    onChangeEdit: (name: String, quantity: String) -> Unit = { _, _ -> },
    onCommitEdit: () -> Unit = {},
    onEditDetails: () -> Unit = {},
) {
    var menu by remember { mutableStateOf(false) }
    var sectionMenu by remember { mutableStateOf(false) }
    val filled = selected ?: item.checked

    SwipeActionsRow(
        modifier = modifier,
        trailing = listOf(
            SwipeAction("Details", Icons.Filled.Tune, WF.colors.ai, onDetails),
            SwipeAction("Delete", Icons.Filled.Delete, WF.colors.danger, onDelete),
        ),
        enabled = selected == null && editing == null,
    ) {
        Row(
            Modifier
                .fillMaxWidth()
                .background(WF.colors.canvas)
                .then(if (selected != null) Modifier.selectable(selected = selected, onClick = onSelect) else Modifier)
                .heightIn(min = 52.dp)
                .padding(horizontal = 12.dp, vertical = 4.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            // The tick target is its own hit area, separate from the row body.
            Icon(
                imageVector = if (filled) Icons.Filled.CheckCircle else Icons.Filled.RadioButtonUnchecked,
                contentDescription = when {
                    selected != null -> null
                    item.checked -> "Mark as not done"
                    else -> "Mark as done"
                },
                tint = if (filled) WF.colors.primary else WF.colors.ink3,
                modifier = Modifier
                    .size(26.dp)
                    // A template's items are its starting content, not a checklist to tick off.
                    .alpha(if (isTemplate && selected == null) 0.4f else 1f)
                    .then(
                        if (selected == null) Modifier.clickable(enabled = !isTemplate, onClick = onToggle)
                        else Modifier,
                    ),
            )

            if (editing != null && selected == null) {
                InlineEditFields(editing, onChangeEdit, onCommitEdit, onEditDetails)
            } else {
                Column(
                    Modifier
                        .weight(1f)
                        .then(
                            if (selected == null) Modifier.clickable(enabled = !isTemplate, onClick = onStartEdit)
                            else Modifier,
                        ),
                    verticalArrangement = Arrangement.spacedBy(3.dp),
                ) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                        val flag = ListItemPriority.meta(item.priority)
                        if (flag.icon.isNotEmpty()) {
                            Text(flag.icon, style = TextStyle(fontSize = 13.sp))
                        }
                        Text(
                            text = item.name,
                            style = TextStyle(
                                fontSize = 16.sp,
                                fontWeight = FontWeight.SemiBold,
                                textDecoration = if (item.checked) TextDecoration.LineThrough else null,
                            ),
                            color = if (item.checked) WF.colors.ink3 else WF.colors.ink,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis,
                        )
                    }
                    provenance?.let {
                        Column {
                            Text(it.text, style = TextStyle(fontSize = 12.5.sp), color = WF.colors.ink3)
                            it.detail?.let { recipes ->
                                Text(
                                    recipes,
                                    style = TextStyle(fontSize = 12.5.sp),
                                    color = WF.colors.ink3,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                            }
                        }
                    }
                    // The pantry badge sits UNDER the name, not among the trailing chips: the
                    // row already carries meal dots, a store tag, a quantity and an avatar, and
                    // on a narrow phone a fifth chip competing for that width starved the name
                    // and wrapped it mid-word. On its own line it costs no horizontal room.
                    item.pantry?.let { hit ->
                        PantryBadgeChip(rowName = item.name, hit = hit, dimmed = item.checked)
                    }
                }

                MealDotsRow(dots)
                if (showStoreTag) {
                    item.store?.takeIf { it.isNotEmpty() }?.let { ListRowTag("🏬 $it") }
                }
                item.quantity?.takeIf { it.isNotEmpty() }?.let {
                    Text(it, style = WF.type.bodySmall, color = WF.colors.ink3)
                }
                item.assignee?.takeIf { it.avatarEmoji != null || it.colorHex != null }?.let { a ->
                    AvatarFromHex(colorHex = a.colorHex, emoji = a.avatarEmoji ?: "🙂", size = 24.dp)
                }

                if (selected == null) Box {
                    Icon(
                        Icons.Filled.MoreVert,
                        contentDescription = "Item actions",
                        tint = WF.colors.ink3,
                        modifier = Modifier.size(20.dp).clickable { menu = true },
                    )
                    ListRowMenu(
                        expanded = menu,
                        onDismiss = { menu = false },
                        items = listOf(
                            MenuAction("Details", Icons.Filled.Tune, onDetails),
                            MenuAction("Move to section", Icons.Filled.Checklist, { sectionMenu = true }),
                            MenuAction("Delete", Icons.Filled.Delete, onDelete, destructive = true),
                        ),
                    )
                    ListRowMenu(
                        expanded = sectionMenu,
                        onDismiss = { sectionMenu = false },
                        items = buildList {
                            // "No section" writes null, never a literal "Items" category.
                            add(MenuAction("No section", Icons.AutoMirrored.Filled.Undo, { onMoveToSection(null) }))
                            for (s in sections) add(MenuAction(s, Icons.Filled.Checklist, { onMoveToSection(s) }))
                        },
                    )
                }
            }
        }
    }
}

/** Name and quantity in place of the row's text. Tapping into any other field saves them. */
@Composable
private fun RowScope.InlineEditFields(
    edit: ItemEdit,
    onChange: (name: String, quantity: String) -> Unit,
    onCommit: () -> Unit,
    onDetails: () -> Unit,
) {
    val nameFocus = remember { FocusRequester() }
    val qtyFocus = remember { FocusRequester() }
    var onName by remember { mutableStateOf(false) }
    var onQty by remember { mutableStateOf(false) }
    // Both fields report unfocused before the first one gets it.
    var wasFocused by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { nameFocus.requestFocus() }
    LaunchedEffect(onName || onQty) {
        if (onName || onQty) wasFocused = true else if (wasFocused) onCommit()
    }
    ListTextField(
        value = edit.name,
        onValueChange = { onChange(it, edit.quantity) },
        placeholder = "Name",
        boxed = false,
        fontSize = 16.sp,
        imeAction = ImeAction.Next,
        capitalization = KeyboardCapitalization.Sentences,
        modifier = Modifier.weight(1f),
        focusRequester = nameFocus,
        onFocusChanged = { onName = it },
        onSubmit = { qtyFocus.requestFocus() },
    )
    ListTextField(
        value = edit.quantity,
        onValueChange = { onChange(edit.name, it) },
        placeholder = "Qty",
        boxed = false,
        fontSize = 14.sp,
        textAlign = androidx.compose.ui.text.style.TextAlign.End,
        modifier = Modifier.width(64.dp),
        focusRequester = qtyFocus,
        onFocusChanged = { onQty = it },
        onSubmit = onCommit,
    )
    Icon(
        Icons.Filled.Tune,
        contentDescription = "Details",
        tint = WF.colors.ai,
        modifier = Modifier.size(22.dp).clickable(onClick = onDetails),
    )
}

/** The add bar: above the keyboard when it is up, otherwise above whatever bar the host draws. */
@Composable
private fun AddItemBar(
    bottomBarHeight: Dp,
    name: String,
    onName: (String) -> Unit,
    quantity: String,
    onQuantity: (String) -> Unit,
    section: String?,
    sections: List<String>,
    onSection: (String?) -> Unit,
    onNewSection: () -> Unit,
    onSubmit: () -> Unit,
    onDetails: () -> Unit,
) {
    val nameFocus = remember { FocusRequester() }
    var nameFocused by remember { mutableStateOf(false) }
    var qtyFocused by remember { mutableStateOf(false) }
    // The keyboard covers the tab bar, so the two heights compete rather than add up.
    val bottomInset = WindowInsets.ime.union(WindowInsets.navigationBars.add(WindowInsets(bottom = bottomBarHeight)))
    val submit: () -> Unit = {
        onSubmit()
        nameFocus.requestFocus()
    }
    Column(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.canvas)
            .windowInsetsPadding(bottomInset.only(WindowInsetsSides.Bottom))
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        AnimatedVisibility(visible = nameFocused || qtyFocused || name.isNotEmpty() || section != null) {
            ChipFlow {
                ListChip("Auto", selected = section == null, onClick = { onSection(null) }, leading = "✨")
                for (s in sections) {
                    ListChip(s, selected = section.equals(s, ignoreCase = true), onClick = { onSection(s) })
                }
                ListChip("New", selected = false, onClick = onNewSection, leading = "+")
            }
        }
        Row(
            Modifier
                .wfField()
                .clickable(interactionSource = null, indication = null) { nameFocus.requestFocus() }
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(Icons.Filled.AddCircle, contentDescription = null, tint = WF.colors.primary, modifier = Modifier.size(24.dp))
            ListTextField(
                value = name,
                onValueChange = onName,
                placeholder = "Add item",
                boxed = false,
                modifier = Modifier.weight(1f),
                focusRequester = nameFocus,
                onFocusChanged = { nameFocused = it },
                onSubmit = submit,
            )
            ListTextField(
                value = quantity,
                onValueChange = onQuantity,
                placeholder = "Qty",
                boxed = false,
                fontSize = 15.sp,
                textAlign = androidx.compose.ui.text.style.TextAlign.End,
                modifier = Modifier.width(64.dp),
                onFocusChanged = { qtyFocused = it },
                onSubmit = submit,
            )
            Icon(
                Icons.Filled.Tune,
                contentDescription = "Add item with details",
                tint = WF.colors.ink3,
                modifier = Modifier.size(20.dp).clickable(onClick = onDetails),
            )
        }
    }
}

@Composable
private fun NewSectionDialog(message: String, onDismiss: () -> Unit, onUse: (String) -> Unit) {
    var value by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        containerColor = WF.colors.card,
        title = { Text("New section", style = WF.type.sectionTitle, color = WF.colors.ink) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(message, style = WF.type.bodySmall, color = WF.colors.ink2)
                ListTextField(value = value, onValueChange = { value = it }, placeholder = "Section name")
            }
        },
        confirmButton = {
            TextButton(enabled = value.isNotBlank(), onClick = { onUse(value.trim()) }) {
                Text("Use", color = WF.colors.primary, style = WF.type.label)
            }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = WF.colors.ink2, style = WF.type.label) }
        },
    )
}

/** A transient confirmation ("Added Butter to Dairy & Chilled"). */
@Composable
private fun ToastBanner(message: String, modifier: Modifier = Modifier) {
    val shape = RoundedCornerShape(WF.radius.pill)
    Row(
        modifier
            .padding(16.dp)
            .wfShadow1(shape)
            .background(WF.colors.card, shape)
            .border(1.dp, WF.colors.hair, shape)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Icon(Icons.Filled.CheckCircle, contentDescription = null, tint = WF.colors.primary, modifier = Modifier.size(16.dp))
        Text(message, style = WF.type.bodySmall, color = WF.colors.ink)
    }
}

/**
 * Pantry staples — assumed in the house, so the grocery list leaves them off. Tap one to
 * add it anyway.
 */
@Composable
private fun PantryStaplesPanel(
    staples: List<GroceryBoardDTO.Staple>,
    onEdit: () -> Unit,
    onAdd: (String) -> Unit,
) {
    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 10.dp)
            .background(WF.colors.panel, RoundedCornerShape(WF.radius.md))
            .border(1.dp, WF.colors.hair, RoundedCornerShape(WF.radius.md))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("PANTRY CHECK", style = WF.type.sectionLabel, color = WF.colors.ink3, modifier = Modifier.weight(1f))
            Row(
                Modifier.clickable(onClick = onEdit),
                horizontalArrangement = Arrangement.spacedBy(4.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Filled.Settings, contentDescription = null, tint = WF.colors.ai, modifier = Modifier.size(14.dp))
                Text("Edit staples", style = WF.type.caption, color = WF.colors.ai)
            }
        }
        Text(
            "These staples are assumed in the house, so they’re left off the list. Tap one to add it anyway.",
            style = WF.type.caption,
            color = WF.colors.ink2,
        )
        ChipFlow {
            for (s in staples) {
                ListChip(label = s.name, selected = false, leading = "+", onClick = { onAdd(s.name) })
            }
        }
    }
}
