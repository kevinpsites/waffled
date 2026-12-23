package app.waffled.feature.today

import kotlin.test.Test
import kotlin.test.assertEquals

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
