package app.waffled.feature.pantry

import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.path
import androidx.compose.ui.unit.dp

/** Vertical bars. The Material set only has a QR glyph, which is not what is on a packet. */
internal val BarcodeIcon: ImageVector by lazy {
    ImageVector.Builder("Barcode", 24.dp, 24.dp, 24f, 24f).apply {
        path(fill = SolidColor(Color.Black)) {
            listOf(2f to 2f, 5.5f to 1f, 8f to 2.5f, 12f to 1f, 14.5f to 2f, 18f to 1f, 20.5f to 1.5f)
                .forEach { (x, width) ->
                    moveTo(x, 5f)
                    lineTo(x + width, 5f)
                    lineTo(x + width, 19f)
                    lineTo(x, 19f)
                    close()
                }
        }
    }.build()
}
