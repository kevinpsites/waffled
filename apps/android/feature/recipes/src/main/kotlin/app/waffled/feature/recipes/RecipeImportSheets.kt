package app.waffled.feature.recipes

import android.net.Uri
import android.Manifest
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.filled.CameraAlt
import androidx.compose.material.icons.filled.Mic
import androidx.compose.material.icons.filled.PhotoLibrary
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.ui.graphics.vector.ImageVector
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
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalFocusManager
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.WF
import app.waffled.core.design.dictatedAfter
import app.waffled.core.design.rememberDictation
import app.waffled.core.design.WaffledPrimaryCTA
import app.waffled.core.design.WaffledSecondaryCTA
import app.waffled.core.design.WaffledTextField
import app.waffled.core.network.MediaImageEncoder
import app.waffled.core.network.WaffledApiException
import coil3.compose.AsyncImage
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.material3.LocalTextStyle

/**
 * The recipe-import sheets reached from the editor's "start from…" bar — the Compose twins
 * of `apps/ios/.../Features/Meals/RecipeImportSheets.swift`.
 *
 * Each turns some input (photos of a physical recipe, a typed description, pasted
 * markdown) into the same [ParsedRecipe] draft the editor prefills from, then hands it
 * back. **Nothing is saved here** — the user reviews the filled form and saves as normal.
 *
 * Reuse, not reinvention: photos go through `MediaImageEncoder` (the shared upload
 * encoder) and the system photo picker, which needs no runtime permission.
 */

/** Up to this many photos of a single recipe (matches the web's `MAX_PHOTOS`). */
private const val MAX_RECIPE_PHOTOS = 6

/**
 * A friendly one-liner for an import failure.
 *
 * The server returns `{ error, message }` and `core:network` has already turned that into
 * a user-facing string, so relay it — it knows why the request failed and we don't.
 */
internal fun importErrorMessage(cause: Throwable?, fallback: String): String =
    (cause as? WaffledApiException)?.userMessage
        ?: (cause as? MediaImageEncoder.TooLargeException)?.message
        ?: fallback

/**
 * Snap or choose up to six photos of a recipe card, cookbook page or handwritten note;
 * the server's vision model reads them and fills the form.
 *
 * Only offered when `ingestConfig.vision` is true — a household with no vision-capable
 * model gets no button rather than a button that always fails.
 */
@OptIn(ExperimentalMaterial3Api::class, ExperimentalLayoutApi::class)
@Composable
fun PhotoImportSheet(
    api: RecipesApi,
    onDismiss: () -> Unit,
    onParsed: (ParsedRecipe) -> Unit,
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var picks by rememberSaveable(stateSaver = UrisSaver) { mutableStateOf(listOf<Uri>()) }
    var cameraUri by rememberSaveable(stateSaver = UrisSaver) { mutableStateOf(listOf<Uri>()) }
    var cameraDenied by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    val picker = rememberLauncherForActivityResult(
        // The system photo picker — the Android twin of PHPicker, and like PHPicker it
        // needs no runtime permission.
        ActivityResultContracts.PickMultipleVisualMedia(MAX_RECIPE_PHOTOS),
    ) { uris ->
        picks = (picks + uris).distinct().take(MAX_RECIPE_PHOTOS)
        if (uris.isNotEmpty()) error = null
    }
    val camera = rememberLauncherForActivityResult(ActivityResultContracts.TakePicture()) { saved ->
        if (saved) picks = (picks + cameraUri).distinct().take(MAX_RECIPE_PHOTOS)
        cameraUri = emptyList()
    }
    fun openCamera() {
        error = null
        val uri = RecipePhotoCapture.newUri(context)
        cameraUri = listOf(uri)
        // A device can report a camera and still have no app to take the photo.
        runCatching { camera.launch(uri) }.onFailure { error = "Couldn’t open the camera. Choose a photo instead." }
    }
    val cameraPermission = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        cameraDenied = !granted
        if (granted) openCamera()
    }
    val finish = { done: () -> Unit ->
        RecipePhotoCapture.clear(context)
        done()
    }

    ImportSheet(
        title = "Import from a photo",
        blurb = "Snap or choose a photo of a recipe card, cookbook page, or handwritten " +
            "note — even a few pages of one recipe. We’ll read it and fill the form. " +
            "Photos are held briefly, then deleted.",
        error = error,
        onDismiss = { finish(onDismiss) },
    ) {
        if (picks.isNotEmpty()) {
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                for (uri in picks) {
                    Box(Modifier.size(84.dp)) {
                        AsyncImage(
                            model = uri,
                            contentDescription = null,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier
                                .fillMaxSize()
                                .clip(RoundedCornerShape(12.dp))
                                .border(1.dp, WF.colors.hair, RoundedCornerShape(12.dp)),
                        )
                        Icon(
                            Icons.Filled.Close,
                            "Remove photo",
                            // The badge sits ON a photo, so it uses the media pair.
                            tint = WF.colors.onMedia,
                            modifier = Modifier
                                .align(Alignment.TopEnd)
                                .padding(3.dp)
                                .size(20.dp)
                                .background(WF.colors.scrim, CircleShape)
                                .clickable { picks = picks - uri }
                                .padding(3.dp),
                        )
                    }
                }
            }
        }

        if (picks.size < MAX_RECIPE_PHOTOS) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (RecipePhotoCapture.available(context)) {
                    SourceButton("Take photo", Icons.Filled.CameraAlt, Modifier.weight(1f)) {
                        if (RecipePhotoCapture.granted(context)) openCamera()
                        else cameraPermission.launch(Manifest.permission.CAMERA)
                    }
                }
                SourceButton(
                    if (picks.isEmpty()) "Choose photos" else "Add more",
                    Icons.Filled.PhotoLibrary,
                    Modifier.weight(1f),
                ) {
                    picker.launch(PickVisualMediaRequest(ActivityResultContracts.PickVisualMedia.ImageOnly))
                }
            }
            if (cameraDenied) {
                Text(
                    "Camera access is off. Turn it on in Settings, or choose a photo.",
                    style = WF.type.size(12.5.sp, FontWeight.SemiBold),
                    color = WF.colors.ink3,
                )
            }
        }

        Text(
            "Under 10 MB each · up to $MAX_RECIPE_PHOTOS photos.",
            style = TextStyle(fontSize = 12.sp),
            color = WF.colors.ink3,
        )

        if (picks.isNotEmpty()) {
            WaffledPrimaryCTA(
                label = if (busy) "Reading…" else "Read ${picks.size} → fill the form",
                isBusy = busy,
                isDisabled = busy,
                onClick = {
                    busy = true
                    error = null
                    scope.launch {
                        val encoded = runCatching {
                            withContext(Dispatchers.IO) {
                                picks.map { MediaImageEncoder.encode(context, it) }
                                    .map { RecipesApi.EncodedImage(it.base64, it.contentType) }
                            }
                        }
                        val parsed = encoded.mapCatching { api.ingestPhotos(it) }
                        busy = false
                        parsed.fold(
                            onSuccess = { finish { onParsed(it) } },
                            onFailure = {
                                error = importErrorMessage(it, "Couldn’t read that photo — try a clearer shot or a different one.")
                            },
                        )
                    }
                },
            )
        }
    }
}

