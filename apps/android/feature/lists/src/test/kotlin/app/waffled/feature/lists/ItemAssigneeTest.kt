package app.waffled.feature.lists

import app.waffled.core.model.Person
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** Who a saved item belongs to. Save always sends the assignee, so a wrong null unassigns it. */
class ItemAssigneeTest {

    private val jerry = ListItemDTO.Assignee(personId = "p1", name = "Jerry", avatarEmoji = "🥣", colorHex = "#2F7FED")
    private val elaine = Person(id = "p2", name = "Elaine", avatarEmoji = "💃", colorHex = "#E0548B")

    @Test
    fun `an untouched assignee survives when the household has not loaded`() {
        assertEquals(jerry, ItemAssignee.resolve("p1", members = emptyList(), original = jerry))
    }

    @Test
    fun `picking someone else uses their profile`() {
        val picked = ItemAssignee.resolve("p2", members = listOf(elaine), original = jerry)
        assertEquals("p2", picked?.personId)
        assertEquals("Elaine", picked?.name)
        assertEquals("💃", picked?.avatarEmoji)
    }

    @Test
    fun `anyone clears the assignee`() {
        assertNull(ItemAssignee.resolve(null, members = listOf(elaine), original = jerry))
    }
}
