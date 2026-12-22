package app.waffled.feature.goalcharts

import androidx.compose.ui.graphics.Color
import app.waffled.core.model.GoalCadence
import app.waffled.core.model.GoalPoint
import app.waffled.core.model.GoalSeries
import app.waffled.core.model.HouseholdWeekStart
import java.time.LocalDate
import java.time.YearMonth
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

private val Sun = HouseholdWeekStart.Sunday
private val Mon = HouseholdWeekStart.Monday

/**
 * The derivations behind the eight goal visualisations.
 *
 * A `Canvas` cannot be exercised on the JVM, so every number the drawing depends on —
 * scale maxima, bucket assignment, grid alignment, streaks, pace, ring sweep angles —
 * lives in [GoalChartMath] as a pure function and is tested here. Mirrors the Swift
 * suite behind `apps/ios/.../Features/Goals/GoalStats.swift`.
 */
class GoalChartMathTest {

    private val today = LocalDate.of(2026, 8, 21) // a Friday

    /** Amounts are doubles, so every magnitude assertion carries a tolerance. */
    private val EPS = 0.0001

    private fun series(
        vararg points: GoalPoint,
        target: Int? = null,
        cadence: GoalCadence = GoalCadence.Daily,
        start: LocalDate? = LocalDate.of(2026, 1, 1),
        end: LocalDate? = null,
        colors: Map<String, String> = emptyMap(),
    ) = GoalSeries(
        points = points.toList(),
        target = target,
        cadence = cadence,
        rangeStart = start,
        rangeEnd = end,
        unit = "pages",
        personColors = colors,
    )

    /** Whole-number amounts stay written as Ints here; only the model widened. */
    private fun p(day: String, value: Int, person: String? = null) =
        GoalPoint(LocalDate.parse(day), value.toDouble(), person)

    /** A fractional amount, for the cases the widening exists for. */
    private fun pf(day: String, value: Double, person: String? = null) =
        GoalPoint(LocalDate.parse(day), value, person)

    // ---------------------------------------------------------------- day state

    @Test
    fun `a logged day paints heat`() {
        val stats = computeGoalChartStats(series(p("2026-08-20", 4)), today)
        assertEquals(DayPaint.Heat, stats.cell(LocalDate.of(2026, 8, 20)).paint)
    }

    @Test
    fun `every past day paints, before the start and after the deadline too`() {
        val stats = computeGoalChartStats(
            series(
                p("2026-07-18", 4),
                start = LocalDate.of(2026, 8, 1),
                end = LocalDate.of(2026, 8, 10),
            ),
            today,
        )
        // Backdated logs are allowed, so a day before the start can hold real progress.
        assertEquals(DayPaint.Heat, stats.cell(LocalDate.of(2026, 7, 18)).paint)
        assertEquals(DayPaint.Empty, stats.cell(LocalDate.of(2026, 7, 19)).paint)
        assertEquals(DayPaint.Empty, stats.cell(LocalDate.of(2026, 8, 15)).paint)
    }

    /**
     * The finer half of the same distinction. Both paint the quiet cell — a 13dp square
     * has no room for more — but the day sheet says "nothing was tracked" for one and
     * "logged, but nothing counted" for the other, and reads [DayCell.hasEntry] to tell
     * them apart. If the omission stopped surfacing here it would be doing no work at all.
     */
    @Test
    fun `an explicit zero is still distinguishable from an absent day`() {
        val stats = computeGoalChartStats(
            series(p("2026-08-19", 0), start = LocalDate.of(2026, 8, 1)),
            today,
        )
        val explicitZero = stats.cell(LocalDate.of(2026, 8, 19))
        val absent = stats.cell(LocalDate.of(2026, 8, 18))

        assertEquals(explicitZero.paint, absent.paint)
        assertTrue(explicitZero.hasEntry)
        assertTrue(!absent.hasEntry)
        assertNotEquals(explicitZero.hasEntry, absent.hasEntry)
    }