/**
 * Say or type what you know and let the model organize it into a draft. Speech lands in the
 * field as it is heard, after whatever was typed.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun DescribeRecipeSheet(
    api: RecipesApi,
    onDismiss: () -> Unit,
    onParsed: (ParsedRecipe) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var text by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val focus = LocalFocusManager.current
    val dictation = rememberDictation()
    val listening by dictation.isListening.collectAsStateWithLifecycle()
    val noVoice by dictation.unavailable.collectAsStateWithLifecycle()
    val heard by dictation.transcript.collectAsStateWithLifecycle()
    var typed by remember { mutableStateOf("") }
    LaunchedEffect(heard) { if (heard.isNotEmpty()) text = dictatedAfter(typed, heard) }

    ImportSheet(
        title = "Describe the recipe",
        blurb = "Just say or type what you know — ingredients and steps, in any order. " +
            "We’ll organize it into a recipe you can tidy up.",
        error = error,
        onDismiss = onDismiss,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(
                "WHAT’S IN IT & HOW TO MAKE IT",
                Modifier.weight(1f),
                style = WF.type.micro,
                color = WF.colors.ink3,
            )
            Row(
                Modifier
                    .clip(CircleShape)
                    .background(if (listening) WF.colors.primary else WF.colors.card)
                    .border(1.dp, if (listening) Color.Transparent else WF.colors.hair, CircleShape)
                    .clickable {
                        if (!listening) {
                            focus.clearFocus()
                            typed = text
                        }
                        dictation.toggle()
                    }
                    .padding(horizontal = 12.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                // White is right on coral, which stays saturated in both themes.
                val tint = if (listening) Color.White else WF.colors.ink2
                Icon(Icons.Filled.Mic, null, tint = tint, modifier = Modifier.size(15.dp))
                Text(
                    if (listening) "Listening… tap to stop" else "Dictate",
                    style = WF.type.size(12.5.sp, FontWeight.Bold),
                    color = tint,
                )
            }
        }
        WaffledTextField(
            value = text,
            onValueChange = {
                // Otherwise the next words heard would write over the edit.
                dictation.cancel()
                text = it
            },
            placeholder = "Grandma’s chili — brown a pound of ground beef with an onion, add two cans of " +
                "kidney beans, a can of diced tomatoes, chili powder and cumin, simmer about 30 minutes…",
            singleLine = false,
            minHeight = 160.dp,
            fill = WF.colors.panel,
        )
        if (noVoice) {
            Text(
                "Voice input isn’t available — type the recipe instead.",
                style = WF.type.size(12.5.sp, FontWeight.SemiBold),
                color = WF.colors.ink3,
            )
        }
        WaffledPrimaryCTA(
            label = if (busy) "Thinking…" else "Turn into a recipe",
            isBusy = busy,
            isDisabled = busy || text.isBlank(),
            onClick = {
                dictation.cancel()
                busy = true
                error = null
                scope.launch {
                    val parsed = runCatching { api.ingestVoice(text.trim()) }
                    busy = false
                    parsed.fold(
                        onSuccess = onParsed,
                        onFailure = {
                            error = importErrorMessage(
                                it,
                                "Couldn’t turn that into a recipe — try adding a little more detail.",
                            )
                        },
                    )
                }
            },
        )
    }
}

/**
 * Paste a Markdown recipe (frontmatter + body) and parse it into the form.
 *
 * Always offered, AI provider or not: this is the deterministic path, and the same parser
 * the web and the `just import-recipes` script use.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PasteMarkdownSheet(
    api: RecipesApi,
    onDismiss: () -> Unit,
    onParsed: (ParsedRecipe) -> Unit,
) {
    val scope = rememberCoroutineScope()
    var markdown by rememberSaveable { mutableStateOf("") }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }

    ImportSheet(
        title = "Paste a recipe",
        blurb = null,
        error = error,
        onDismiss = onDismiss,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(
                "Use template",
                Modifier.clickable { markdown = MARKDOWN_TEMPLATE },
                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.primary,
            )
            Text(
                "See example",
                Modifier.clickable { markdown = MARKDOWN_EXAMPLE },
                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.primary,
            )
        }
        // The shared field merges the ambient style, which is how it takes a font.
        CompositionLocalProvider(LocalTextStyle provides TextStyle(fontFamily = FontFamily.Monospace)) {
            WaffledTextField(
                value = markdown,
                onValueChange = { markdown = it },
                placeholder = "Paste frontmatter + markdown here…",
                singleLine = false,
                minHeight = 220.dp,
                fill = WF.colors.panel,
            )
        }
        WaffledPrimaryCTA(
            label = if (busy) "Parsing…" else "Parse → fill",
            isBusy = busy,
            isDisabled = busy || markdown.isBlank(),
            onClick = {
                busy = true
                error = null
                scope.launch {
                    val parsed = runCatching { api.parseMarkdown(markdown) }
                    busy = false
                    parsed.fold(
                        onSuccess = onParsed,
                        onFailure = {
                            error = importErrorMessage(
                                it,
                                "Couldn’t parse that — check the format and try again.",
                            )
                        },
                    )
                }
            },
        )
    }
}

private val UrisSaver = listSaver<List<Uri>, String>(
    save = { uris -> uris.map(Uri::toString) },
    restore = { saved -> saved.map(Uri::parse) },
)

@Composable
private fun SourceButton(label: String, icon: ImageVector, modifier: Modifier, onClick: () -> Unit) {
    Row(
        modifier
            .clip(CircleShape)
            .background(WF.colors.panel)
            .clickable(onClick = onClick)
            .padding(horizontal = 10.dp, vertical = 12.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(icon, null, tint = WF.colors.ink, modifier = Modifier.size(17.dp))
        Text(label, style = WF.type.size(14.sp, FontWeight.Bold), color = WF.colors.ink, maxLines = 1)
    }
}

/** The shared chrome of the three import sheets. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun ImportSheet(
    title: String,
    blurb: String?,
    error: String?,
    onDismiss: () -> Unit,
    content: @Composable ColumnScope.() -> Unit,
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = WF.colors.canvas,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 16.dp, end = 16.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            Text(title, style = WF.type.title, color = WF.colors.ink)
            blurb?.let { Text(it, style = TextStyle(fontSize = 13.5.sp), color = WF.colors.ink2) }
            content()
            error?.let {
                Text(
                    it,
                    style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                    color = WF.colors.primaryD,
                )
            }
            WaffledSecondaryCTA("Cancel", onDismiss)
        }
    }
}

private val MARKDOWN_TEMPLATE = """
---
type: dinner
protein: chicken
cuisine: Italian
effort: weeknight
dietary: [gluten-free]
vegetables: [spinach]
tags: [family-favorite]
---

# Recipe title

*4 servings*

## Ingredients

### Section name
- 1 lb main ingredient, prepped
- 2 tbsp something

## Instructions

1. First step.
2. Second step.

## Notes

Anything worth remembering.
""".trimIndent()

private val MARKDOWN_EXAMPLE = """
---
type: dinner
protein: chicken
cuisine: Italian
effort: weeknight
tags: [weeknight, one-pan]
---

# Garlic Butter Chicken

*4 servings*

## Ingredients

- 1.5 lb chicken thighs, boneless
- 4 cloves garlic, minced
- 3 tbsp butter
- 1 cup chicken broth
- 2 tbsp parsley, chopped

## Instructions

1. Season the chicken and sear in butter until golden, 4 min per side.
2. Add garlic and cook 30 seconds, then pour in the broth.
3. Simmer until the chicken is cooked through, 8–10 min. Finish with parsley.

## Notes

Great over rice or with crusty bread.
""".trimIndent()
