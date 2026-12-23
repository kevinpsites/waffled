package app.waffled.core.model

/** Trims an emoji field to whole user-visible characters; `String.take` cuts an emoji in half. */
object EmojiInput {
    /** One extended grapheme cluster. A regex, because `BreakIterator` only does emoji on newer JDKs. */
    private val grapheme = Regex("\\X")

    fun clamp(text: String, max: Int = 2): String =
        grapheme.findAll(text).take(max).joinToString("") { it.value }
}
