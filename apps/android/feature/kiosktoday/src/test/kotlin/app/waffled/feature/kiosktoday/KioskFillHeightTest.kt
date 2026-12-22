package app.waffled.feature.kiosktoday

import kotlin.test.Test
import kotlin.test.assertEquals

/** The week and grocery cards take a column's spare height, but never collapse to nothing. */
class KioskFillHeightTest {

    @Test
    fun takesWhatTheOtherCardsLeave() =
        assertEquals(480, kioskFillHeight(viewport = 1000, others = 500, gaps = 20, min = 240))

    @Test
    fun aCrowdedColumnKeepsTheMinimumAndScrolls() =
        assertEquals(240, kioskFillHeight(viewport = 1000, others = 940, gaps = 20, min = 240))

    @Test
    fun othersTallerThanTheScreenStillLeaveTheMinimum() =
        assertEquals(240, kioskFillHeight(viewport = 1000, others = 1400, gaps = 40, min = 240))
}
