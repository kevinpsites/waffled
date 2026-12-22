package app.waffled.feature.pantry

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledPrimaryCTA
import app.waffled.core.design.WaffledTextField
import kotlinx.coroutines.launch
import android.Manifest
import android.content.pm.PackageManager
import android.os.SystemClock
import androidx.activity.compose.rememberLauncherForActivityResult
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LifecycleResumeEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.withFrameNanos
import androidx.activity.compose.LocalActivity
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.platform.LocalView
import androidx.core.view.WindowCompat
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.foundation.layout.height
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.TextButton
import androidx.compose.material.icons.filled.VideocamOff

/**
 * A resolved (or unresolved) barcode, driving the confirm sheet.
 *
 * "Not found" is a real answer — no product database recognises the barcode — and it
 * still adds cleanly by name. It is NOT the same as a failed lookup, which throws.
 */
sealed interface ScanResult {
    val barcode: String

    /** The resolved product, or null when no database recognised the barcode. */
    val product: PantryApi.Product?

    data class Found(
        override val product: PantryApi.Product,
        override val barcode: String,
    ) : ScanResult

    data class NotFound(override val barcode: String) : ScanResult {
        override val product: PantryApi.Product? get() = null
    }
}

private enum class CameraState { Checking, Ready, Denied, Unavailable }

