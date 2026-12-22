package app.waffled.core.design

import androidx.compose.ui.text.TextRange
import androidx.compose.ui.text.input.TextFieldValue
import kotlin.test.Test
import kotlin.test.assertEquals

class CaretFieldTest {
    @Test fun `words that load into an empty field leave the cursor after them`() {
        assertEquals(TextRange(10), caretField(TextFieldValue(""), "TV dinners").selection)
    }

    @Test fun `typing in the middle keeps the cursor there`() {
        val typed = TextFieldValue("TV big dinners", TextRange(6))
        assertEquals(typed, caretField(typed, "TV big dinners"))
    }

    @Test fun `a refused edit shows the caller's text`() {
        assertEquals("abc", caretField(TextFieldValue("abcd", TextRange(4)), "abc").text)
    }
}