    @Test
    fun `a day after today is future regardless of range`() {
        val stats = computeGoalChartStats(series(end = today.plusYears(1)), today)
        assertEquals(DayPaint.Future, stats.cell(today.plusDays(1)).paint)
        // Yesterday is inside the window and simply had nothing logged.
        assertEquals(DayPaint.Empty, stats.cell(today.minusDays(1)).paint)
    }

    @Test
    fun `a floor pushes earlier days blank`() {
        val stats = computeGoalChartStats(series(p("2026-02-02", 3)), today)
        val floor = LocalDate.of(2026, 3, 1)
        assertEquals(DayPaint.Heat, stats.cell(LocalDate.of(2026, 2, 2)).paint)
        assertEquals(DayPaint.Blank, stats.cell(LocalDate.of(2026, 2, 2), floor).paint)
    }

    /**
     * iOS iterates a Swift Dictionary's keys for the per-person dots, so its dot order
     * is nondeterministic run to run. That is a bug, not a spec — Android sorts.
     */
    @Test
    fun `per-person ids on a day are ordered by the personColors order`() {
        val s = series(
            p("2026-08-20", 2, "zoe"),
            p("2026-08-20", 3, "abe"),
            p("2026-08-20", 1, "mia"),
            colors = linkedMapOf("mia" to "#123456", "abe" to "#654321"),
        )
        val cell = computeGoalChartStats(s, today).cell(LocalDate.of(2026, 8, 20))
        // Declared people first in declaration order, then anyone else lexically.
        assertEquals(listOf("mia", "abe", "zoe"), cell.personIds)
        assertEquals(6.0, cell.value, EPS)
    }

    @Test
    fun `a sub-unit log paints heat, not the quiet nothing-logged cell`() {
        // 20 minutes on an hours goal is 0.3333. Rounding it to 0 made the day paint as
        // Empty — the "logged, but nothing counted" cell — which is a lie about a day
        // somebody showed up for.
        val stats = computeGoalChartStats(series(pf("2026-08-20", 1.0 / 3.0)), today)
        val cell = stats.cell(LocalDate.of(2026, 8, 20))
        assertEquals(DayPaint.Heat, cell.paint)
        assertEquals(0.3333, cell.value, EPS)
    }

    @Test
    fun `a sub-unit log counts as an active day and keeps a streak alive`() {
        // activeDays and both streaks key off "total > 0", so a value rounded to zero
        // used to BREAK the streak that logging the day was meant to preserve.
        val stats = computeGoalChartStats(
            series(pf("2026-08-21", 1.0 / 3.0), pf("2026-08-20", 0.25), p("2026-08-19", 1)),
            today,
        )
        assertEquals(3, stats.activeDays)
        assertEquals(3, stats.currentStreak)
    }

    @Test
    fun `fractional amounts accumulate exactly across days and people`() {
        val stats = computeGoalChartStats(
            series(
                pf("2026-08-20", 1.0833, "abe"),
                pf("2026-08-20", 0.3333, "mia"),
                pf("2026-08-19", 0.5, "abe"),
            ),
            today,
        )
        assertEquals(1.9166, stats.total, EPS)
        assertEquals(1.4166, stats.byDay[LocalDate.of(2026, 8, 20)]!!.total, EPS)
        assertEquals(1.5833, stats.byPerson["abe"]!!, EPS)
        assertEquals(LocalDate.of(2026, 8, 20), stats.bestDay)
    }

    // ---------------------------------------------------------------- grids

    @Test
    fun `startOfWeek anchors on Sunday`() {
        // 2026-08-21 is a Friday; its week starts Sunday 2026-08-16.
        assertEquals(LocalDate.of(2026, 8, 16), startOfWeek(today, Sun))
        assertEquals(LocalDate.of(2026, 8, 16), startOfWeek(LocalDate.of(2026, 8, 16), Sun))
        assertEquals(LocalDate.of(2026, 8, 16), startOfWeek(LocalDate.of(2026, 8, 22), Sun))
    }

