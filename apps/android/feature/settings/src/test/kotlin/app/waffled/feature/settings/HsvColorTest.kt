package app.waffled.feature.settings

import kotlin.math.abs
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The custom colour picker's maths. The server accepts `#RRGGBB` and nothing else. */
class HsvColorTest {

    private fun near(expected: Float, actual: Float) =
        assertTrue(abs(expected - actual) < 0.01f, "expected $expected, was $actual")

    @Test fun parsesPrimariesToTheirHues() {
        val red = assertNotNull(HsvColor.parse("#FF0000"))
        near(0f, red.hue); near(1f, red.saturation); near(1f, red.value)
        near(120f, assertNotNull(HsvColor.parse("#00FF00")).hue)
        near(240f, assertNotNull(HsvColor.parse("#0000FF")).hue)
    }

    @Test fun writesSixUppercaseDigits() {
        assertEquals("#FF0000", HsvColor(0f, 1f, 1f).toHex())
        assertEquals("#FF0000", HsvColor(360f, 1f, 1f).toHex())
        assertEquals("#000000", HsvColor(200f, 1f, 0f).toHex())
        assertEquals("#FFFFFF", HsvColor(200f, 0f, 1f).toHex())
        assertEquals("#808080", HsvColor(0f, 0f, 0.5f).toHex())
    }

    @Test fun everySwatchSurvivesARoundTrip() {
        (WaffledSwatch.all + listOf("#123456", "#010203", "#FEDCBA")).forEach {
            assertEquals(it, assertNotNull(HsvColor.parse(it)).toHex())
        }
    }

    @Test fun typedHexMayOmitTheHashOrUseLowerCase() {
        assertEquals("#2F7FED", HsvColor.parse(" 2f7fed ")?.toHex())
    }

    @Test fun anUnfinishedOrInvalidHexIsNotAColor() {
        listOf("", "#", "#12345", "#1234567", "#GG0000", "#12345678").forEach { assertNull(HsvColor.parse(it), it) }
    }

    @Test fun outOfRangeInputIsClamped() {
        assertEquals("#FF0000", HsvColor(0f, 4f, 9f).toHex())
        assertEquals("#000000", HsvColor(-20f, -1f, -1f).toHex())
    }
}