/**
 * The scan-into-pantry flow: point at a barcode, look it up, confirm, and loop straight
 * back to the viewfinder. Without a camera, or without permission to use it, typing the
 * number does the same lookup.
 *
 * Drawn on black in both themes, so its text is `onMedia` rather than `ink`.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PantryScanScreen(
    model: PantryModel,
    onClose: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val scope = rememberCoroutineScope()
    val context = LocalContext.current
    val config = model.config
    val gate = remember { BarcodeGate() }

    var typing by remember { mutableStateOf(false) }
    var looking by remember { mutableStateOf(false) }
    var result by remember { mutableStateOf<ScanResult?>(null) }
    var lookupError by remember { mutableStateOf<ScanError?>(null) }
    var addedCount by remember { mutableIntStateOf(0) }
    var addedEmojis by remember { mutableStateOf(emptyList<String>()) }

    fun granted() =
        ContextCompat.checkSelfPermission(context, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED

    var camera by remember {
        mutableStateOf(
            when {
                !context.packageManager.hasSystemFeature(PackageManager.FEATURE_CAMERA_ANY) -> CameraState.Unavailable
                granted() -> CameraState.Ready
                else -> CameraState.Checking
            },
        )
    }
    val askForCamera = rememberLauncherForActivityResult(ActivityResultContracts.RequestPermission()) { ok ->
        camera = if (ok) CameraState.Ready else CameraState.Denied
    }
    // This screen is black in both themes, so the status bar icons have to be light.
    val view = LocalView.current
    val activity = LocalActivity.current
    DisposableEffect(activity, view) {
        val bars = activity?.window?.let { WindowCompat.getInsetsController(it, view) }
        val wasLight = bars?.isAppearanceLightStatusBars
        bars?.isAppearanceLightStatusBars = false
        onDispose { wasLight?.let { bars.isAppearanceLightStatusBars = it } }
    }
    LaunchedEffect(Unit) {
        if (camera == CameraState.Checking) askForCamera.launch(Manifest.permission.CAMERA)
    }
    // The way back from a refusal is Settings, so look again when the app returns.
    LifecycleResumeEffect(Unit) {
        if (camera == CameraState.Denied && granted()) camera = CameraState.Ready
        onPauseOrDispose { }
    }

    fun lookUp(code: String) {
        if (result != null || looking) return
        looking = true
        lookupError = null
        scope.launch {
            // A throw means the product database is unreachable: "try again", not "not found".
            runCatching { model.api.lookup(code) }
                .onSuccess { product ->
                    result = if (product != null) ScanResult.Found(product, code) else ScanResult.NotFound(code)
                }
                .onFailure { lookupError = ScanError.Lookup }
            looking = false
        }
    }

    Box(modifier.fillMaxSize().background(Color.Black)) {
        if (camera == CameraState.Ready) {
            BarcodeCamera(
                onRead = { raw, isUpcA ->
                    val busy = looking || typing || result != null || lookupError != null
                    gate.accept(raw, isUpcA, busy, SystemClock.elapsedRealtime())?.let { code -> lookUp(code) }
                },
                onUnavailable = { camera = CameraState.Unavailable },
                modifier = Modifier.fillMaxSize(),
            )
            ScanFrame(Modifier.align(Alignment.Center))
        } else {
            CameraFallback(camera, onType = { typing = true }, Modifier.align(Alignment.Center))
        }

        ScanHeader(
            ready = camera == CameraState.Ready,
            onClose = {
                if (addedCount > 0) scope.launch { model.load() }
                onClose()
            },
        )

        ScanTray(
            ready = camera == CameraState.Ready,
            addedCount = addedCount,
            addedEmojis = addedEmojis,
            onType = { typing = true },
            modifier = Modifier.align(Alignment.BottomCenter),
        )

        if (looking) {
            CircularProgressIndicator(Modifier.align(Alignment.Center), color = WF.colors.onMedia)
        }
    }

    lookupError?.let { error ->
        AlertDialog(
            onDismissRequest = { lookupError = null },
            title = { Text(error.title) },
            text = { Text(error.message) },
            confirmButton = { TextButton(onClick = { lookupError = null }) { Text("OK") } },
            containerColor = WF.colors.card,
        )
    }

    if (typing) {
        ManualBarcodeSheet(
            onDismiss = { typing = false },
            onSubmit = { code ->
                typing = false
                lookUp(BarcodeGate.typed(code))
            },
        )
    }

    result?.let { scanned ->
        PantryFoundSheet(
            result = scanned,
            locations = config.value.locations,
            avoid = model.avoidSet,
            allergenPeople = model.allergenPeople,
            api = model.api,
            onDismiss = { result = null },
            onLocationsChanged = { model.load() },
            onAdd = { body, emoji ->
                runCatching { model.api.scan(body) }
                    .onSuccess {
                        addedCount += 1
                        addedEmojis = addedEmojis + emoji
                    }
                    .onFailure { lookupError = ScanError.Save }
                // Clearing the result re-arms the scanner for the next barcode.
                result = null
            },
        )
    }
}

private enum class ScanError(val title: String, val message: String) {
    Lookup(
        "Couldn’t reach the product database",
        "Couldn’t look that up — add it by hand, or try again.",
    ),
    Save("Couldn’t save that item", "Check your connection and scan it again."),
}

@Composable
private fun ScanHeader(ready: Boolean, onClose: () -> Unit) {
    Row(
        Modifier
            .fillMaxWidth()
            .background(Brush.verticalGradient(listOf(Color.Black.copy(alpha = 0.6f), Color.Transparent)))
            .statusBarsPadding()
            .padding(start = 18.dp, end = 18.dp, top = 8.dp, bottom = 28.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Box(
            Modifier
                .size(36.dp)
                .clip(CircleShape)
                .background(WF.colors.onMedia.copy(alpha = 0.18f))
                .clickable(onClick = onClose),
            contentAlignment = Alignment.Center,
        ) {
            Icon(Icons.Filled.Close, "Close", tint = WF.colors.onMedia, modifier = Modifier.size(16.dp))
        }
        Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                "Scan into pantry",
                style = TextStyle(fontSize = 18.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.onMedia,
            )
            Text(
                if (ready) "Point at the barcode" else "Type the barcode below",
                style = TextStyle(fontSize = 13.sp),
                color = WF.colors.onMedia.copy(alpha = 0.7f),
            )
        }
    }
}

@Composable
private fun ScanFrame(modifier: Modifier = Modifier) {
    Box(
        modifier
            .size(width = 250.dp, height = 160.dp)
            .border(3.dp, WF.colors.onMedia.copy(alpha = 0.85f), RoundedCornerShape(18.dp)),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.fillMaxWidth().height(2.dp).background(WF.colors.primary.copy(alpha = 0.9f)))
    }
}

/** What has been added this session, and the way over to typing. */
@Composable
private fun ScanTray(
    ready: Boolean,
    addedCount: Int,
    addedEmojis: List<String>,
    onType: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier
            .fillMaxWidth()
            .background(Brush.verticalGradient(listOf(Color.Transparent, Color.Black.copy(alpha = 0.55f))))
            .navigationBarsPadding()
            .padding(16.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (addedCount > 0) {
            Row(horizontalArrangement = Arrangement.spacedBy((-8).dp)) {
                addedEmojis.takeLast(3).forEach { emoji ->
                    Box(
                        Modifier
                            .size(34.dp)
                            .background(WF.colors.onMedia, CircleShape)
                            .border(1.dp, Color.Black.copy(alpha = 0.15f), CircleShape),
                        contentAlignment = Alignment.Center,
                    ) { Text(emoji, style = TextStyle(fontSize = 16.sp)) }
                }
            }
            Text(
                "$addedCount added",
                Modifier.weight(1f),
                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.onMedia,
            )
        } else {
            Text(
                if (ready) "Hold steady — it catches each barcode" else "",
                Modifier.weight(1f),
                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Medium),
                color = WF.colors.onMedia.copy(alpha = 0.7f),
            )
        }
        LightPill("Type instead", onType)
    }
}

