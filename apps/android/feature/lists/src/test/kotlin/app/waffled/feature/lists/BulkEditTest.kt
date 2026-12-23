package app.waffled.feature.lists

import app.waffled.core.model.Person
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** The multi-select bar's staged edits: untouched, cleared and set are three different things. */
class BulkEditTest {

    private val members = listOf(Person(id = "p1", name = "Jerry"))

    @Test
    fun `nothing staged is not a change`() {
        assertFalse(BulkEdit().hasChange)
        assertEquals("Section", BulkEdit().sectionLabel)
        assertEquals("Assign", BulkEdit().assigneeLabel(members))
        assertEquals("Priority", BulkEdit().priorityLabel)
    }

    @Test
    fun `clearing a field is a change with its own label`() {
        val edit = BulkEdit(section = Field.Set(null), assignee = Field.Set(null))
        assertTrue(edit.hasChange)
        assertEquals("No section", edit.sectionLabel)
        assertEquals("Unassign", edit.assigneeLabel(members))
    }

    @Test
    fun `a staged value names itself`() {
        val edit = BulkEdit(Field.Set("Dairy"), Field.Set("p1"), priority = 5)
        assertEquals("Dairy", edit.sectionLabel)
        assertEquals("Jerry", edit.assigneeLabel(members))
        assertEquals("Urgent", edit.priorityLabel)
        assertEquals("Assigned", BulkEdit(assignee = Field.Set("gone")).assigneeLabel(members))
    }
}
