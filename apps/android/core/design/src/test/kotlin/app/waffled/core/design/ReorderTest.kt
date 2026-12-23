package app.waffled.core.design

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class ReorderTest {
    private val a = RowBounds("a", 0, 50)
    private val b = RowBounds("b", 50, 50)
    private val tall = RowBounds("tall", 100, 200)

    @Test
    fun aRowPassesANeighbourAtItsCentre() {
        assertNull(reorderTarget(20f, a, listOf(b, tall)))
        assertEquals("b", reorderTarget(30f, a, listOf(b, tall)))
        assertEquals("a", reorderTarget(20f, b, listOf(a, tall)))
        assertNull(reorderTarget(50f, b, listOf(a, tall)))
    }

    @Test
    fun aFastDragLandsOnTheFurthestRowPassed() {
        assertEquals("tall", reorderTarget(170f, a, listOf(b, tall)))
        assertEquals("a", reorderTarget(10f, tall, listOf(a, b)))
    }

    @Test
    fun aShortRowDoesNotSwapStraightBackPastATallOne() {
        // After b passes tall the finger is where it was, and b now sits below tall.
        val movedTall = tall.copy(offset = 50)
        val movedB = b.copy(offset = 250)
        val top = 155f
        assertEquals("tall", reorderTarget(top, b, listOf(a, tall)))
        assertNull(reorderTarget(top, movedB, listOf(a, movedTall)))
    }
}
