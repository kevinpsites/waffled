package app.waffled.core.design

import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class HorizontalSwipeTest {

    @Test
    fun aLongMostlySidewaysFlickSteps() {
        assertEquals(1, HorizontalSwipe.step(dx = -60f, dy = 10f))
        assertEquals(-1, HorizontalSwipe.step(dx = 60f, dy = 10f))
        assertNull(HorizontalSwipe.step(dx = 40f, dy = 0f))
        assertNull(HorizontalSwipe.step(dx = 60f, dy = 50f))
    }

    @Test
    fun aFlickFromTheBackGestureStripIsLeftToTheSystem() {
        assertNull(HorizontalSwipe.stepPastBackEdge(startX = 10f, dx = 120f, dy = 0f))
        assertEquals(-1, HorizontalSwipe.stepPastBackEdge(startX = 200f, dx = 120f, dy = 0f))
    }
}