    @Test
    fun `a Monday household cuts every grid on Monday`() {
        // The four week-bucketed views follow the household's first day, not a fixed Sunday.
        assertEquals(LocalDate.of(2026, 8, 17), startOfWeek(today, Mon))
        assertEquals(LocalDate.of(2026, 8, 10), startOfWeek(LocalDate.of(2026, 8, 16), Mon))

        val stats = computeGoalChartStats(series(), today)
        // 2026-08-01 is a Saturday: five blanks (Mon..Fri) before it on a Monday grid.
        assertEquals(5, monthGrid(stats, YearMonth.of(2026, 8), Mon).lead)
        // 2026-02-01 is a Sunday: the LAST column on a Monday grid.
        assertEquals(6, monthGrid(stats, YearMonth.of(2026, 2), Mon).lead)
        // 2026-01-01 is a Thursday, so the first column starts Monday 2025-12-29.
        assertEquals(LocalDate.of(2025, 12, 29), yearColumns(stats, today, Mon).first().first().day)
    }

    @Test
    fun `the weekday heads rotate with the first day`() {
        assertEquals(listOf("S", "M", "T", "W", "T", "F", "S"), weekdayHeads(Sun))
        assertEquals(listOf("M", "T", "W", "T", "F", "S", "S"), weekdayHeads(Mon))
    }

    @Test
    fun `a week grid is seven consecutive days from its Sunday`() {
        val stats = computeGoalChartStats(series(p("2026-08-18", 5)), today)
        val cells = weekCells(stats, startOfWeek(today, Sun))
        assertEquals(7, cells.size)
        assertEquals(LocalDate.of(2026, 8, 16), cells.first().day)
        assertEquals(LocalDate.of(2026, 8, 22), cells.last().day)
        assertEquals(5.0, cells[2].value, EPS) // Tuesday
        assertEquals(DayPaint.Future, cells[6].paint)
    }

    @Test
    fun `a month grid leads with the right number of blanks`() {
        val stats = computeGoalChartStats(series(), today)
        // 2026-08-01 is a Saturday -> six leading slots (Sun..Fri).
        val aug = monthGrid(stats, YearMonth.of(2026, 8), Sun)
        assertEquals(6, aug.lead)
        assertEquals(31, aug.cells.size)
        // 2026-02-01 is a Sunday -> no leading slots, and 2026 is not a leap year.
        val feb = monthGrid(stats, YearMonth.of(2026, 2), Sun)
        assertEquals(0, feb.lead)
        assertEquals(28, feb.cells.size)
    }

    @Test
    fun `year columns run whole Sunday weeks from the week containing Jan 1 up to today`() {
        val stats = computeGoalChartStats(series(), today)
        val cols = yearColumns(stats, today, Sun)
        assertTrue(cols.all { it.size == 7 })
        // 2026-01-01 is a Thursday, so the first column starts Sunday 2025-12-28.
        assertEquals(LocalDate.of(2025, 12, 28), cols.first().first().day)
        // Days before Jan 1 are floored out of the current-year grid.
        assertEquals(DayPaint.Blank, cols.first()[0].paint)
        assertTrue(cols.last().any { it.day == today })
    }

    // ---------------------------------------------------------------- maxima

    @Test
    fun `a scale maximum ignores future days and never divides by zero`() {
        val stats = computeGoalChartStats(
            series(p("2026-08-18", 3), p("2026-08-25", 99)),
            today,
        )
        val cells = weekCells(stats, startOfWeek(today, Sun))
        assertEquals(3.0, scaleMax(cells), EPS)
        assertEquals(1.0, scaleMax(emptyList()), EPS)
        assertEquals(1.0, scaleMax(weekCells(stats, startOfWeek(LocalDate.of(2026, 7, 1), Sun))), EPS)
    }

