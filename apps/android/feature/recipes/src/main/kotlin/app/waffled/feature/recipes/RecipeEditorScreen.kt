package app.waffled.feature.recipes

import android.net.Uri
import androidx.activity.compose.BackHandler
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.itemsIndexed
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.CheckBoxOutlineBlank
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.ContentPaste
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.DragHandle
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import app.waffled.core.design.ReorderState
import app.waffled.core.design.SegmentedRow
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledCard
import app.waffled.core.design.WaffledSwitch
import app.waffled.core.design.WaffledTextField
import app.waffled.core.design.rememberReorderState
import app.waffled.core.design.reorderHandle
import app.waffled.core.design.reorderItem
import app.waffled.core.design.wfChip
import app.waffled.core.design.wfDashedBorder
import app.waffled.core.food.CollectionDTO
import app.waffled.core.model.EmojiInput
import app.waffled.core.network.MediaImageEncoder
import app.waffled.core.network.MediaUrl
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import app.waffled.core.network.WaffledJson
import java.util.UUID
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** An import sheet to open straight away, for the To try shelf's Photo and Describe. */
enum class RecipeImportStart { Photo, Describe }

private enum class EditorSheet { Paste, Photo, Describe, Collections }

private val DraftSaver = Saver<RecipeEditorDraft, String>(
    save = { it.saved() },
    restore = { RecipeEditorDraft.restore(it) },
)
private val PinSaver = Saver<SectionPin?, String>(
    save = { pin -> pin?.let { WaffledJson.encodeToString(SectionPin.serializer(), it) }.orEmpty() },
    restore = { saved -> saved.ifEmpty { null }?.let { WaffledJson.decodeFromString(SectionPin.serializer(), it) } },
)

private val EDITOR_MAX_WIDTH = 760.dp

/** Lazy items before the first ingredient: the intro, Basics, Details and the card's title. */
private const val ITEMS_BEFORE_INGREDIENTS = 4

/** What the ingredients card lists, in order: a section heading or a row. */
private sealed interface IngredientItem {
    val key: String

    data class Heading(val run: IngredientRun, val next: String?, val divided: Boolean) : IngredientItem {
        override val key get() = HEADING + run.uids.first()
    }

    data class Row(val uid: String, val run: IngredientRun, val divided: Boolean) : IngredientItem {
        override val key get() = ROW + uid
    }

    companion object {
        const val HEADING = "section:"
        const val ROW = "ingredient:"

        fun of(runs: List<IngredientRun>): List<IngredientItem> = runs.flatMapIndexed { i, run ->
            val heading = if (run.hasHeader) listOf(Heading(run, runs.getOrNull(i + 1)?.uids?.first(), i > 0)) else emptyList()
            heading + run.uids.mapIndexed { n, uid -> Row(uid, run, divided = i > 0 && n == 0 && !run.hasHeader) }
        }
    }
}

private const val STEP = "step:"

