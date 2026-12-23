package app.waffled.feature.pantry

import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class PlannedLeftoversTest {

    private val tuesday = LocalDate.of(2026, 12, 22)

    @Test
    fun aPlannedLeftoverNamesItsDay() {
        val planned = PlannedLeftovers(
            listOf(
                PlannedNight(" Chili ", tuesday),
                PlannedNight("Lasagna", tuesday.plusDays(6)),
                PlannedNight("Soup", tuesday.minusDays(1)),
                PlannedNight(null, tuesday),
            ),
            today = tuesday,
        )
        assertEquals("✓ today", planned.label("chili"))
        assertEquals("✓ Mon", planned.label("Lasagna"))
        assertNull(planned.label("Soup"), "yesterday's plan is over")
        assertNull(planned.label("Pie"))
    }

    @Test
    fun plannedTwiceShowsTheLaterNight() {
        val nights = listOf(PlannedNight("Chili", tuesday.plusDays(2)), PlannedNight("Chili", tuesday))
        assertEquals("✓ Thu", PlannedLeftovers(nights, tuesday).label("Chili"))
    }
}