    @Test
    fun `a scale maximum is not floored at one, which would flatten a sub-unit goal`() {
        // An hours goal whose week is 20 and 30 minutes has a true max of 0.5. Clamping
        // the denominator to 1.0 would paint the whole week at half intensity forever and
        // the biggest day would never reach the top of the ramp — the same class of bug as
        // rounding the amount away in the first place.
        val stats = computeGoalChartStats(
            series(pf("2026-08-17", 1.0 / 3.0), pf("2026-08-18", 0.5)),
            today,
        )
        val cells = weekCells(stats, startOfWeek(today, Sun))
        val max = scaleMax(cells)
        assertEquals(0.5, max, EPS)
        assertEquals(1f, heatIntensity(0.5, max), "the best day tops the ramp")
        assertEquals(0.6666f, heatIntensity(1.0 / 3.0, max), 0.0001f)
    }

    @Test
    fun `the scale denominator only falls back to one when there is nothing to scale`() {
        assertEquals(0.25, scaleDenominator(0.25), EPS, "real fractional data wins")
        assertEquals(1.0, scaleDenominator(null), EPS)
        assertEquals(1.0, scaleDenominator(0.0), EPS, "never divide by zero")
    }

    @Test
    fun `yearMax is the biggest day in todays calendar year`() {
        val stats = computeGoalChartStats(
            series(p("2025-06-01", 500), p("2026-06-01", 12), p("2026-07-04", 30)),
            today,
        )
        assertEquals(30.0, stats.yearMax, EPS)
    }

    // ---------------------------------------------------------------- totals

    @Test
    fun `byMonth buckets todays calendar year only`() {
        val stats = computeGoalChartStats(
            series(p("2025-08-01", 7), p("2026-01-05", 2), p("2026-08-02", 4), p("2026-08-03", 6)),
            today,
        )
        assertEquals(12, stats.byMonth.size)
        assertEquals(2.0, stats.byMonth[0], EPS)
        assertEquals(10.0, stats.byMonth[7], EPS)
        assertEquals(0.0, stats.byMonth[11], EPS)
    }

    @Test
    fun `byMonthPerPerson splits the month total`() {
        val stats = computeGoalChartStats(
            series(p("2026-08-02", 4, "abe"), p("2026-08-03", 6, "mia"), p("2026-08-04", 1, "abe")),
            today,
        )
        assertEquals(mapOf("abe" to 5.0, "mia" to 6.0), stats.byMonthPerPerson[7])
        assertEquals(mapOf("abe" to 5.0, "mia" to 6.0), stats.byPerson)
    }

    // ---------------------------------------------------------------- streaks

    @Test
    fun `currentStreak counts back from today`() {
        val stats = computeGoalChartStats(
            series(p("2026-08-21", 1), p("2026-08-20", 1), p("2026-08-19", 1), p("2026-08-17", 1)),
            today,
        )
        assertEquals(3, stats.currentStreak)
        assertEquals(3, stats.longestStreak)
        assertEquals(4, stats.activeDays)
    }

    @Test
    fun `currentStreak survives a gap of one day but not two`() {
        val yesterdayOnly = computeGoalChartStats(series(p("2026-08-20", 1)), today)
        assertEquals(1, yesterdayOnly.currentStreak)

        val staleByTwo = computeGoalChartStats(series(p("2026-08-19", 1)), today)
        assertEquals(0, staleByTwo.currentStreak)
    }

    @Test
    fun `a zero-valued day breaks a streak`() {
        val stats = computeGoalChartStats(
            series(p("2026-08-21", 1), p("2026-08-20", 0), p("2026-08-19", 1)),
            today,
        )
        assertEquals(1, stats.currentStreak)
        assertEquals(1, stats.longestStreak)
    }

    @Test
    fun `longestStreak finds the longest run anywhere`() {
        val stats = computeGoalChartStats(
            series(
                p("2026-03-01", 1), p("2026-03-02", 1), p("2026-03-03", 1), p("2026-03-04", 1),
                p("2026-08-21", 1),
            ),
            today,
        )
        assertEquals(4, stats.longestStreak)
        assertEquals(1, stats.currentStreak)
    }