/**
 * Create or edit a recipe, on a phone or a tablet. Everything with a rule lives in
 * [RecipeEditorDraft] and [IngredientSections]; this draws them.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RecipeEditorScreen(
    api: RecipesApi,
    modifier: Modifier = Modifier,
    /** null ⇒ creating a new recipe. */
    editing: RecipeDetailDTO? = null,
    baseUrl: String = "",
    /** "Edit, then keep" from To try: saving also takes the recipe off the shelf. */
    keepOnSave: Boolean = false,
    /** For a new recipe: the import sheet to open first. */
    startImport: RecipeImportStart? = null,
    /** Told about a save, so the shelves and the recipe page refetch. */
    refreshBus: RefreshBus? = null,
    onCancel: () -> Unit = {},
    onSaved: (RecipeSummary) -> Unit = {},
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val uid = remember { { UUID.randomUUID().toString() } }

    fun freshDraft() =
        if (editing == null) RecipeEditorDraft.create(uid) else RecipeEditorDraft.edit(editing, uid, keepOnSave)
    val firstSheet = when (startImport.takeIf { editing == null }) {
        RecipeImportStart.Photo -> EditorSheet.Photo
        RecipeImportStart.Describe -> EditorSheet.Describe
        null -> null
    }

    var draft by rememberSaveable(editing?.recipe?.id, stateSaver = DraftSaver) { mutableStateOf(freshDraft()) }
    var saving by remember { mutableStateOf(false) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var usedSections by remember { mutableStateOf(emptyList<String>()) }
    var collections by remember { mutableStateOf(emptyList<CollectionDTO>()) }
    var ingestConfig by remember { mutableStateOf<RecipeIngestConfig?>(null) }
    var suggestions by remember { mutableStateOf<RecipeSuggestions?>(null) }
    var suggesting by remember { mutableStateOf(false) }
    var newSection by remember { mutableStateOf<String?>(null) }
    var pinned by rememberSaveable(stateSaver = PinSaver) { mutableStateOf<SectionPin?>(null) }
    var uploadingPhoto by remember { mutableStateOf(false) }
    val isCreating = draft.creating
    var sheet by rememberSaveable { mutableStateOf(firstSheet) }

    // A host may keep a closed screen's saved state, and the next "New recipe" must not open
    // on this one's draft. Every way out goes through here.
    fun close(out: () -> Unit) {
        draft = freshDraft()
        pinned = null
        sheet = firstSheet
        out()
    }
    // Leaving mid-save would hide whether it worked.
    BackHandler { if (!saving) close(onCancel) }

    val titleFocus = if (isCreating && startImport == null) rememberInitialFocus() else null

    LaunchedEffect(Unit) { usedSections = runCatching { api.sections() }.getOrNull().orEmpty() }
    // Names for the Collections chips. One made in the sheet is new, so ask again when it closes.
    LaunchedEffect(sheet == EditorSheet.Collections) {
        if (sheet != EditorSheet.Collections) runCatching { api.food.collections() }.onSuccess { collections = it }
    }
    // Which AI import paths this household can use. A failure leaves only "Paste markdown".
    LaunchedEffect(isCreating) {
        if (isCreating) ingestConfig = runCatching { api.ingestConfig() }.getOrNull()
    }

    // Debounced AI Details auto-fill, restarted whenever the recipe's shape changes.
    // `suggestMetadata` never throws — no provider means no suggestions, not an error.
    val signature = remember(draft.title, draft.ingredients, draft.steps) {
        draft.title + "|" + draft.ingredients.joinToString { it.name } + "|" +
            draft.steps.joinToString { it.instruction }
    }
    LaunchedEffect(signature) {
        suggesting = false
        val named = draft.ingredients.filterNot { it.isBlank }
        if (draft.title.trim().length < 3 || named.isEmpty()) return@LaunchedEffect
        delay(1200)
        suggesting = true
        api.suggestMetadata(
            draft.title.trim(),
            named.map { it.name },
            draft.steps.filterNot { it.isBlank }.map { it.instruction },
        )?.let { suggestions = suggestions?.refreshed(it) ?: RecipeSuggestions(it) }
        suggesting = false
    }

    val photoPicker = rememberLauncherForActivityResult(
        ActivityResultContracts.PickVisualMedia(),
    ) { uri: Uri? ->
        if (uri == null) return@rememberLauncherForActivityResult
        uploadingPhoto = true
        errorText = null
        scope.launch {
            // Encoded with the SHARED encoder — it downscales, walks a JPEG quality ladder
            // and stays under the server's 10 MB cap. Never roll another one.
            val encoded = runCatching {
                withContext(Dispatchers.IO) { MediaImageEncoder.encode(context, uri) }
            }.getOrNull()
            if (encoded == null) {
                errorText = "That image is too large to upload. Try a smaller photo."
            } else {
                val up = runCatching { api.uploadMedia(encoded.base64, encoded.contentType) }.getOrNull()
                if (up == null) {
                    errorText = "Couldn’t upload that photo."
                } else {
                    draft = draft.copy(
                        storageKey = up.key,
                        contentType = up.contentType,
                        imageUrl = up.url,
                    )
                }
            }
            uploadingPhoto = false
        }
    }

    // ---- ingredient rows and their dragging ----

    val listState = rememberLazyListState()
    val runs = remember(draft.ingredients, pinned) { IngredientSections.runs(draft.ingredients, pinned) }
    val ingredientItems = remember(runs) { IngredientItem.of(runs) }
    val byUid = remember(draft.ingredients) { draft.ingredients.withIndex().associate { it.value.uid to it.index } }
    val named = remember(draft.ingredients) { draft.ingredients.filterNot { it.isBlank } }
    val sectionNames = remember(usedSections) { IngredientSections.names(usedSections) }
    var focusAmount by remember { mutableStateOf<String?>(null) }

    fun save() {
        draft.unreadableAmount?.let { row ->
            errorText = "Can’t read the amount “${row.amount.trim()}” for ${row.name.trim()}. Use a number like 1.5 or 1 1/2."
            focusAmount = row.uid
            return
        }
        saving = true
        errorText = null
        scope.launch {
            val id = draft.editingId
            val body = draft.body()
            val saved = withContext(NonCancellable) {
                runCatching { if (id == null) api.createRecipe(body) else api.saveRecipeContent(id, body) }
                    .onSuccess { refreshBus?.bump(RefreshDomain.Meals) }
                    .getOrNull()
            }
            ensureActive()
            saving = false
            if (saved == null) {
                errorText = "Couldn’t save the recipe — please try again."
            } else {
                close { onSaved(saved) }
            }
        }
    }

    // The list keeps its first visible row in place by key, so a drag that moves that row
    // would scroll the page along with it.
    fun holdScroll(vararg keys: String) {
        val first = listState.layoutInfo.visibleItemsInfo.firstOrNull { it.index == listState.firstVisibleItemIndex }?.key
        if (first in keys) listState.requestScrollToItem(listState.firstVisibleItemIndex, listState.firstVisibleItemScrollOffset)
    }

    val ingredientDrag = rememberReorderState(
        listState,
        canPass = { it is String && (it.startsWith(IngredientItem.ROW) || it.startsWith(IngredientItem.HEADING)) },
    ) { from, to ->
        from as String
        to as String
        holdScroll(from, to)
        val header = to.startsWith(IngredientItem.HEADING)
        val over = to.removePrefix(if (header) IngredientItem.HEADING else IngredientItem.ROW)
        val (rows, pin) = IngredientSections.dragged(draft.ingredients, pinned, from.removePrefix(IngredientItem.ROW), over, header)
        pinned = pin
        draft = draft.copy(ingredients = rows)
    }
    val stepDrag = rememberReorderState(listState, canPass = { it is String && it.startsWith(STEP) }) { from, to ->
        from as String
        to as String
        holdScroll(from, to)
        draft = draft.copy(steps = draft.steps.dragged(from.removePrefix(STEP), to.removePrefix(STEP)))
    }

    fun addIngredient() {
        val id = uid()
        draft = draft.copy(ingredients = IngredientSections.added(draft.ingredients, id))
        focusAmount = id
    }

    // Return on a row goes to the next one's amount, adding a row past the last.
    fun advance(from: String) {
        val next = draft.ingredients.getOrNull(draft.ingredients.indexOfFirst { it.uid == from } + 1)
        if (next == null) addIngredient() else focusAmount = next.uid
    }

    // A row off screen isn't composed, so bring it in. One that is on screen has taken the
    // focus and cleared the request within those two frames, which ends this.
    LaunchedEffect(focusAmount) {
        val key = IngredientItem.ROW + (focusAmount ?: return@LaunchedEffect)
        repeat(2) { withFrameNanos { } }
        val index = IngredientItem.of(IngredientSections.runs(draft.ingredients, pinned)).indexOfFirst { it.key == key }
        val shown = listState.layoutInfo.visibleItemsInfo.any { it.key == key }
        if (index >= 0 && !shown) listState.animateScrollToItem(ITEMS_BEFORE_INGREDIENTS + index)
    }

    fun deleteIngredient(id: String, run: IngredientRun) {
        pinned = pinned?.without(id, run)
        val next = draft.ingredients.filterNot { it.uid == id }
        draft = draft.copy(
            ingredients = next.ifEmpty { listOf(EditIngredient(uid())) },
            // A step pointing at a deleted row would compose a blank line.
            steps = draft.steps.map { s -> s.copy(picks = s.picks.filterNot { it.ingredientUid == id }) },
        )
    }

    fun moveIngredient(id: String, delta: Int) {
        val rows = IngredientSections.moved(draft.ingredients, id, delta)
        pinned = pinned?.moved(id, delta, runs, rows)
        draft = draft.copy(ingredients = rows)
    }

    Column(
        modifier
            .fillMaxSize()
            .background(WF.colors.canvas)
            .recalculateWindowInsets()
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        EditorTopBar(
            title = if (isCreating) "New recipe" else if (keepOnSave) "Edit, then keep" else "Edit recipe",
            saving = saving,
            // Saving before the upload lands would leave the photo out.
            canSave = draft.canSave && !saving && !uploadingPhoto,
            onCancel = { close(onCancel) },
            onSave = { save() },
        )
        // Outside the list, so a failed save is seen from anywhere in the form.
        errorText?.let {
            Text(
                it,
                Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 6.dp),
                style = WF.type.size(13.sp, FontWeight.SemiBold),
                color = WF.colors.primaryD,
            )
        }

        LazyColumn(
            state = listState,
            contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 40.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            item(key = "intro") {
                EditorSection {
                    if (isCreating) ImportBar(ingestConfig) { sheet = it }
                    ToTryCard(draft.saveToTry) { draft = draft.copy(saveToTry = it) }
                    if (!isCreating && keepOnSave) {
                        Text(
                            "Saving replaces the imported version and keeps it in your cookbook. The source link is kept.",
                            style = WF.type.size(13.sp),
                            color = WF.colors.ink2,
                        )
                    }
                }
            }

            item(key = "basics") {
                EditorSection {
                    EditorCard("Basics") {
                        BasicsFields(
                            draft = draft,
                            suggestedCourse = suggestions?.course(draft),
                            titleFocus = titleFocus,
                            onTitleDone = { focusAmount = draft.ingredients.firstOrNull()?.uid },
                            onDismissCourse = { suggestions = suggestions?.dismiss("course") },
                            onChange = { draft = it },
                        )
                    }
                }
            }

            item(key = "details") {
                EditorSection {
                    EditorCard("Details") {
                        DetailsFields(
                            draft = draft,
                            suggestions = suggestions,
                            suggesting = suggesting,
                            onSuggestions = { suggestions = it },
                            onChange = { draft = it },
                        )
                        CollectionsField(
                            ids = draft.collectionIds,
                            collections = collections,
                            onRemove = { id -> draft = draft.copy(collectionIds = draft.collectionIds.orEmpty() - id) },
                            onAdd = { sheet = EditorSheet.Collections },
                        )
                        PhotoField(
                            link = draft.imageUrl,
                            resolvedUrl = MediaUrl.resolve(draft.imageUrl, baseUrl),
                            cacheKey = MediaUrl.cacheKey(draft.imageUrl),
                            uploading = uploadingPhoto,
                            onLink = { draft = draft.withImageLink(it) },
                            onPick = {
                                photoPicker.launch(
                                    PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly),
                                )
                            },
                        )
                    }
                }
            }

            // Ingredients and steps are items of this list, not of a card, so they can be
            // dragged; each draws its slice of the card behind it.
            item(key = "ingredients:title") { CardSlice(CardEdge.Top) { CardTitle("Ingredients") } }
            items(ingredientItems, key = { it.key }, contentType = { it::class }) { item ->
                when (item) {
                    is IngredientItem.Heading -> CardSlice(CardEdge.Middle) {
                        val first = item.run.uids.first()
                        SectionDivider(item.divided)
                        SectionInput(
                            value = item.run.section,
                            options = sectionNames,
                            autoFocus = first == newSection,
                            onFocused = { newSection = null },
                            onChange = {
                                pinned = SectionPin(first, item.next)
                                draft = draft.copy(ingredients = IngredientSections.rename(draft.ingredients, item.run, it))
                            },
                        )
                    }

                    is IngredientItem.Row -> CardSlice(CardEdge.Middle, ingredientDrag, item.key) {
                        val i = byUid[item.uid] ?: return@CardSlice
                        SectionDivider(item.divided)
                        IngredientRowView(
                            ingredient = draft.ingredients[i],
                            controls = EditorRowControls(
                                canMoveUp = i > 0,
                                canMoveDown = i < draft.ingredients.lastIndex,
                                onMoveUp = { moveIngredient(item.uid, -1) },
                                onMoveDown = { moveIngredient(item.uid, 1) },
                                onDelete = { deleteIngredient(item.uid, item.run) },
                            ),
                            grip = { DragGrip(ingredientDrag, item.key) },
                            focusAmount = focusAmount == item.uid,
                            onAmountFocused = { focusAmount = null },
                            onAdvance = { advance(item.uid) },
                            onChange = { updated ->
                                draft = draft.copy(
                                    ingredients = draft.ingredients.map { if (it.uid == item.uid) updated else it },
                                )
                            },
                        )
                    }
                }
            }
            item(key = "ingredients:add") {
                CardSlice(CardEdge.Bottom) {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        AddRowButton("Add ingredient", onClick = { addIngredient() })
                        AddRowButton("Add section", outlined = true) {
                            val row = EditIngredient(uid())
                            draft = draft.copy(ingredients = draft.ingredients + row)
                            newSection = row.uid
                            pinned = SectionPin(row.uid)
                        }
                    }
                }
            }

            item(key = "method:title") { CardSlice(CardEdge.Top) { CardTitle("Method") } }
            itemsIndexed(draft.steps, key = { _, step -> STEP + step.uid }) { i, step ->
                CardSlice(CardEdge.Middle, stepDrag, STEP + step.uid) {
                    MethodStepRow(
                        number = i + 1,
                        step = step,
                        ingredients = named,
                        controls = EditorRowControls(
                            canMoveUp = i > 0,
                            canMoveDown = i < draft.steps.lastIndex,
                            onMoveUp = { draft = draft.copy(steps = draft.steps.swapped(i, i - 1)) },
                            onMoveDown = { draft = draft.copy(steps = draft.steps.swapped(i, i + 1)) },
                            onDelete = {
                                val next = draft.steps.filterNot { it.uid == step.uid }
                                draft = draft.copy(steps = next.ifEmpty { listOf(EditStep(uid())) })
                            },
                        ),
                        grip = { DragGrip(stepDrag, STEP + step.uid) },
                        onChange = { updated ->
                            draft = draft.copy(steps = draft.steps.map { if (it.uid == step.uid) updated else it })
                        },
                    )
                }
            }
            item(key = "method:add") {
                CardSlice(CardEdge.Bottom) {
                    AddRowButton("Add step") { draft = draft.copy(steps = draft.steps + EditStep(uid())) }
                }
            }

            item(key = "notes") {
                EditorSection {
                    EditorCard("Notes") {
                        WaffledTextField(
                            value = draft.notes,
                            onValueChange = { draft = draft.copy(notes = it) },
                            placeholder = "Anything worth remembering…",
                            fill = WF.colors.panel,
                            singleLine = false,
                            minHeight = 80.dp,
                        )
                    }
                }
            }
        }
    }

    val closeSheet = { sheet = null }
    val fill = { parsed: ParsedRecipe ->
        draft = RecipeEditorDraft.hydrated(draft, parsed, uid)
        pinned = null
        sheet = null
    }
    when (sheet) {
        EditorSheet.Paste -> PasteMarkdownSheet(api, closeSheet, fill)
        EditorSheet.Photo -> PhotoImportSheet(api, closeSheet, fill)
        EditorSheet.Describe -> DescribeRecipeSheet(api, closeSheet, fill)
        EditorSheet.Collections -> AddToCollectionSheet(
            food = api.food,
            recipeId = null,
            recipeTitle = draft.title.ifBlank { "This recipe" },
            selected = draft.collectionIds.orEmpty(),
            onChange = { draft = draft.copy(collectionIds = it) },
            onDismiss = closeSheet,
        )

        null -> Unit
    }
}

