package app.waffled.feature.recipes

import android.net.Uri
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.PickVisualMediaRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.KeyboardArrowUp
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.model.EmojiInput
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledCard
import app.waffled.core.design.WaffledTextField
import app.waffled.core.design.wfChip
import app.waffled.core.network.MediaImageEncoder
import app.waffled.core.network.MediaUrl
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.util.UUID
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.CheckBox
import androidx.compose.material.icons.filled.CheckBoxOutlineBlank
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.key
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import app.waffled.core.design.wfDashedBorder

/**
 * Create or edit a recipe — the phone layout of iOS `RecipeEditorView`.
 *
 * The basics, the AI-assisted Details (which auto-fill cuisine / protein / tags from the
 * title + ingredients + steps), the ingredient rows with their section names, and the
 * method steps — including the web's "ingredients used per step" with an editable per-step
 * amount ("½ the soy sauce here, the rest later").
 *
 * Everything that has a rule lives in [RecipeEditorDraft], which is where the two quiet
 * traps are tested: clearing the photo must null the storage key, and every optional field
 * must go out explicitly because the save REPLACES.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
fun RecipeEditorScreen(
    api: RecipesApi,
    modifier: Modifier = Modifier,
    /** null ⇒ creating a new recipe. */
    editing: RecipeDetailDTO? = null,
    baseUrl: String = "",
    onCancel: () -> Unit = {},
    onSaved: (RecipeSummary) -> Unit = {},
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val uid = remember { { UUID.randomUUID().toString() } }

    var draft by remember(editing?.recipe?.id) {
        mutableStateOf(
            if (editing == null) RecipeEditorDraft.create(uid) else RecipeEditorDraft.edit(editing, uid),
        )
    }
    var saving by remember { mutableStateOf(false) }
    var errorText by remember { mutableStateOf<String?>(null) }
    var usedSections by remember { mutableStateOf(emptyList<String>()) }
    var ingestConfig by remember { mutableStateOf<RecipeIngestConfig?>(null) }
    var suggestions by remember { mutableStateOf<RecipeSuggestions?>(null) }
    var suggesting by remember { mutableStateOf(false) }
    var newSection by remember { mutableStateOf<String?>(null) }
    var pinned by remember { mutableStateOf<SectionPin?>(null) }
    var uploadingPhoto by remember { mutableStateOf(false) }
    var showPaste by remember { mutableStateOf(false) }
    var showPhotoImport by remember { mutableStateOf(false) }
    var showDescribe by remember { mutableStateOf(false) }
    val isCreating = draft.editingId == null
    val titleFocus = if (isCreating) rememberInitialFocus() else null

    // The household's existing section names, for the section autocomplete.
    LaunchedEffect(Unit) { usedSections = runCatching { api.sections() }.getOrNull().orEmpty() }
    // Which AI import paths this household can use. Failure → null, so only "Paste
    // markdown" shows, which is the graceful answer when no provider is configured.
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

    Column(
        modifier
            .fillMaxSize()
            .background(WF.colors.canvas)
            .statusBarsPadding()
            .navigationBarsPadding()
            .imePadding(),
    ) {
        Row(
            Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(
                text = "Cancel",
                modifier = Modifier.clickable(onClick = onCancel),
                style = TextStyle(fontSize = 15.sp),
                color = WF.colors.ink2,
            )
            Text(
                text = if (isCreating) "New recipe" else "Edit recipe",
                modifier = Modifier.weight(1f),
                style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink,
                textAlign = TextAlign.Center,
            )
            Text(
                text = if (saving) "Saving…" else "Save",
                modifier = Modifier.clickable(enabled = draft.canSave && !saving) {
                    saving = true
                    errorText = null
                    scope.launch {
                        val id = draft.editingId
                        val saved = runCatching {
                            if (id == null) api.createRecipe(draft.body())
                            else api.saveRecipeContent(id, draft.body())
                        }.getOrNull()
                        saving = false
                        if (saved == null) errorText = "Couldn’t save the recipe — please try again."
                        else onSaved(saved)
                    }
                },
                style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
                color = if (draft.canSave && !saving) WF.colors.primary else WF.colors.ink3,
            )
        }

        Column(
            Modifier
                .verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, top = 16.dp, bottom = 40.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            errorText?.let {
                Text(
                    it,
                    style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                    color = WF.colors.primaryD,
                )
            }

            // "Build it by hand, or start from…" — new recipes only. Paste-markdown is
            // always offered; the AI paths appear only when the household's provider
            // supports them.
            if (isCreating) {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(
                        "Build it by hand, or start from…",
                        style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                        color = WF.colors.ink3,
                    )
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        if (ingestConfig?.vision == true) {
                            OutlinePill("📷  From a photo") { showPhotoImport = true }
                        }
                        if (ingestConfig?.text == true) {
                            OutlinePill("🎙  Describe it") { showDescribe = true }
                        }
                        OutlinePill("📋  Paste markdown") { showPaste = true }
                    }
                }
            }

            // ---- basics ----
            EditorCard("Basics") {
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    WaffledTextField(
                        value = draft.emoji,
                        onValueChange = { draft = draft.copy(emoji = EmojiInput.clamp(it)) },
                        label = "EMOJI",
                        placeholder = "🍽️",
                        modifier = Modifier.width(74.dp),
                        fill = WF.colors.panel,
                    )
                    WaffledTextField(
                        value = draft.title,
                        onValueChange = { draft = draft.copy(title = it) },
                        label = "TITLE",
                        placeholder = "Recipe title",
                        modifier = Modifier.weight(1f).then(
                            if (titleFocus != null) Modifier.focusRequester(titleFocus) else Modifier,
                        ),
                        fill = WF.colors.panel,
                    )
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    NumberField("SERVINGS", draft.servings, Modifier.weight(1f)) {
                        draft = draft.copy(servings = it)
                    }
                    NumberField("PREP (MIN)", draft.prep, Modifier.weight(1f)) {
                        draft = draft.copy(prep = it)
                    }
                    NumberField("COOK (MIN)", draft.cook, Modifier.weight(1f)) {
                        draft = draft.copy(cook = it)
                    }
                }
            }

            // ---- details ----
            EditorCard("Details") {
                val open = suggestions
                if (suggesting) {
                    DetailsHint("✨ Thinking…")
                } else if (open != null && open.any(draft)) {
                    DetailsHint("✨ Keep all suggestions") {
                        draft = open.keepAll(draft)
                        suggestions = null
                    }
                }
                for (pair in RecipeEditorDraft.SCALAR_FIELDS.chunked(2)) {
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        for (field in pair) {
                            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(5.dp)) {
                                WaffledTextField(
                                    value = draft.meta[field.key].orEmpty(),
                                    onValueChange = { draft = draft.copy(meta = draft.meta + (field.key to it)) },
                                    label = field.label,
                                    placeholder = field.placeholder,
                                    fill = WF.colors.panel,
                                )
                                open?.scalar(draft, field.key)?.let { value ->
                                    SuggestionChip(
                                        value,
                                        onDismiss = { suggestions = open.dismiss(field.key) },
                                    ) { draft = draft.copy(meta = draft.meta + (field.key to value)) }
                                }
                            }
                        }
                    }
                }
                ChipEditorField(
                    label = "DIETARY",
                    items = draft.dietary,
                    placeholder = "gluten-free, vegan…",
                    suggestions = open?.dietary(draft).orEmpty(),
                    onDismiss = { suggestions = open?.dismiss("dietary:$it") },
                    onChange = { draft = draft.copy(dietary = it) },
                )
                ChipEditorField(
                    label = "VEGETABLES",
                    items = draft.vegetables,
                    placeholder = "spinach, tomato…",
                    suggestions = open?.vegetables(draft).orEmpty(),
                    onDismiss = { suggestions = open?.dismiss("veg:$it") },
                    onChange = { draft = draft.copy(vegetables = it) },
                )
                ChipEditorField(
                    label = "TAGS",
                    items = draft.tags,
                    placeholder = "family-favorite…",
                    suggestions = open?.tags(draft).orEmpty(),
                    onDismiss = { suggestions = open?.dismiss("tag:$it") },
                    onChange = { draft = draft.copy(tags = it) },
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

            // ---- ingredients ----
            EditorCard("Ingredients") {
                val sectionNames = remember(usedSections) { IngredientSections.names(usedSections) }
                val runs = remember(draft.ingredients, pinned) {
                    IngredientSections.runs(draft.ingredients, pinned)
                }
                runs.forEachIndexed { index, run ->
                    key(run.uids.first()) {
                        if (index > 0) HorizontalDivider(color = WF.colors.hair)
                        if (run.hasHeader) {
                            SectionInput(
                                value = run.section,
                                options = sectionNames,
                                autoFocus = run.uids.first() == newSection,
                                onChange = {
                                    pinned = SectionPin(run.uids.first(), runs.getOrNull(index + 1)?.uids?.first())
                                    draft = draft.copy(
                                        ingredients = IngredientSections.rename(draft.ingredients, run, it),
                                    )
                                },
                            )
                        }
                        for (id in run.uids) {
                            key(id) {
                                val i = draft.ingredients.indexOfFirst { it.uid == id }
                                val move = { delta: Int ->
                                    pinned = pinned?.without(id, run)
                                    draft = draft.copy(
                                        ingredients = IngredientSections.moved(draft.ingredients, id, delta),
                                    )
                                }
                                IngredientRowView(
                                    ingredient = draft.ingredients[i],
                                    controls = EditorRowControls(
                                        canMoveUp = i > 0,
                                        canMoveDown = i < draft.ingredients.lastIndex,
                                        onMoveUp = { move(-1) },
                                        onMoveDown = { move(1) },
                                        onDelete = {
                                            pinned = pinned?.without(id, run)
                                            val next = draft.ingredients.filterNot { it.uid == id }
                                            draft = draft.copy(
                                                ingredients = next.ifEmpty { listOf(EditIngredient(uid())) },
                                                // A step pointing at a deleted row would
                                                // compose a blank line; drop those picks too.
                                                steps = draft.steps.map { s ->
                                                    s.copy(picks = s.picks.filterNot { it.ingredientUid == id })
                                                },
                                            )
                                        },
                                    ),
                                    onChange = { updated ->
                                        draft = draft.copy(
                                            ingredients = draft.ingredients.map { if (it.uid == id) updated else it },
                                        )
                                    },
                                )
                            }
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    AddRowButton("Add ingredient") {
                        draft = draft.copy(ingredients = IngredientSections.added(draft.ingredients, uid()))
                    }
                    AddRowButton("Add section", outlined = true) {
                        val row = EditIngredient(uid())
                        draft = draft.copy(ingredients = draft.ingredients + row)
                        newSection = row.uid
                        pinned = SectionPin(row.uid)
                    }
                }
            }

            // ---- method ----
            EditorCard("Method") {
                draft.steps.forEachIndexed { i, step ->
                    MethodStepRow(
                        number = i + 1,
                        step = step,
                        ingredients = draft.ingredients.filterNot { it.isBlank },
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
                        onChange = { updated ->
                            draft = draft.copy(steps = draft.steps.map { if (it.uid == step.uid) updated else it })
                        },
                    )
                }
                AddRowButton("Add step") {
                    draft = draft.copy(steps = draft.steps + EditStep(uid()))
                }
            }

            // ---- notes ----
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

    if (showPaste) {
        PasteMarkdownSheet(
            api = api,
            onDismiss = { showPaste = false },
            onParsed = {
                draft = RecipeEditorDraft.hydrated(draft, it, uid)
                showPaste = false
            },
        )
    }
    if (showPhotoImport) {
        PhotoImportSheet(
            api = api,
            onDismiss = { showPhotoImport = false },
            onParsed = {
                draft = RecipeEditorDraft.hydrated(draft, it, uid)
                showPhotoImport = false
            },
        )
    }
    if (showDescribe) {
        DescribeRecipeSheet(
            api = api,
            onDismiss = { showDescribe = false },
            onParsed = {
                draft = RecipeEditorDraft.hydrated(draft, it, uid)
                showDescribe = false
            },
        )
    }
}

/** The move/delete cluster every editable row carries. */
@androidx.compose.runtime.Immutable
data class EditorRowControls(
    val canMoveUp: Boolean,
    val canMoveDown: Boolean,
    val onMoveUp: () -> Unit,
    val onMoveDown: () -> Unit,
    val onDelete: () -> Unit,
)

/**
 * One editable ingredient: amount, unit, name and prep note.
 *
 * Reordering is up/down buttons, not drag: Compose has no `.onMove` for a `Column`, and
 * hand-rolling drag-and-drop is the unbudgeted subproject that burned iOS twice. The
 * *rule* (see [PlateReorder]) is ported; the gesture is not.
 */
@Composable
fun IngredientRowView(
    ingredient: EditIngredient,
    controls: EditorRowControls,
    onChange: (EditIngredient) -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier.fillMaxWidth(),
        verticalArrangement = Arrangement.spacedBy(6.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            WaffledTextField(
                value = ingredient.amount,
                onValueChange = { onChange(ingredient.copy(amount = it)) },
                placeholder = "2",
                fill = WF.colors.panel,
                modifier = Modifier.width(64.dp),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
            )
            WaffledTextField(
                value = ingredient.unit,
                onValueChange = { onChange(ingredient.copy(unit = it)) },
                placeholder = "cups",
                fill = WF.colors.panel,
                modifier = Modifier.width(80.dp),
            )
            WaffledTextField(
                value = ingredient.name,
                onValueChange = { onChange(ingredient.copy(name = it)) },
                placeholder = "ingredient",
                fill = WF.colors.panel,
                modifier = Modifier.weight(1f),
            )
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
            WaffledTextField(
                value = ingredient.prepNote,
                onValueChange = { onChange(ingredient.copy(prepNote = it)) },
                placeholder = "diced (optional)",
                fill = WF.colors.panel,
                modifier = Modifier.weight(1f),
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
) {
    val focusManager = LocalFocusManager.current
    val focus = if (autoFocus) rememberInitialFocus() else remember { FocusRequester() }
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
) {
    Column(
        modifier.fillMaxWidth().padding(bottom = 6.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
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
    var tagging by remember { mutableStateOf(false) }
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
    var draft by remember { mutableStateOf("") }

    fun commit() {
        val v = draft.trim()
        if (v.isNotEmpty() && items.none { it.equals(v, ignoreCase = true) }) onChange(items + v)
        draft = ""
    }

    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(7.dp)) {
        SectionLabel(label)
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
    icon: androidx.compose.ui.graphics.vector.ImageVector,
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
private fun OutlinePill(label: String, onClick: () -> Unit) {
    Text(
        text = label,
        modifier = Modifier
            .background(WF.colors.card, RoundedCornerShape(WF.radius.pill))
            .border(1.dp, WF.colors.hair, RoundedCornerShape(WF.radius.pill))
            .clip(RoundedCornerShape(WF.radius.pill))
            .clickable(onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 8.dp),
        style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
        color = WF.colors.ink,
    )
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
        placeholder = "—",
        modifier = modifier,
        fill = WF.colors.panel,
        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
    )
}

@Composable
private fun EditorCard(title: String, content: @Composable ColumnScope.() -> Unit) {
    WaffledCard {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(
                title,
                style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink,
            )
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