    // ---------------------------------------------------------------- pace

    @Test
    fun `pace is target times elapsed over the goals own duration`() {
        val stats = computeGoalChartStats(
            series(
                p("2026-08-01", 40),
                target = 100,
                start = LocalDate.of(2026, 8, 1),
                end = LocalDate.of(2026, 8, 31), // a 30-day duration
            ),
            today,
        )
        val pace = stats.pace!!
        // 20 of 30 days elapsed -> 66.67 of the 100 target. Kept EXACT rather than
        // rounded to 67: pace is an interpolation of a whole target across elapsed time,
        // and rounding it made the standing jitter by up to half a unit against a total
        // that no longer rounds either. Only 40 logged -> 26.67 behind.
        assertEquals(66.6666, pace.paceValue, EPS)
        assertEquals(-26.6666, pace.delta, EPS)
        assertEquals(LocalDate.of(2026, 8, 31), pace.endLabel)
    }

    @Test
    fun `pace is null without an end date or without a target`() {
        assertNull(computeGoalChartStats(series(target = 100), today).pace)
        assertNull(
            computeGoalChartStats(series(end = LocalDate.of(2026, 12, 31)), today).pace,
        )
    }

    @Test
    fun `elapsed is clamped so a finished goal never paces past its target`() {
        val stats = computeGoalChartStats(
            series(
                target = 100,
                start = LocalDate.of(2026, 1, 1),
                end = LocalDate.of(2026, 3, 1),
            ),
            today,
        )
        assertEquals(100.0, stats.pace!!.paceValue, EPS)
    }

    @Test
    fun `projectedFinish extends the trailing fourteen-day rate`() {
        // 14 pages over the trailing 14 days -> 1 page a day; 60 to go -> 60 days out.
        val points = (0..13).map { p(today.minusDays(it.toLong()).toString(), 1) }
        val stats = computeGoalChartStats(
            GoalSeries(points = points, target = 74, rangeStart = LocalDate.of(2026, 1, 1)),
            today,
        )
        assertEquals(today.plusDays(60), stats.projectedFinish)
    }

    @Test
    fun `projectedFinish is today once the target is met and null with no recent rate`() {
        val met = computeGoalChartStats(series(p("2026-08-01", 10), target = 5), today)
        assertEquals(today, met.projectedFinish)

        val stale = computeGoalChartStats(series(p("2026-02-01", 1), target = 500), today)
        assertNull(stale.projectedFinish)
    }

    // ---------------------------------------------------------------- heat ramp

    @Test
    fun `heatColor lerps component-wise between the two tokens and clamps`() {
        val base = Color(0.2f, 0.4f, 0.6f)
        val peak = Color(0.8f, 0.4f, 0.0f)
        assertEquals(base, heatColor(0f, base, peak))
        assertEquals(peak, heatColor(1f, base, peak))
        assertEquals(base, heatColor(-3f, base, peak))
        assertEquals(peak, heatColor(9f, base, peak))

        // sRGB Colors are stored 8 bits per channel, so one quantisation step (1/255 =
        // 0.0039) is the tightest tolerance any component comparison can hold.
        val step = 1f / 255f
        val mid = heatColor(0.5f, base, peak)
        assertEquals(0.5f, mid.red, step)
        assertEquals(0.4f, mid.green, step)
        assertEquals(0.3f, mid.blue, step)
        assertEquals(1f, mid.alpha, step)
    }

    @Test
    fun `heat intensity is the day over the scale max`() {
        assertEquals(0f, heatIntensity(0.0, 8.0))
        assertEquals(0.5f, heatIntensity(4.0, 8.0))
        assertEquals(1f, heatIntensity(8.0, 8.0))
        assertEquals(1f, heatIntensity(80.0, 8.0), "never overshoots the ramp")
        assertEquals(0f, heatIntensity(4.0, 0.0), "a zero max must not divide by zero")
        // The point of the widening: a third of a unit is a third of the ramp, not zero.
        assertEquals(0.3333f, heatIntensity(1.0 / 3.0, 1.0), 0.0001f)
    }