// ---- the page's parts --------------------------------------------------------

@Composable
private fun EditorTopBar(title: String, saving: Boolean, canSave: Boolean, onCancel: () -> Unit, onSave: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(horizontal = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        TextButton(onCancel, enabled = !saving) {
            Text("Cancel", style = WF.type.size(15.sp), color = if (saving) WF.colors.ink3 else WF.colors.ink2)
        }
        Text(
            title,
            Modifier.weight(1f),
            style = WF.type.size(16.sp, FontWeight.Bold),
            color = WF.colors.ink,
            textAlign = TextAlign.Center,
        )
        TextButton(onSave, enabled = canSave) {
            Text(
                if (saving) "Saving…" else "Save",
                style = WF.type.size(15.sp, FontWeight.SemiBold),
                color = if (canSave) WF.colors.primaryD else WF.colors.ink3,
            )
        }
    }
}

/** One or more whole cards in the list, at the form's width. */
@Composable
private fun EditorSection(content: @Composable ColumnScope.() -> Unit) {
    Column(
        Modifier.widthIn(max = EDITOR_MAX_WIDTH).fillMaxWidth().padding(bottom = 16.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
        content = content,
    )
}

private enum class CardEdge { Top, Middle, Bottom }

/**
 * A list item drawn as a piece of one card. While dragged, the content floats and the card
 * behind it stays, so no hole opens.
 */
@Composable
private fun CardSlice(
    edge: CardEdge,
    drag: ReorderState? = null,
    key: String = "",
    content: @Composable ColumnScope.() -> Unit,
) {
    val r = WF.radius.lg
    val dragging = drag != null && drag.draggingKey == key
    val shape = when (edge) {
        CardEdge.Top -> RoundedCornerShape(topStart = r, topEnd = r)
        CardEdge.Middle -> RectangleShape
        CardEdge.Bottom -> RoundedCornerShape(bottomStart = r, bottomEnd = r)
    }
    Box(
        Modifier
            .zIndex(if (dragging) 1f else 0f)
            .widthIn(max = EDITOR_MAX_WIDTH)
            .fillMaxWidth()
            .padding(bottom = if (edge == CardEdge.Bottom) 16.dp else 0.dp)
            .background(WF.colors.card, shape),
    ) {
        Column(
            Modifier
                .then(if (drag != null) Modifier.reorderItem(drag, key) else Modifier)
                .then(if (dragging) Modifier.background(WF.colors.card, RoundedCornerShape(WF.radius.sm)) else Modifier)
                .fillMaxWidth()
                .padding(
                    start = 16.dp,
                    end = 16.dp,
                    top = if (edge == CardEdge.Top) 16.dp else 5.dp,
                    bottom = if (edge == CardEdge.Bottom) 16.dp else 5.dp,
                ),
            verticalArrangement = Arrangement.spacedBy(10.dp),
            content = content,
        )
    }
}

@Composable
private fun CardTitle(text: String) =
    Text(text, style = WF.type.size(16.sp, FontWeight.Bold), color = WF.colors.ink)

@Composable
private fun SectionDivider(shown: Boolean) {
    if (shown) HorizontalDivider(Modifier.padding(vertical = 4.dp), color = WF.colors.hair)
}

/** Starts the drag at once: a long press would fight the text fields beside it. */
@Composable
private fun DragGrip(drag: ReorderState, key: String) {
    Box(
        Modifier.size(width = 32.dp, height = 44.dp).reorderHandle(drag, key, longPress = false),
        contentAlignment = Alignment.Center,
    ) {
        // No description: TalkBack moves a row with the arrows beside it.
        Icon(Icons.Filled.DragHandle, null, tint = WF.colors.ink3, modifier = Modifier.size(20.dp))
    }
}

/** Paste-markdown is always offered; the AI ones only when the household's provider can. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ImportBar(config: RecipeIngestConfig?, onOpen: (EditorSheet) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            "Build it by hand, or start from…",
            style = WF.type.size(13.sp, FontWeight.Bold),
            color = WF.colors.ink3,
        )
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (config?.vision == true) {
                OutlinePill("From a photo", Icons.Filled.CameraAlt) { onOpen(EditorSheet.Photo) }
            }
            if (config?.text == true) OutlinePill("Describe it", Icons.Filled.Mic) { onOpen(EditorSheet.Describe) }
            OutlinePill("Paste markdown", Icons.Filled.ContentPaste) { onOpen(EditorSheet.Paste) }
        }
    }
}

@Composable
private fun ToTryCard(on: Boolean, onChange: (Boolean) -> Unit) = WaffledCard {
    Row(
        Modifier.fillMaxWidth().toggleable(on, role = Role.Switch, onValueChange = onChange),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            Text("Save to To try", style = WF.type.size(15.sp, FontWeight.SemiBold), color = WF.colors.ink)
            Text(
                if (on) "It waits on the To try shelf until you cook it and keep it."
                else "It goes straight into your cookbook.",
                style = WF.type.size(13.sp),
                color = WF.colors.ink2,
            )
        }
        WaffledSwitch(checked = on, onCheckedChange = null)
    }
}

@Composable
private fun BasicsFields(
    draft: RecipeEditorDraft,
    suggestedCourse: String?,
    titleFocus: FocusRequester?,
    onTitleDone: () -> Unit,
    onDismissCourse: () -> Unit,
    onChange: (RecipeEditorDraft) -> Unit,
) {
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        WaffledTextField(
            value = draft.emoji,
            onValueChange = { onChange(draft.copy(emoji = EmojiInput.clamp(it))) },
            label = "EMOJI",
            placeholder = "🍽️",
            modifier = Modifier.width(74.dp),
            fill = WF.colors.panel,
        )
        WaffledTextField(
            value = draft.title,
            onValueChange = { onChange(draft.copy(title = it)) },
            label = "TITLE",
            placeholder = "Recipe title",
            modifier = Modifier.weight(1f).then(
                if (titleFocus != null) Modifier.focusRequester(titleFocus) else Modifier,
            ),
            fill = WF.colors.panel,
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.Sentences,
                imeAction = ImeAction.Next,
            ),
            keyboardActions = KeyboardActions(onNext = { onTitleDone() }),
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        FieldLabel("COURSE")
        SegmentedRow(
            options = RecipeCourses.ALL.map { it.second },
            selectedIndex = RecipeCourses.ALL.indexOfFirst { it.first == draft.course },
            onSelect = { onChange(draft.withCourse(RecipeCourses.ALL[it].first)) },
        )
        if (suggestedCourse != null) {
            SuggestionChip(RecipeCourses.label(suggestedCourse), onDismiss = onDismissCourse) {
                onChange(draft.withCourse(suggestedCourse))
            }
        }
    }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        NumberField("SERVINGS", draft.servings, Modifier.weight(1f)) { onChange(draft.copy(servings = it)) }
        NumberField("PREP (MIN)", draft.prep, Modifier.weight(1f)) { onChange(draft.copy(prep = it)) }
        NumberField("COOK (MIN)", draft.cook, Modifier.weight(1f)) { onChange(draft.copy(cook = it)) }
    }
}

@Composable
private fun DetailsFields(
    draft: RecipeEditorDraft,
    suggestions: RecipeSuggestions?,
    suggesting: Boolean,
    onSuggestions: (RecipeSuggestions?) -> Unit,
    onChange: (RecipeEditorDraft) -> Unit,
) {
    if (suggesting) {
        DetailsHint("✨ Thinking…")
    } else if (suggestions != null && suggestions.any(draft)) {
        DetailsHint("✨ Keep all suggestions") {
            onChange(suggestions.keepAll(draft))
            onSuggestions(null)
        }
    }
    val fields = RecipeEditorDraft.SCALAR_FIELDS + SOURCE_FIELD
    BoxWithConstraints(Modifier.fillMaxWidth()) {
        val columns = ((maxWidth + 12.dp) / 162.dp).toInt().coerceIn(1, 4)
        Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
            for (row in fields.chunked(columns)) {
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (field in row) {
                        val source = field === SOURCE_FIELD
                        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                            fun set(v: String) =
                                onChange(if (source) draft.copy(source = v) else draft.copy(meta = draft.meta + (field.key to v)))
                            WaffledTextField(
                                value = if (source) draft.source else draft.meta[field.key].orEmpty(),
                                onValueChange = { v -> set(v) },
                                label = field.label,
                                placeholder = field.placeholder,
                                fill = WF.colors.panel,
                                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Next),
                            )
                            suggestions?.scalar(draft, field.key)?.let { value ->
                                SuggestionChip(value, onDismiss = { onSuggestions(suggestions.dismiss(field.key)) }) { set(value) }
                            }
                        }
                    }
                    repeat(columns - row.size) { Spacer(Modifier.weight(1f)) }
                }
            }
        }
    }
    ChipEditorField(
        label = "DIETARY",
        items = draft.dietary,
        placeholder = "gluten-free, vegan…",
        suggestions = suggestions?.dietary(draft).orEmpty(),
        onDismiss = { onSuggestions(suggestions?.dismiss("dietary:$it")) },
        onChange = { onChange(draft.copy(dietary = it)) },
    )
    ChipEditorField(
        label = "VEGETABLES",
        items = draft.vegetables,
        placeholder = "spinach, tomato…",
        suggestions = suggestions?.vegetables(draft).orEmpty(),
        onDismiss = { onSuggestions(suggestions?.dismiss("veg:$it")) },
        onChange = { onChange(draft.copy(vegetables = it)) },
    )
    ChipEditorField(
        label = "TAGS",
        items = draft.tags,
        placeholder = "family-favorite…",
        suggestions = suggestions?.tags(draft).orEmpty(),
        onDismiss = { onSuggestions(suggestions?.dismiss("tag:$it")) },
        onChange = { onChange(draft.copy(tags = it)) },
    )
}

private val SOURCE_FIELD = ScalarField("source", "SOURCE", "NYT Cooking, Grandma…")

/** The recipe's collections as removable chips. Hidden when it came without them. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CollectionsField(
    ids: List<String>?,
    collections: List<CollectionDTO>,
    onRemove: (String) -> Unit,
    onAdd: () -> Unit,
) {
    if (ids == null) return
    Column(verticalArrangement = Arrangement.spacedBy(7.dp)) {
        FieldLabel("COLLECTIONS")
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            verticalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            for (id in ids) {
                val c = collections.firstOrNull { it.id == id }
                TagChip("${c?.emoji ?: "📁"} ${c?.name ?: "Collection"}", onRemove = { onRemove(id) })
            }
            AddRowButton("Add to collection", onClick = onAdd)
        }
    }
}

@Composable
private fun FieldLabel(text: String) = Text(text, style = WF.type.micro, color = WF.colors.ink2)

/** The move/delete cluster every editable row carries. */
@androidx.compose.runtime.Immutable
data class EditorRowControls(
    val canMoveUp: Boolean,
    val canMoveDown: Boolean,
    val onMoveUp: () -> Unit,
    val onMoveDown: () -> Unit,
    val onDelete: () -> Unit,
)

/** One editable ingredient: amount, unit, name and prep note, with a [grip] to drag it by. */
@Composable
fun IngredientRowView(
    ingredient: EditIngredient,
    controls: EditorRowControls,
    onChange: (EditIngredient) -> Unit,
    modifier: Modifier = Modifier,
    grip: @Composable () -> Unit = {},
    /** Put the cursor in the amount; [onAmountFocused] says it is there. */
    focusAmount: Boolean = false,
    onAmountFocused: () -> Unit = {},
    /** The keyboard's Next on any field after the amount. */
    onAdvance: () -> Unit = {},
) {
    val amount = remember { FocusRequester() }
    LaunchedEffect(focusAmount) {
        if (!focusAmount) return@LaunchedEffect
        // Asking before the row is laid out is ignored.
        withFrameNanos { }
        runCatching { amount.requestFocus() }
        onAmountFocused()
    }
    val next = KeyboardOptions(imeAction = ImeAction.Next)
    val advance = KeyboardActions(onNext = { onAdvance() })
    Column(
        modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            grip()
            WaffledTextField(
                value = ingredient.amount,
                onValueChange = { onChange(ingredient.copy(amount = it)) },
                placeholder = "2",
                fill = WF.colors.panel,
                modifier = Modifier.width(60.dp).focusRequester(amount),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Next),
            )
            WaffledTextField(
                value = ingredient.unit,
                onValueChange = { onChange(ingredient.copy(unit = it)) },
                placeholder = "cups",
                fill = WF.colors.panel,
                modifier = Modifier.width(76.dp),
                keyboardOptions = next,
                keyboardActions = advance,
            )
            WaffledTextField(
                value = ingredient.name,
                onValueChange = { onChange(ingredient.copy(name = it)) },
                placeholder = "ingredient",
                fill = WF.colors.panel,
                modifier = Modifier.weight(1f),
                keyboardOptions = next,
                keyboardActions = advance,
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            WaffledTextField(
                value = ingredient.prepNote,
                onValueChange = { onChange(ingredient.copy(prepNote = it)) },
                placeholder = "diced (optional)",
                fill = WF.colors.panel,
                modifier = Modifier.weight(1f),
                keyboardOptions = next,
                keyboardActions = advance,
            )
            RowControls(controls)
        }
    }
}

