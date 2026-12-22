package app.waffled.core.design

import kotlin.test.Test
import kotlin.test.assertEquals

class SwipeActionsTest {
    private val flick = 400f

    private fun settle(offset: Float, velocity: Float = 0f, leading: Float = 100f, trailing: Float = 200f) =
        swipeSettle(offset, velocity, leading, trailing, flick)

    @Test
    fun `a drag stops where the buttons end`() {
        assertEquals(100f, swipeClamp(500f, leading = 100f, trailing = 200f))
        assertEquals(-200f, swipeClamp(-500f, leading = 100f, trailing = 200f))
        assertEquals(-40f, swipeClamp(-40f, leading = 100f, trailing = 200f))
    }

    @Test
    fun `a side without buttons does not move`() {
        assertEquals(0f, swipeClamp(60f, leading = 0f, trailing = 200f))
        assertEquals(0f, settle(0f, velocity = 900f, leading = 0f))
    }

    @Test
    fun `past half way it opens, short of it it closes`() {
        assertEquals(-200f, settle(-101f))
        assertEquals(0f, settle(-99f))
        assertEquals(100f, settle(51f))
        assertEquals(0f, settle(49f))
    }

    @Test
    fun `a flick decides whatever the distance`() {
        assertEquals(-200f, settle(-10f, velocity = -900f))
        assertEquals(0f, settle(-190f, velocity = 900f))
        assertEquals(100f, settle(10f, velocity = 900f))
        assertEquals(0f, settle(90f, velocity = -900f))
    }

    @Test
    fun `a flick that ends at rest leaves the row closed`() {
        assertEquals(0f, settle(0f, velocity = -900f, leading = 0f, trailing = 0f))
        assertEquals(0f, settle(0f))
    }
}