    @Test
    fun `the dark-text threshold matches iOS`() {
        assertEquals(0.55f, HEAT_DARK_THRESHOLD)
        assertTrue(!isHeatDark(0.55f))
        assertTrue(isHeatDark(0.56f))
    }

    // ---------------------------------------------------------------- ring geometry

    @Test
    fun `ring sectors are thirty degrees apart with a gap, starting at twelve o clock`() {
        val jan = ringSector(0)
        // 0deg + half the 3deg gap, shifted to Compose's 3-o'clock origin.
        assertEquals(-88.5f, jan.startAngle, 0.001f)
        assertEquals(27f, jan.sweepAngle, 0.001f)

        val dec = ringSector(11)
        assertEquals(241.5f, dec.startAngle, 0.001f)
        assertEquals(27f, dec.sweepAngle, 0.001f)
        assertEquals(30f, ringSector(1).startAngle - jan.startAngle, 0.001f)
    }

    @Test
    fun `a ring wedge fills from the inner radius in proportion to the month`() {
        assertEquals(56f, ringFillRadius(0.0, 10.0, 56f, 116f), 0.001f)
        assertEquals(86f, ringFillRadius(5.0, 10.0, 56f, 116f), 0.001f)
        assertEquals(116f, ringFillRadius(10.0, 10.0, 56f, 116f), 0.001f)
        assertEquals(116f, ringFillRadius(40.0, 10.0, 56f, 116f), 0.001f, "clamped to the outer radius")
    }

    @Test
    fun `a tap on the ring resolves to the month under it`() {
        assertEquals(0, ringMonthAt(0f, -10f), "straight up is January")
        assertEquals(3, ringMonthAt(10f, 0f), "three o'clock is April")
        assertEquals(6, ringMonthAt(0f, 10f), "straight down is July")
        assertEquals(9, ringMonthAt(-10f, 0f), "nine o'clock is October")
        assertEquals(11, ringMonthAt(-1f, -10f), "just anticlockwise of up is December")
    }

    // ---------------------------------------------------------------- collection

    @Test
    fun `a collection shelf never has fewer slots than the items already done`() {
        assertEquals(12, collectionSlots(target = 12, done = 3))
        assertEquals(15, collectionSlots(target = 12, done = 15))
        assertEquals(1, collectionSlots(target = null, done = 0))
    }

    // ---------------------------------------------------------------- pace staircase

    @Test
    fun `the pace line visits only the days that changed it`() {
        val stats = computeGoalChartStats(
            series(
                p("2026-08-03", 4), p("2026-08-06", 6),
                start = LocalDate.of(2026, 8, 1),
            ),
            LocalDate.of(2026, 8, 8),
        )
        // Origin; the previous value held to the day BEFORE each jump; the jump; today.
        // Day 2 is 08-03 (+4) and day 5 is 08-06 (+6), so the total steps 0 -> 4 -> 10.
        assertEquals(
            listOf(0f to 0f, 1f to 0f, 2f to 4f, 4f to 4f, 5f to 10f, 7f to 10f),
            pacePoints(stats).map { it.x to it.y },
        )
    }

    @Test
    fun `the pace line ignores days outside the window`() {
        val stats = computeGoalChartStats(
            series(
                p("2025-12-31", 99), p("2026-08-03", 4),
                start = LocalDate.of(2026, 8, 1),
            ),
            LocalDate.of(2026, 8, 4),
        )
        assertEquals(4f, pacePoints(stats).last().y, "the out-of-window day must not accumulate")
    }

    @Test
    fun `a pace line with nothing logged is still a valid two-point path`() {
        val points = pacePoints(computeGoalChartStats(series(start = LocalDate.of(2026, 8, 1)), today))
        assertTrue(points.size >= 2)
        assertTrue(points.all { it.y == 0f })
    }

