package app.waffled.feature.settings

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.awaitEachGesture
import androidx.compose.foundation.gestures.awaitFirstDown
import androidx.compose.foundation.gestures.drag
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledTextField
import app.waffled.core.design.colorFromHex

/** Red round to red again, so the ends of a sweep or a bar meet. */
private val rainbow = (0..360 step 60).map { Color.hsv(it % 360f, 1f, 1f) }

/**
 * The eight household swatches plus a custom well, the current one ringed. Android has no
 * system colour picker, so the well opens [CustomColorDialog]; [onPick] always receives
 * `#RRGGBB`, the only form the server accepts.
 */
@Composable
internal fun ColorSwatchPicker(hex: String, onPick: (String) -> Unit, size: Dp = 30.dp) {
    var choosing by remember { mutableStateOf(false) }
    val color = colorFromHex(hex)
    val custom = color != null && !WaffledSwatch.isPreset(hex)
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        WaffledSwatch.all.forEach { s ->
            val on = s.equals(hex, ignoreCase = true)
            Box(
                Modifier
                    .size(size)
                    .selectionRing(on)
                    .clip(CircleShape)
                    .background(colorFromHex(s) ?: WF.colors.ink3)
                    .clickable(role = Role.RadioButton) { onPick(s) }
                    .semantics { selected = on; contentDescription = "Color $s" },
            )
        }
        Box(
            Modifier
                .size(size)
                .selectionRing(custom)
                .clip(CircleShape)
                .background(Brush.sweepGradient(rainbow))
                .clickable(role = Role.Button) { choosing = true }
                .padding(4.dp)
                .background(WF.colors.card, CircleShape)
                .padding(2.dp)
                .background(color ?: WF.colors.ink3, CircleShape)
                .semantics { selected = custom; contentDescription = "Custom color" },
        )
    }
    if (choosing) {
        CustomColorDialog(
            initial = hex,
            onDismiss = { choosing = false },
            onDone = { choosing = false; onPick(it) },
        )
    }
}

/** Drawn past the swatch's own bounds, so a ringed swatch takes no more room than a plain one. */
@Composable
private fun Modifier.selectionRing(on: Boolean): Modifier {
    val ink = WF.colors.ink
    return if (!on) this else drawBehind {
        val stroke = 2.5.dp.toPx()
        drawCircle(ink, radius = size.minDimension / 2 + 3.dp.toPx() - stroke / 2, style = Stroke(stroke))
    }
}

/**
 * Hue, saturation and brightness by touch, or a typed hex. Reports once, on Done: the
 * callers save each colour they are handed, so a drag must not stream them.
 */
@Composable
private fun CustomColorDialog(initial: String, onDismiss: () -> Unit, onDone: (String) -> Unit) {
    // HSV, not hex, is the state: grey and black have no hue, and would snap the bar to red.
    var hsv by remember { mutableStateOf(HsvColor.parse(initial) ?: HsvColor(0f, 1f, 1f)) }
    var typed by remember { mutableStateOf(hsv.toHex()) }
    val typedIsColor = HsvColor.parse(typed) != null
    fun pick(next: HsvColor) {
        hsv = next
        typed = next.toHex()
    }

    Dialog(onDismissRequest = onDismiss) {
        Column(
            Modifier
                .fillMaxWidth()
                .clip(RoundedCornerShape(WF.radius.lg))
                .background(WF.colors.card)
                .verticalScroll(rememberScrollState())
                .padding(20.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Text(
                "Custom color",
                style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink,
            )
            ColorSurface(
                "Saturation and brightness",
                Modifier.height(180.dp),
                onMove = { x, y -> pick(hsv.copy(saturation = x, value = 1f - y)) },
            ) {
                drawRect(Brush.horizontalGradient(listOf(Color.White, Color.hsv(hsv.hue % 360f, 1f, 1f))))
                drawRect(Brush.verticalGradient(listOf(Color.Transparent, Color.Black)))
                thumb(hsv.saturation, 1f - hsv.value, hsv.toHex())
            }
            ColorSurface(
                "Hue",
                Modifier.height(28.dp),
                onMove = { x, _ -> pick(hsv.copy(hue = x * 360f)) },
            ) {
                drawRect(Brush.horizontalGradient(rainbow))
                thumb(hsv.hue / 360f, 0.5f, HsvColor(hsv.hue, 1f, 1f).toHex())
            }
            Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                SectionLabel("Hex")
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
                    Box(
                        Modifier
                            .size(44.dp)
                            .background(colorFromHex(hsv.toHex()) ?: WF.colors.ink3, RoundedCornerShape(WF.radius.sm))
                            .border(1.dp, WF.colors.hair, RoundedCornerShape(WF.radius.sm)),
                    )
                    WaffledTextField(
                        value = typed,
                        onValueChange = {
                            typed = it.take(7)
                            HsvColor.parse(typed)?.let { parsed -> hsv = parsed }
                        },
                        modifier = Modifier.weight(1f),
                        placeholder = "#RRGGBB",
                        keyboardOptions = KeyboardOptions(
                            capitalization = KeyboardCapitalization.Characters,
                            autoCorrectEnabled = false,
                            keyboardType = KeyboardType.Ascii,
                        ),
                        fill = WF.colors.panel,
                    )
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.End) {
                TextButton(onClick = onDismiss) { Text("Cancel", style = WF.type.label, color = WF.colors.ink2) }
                TextButton(onClick = { onDone(hsv.toHex()) }, enabled = typedIsColor) {
                    Text("Done", style = WF.type.label, color = if (typedIsColor) WF.colors.primary else WF.colors.ink3)
                }
            }
        }
    }
}

/** A gradient dragged on directly; [onMove] gets the touch as fractions of its size. */
@Composable
private fun ColorSurface(
    label: String,
    modifier: Modifier,
    onMove: (x: Float, y: Float) -> Unit,
    draw: DrawScope.() -> Unit,
) {
    val move by rememberUpdatedState(onMove)
    Box(
        modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(WF.radius.sm))
            .semantics { contentDescription = label }
            .pointerInput(Unit) {
                fun report(at: Offset) =
                    move((at.x / size.width).coerceIn(0f, 1f), (at.y / size.height).coerceIn(0f, 1f))
                awaitEachGesture {
                    val down = awaitFirstDown()
                    // Consumed from the first touch, or the dialog's scroll takes a vertical drag.
                    down.consume()
                    report(down.position)
                    drag(down.id) { change ->
                        change.consume()
                        report(change.position)
                    }
                }
            },
    ) {
        Canvas(Modifier.fillMaxSize(), onDraw = draw)
    }
}

/** White over a dark hairline, so it shows on any colour beneath it. */
private fun DrawScope.thumb(x: Float, y: Float, hex: String) {
    val r = 10.dp.toPx()
    val at = Offset((x * size.width).coerceIn(r, size.width - r), (y * size.height).coerceIn(r, size.height - r))
    drawCircle(colorFromHex(hex) ?: Color.White, r, at)
    drawCircle(Color.Black.copy(alpha = 0.25f), r, at, style = Stroke(4.dp.toPx()))
    drawCircle(Color.White, r, at, style = Stroke(2.5.dp.toPx()))
}