/**
 * A run's section heading: free text, with matching names offered while it is focused.
 *
 * Not a picker: sections are free text server-side, and a closed list would make
 * "For the slaw" impossible to type.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun SectionInput(
    value: String,
    options: List<String>,
    onChange: (String) -> Unit,
    modifier: Modifier = Modifier,
    /** For a section just added: focus the empty heading so it can be named right away. */
    autoFocus: Boolean = false,
    onFocused: () -> Unit = {},
) {
    val focusManager = LocalFocusManager.current
    val focus = remember { FocusRequester() }
    LaunchedEffect(autoFocus) {
        if (!autoFocus) return@LaunchedEffect
        // Asking before the heading is laid out is ignored.
        withFrameNanos { }
        runCatching { focus.requestFocus() }
        onFocused()
    }
    var focused by remember { mutableStateOf(false) }
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        WaffledTextField(
            value = value,
            onValueChange = onChange,
            placeholder = "Section name",
            fill = WF.colors.panel,
            modifier = Modifier.focusRequester(focus).onFocusChanged { focused = it.hasFocus },
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.Words,
                imeAction = ImeAction.Done,
            ),
            keyboardActions = KeyboardActions(onDone = { focusManager.clearFocus() }),
        )
        val matches = if (focused) IngredientSections.matches(options, value) else emptyList()
        if (matches.isNotEmpty()) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalArrangement = Arrangement.spacedBy(6.dp),
            ) {
                for (name in matches) {
                    Text(
                        text = name,
                        modifier = Modifier
                            .wfChip(name.equals(value, ignoreCase = true))
                            .clickable {
                                onChange(name)
                                focusManager.clearFocus()
                            }
                            .padding(horizontal = 10.dp, vertical = 5.dp),
                        style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold),
                        color = WF.colors.ink2,
                    )
                }
            }
        }
    }
}

