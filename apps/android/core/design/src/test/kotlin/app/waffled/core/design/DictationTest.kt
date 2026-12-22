package app.waffled.core.design

import kotlin.test.Test
import kotlin.test.assertEquals

class DictationTest {

    @Test
    fun speechAddsToWhatIsTyped() {
        assertEquals("Chili. Brown the beef", dictatedAfter("Chili. ", "Brown the beef"))
        assertEquals("Brown the beef", dictatedAfter("  ", "Brown the beef"))
        assertEquals("Chili.", dictatedAfter("Chili.", ""))
    }
}
