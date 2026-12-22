package app.waffled.core.design

import java.text.Normalizer

/** The order of a searchable single-choice list; the web `SearchPicker` lists alike. */
object SearchPick {
    /**
     * Not searching: the chosen item first, then the rest as given. Searching: only matches,
     * the ones that start with the query first. Pass the choice the list OPENED on, so a tap
     * doesn't jump the row to the top.
     */
    fun <T> ordered(items: List<T>, query: String, label: (T) -> String, isChosen: (T) -> Boolean): List<T> {
        val q = fold(query.trim())
        if (q.isEmpty()) return items.filter(isChosen) + items.filterNot(isChosen)
        val (prefix, rest) = items.filter { fold(label(it)).contains(q) }.partition { fold(label(it)).startsWith(q) }
        return prefix + rest
    }

    /** "No tags match ‘tofu’" / "No tags yet." */
    fun emptyText(noun: String, query: String): String {
        val q = query.trim()
        return if (q.isEmpty()) "No $noun yet." else "No $noun match ‘$q’"
    }

    private fun fold(s: String): String =
        Normalizer.normalize(s, Normalizer.Form.NFD).replace(MARKS, "").lowercase()

    private val MARKS = Regex("\\p{Mn}+")
}
