package app.waffled.feature.lists

import org.junit.Test
import kotlin.test.assertEquals

/** A dragged item takes the section of the header it sits under, as in iOS `ListReorderTests`. */
class ListReorderTest {
    private val groups = ListGrouping.sections(
        listOf(sectioned("a", "A", "Bakery"), sectioned("b", "B", "Bakery"), sectioned("c", "C", "Dairy"), sectioned("d", "D", null)),
    )

    private fun shape(g: List<ListSectionGroup>) = g.joinToString(" | ") { s -> s.id + ":" + s.items.joinToString("") { it.id } }

    @Test
    fun `dragging past a row swaps places with it`() {
        assertEquals("Bakery:ba | Dairy:c | __ungrouped__:d", shape(ListReorder.dragged(groups, "a", "i:b")))
        assertEquals("Bakery:ba | Dairy:c | __ungrouped__:d", shape(ListReorder.dragged(groups, "b", "i:a")))
    }

    @Test
    fun `dragging past a header changes section`() {
        assertEquals("Bakery:a | Dairy:bc | __ungrouped__:d", shape(ListReorder.dragged(groups, "b", "h:Dairy")))
        assertEquals("Bakery:abc | Dairy: | __ungrouped__:d", shape(ListReorder.dragged(groups, "c", "h:Dairy")))
        assertEquals("Bakery:ab | Dairy: | __ungrouped__:cd", shape(ListReorder.dragged(groups, "c", "h:__ungrouped__")))
    }

    @Test
    fun `a drag above the first header or onto an unknown row changes nothing`() {
        assertEquals(groups, ListReorder.dragged(groups, "a", "h:Bakery"))
        assertEquals(groups, ListReorder.dragged(groups, "a", "completed-header"))
    }
}
