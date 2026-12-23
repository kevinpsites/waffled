package app.waffled.feature.chores

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class ChoreRewardTest {
    @Test
    fun `the symbol leads the amount`() {
        assertEquals("⭐ 3", choreRewardLabel(3, "⭐"))
    }

    @Test
    fun `no reward says nothing`() {
        assertNull(choreRewardLabel(0, "⭐"))
    }
}