/** One editable method step: the instruction, its per-step ingredients, and its timer. */
@Composable
fun MethodStepRow(
    number: Int,
    step: EditStep,
    ingredients: List<EditIngredient>,
    controls: EditorRowControls,
    onChange: (EditStep) -> Unit,
    modifier: Modifier = Modifier,
    grip: @Composable () -> Unit = {},
) {
    Column(
        modifier.fillMaxWidth().padding(bottom = 6.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
            grip()
            Box(
                Modifier.size(28.dp).background(WF.colors.panel, CircleShape),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    "$number",
                    style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold),
                    color = WF.colors.ink2,
                )
            }
            Spacer(Modifier.weight(1f))
            RowControls(controls)
        }
        WaffledTextField(
            value = step.instruction,
            onValueChange = { onChange(step.copy(instruction = it)) },
            placeholder = "Describe this step…",
            fill = WF.colors.panel,
            singleLine = false,
            minHeight = 60.dp,
        )
        StepTagSection(step = step, ingredients = ingredients, onChange = onChange)
        StepTimerRow(step, onChange)
    }
}

/** "Add timer", or the running total with its minutes and seconds. */
@Composable
private fun StepTimerRow(step: EditStep, onChange: (EditStep) -> Unit) {
    val total = step.timerSeconds
    val pill = RoundedCornerShape(WF.radius.pill)
    val label = TextStyle(fontSize = 12.5.sp, fontWeight = FontWeight.Bold)
    if (total == null) {
        Text(
            "⏱ Add timer",
            Modifier
                .wfDashedBorder(WF.colors.primaryD.copy(alpha = 0.5f), WF.radius.pill, 1.2.dp)
                .clip(pill)
                .clickable { onChange(step.copy(timerSeconds = 60)) }
                .padding(horizontal = 11.dp, vertical = 7.dp),
            style = label,
            color = WF.colors.primaryD,
        )
        return
    }
    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
        Text(
            "⏱ ${CookTimer.mmss(total)}",
            Modifier
                .background(WF.colors.primary.copy(alpha = 0.12f), pill)
                .padding(horizontal = 11.dp, vertical = 7.dp),
            style = label,
            color = WF.colors.primaryD,
        )
        TimerPart("min", total / 60) { onChange(step.withTimerMinutes(it)) }
        TimerPart("sec", total % 60) { onChange(step.withTimerSeconds(it)) }
        Spacer(Modifier.weight(1f))
        Icon(
            Icons.Filled.Close,
            "Remove timer",
            tint = WF.colors.ink3,
            modifier = Modifier.size(32.dp).clip(CircleShape).clickable { onChange(step.copy(timerSeconds = null)) }
                .padding(9.dp),
        )
    }
}

