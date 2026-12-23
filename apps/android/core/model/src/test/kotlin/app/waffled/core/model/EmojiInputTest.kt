package app.waffled.core.model

import kotlin.test.Test
import kotlin.test.assertEquals

/** iOS trims an emoji field with `prefix(2)`, which counts whole characters, not UTF-16 units. */
class EmojiInputTest {
    @Test
    fun keepsTwoWholeEmoji() {
        assertEquals("🏖️🎒", EmojiInput.clamp("🏖️🎒🎂"))
        assertEquals("👨‍👩‍👧", EmojiInput.clamp("👨‍👩‍👧"))
        assertEquals("🇺🇸👍🏽", EmojiInput.clamp("🇺🇸👍🏽🎉"))
    }

    @Test
    fun plainTextAndEmptyPassThrough() {
        assertEquals("ab", EmojiInput.clamp("abc"))
        assertEquals("", EmojiInput.clamp(""))
    }
}
