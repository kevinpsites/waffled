package app.waffled.feature.meals

import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** Where a dragged meal lands, and when holding it near an edge scrolls. */
class PlanDropTest {

    private val cells = listOf(
        "2026-12-07" to Rect(0f, 100f, 200f, 300f),
        "2026-12-08" to Rect(0f, 312f, 200f, 500f),
        // Scrolled out of the viewport: clipped to nothing.
        "2026-12-09" to Rect(0f, 500f, 200f, 500f),
    )

    @Test
    fun `a drop lands on the cell under the finger`() {
        assertEquals("2026-12-07", PlanDrop.cellAt(Offset(10f, 100f), cells))
        assertEquals("2026-12-08", PlanDrop.cellAt(Offset(199f, 499f), cells))
    }

    @Test
    fun `a drop in a gap or on a clipped cell lands nowhere`() {
        assertNull(PlanDrop.cellAt(Offset(10f, 305f), cells))
        assertNull(PlanDrop.cellAt(Offset(10f, 500f), cells))
        assertNull(PlanDrop.cellAt(Offset(300f, 150f), cells))
    }

    @Test
    fun `holding near an edge scrolls faster the closer it gets`() {
        fun speed(y: Float) = PlanDrop.edgeScroll(y, height = 1000f, zone = 100f, bottomInset = 0f)
        assertEquals(0f, speed(500f))
        assertEquals(-0.5f, speed(50f))
        assertEquals(-1f, speed(-20f))
        assertEquals(0.5f, speed(950f))
        assertEquals(1f, speed(1100f))
    }

    /** The phone's tab bar floats over the list, so the finger can't reach the true bottom. */
    @Test
    fun `the bottom edge starts above what covers it`() {
        assertEquals(1f, PlanDrop.edgeScroll(850f, height = 1000f, zone = 100f, bottomInset = 150f))
        assertTrue(PlanDrop.edgeScroll(800f, height = 1000f, zone = 100f, bottomInset = 150f) in 0.4f..0.6f)
    }

    @Test
    fun `a sideways flick steps a week and a scroll doesn't`() {
        assertEquals(1, PlanDrop.swipeStep(dx = -80f, dy = 10f))
        assertEquals(-1, PlanDrop.swipeStep(dx = 80f, dy = 10f))
        assertNull(PlanDrop.swipeStep(dx = 40f, dy = 0f))
        assertNull(PlanDrop.swipeStep(dx = 80f, dy = 70f))
    }
}