@Composable
private fun TimerPart(unit: String, value: Int, onChange: (Int) -> Unit) {
    // Holds what is typed, so clearing "5" to type "12" passes through empty rather than 0.
    var text by remember { mutableStateOf(value.toString()) }
    LaunchedEffect(value) { if ((text.toIntOrNull() ?: 0) != value) text = value.toString() }
    WaffledTextField(
        value = text,
        onValueChange = {
            text = it.filter(Char::isDigit).take(3)
            text.toIntOrNull()?.let(onChange)
        },
        modifier = Modifier.width(56.dp),
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
    )
    Text(unit, style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink3)
}

/**
 * The ingredients used at this step, each with its own amount: half the soy sauce here,
 * the rest later. The chips read; the sheet behind them edits.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun StepTagSection(
    step: EditStep,
    ingredients: List<EditIngredient>,
    onChange: (EditStep) -> Unit,
    modifier: Modifier = Modifier,
) {
    var tagging by rememberSaveable { mutableStateOf(false) }
    val pill = RoundedCornerShape(WF.radius.pill)
    FlowRow(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(7.dp),
        verticalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Text(
            "＋ Tag ingredient",
            Modifier
                .border(1.dp, WF.colors.hair, pill)
                .clip(pill)
                .clickable { tagging = true }
                .padding(horizontal = 11.dp, vertical = 6.dp),
            style = TextStyle(fontSize = 12.5.sp, fontWeight = FontWeight.Bold),
            color = WF.colors.ink2,
        )
        for (pick in step.picks) {
            val name = ingredients.firstOrNull { it.uid == pick.ingredientUid }?.name ?: continue
            val amount = pick.amount.trim()
            Text(
                if (amount.isEmpty()) "● $name" else "● $name · $amount",
                Modifier
                    .background(WF.colors.success.copy(alpha = 0.12f), pill)
                    .clip(pill)
                    .clickable { tagging = true }
                    .padding(horizontal = 11.dp, vertical = 6.dp),
                style = TextStyle(fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.success,
            )
        }
        step.extra.forEachIndexed { i, line ->
            TagChip(line, onRemove = { onChange(step.copy(extra = step.extra.filterIndexed { n, _ -> n != i })) })
        }
    }
    if (tagging) {
        TagIngredientsSheet(step, ingredients, onChange, onDismiss = { tagging = false })
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TagIngredientsSheet(
    step: EditStep,
    ingredients: List<EditIngredient>,
    onChange: (EditStep) -> Unit,
    onDismiss: () -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = WF.colors.canvas,
    ) {
        Column(
            Modifier.verticalScroll(rememberScrollState()).padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Text("Tag ingredients", Modifier.weight(1f), style = WF.type.title, color = WF.colors.ink)
                Text(
                    "Done",
                    Modifier.clickable(onClick = onDismiss).padding(vertical = 8.dp),
                    style = WF.type.label,
                    color = WF.colors.primary,
                )
            }
            if (ingredients.isEmpty()) {
                Text("Add ingredients above first.", style = WF.type.body, color = WF.colors.ink3)
            }
            for (ing in ingredients) {
                val pick = step.picks.firstOrNull { it.ingredientUid == ing.uid }
                Row(
                    Modifier.fillMaxWidth().heightIn(min = 48.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Row(
                        Modifier.weight(1f).toggleable(value = pick != null, role = Role.Checkbox) {
                            onChange(step.toggled(ing))
                        },
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            if (pick != null) Icons.Filled.CheckBox else Icons.Filled.CheckBoxOutlineBlank,
                            null,
                            tint = if (pick != null) WF.colors.primary else WF.colors.ink3,
                            modifier = Modifier.size(22.dp),
                        )
                        Text(
                            ing.name,
                            style = TextStyle(
                                fontSize = 15.sp,
                                fontWeight = if (pick != null) FontWeight.SemiBold else FontWeight.Normal,
                            ),
                            color = WF.colors.ink,
                        )
                    }
                    if (pick != null) {
                        WaffledTextField(
                            value = pick.amount,
                            onValueChange = { amt ->
                                onChange(
                                    step.copy(
                                        picks = step.picks.map {
                                            if (it.ingredientUid == ing.uid) it.copy(amount = amt) else it
                                        },
                                    ),
                                )
                            },
                            placeholder = "amt",
                            modifier = Modifier.width(110.dp),
                        )
                    }
                }
            }
        }
    }
}

/**
 * A chips + add-field editor with AI suggestion chips underneath.
 *
 * Suggestions are marked ✨ and tinted `ai`, matching every other AI affordance in the
 * app, so it is always clear which values a model proposed rather than the household.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ChipEditorField(
    label: String,
    items: List<String>,
    placeholder: String,
    onChange: (List<String>) -> Unit,
    modifier: Modifier = Modifier,
    suggestions: List<String> = emptyList(),
    onDismiss: (String) -> Unit = {},
) {
    var draft by rememberSaveable { mutableStateOf("") }

    fun commit() {
        val v = draft.trim()
        if (v.isNotEmpty() && items.none { it.equals(v, ignoreCase = true) }) onChange(items + v)
        draft = ""
    }

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(7.dp)) {
        FieldLabel(label)
        if (items.isNotEmpty()) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(7.dp),
                verticalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                for (it2 in items) {
                    TagChip(it2, onRemove = { onChange(items.filterNot { v -> v == it2 }) })
                }
            }
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Bottom) {
            WaffledTextField(
                value = draft,
                onValueChange = { draft = it },
                placeholder = placeholder,
                modifier = Modifier.weight(1f),
                fill = WF.colors.panel,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { commit() }),
            )
            if (draft.isNotBlank()) {
                Text(
                    "Add",
                    Modifier.clickable { commit() }.padding(bottom = 12.dp),
                    style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                    color = WF.colors.primary,
                )
            }
        }
        if (suggestions.isNotEmpty()) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(7.dp),
                verticalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                for (s in suggestions) SuggestionChip(s, onDismiss = { onDismiss(s) }) { onChange(items + s) }
            }
        }
    }
}

@Composable
private fun SuggestionChip(value: String, onDismiss: () -> Unit, onAccept: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text(
            text = "✨ $value",
            modifier = Modifier
                .weight(1f, fill = false)
                .background(WF.colors.ai.copy(alpha = 0.12f), RoundedCornerShape(WF.radius.pill))
                .clip(RoundedCornerShape(WF.radius.pill))
                .clickable(onClick = onAccept)
                .padding(horizontal = 9.dp, vertical = 5.dp),
            style = TextStyle(fontSize = 11.5.sp, fontWeight = FontWeight.Bold),
            color = WF.colors.ai,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        Icon(
            Icons.Filled.Close,
            "Dismiss suggestion $value",
            tint = WF.colors.ink3,
            modifier = Modifier.size(26.dp).clip(CircleShape).clickable(onClick = onDismiss).padding(7.dp),
        )
    }
}

/** The right-aligned AI line above the Details fields. */
@Composable
private fun DetailsHint(text: String, onClick: (() -> Unit)? = null) {
    Text(
        text,
        Modifier
            .fillMaxWidth()
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier),
        style = TextStyle(fontSize = 12.5.sp, fontWeight = FontWeight.Bold),
        color = WF.colors.ai,
        textAlign = TextAlign.End,
    )
}

