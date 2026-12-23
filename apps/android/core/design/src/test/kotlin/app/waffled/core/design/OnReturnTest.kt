package app.waffled.core.design

import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals

class OnReturnTest {
    @Test fun `the clock wakes just as the minute turns`() {
        assertEquals(60_000, millisToNextMinute(Instant.parse("2026-12-22T23:59:00Z")))
        assertEquals(1, millisToNextMinute(Instant.parse("2026-12-22T23:59:59.999Z")))
    }
}
