package app.waffled.feature.lists

/**
 * Dragging a list item: the rows as they look while the finger moves. An item takes the
 * section of the header it sits under; that section is all a drop saves, because the
 * server keeps no order within one.
 */
object ListReorder {
    fun headerKey(sectionId: String): String = "h:$sectionId"
    fun itemKey(itemId: String): String = "i:$itemId"

    /** [groups] with [itemId] moved past the row [over]; unchanged when it can't go there. */
    fun dragged(groups: List<ListSectionGroup>, itemId: String, over: String): List<ListSectionGroup> {
        val keys = groups.flatMap { g -> listOf(headerKey(g.id)) + g.items.map { itemKey(it.id) } }.toMutableList()
        val to = keys.indexOf(over)
        // Index 0 is the first header: nothing sits above it.
        if (to <= 0 || !keys.remove(itemKey(itemId))) return groups
        keys.add(to, itemKey(itemId))

        val items = groups.flatMap { it.items }.associateBy { itemKey(it.id) }
        val sections = groups.associateBy { headerKey(it.id) }
        val out = mutableListOf<ListSectionGroup>()
        for (key in keys) {
            val section = sections[key]
            if (section != null) {
                out += section.copy(items = emptyList())
            } else {
                out[out.lastIndex] = out.last().let { it.copy(items = it.items + items.getValue(key)) }
            }
        }
        return out
    }

    fun sectionOf(groups: List<ListSectionGroup>, itemId: String): ListSectionGroup? =
        groups.firstOrNull { g -> g.items.any { it.id == itemId } }
}