@Composable
private fun RowControls(controls: EditorRowControls) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        GlyphButton(Icons.Filled.KeyboardArrowUp, "Move up", controls.canMoveUp, controls.onMoveUp)
        GlyphButton(Icons.Filled.KeyboardArrowDown, "Move down", controls.canMoveDown, controls.onMoveDown)
        GlyphButton(Icons.Filled.Close, "Delete row", true, controls.onDelete, WF.colors.primaryD, WF.colors.primaryD.copy(alpha = 0.10f))
    }
}

@Composable
private fun GlyphButton(
    icon: ImageVector,
    label: String,
    enabled: Boolean,
    onClick: () -> Unit,
    tint: Color = WF.colors.ink2,
    fill: Color = WF.colors.panel,
) {
    val shape = RoundedCornerShape(WF.radius.xs)
    Box(
        Modifier
            .size(30.dp)
            .background(fill, shape)
            .clip(shape)
            .clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(
            icon,
            label,
            tint = if (enabled) tint else WF.colors.ink3.copy(alpha = 0.4f),
            modifier = Modifier.size(14.dp),
        )
    }
}

@Composable
private fun AddRowButton(label: String, outlined: Boolean = false, onClick: () -> Unit) {
    val pill = RoundedCornerShape(WF.radius.pill)
    Text(
        text = "＋ $label",
        modifier = Modifier
            .then(
                if (outlined) Modifier.border(1.dp, WF.colors.primary.copy(alpha = 0.35f), pill)
                else Modifier.background(WF.colors.panel, pill),
            )
            .clip(pill)
            .clickable(onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 9.dp),
        style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold),
        color = if (outlined) WF.colors.primary else WF.colors.ink,
    )
}

