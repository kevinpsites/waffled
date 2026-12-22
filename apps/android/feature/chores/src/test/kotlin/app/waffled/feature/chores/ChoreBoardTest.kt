package app.waffled.feature.chores

import app.waffled.core.model.Person
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** What dropping a chore on a column of the tablet board does, and which column is under a finger. */
class ChoreBoardTest {

    private val manager = ChorePermissions(canManage = true, canApprove = false)
    private val members = listOf(Person(id = "elaine", name = "Elaine"), Person(id = "george", name = "George"))

    private fun row(id: String, personId: String?, status: String = "pending") = ChoreRow(
        instance = ChoresApi.ChoreInstance(
            id = id, choreId = "c-$id", choreTitle = id, status = status, personId = personId,
        ),
        proofImageUrl = null, proofCacheKey = null, dueTimeLabel = null, overdueLabel = null, upcomingLabel = null,
    )

    private fun drop(
        row: ChoreRow,
        column: String?,
        permissions: ChorePermissions = manager,
        id: String = row.id,
    ) = ChoreDrop.resolve(id, column, listOf(row), members, permissions)

    @Test
    fun `dropping on a person hands the chore to them`() {
        assertEquals(ChoreMove("a", "george"), drop(row("a", "elaine"), "george"))
        assertEquals(ChoreMove("a", "george"), drop(row("a", null), "george"))
    }

    @Test
    fun `dropping on up for grabs takes the chore off its person`() {
        assertEquals(ChoreMove("a", null), drop(row("a", "elaine"), ChoreColumns.GRABS_ID))
    }

    @Test
    fun `dropping a chore where it already is does nothing`() {
        assertNull(drop(row("a", "elaine"), "elaine"))
        assertNull(drop(row("a", null), ChoreColumns.GRABS_ID))
    }

    @Test
    fun `only a manager's drop counts`() {
        assertNull(drop(row("a", null), "george", ChorePermissions.NONE))
        assertNull(drop(row("a", null), "george", ChorePermissions(canManage = false, canApprove = true)))
    }

    @Test
    fun `a chore finished during the drag stays where it is`() {
        assertNull(drop(row("a", "elaine", status = "done"), "george"))
        assertNull(drop(row("a", "elaine", status = "awaiting"), "george"))
    }

    @Test
    fun `a chore that left the board during the drag does nothing`() {
        assertNull(drop(row("a", "elaine"), "george", id = "gone"))
    }

    @Test
    fun `a drop outside any column or on someone who left the household does nothing`() {
        assertNull(drop(row("a", "elaine"), null))
        assertNull(drop(row("a", "elaine"), "ghost"))
    }

    private val slots = listOf(
        ChoreBoardSlot("one", left = 0, top = -100, width = 200, height = 460),
        ChoreBoardSlot("two", left = 214, top = -100, width = 200, height = 460),
        ChoreBoardSlot("three", left = 0, top = 374, width = 200, height = 460),
    )

    @Test
    fun `the column under the finger is found across rows`() {
        assertEquals("one", ChoreDrop.columnAt(10f, 10f, slots))
        assertEquals("two", ChoreDrop.columnAt(300f, 359f, slots))
        assertEquals("three", ChoreDrop.columnAt(199f, 374f, slots))
    }

    @Test
    fun `the gaps between columns belong to nobody`() {
        assertNull(ChoreDrop.columnAt(207f, 10f, slots))
        assertNull(ChoreDrop.columnAt(10f, 365f, slots))
        assertNull(ChoreDrop.columnAt(300f, 400f, slots))
    }

    @Test
    fun `holding a chore near the top or bottom edge scrolls the board that way`() {
        assertEquals(0f, ChoreDrop.edgeScroll(y = 300f, height = 600f, zone = 60f))
        assertEquals(-1f, ChoreDrop.edgeScroll(y = 0f, height = 600f, zone = 60f))
        assertEquals(1f, ChoreDrop.edgeScroll(y = 600f, height = 600f, zone = 60f))
        assertEquals(-0.5f, ChoreDrop.edgeScroll(y = 30f, height = 600f, zone = 60f))
        assertTrue(ChoreDrop.edgeScroll(y = 570f, height = 600f, zone = 60f) > 0f)
    }
}