    @Test
    fun `percentOf truncates and tolerates a zero denominator`() {
        assertEquals(50, percentOf(1, 2))
        assertEquals(66, percentOf(2, 3))
        assertEquals(0, percentOf(3, 0))
        assertEquals(100, percentOf(9, 9))
    }

    // ---------------------------------------------------------------- axes

    @Test
    fun `value ticks step in round numbers from zero and stay under the top`() {
        assertEquals(listOf(0.0, 200.0, 400.0, 600.0, 800.0, 1000.0), axisTicks(1050.0))
        assertEquals(listOf(0.0, 20.0, 40.0, 60.0, 80.0), axisTicks(80.0))
        assertEquals(listOf(0.0, 0.1, 0.2, 0.3, 0.4, 0.5).size, axisTicks(0.5).size)
        assertEquals(listOf(0.0), axisTicks(0.0))
        assertEquals("1,000", axisText(1000.0))
    }

    @Test
    fun `the bar axis tops out on a round number above the tallest bar`() {
        assertEquals(70.0, axisTop(67.0), EPS)
        assertEquals(80.0, axisTop(80.0), EPS)
        assertEquals(1.0, axisTop(0.0), EPS)
    }

    @Test
    fun `a long pace axis is labelled by month, thinned to fit`() {
        val short = dateTicks(LocalDate.of(2026, 8, 20), LocalDate.of(2026, 12, 5))
        assertEquals(listOf(12f, 42f, 73f, 103f), short.map { it.x })
        assertEquals(shortMonthName(8), short.first().label)

        val twoYears = dateTicks(LocalDate.of(2026, 1, 1), LocalDate.of(2027, 12, 31))
        assertTrue(twoYears.size in 2..6, "${twoYears.size} labels")
    }

    @Test
    fun `a short pace axis is labelled by day`() {
        val ticks = dateTicks(LocalDate.of(2026, 8, 2), LocalDate.of(2026, 8, 14))
        assertEquals(listOf(0f, 4f, 8f, 12f), ticks.map { it.x })
        assertEquals(monthDay(LocalDate.of(2026, 8, 2)), ticks.first().label)
        assertEquals(1, dateTicks(today, today).size)
    }

    @Test
    fun `the pace badge measures from the rounded pace and drops the decimal`() {
        val ahead = computeGoalChartStats(
            series(p("2026-08-20", 99), target = 100, start = today.minusDays(1), end = today.plusDays(364)),
            today,
        )
        assertEquals("+99 pages vs pace", paceBadgeText(ahead))
        val behind = computeGoalChartStats(
            series(p("2026-08-20", 1), target = 100, start = today.minusDays(50), end = today.plusDays(50)),
            today,
        )
        assertEquals("-49 pages vs pace", paceBadgeText(behind))
        assertNull(paceBadgeText(computeGoalChartStats(series(target = 100), today)))
    }

    @Test
    fun `the week change reads as a signed amount to one decimal`() {
        assertEquals("+5 vs last", weekDeltaText(8.0, 3.0))
        assertEquals("-0.3 vs last", weekDeltaText(1.0, 1.3333))
        assertEquals("+0 vs last", weekDeltaText(2.0, 2.0))
        assertNull(weekDeltaText(0.0, 0.0))
    }

    // ---------------------------------------------------------------- entries

    @Test
    fun `a day or month sheet lists the entries logged in it`() {
        val a = GoalChartEntry(LocalDate.of(2026, 8, 20), 1.0, note = "walk")
        val b = GoalChartEntry(LocalDate.of(2026, 8, 2), 2.0)
        val c = GoalChartEntry(LocalDate.of(2025, 8, 20), 3.0)
        val all = listOf(a, b, c)
        assertEquals(listOf(a), entriesOn(all, LocalDate.of(2026, 8, 20)))
        assertEquals(listOf(a, b), entriesIn(all, YearMonth.of(2026, 8)))
        assertEquals("walk", a.label)
        assertEquals("Logged progress", b.label)
        assertEquals("Logged progress", b.copy(note = " ").label)
    }
}
