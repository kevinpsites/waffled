package app.waffled.feature.today

import java.time.LocalDateTime
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** How full a goal's bar is drawn in the picker. */
class GoalFractionTest {

    private fun goal(target: Double, progress: Double) =
        TodayApi.Goal(id = "g", title = "t", target = target, totalProgress = progress)

    /** A zero target is not a target — dividing by it would be a crash or a bogus 100%. */
    @Test
    fun aZeroTargetIsNotATarget() {
        assertEquals(0.0, goal(target = 0.0, progress = 5.0).fraction)
    }

    @Test
    fun theFractionIsClampedToOne() {
        assertEquals(1.0, goal(target = 10.0, progress = 25.0).fraction)
        assertEquals(0.5, goal(target = 10.0, progress = 5.0).fraction)
    }
}

/**
 * The day-rollover timer. At household-tz midnight "today" changes, so the dinner and
 * chores on screen are suddenly yesterday's.
 */
class DayRolloverTest {

    private val zone: ZoneId = ZoneId.of("America/Chicago")

    @Test
    fun itWaitsUntilJustPastTheNextMidnight() {
        val at = LocalDateTime.of(2026, 7, 16, 23, 0).atZone(zone)
        // One hour, plus the one-second cushion past the boundary.
        assertEquals(60 * 60 * 1000L + 1_000L, millisUntilNextDay(at))
    }

    /** Landing exactly on midnight must schedule a whole day, not fire in a tight loop. */
    @Test
    fun midnightItselfSchedulesAFullDay() {
        val at = LocalDateTime.of(2026, 7, 16, 0, 0).atZone(zone)
        assertEquals(24 * 60 * 60 * 1000L + 1_000L, millisUntilNextDay(at))
    }

    /** A DST "spring forward" day is 23 hours — the wait must still be positive and sane. */
    @Test
    fun aDstDayStillSchedulesForward() {
        val at = LocalDateTime.of(2026, 3, 8, 1, 0).atZone(zone)
        val wait = millisUntilNextDay(at)
        assertTrue(wait > 0, "expected a positive wait, got $wait")
        assertTrue(wait <= 24 * 60 * 60 * 1000L + 1_000L, "expected at most a day, got $wait")
    }
}