@Composable
private fun LightPill(label: String, onClick: () -> Unit) {
    Text(
        label,
        Modifier
            .clip(CircleShape)
            .background(WF.colors.onMedia)
            .clickable(onClick = onClick)
            .padding(horizontal = 16.dp, vertical = 10.dp),
        style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.Bold),
        color = Color.Black,
    )
}

@Composable
private fun CameraFallback(state: CameraState, onType: () -> Unit, modifier: Modifier = Modifier) {
    Column(
        modifier.padding(40.dp),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Icon(
            if (state == CameraState.Denied) Icons.Filled.VideocamOff else BarcodeIcon,
            contentDescription = null,
            tint = WF.colors.onMedia.copy(alpha = 0.85f),
            modifier = Modifier.size(48.dp),
        )
        Text(
            when (state) {
                CameraState.Checking, CameraState.Ready -> "Starting camera…"
                CameraState.Denied -> "Camera access is off"
                CameraState.Unavailable -> "No camera on this device"
            },
            style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.SemiBold),
            color = WF.colors.onMedia,
        )
        if (state == CameraState.Denied) {
            Text(
                "Enable camera for Waffled in Settings, or type the barcode.",
                style = TextStyle(fontSize = 13.sp),
                color = WF.colors.onMedia.copy(alpha = 0.7f),
                textAlign = TextAlign.Center,
            )
        }
        if (state != CameraState.Checking) LightPill("Type a barcode", onType)
    }
}

/**
 * Typed barcode entry.
 *
 * The digits-only keyboard and the digits-only filter match what the server does with the
 * path segment, so a number copied off a receipt with spaces or dashes still resolves.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ManualBarcodeSheet(
    onDismiss: () -> Unit,
    onSubmit: (String) -> Unit,
) {
    var text by remember { mutableStateOf("") }
    val digits = text.filter { it.isDigit() }
    val focus = remember { FocusRequester() }
    LaunchedEffect(Unit) {
        // The sheet attaches its field a frame after it opens; focusing sooner throws.
        withFrameNanos { }
        runCatching { focus.requestFocus() }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = WF.colors.canvas,
    ) {
        Column(
            Modifier
                .padding(horizontal = 20.dp)
                .padding(bottom = 24.dp),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Type a barcode", style = WF.type.title, color = WF.colors.ink)
            SectionLabel("Barcode number")
            WaffledTextField(
                value = text,
                onValueChange = { text = it },
                placeholder = "e.g. 0049000028200",
                modifier = Modifier.focusRequester(focus),
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.Number,
                    imeAction = ImeAction.Search,
                ),
                keyboardActions = KeyboardActions(
                    onSearch = { if (digits.isNotEmpty()) onSubmit(digits) },
                ),
            )
            Text(
                "We’ll look it up in the product databases.",
                style = WF.type.caption,
                color = WF.colors.ink3,
            )
            WaffledPrimaryCTA(
                label = "Look up",
                onClick = { onSubmit(digits) },
                isDisabled = digits.isEmpty(),
            )
        }
    }
}
