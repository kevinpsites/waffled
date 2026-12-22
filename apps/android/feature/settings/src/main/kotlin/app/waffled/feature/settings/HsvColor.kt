package app.waffled.feature.settings

import kotlin.math.abs
import kotlin.math.roundToInt

/** A colour as the picker edits it: [hue] in degrees, the other two in 0..1. */
internal data class HsvColor(val hue: Float, val saturation: Float, val value: Float) {

    fun toHex(): String {
        val h = hue.coerceIn(0f, 360f) % 360f
        val v = value.coerceIn(0f, 1f)
        val c = v * saturation.coerceIn(0f, 1f)
        val x = c * (1 - abs((h / 60f) % 2 - 1))
        val (r, g, b) = when ((h / 60f).toInt()) {
            0 -> Triple(c, x, 0f)
            1 -> Triple(x, c, 0f)
            2 -> Triple(0f, c, x)
            3 -> Triple(0f, x, c)
            4 -> Triple(x, 0f, c)
            else -> Triple(c, 0f, x)
        }
        return "#" + listOf(r, g, b).joinToString("") { channel ->
            ((channel + v - c) * 255).roundToInt().coerceIn(0, 255).toString(16).padStart(2, '0').uppercase()
        }
    }

    companion object {
        /** Six hex digits, `#` optional; anything else is null. */
        fun parse(hex: String): HsvColor? {
            val raw = hex.trim().removePrefix("#")
            if (raw.length != 6 || !raw.all { it in '0'..'9' || it in 'a'..'f' || it in 'A'..'F' }) return null
            val (r, g, b) = raw.chunked(2).map { it.toInt(16) / 255f }
            val max = maxOf(r, g, b)
            val delta = max - minOf(r, g, b)
            val hue = when {
                delta == 0f -> 0f
                max == r -> 60f * ((g - b) / delta)
                max == g -> 60f * ((b - r) / delta + 2)
                else -> 60f * ((r - g) / delta + 4)
            }
            return HsvColor((hue + 360f) % 360f, if (max == 0f) 0f else delta / max, max)
        }
    }
}
