package app.waffled.feature.pantry

import android.util.Size
import androidx.camera.core.CameraSelector
import androidx.camera.core.resolutionselector.ResolutionSelector
import androidx.camera.core.resolutionselector.ResolutionStrategy
import androidx.camera.view.CameraController
import androidx.camera.view.LifecycleCameraController
import androidx.camera.view.PreviewView
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.ContextCompat
import androidx.lifecycle.compose.LocalLifecycleOwner
import java.util.concurrent.Executors
import zxingcpp.BarcodeReader
import zxingcpp.BarcodeReader.Format

/**
 * The live viewfinder. Reports every barcode it sees, on the main thread and once per
 * frame; [BarcodeGate] decides what to act on. Only the retail formats are enabled, so a
 * QR code on the same packet is never read.
 */
@Composable
internal fun BarcodeCamera(
    onRead: (raw: String, isUpcA: Boolean) -> Unit,
    onUnavailable: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val context = LocalContext.current
    val owner = LocalLifecycleOwner.current
    val currentOnRead by rememberUpdatedState(onRead)
    val currentOnUnavailable by rememberUpdatedState(onUnavailable)
    val controller = remember { LifecycleCameraController(context) }

    DisposableEffect(controller, owner) {
        val main = ContextCompat.getMainExecutor(context)
        // Decoding a frame takes long enough to drop UI frames, so it runs off the main thread.
        val decoding = Executors.newSingleThreadExecutor()
        val reader = BarcodeReader(
            BarcodeReader.Options(
                formats = setOf(
                    Format.EAN_13,
                    Format.EAN_8,
                    Format.UPC_A,
                    Format.UPC_E,
                    Format.CODE_39,
                    Format.CODE_93,
                    Format.CODE_128,
                    Format.ITF,
                ),
                tryRotate = true,
            ),
        )
        var disposed = false

        controller.setEnabledUseCases(CameraController.IMAGE_ANALYSIS)
        // The 640x480 default is too coarse for the thin bars of an EAN-13 at arm's length.
        controller.imageAnalysisResolutionSelector = ResolutionSelector.Builder()
            .setResolutionStrategy(
                ResolutionStrategy(
                    Size(1280, 720),
                    ResolutionStrategy.FALLBACK_RULE_CLOSEST_HIGHER_THEN_LOWER,
                ),
            )
            .build()
        controller.setImageAnalysisAnalyzer(decoding) { frame ->
            val code = frame.use { image ->
                runCatching { reader.read(image) }.getOrNull()?.firstOrNull { !it.text.isNullOrEmpty() }
            } ?: return@setImageAnalysisAnalyzer
            main.execute {
                if (!disposed) currentOnRead(code.text.orEmpty(), code.format == Format.UPC_A)
            }
        }

        // Which lenses exist is only known once CameraX has started.
        controller.initializationFuture.addListener(
            {
                if (disposed) return@addListener
                runCatching {
                    controller.cameraSelector = listOf(
                        CameraSelector.DEFAULT_BACK_CAMERA,
                        CameraSelector.DEFAULT_FRONT_CAMERA,
                    ).first(controller::hasCamera)
                    controller.bindToLifecycle(owner)
                }.onFailure { currentOnUnavailable() }
            },
            main,
        )

        onDispose {
            disposed = true
            controller.clearImageAnalysisAnalyzer()
            controller.unbind()
            decoding.shutdown()
        }
    }

    AndroidView(
        factory = {
            PreviewView(it).apply {
                scaleType = PreviewView.ScaleType.FILL_CENTER
                // A texture stays inside Compose's clipping and layering; a surface does not.
                implementationMode = PreviewView.ImplementationMode.COMPATIBLE
                this.controller = controller
            }
        },
        onRelease = { it.controller = null },
        modifier = modifier,
    )
}