@Composable
private fun OutlinePill(label: String, icon: ImageVector, onClick: () -> Unit) {
    Row(
        Modifier
            .background(WF.colors.card, RoundedCornerShape(WF.radius.pill))
            .border(1.dp, WF.colors.hair, RoundedCornerShape(WF.radius.pill))
            .clip(RoundedCornerShape(WF.radius.pill))
            .clickable(onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = WF.colors.ink, modifier = Modifier.size(15.dp))
        Text(label, style = WF.type.size(13.sp, FontWeight.Bold), color = WF.colors.ink)
    }
}

@Composable
private fun NumberField(
    label: String,
    value: String,
    modifier: Modifier = Modifier,
    onChange: (String) -> Unit,
) {
    WaffledTextField(
        value = value,
        onValueChange = { onChange(it.filter(Char::isDigit)) },
        label = label,
        placeholder = if (label == "SERVINGS") "4" else "",
        modifier = modifier,
        fill = WF.colors.panel,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
    )
}

@Composable
private fun EditorCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    WaffledCard {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            CardTitle(title)
            content()
        }
    }
}

/** The recipe photo: a thumbnail, a link field, an upload button, and a way to remove it. */
@Composable
private fun PhotoField(
    link: String,
    resolvedUrl: String?,
    cacheKey: String?,
    uploading: Boolean,
    onLink: (String) -> Unit,
    onPick: () -> Unit,
) {
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("PHOTO (OPTIONAL)", style = WF.type.micro, color = WF.colors.ink2)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            if (resolvedUrl != null) {
                RecipeHero(
                    imageUrl = resolvedUrl,
                    cacheKey = cacheKey,
                    emoji = null,
                    category = null,
                    modifier = Modifier.width(52.dp).clip(RoundedCornerShape(10.dp)),
                    height = 52.dp,
                    emojiSize = 24,
                )
            }
            WaffledTextField(
                value = link,
                onValueChange = onLink,
                placeholder = "Paste an image URL…",
                modifier = Modifier.weight(1f),
                fill = WF.colors.panel,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri),
            )
            val pill = RoundedCornerShape(WF.radius.pill)
            Row(
                Modifier
                    .background(WF.colors.panel, pill)
                    .clip(pill)
                    .clickable(enabled = !uploading, onClick = onPick)
                    .padding(horizontal = 12.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(5.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Filled.CameraAlt, null, tint = WF.colors.ink, modifier = Modifier.size(14.dp))
                Text(
                    if (uploading) "…" else "Upload",
                    style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                    color = WF.colors.ink,
                )
            }
            if (link.isNotBlank()) {
                Box(
                    Modifier
                        .size(40.dp)
                        .background(WF.colors.dangerT, CircleShape)
                        .clip(CircleShape)
                        .clickable { onLink("") },
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(Icons.Filled.Delete, "Remove photo", tint = WF.colors.danger, modifier = Modifier.size(16.dp))
                }
            }
        }
    }
}

private fun <T> List<T>.swapped(a: Int, b: Int): List<T> {
    if (a !in indices || b !in indices) return this
    return toMutableList().also { it[a] = this[b]; it[b] = this[a] }
}
