package app.waffled.feature.meals

import app.waffled.core.food.PlanEntryKind
import app.waffled.core.network.WaffledJson
import org.junit.Test
import java.time.LocalDate
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The Plan's derived state. Entries mirror `GET /api/meals/week`. */
class PlanLogicTest {

    private fun entry(json: String): WeekEntryDTO = WaffledJson.decodeFromString(json)

    /** A meal night: two fixed dishes and one shuffled side. */
    private fun shrimpNight(
        date: String = "2026-12-07",
        status: String = "planned",
        locked: Boolean = false,
    ) = entry(
        """
        {"id":"e1","date":"$date","mealType":"dinner","title":null,"recipeId":null,"mealId":"m1",
         "meal":{"id":"m1","name":"Honey Walnut Shrimp night","servings":4,"recipes":[]},
         "recipe":null,"cook":null,"kind":"meal","detail":null,"status":"$status",
         "dishes":[
           {"recipeId":"r1","title":"Shrimp","emoji":"🍤","imageUrl":null,"course":"main","role":"main","source":"fixed","slotId":"s1","pickIndex":null,"locked":null},
           {"recipeId":"r2","title":"White rice","emoji":"🍚","imageUrl":"/media/rice.jpg","course":"side","role":"side","source":"fixed","slotId":"s2","pickIndex":null,"locked":null},
           {"recipeId":"r3","title":"Bok choy with garlic","emoji":"🥬","imageUrl":null,"course":"side","role":"side","source":"pick","slotId":"s3","pickIndex":0,"locked":$locked}
         ]}
        """,
    )

    private fun recipeNight(date: String, mealType: String = "dinner", status: String = "planned") = entry(
        """
        {"id":"r-$date-$mealType","date":"$date","mealType":"$mealType","title":null,"recipeId":"r9","mealId":null,"meal":null,
         "recipe":{"title":"Birria tacos","emoji":"🌮","category":"main","servings":4,"imageUrl":null},
         "cook":null,"kind":"recipe","detail":null,"status":"$status",
         "dishes":[{"recipeId":"r9","title":"Birria tacos","emoji":"🌮","course":"main","role":null,"source":"recipe"}]}
        """,
    )

    private fun plainNight(date: String, kind: String, title: String?, detail: String? = null) =
        WeekEntryDTO(id = "p-$date", date = date, mealType = "dinner", title = title, kind = kind, detail = detail, status = "planned", dishes = emptyList())

    private val week = (7..13).map { "2026-12-%02d".format(it) }

    // ---- past, today, future ---------------------------------------------------

    @Test
    fun `a date is past, today or future against the household's today`() {
        assertEquals(PlanDayState.Past, PlanDayState.of("2026-12-06", today = "2026-12-07"))
        assertEquals(PlanDayState.Today, PlanDayState.of("2026-12-07", today = "2026-12-07"))
        assertEquals(PlanDayState.Future, PlanDayState.of("2026-12-08", today = "2026-12-07"))
        assertEquals(PlanDayState.Past, PlanDayState.of("2025-12-31", today = "2026-01-01"))
    }

    // ---- a night card ----------------------------------------------------------

    @Test
    fun `a meal night lists its fixed dishes and its pick`() {
        val n = PlanNight.of(shrimpNight(), today = "2026-12-07")
        assertEquals("Honey Walnut Shrimp night", n.title)
        assertEquals("Shrimp · White rice", n.fixedLine)
        val pick = n.picks.single()
        assertEquals("Bok choy with garlic", pick.title)
        assertEquals("s3", pick.slotId)
        assertEquals(0, pick.index)
        assertEquals("s3#0", pick.id)
        assertEquals("This week’s side", pick.eyebrow)
        assertEquals("Side", pick.roleLabel)
        assertEquals(3, n.tiles.size)
        assertEquals("/media/rice.jpg", n.tiles[1].imageUrl)
    }

    @Test
    fun `only today's uncooked night offers start cooking`() {
        assertTrue(PlanNight.of(shrimpNight(), "2026-12-07").canStartCooking)
        assertFalse(PlanNight.of(shrimpNight(), "2026-12-06").canStartCooking)
        assertFalse(PlanNight.of(shrimpNight(status = "cooked"), "2026-12-07").canStartCooking)
        assertFalse(PlanNight.of(plainNight("2026-12-07", "leftovers", "Leftovers"), "2026-12-07").canStartCooking)
    }

    @Test
    fun `a past night shows cooked or offers mark cooked`() {
        val cooked = PlanNight.of(shrimpNight(status = "cooked"), "2026-12-09")
        assertTrue(cooked.showsCooked)
        assertFalse(cooked.canMarkCooked)
        val missed = PlanNight.of(shrimpNight(), "2026-12-09")
        assertFalse(missed.showsCooked)
        assertTrue(missed.canMarkCooked)
        assertFalse(PlanNight.of(shrimpNight(), "2026-12-01").canMarkCooked)
        assertFalse(PlanNight.of(plainNight("2026-12-07", "eating_out", "Eating out"), "2026-12-09").canMarkCooked)
    }

    @Test
    fun `only an uncooked night from today on can reroll or lock its picks`() {
        assertTrue(PlanNight.of(shrimpNight(), "2026-12-07").picksEditable)
        assertTrue(PlanNight.of(shrimpNight(), "2026-12-01").picksEditable)
        assertFalse(PlanNight.of(shrimpNight(), "2026-12-09").picksEditable)
        assertFalse(PlanNight.of(shrimpNight(status = "cooked"), "2026-12-07").picksEditable)
    }

    @Test
    fun `a recipe night reads as a recipe`() {
        val n = PlanNight.of(recipeNight("2026-12-11"), "2026-12-07")
        assertEquals("Birria tacos", n.title)
        assertEquals("Recipe", n.fixedLine)
        assertTrue(n.picks.isEmpty())
        assertEquals("🌮", n.tiles.first().emoji)
        assertEquals(
            "Recipe · double batch",
            PlanNight.of(recipeNight("2026-12-11").copy(detail = "double batch"), "2026-12-07").fixedLine,
        )
    }

    @Test
    fun `a plain night shows its detail and a fallback title`() {
        val n = PlanNight.of(plainNight("2026-12-08", "leftovers", null, "No cooking tonight"), "2026-12-07")
        assertEquals(PlanEntryKind.Leftovers, n.kind)
        assertEquals("Leftovers", n.title)
        assertEquals("No cooking tonight", n.fixedLine)
        assertTrue(n.tiles.isEmpty())
    }

    @Test
    fun `an older server's plate falls back to the plate's own dish list`() {
        val n = PlanNight.of(
            WeekEntryDTO(
                id = "e", date = "2026-12-07", mealType = "dinner", mealId = "m1",
                meal = WeekMealSlot("m1", "BBQ", 4, listOf(WeekMealDish("r1", "Ribs", "🍖", "main"), WeekMealDish("r2", "Slaw", "🥗", "side"))),
            ),
            "2026-12-07",
        )
        assertEquals("Ribs · Slaw", n.fixedLine)
        assertEquals(listOf("🍖", "🥗"), n.tiles.map { it.emoji })
    }

    // ---- the week's summary ----------------------------------------------------

    @Test
    fun `the summary counts dinners to cook and open nights`() {
        val entries = listOf(
            shrimpNight("2026-12-07"), plainNight("2026-12-08", "leftovers", "Leftovers"), shrimpNight("2026-12-09"),
            plainNight("2026-12-10", "eating_out", "Eating out"), recipeNight("2026-12-11"), recipeNight("2026-12-13"),
            recipeNight("2026-12-12", mealType = "breakfast"),
        )
        assertEquals("4 dinners to cook · 1 open night", PlanWeekSummary.line(entries, week, "2026-12-07"))
    }

    @Test
    fun `a cooked dinner is no longer to cook and a past night is neither`() {
        assertEquals(
            "1 dinner to cook · 5 open nights",
            PlanWeekSummary.line(listOf(shrimpNight(status = "cooked"), recipeNight("2026-12-08")), week, "2026-12-07"),
        )
        assertEquals(
            "1 dinner to cook · 3 open nights",
            PlanWeekSummary.line(listOf(recipeNight("2026-12-08"), recipeNight("2026-12-11")), week, "2026-12-10"),
        )
    }

    @Test
    fun `a finished week counts what was cooked`() {
        val entries = listOf(shrimpNight(status = "cooked"), recipeNight("2026-12-08", status = "cooked"), recipeNight("2026-12-09"))
        assertEquals("2 dinners cooked", PlanWeekSummary.line(entries, week, "2026-12-20"))
        assertEquals("Nothing left to cook", PlanWeekSummary.line(emptyList(), week, "2026-12-20"))
    }

    @Test
    fun `empty, full and unrelated weeks`() {
        assertEquals("Nothing planned yet", PlanWeekSummary.line(emptyList(), week, "2026-12-07"))
        assertEquals("Nothing left to cook", PlanWeekSummary.line(week.map { plainNight(it, "eating_out", "Out") }, week, "2026-12-07"))
        assertEquals("7 dinners to cook", PlanWeekSummary.line(week.map { recipeNight(it) }, week, "2026-12-07"))
        assertEquals("Nothing planned yet", PlanWeekSummary.line(listOf(recipeNight("2026-12-20")), week, "2026-12-01"))
    }

    // ---- which meal rows show --------------------------------------------------

    @Test
    fun `the week shows dinner plus the meals it uses`() {
        assertEquals(listOf("lunch", "dinner"), PlanRows.week(listOf(recipeNight("2026-12-09", "lunch")), week.toSet()))
        assertEquals(listOf("dinner"), PlanRows.week(emptyList(), week.toSet()))
        assertEquals(listOf("dinner"), PlanRows.week(listOf(recipeNight("2026-12-20", "breakfast")), week.toSet()))
    }

    @Test
    fun `a row put up from the bar shows in meal order and leaves the bar`() {
        assertEquals(
            listOf("breakfast", "lunch", "dinner", "snack"),
            PlanRows.week(listOf(recipeNight("2026-12-09", "lunch")), week.toSet(), setOf("snack", "breakfast")),
        )
        assertEquals(listOf("breakfast", "snack"), PlanRows.hidden(listOf("lunch", "dinner")))
        assertEquals(emptyList(), PlanRows.hidden(PlanRows.all))
    }

    @Test
    fun `a phone day shows dinner first and offers the meals it lacks`() {
        val day = listOf(recipeNight("2026-12-07", "snack"), recipeNight("2026-12-07", "lunch"))
        assertEquals(listOf("dinner", "lunch", "snack"), PlanRows.phone(day))
        assertEquals(listOf("dinner"), PlanRows.phone(emptyList()))
        assertEquals(listOf("breakfast"), PlanRows.addable(day))
        assertEquals(listOf("breakfast", "lunch", "snack"), PlanRows.addable(emptyList()))
    }

    // ---- a month cell ----------------------------------------------------------

    @Test
    fun `a month cell shows cooked, its pick, or one muted line`() {
        val cooked = PlanMonthCell.of(shrimpNight(status = "cooked"))
        assertEquals("Honey Walnut Shrimp night", cooked.title)
        assertEquals(PlanMonthCell.Line.Cooked, cooked.line)
        assertFalse(cooked.muted)
        assertNotNull(cooked.tile)

        assertEquals(PlanMonthCell.Line.Pick("Side: Bok choy with garlic", locked = false), PlanMonthCell.of(shrimpNight()).line)
        assertEquals(PlanMonthCell.Line.Pick("Side: Bok choy with garlic", locked = true), PlanMonthCell.of(shrimpNight(locked = true)).line)

        val note = PlanMonthCell.of(plainNight("2026-12-25", "note", "Holiday dinner at Grandma's"))
        assertTrue(note.muted)
        assertEquals("Holiday dinner at Grandma's", note.title)
        assertNull(note.line)
        assertNull(note.tile)
        assertEquals("📝", note.emoji)

        assertNull(PlanMonthCell.of(recipeNight("2026-12-11")).line)
    }

    // ---- reroll unlocked -------------------------------------------------------

    @Test
    fun `reroll is offered only while an unlocked pick is still ahead`() {
        assertTrue(PlanReroll.hasUnlockedPick(listOf(shrimpNight()), "2026-12-07"))
        assertFalse(PlanReroll.hasUnlockedPick(listOf(shrimpNight(locked = true)), "2026-12-07"))
        assertFalse(PlanReroll.hasUnlockedPick(listOf(recipeNight("2026-12-07")), "2026-12-07"))
        assertFalse(PlanReroll.hasUnlockedPick(listOf(shrimpNight()), "2026-12-08"))
        assertFalse(PlanReroll.hasUnlockedPick(listOf(shrimpNight(status = "cooked")), "2026-12-07"))
    }

    @Test
    fun `reroll runs from today on`() {
        assertEquals(PlanReroll.Window("2026-12-07", 7), PlanReroll.window(week, "2026-12-01"))
        assertEquals(PlanReroll.Window("2026-12-10", 4), PlanReroll.window(week, "2026-12-10"))
        assertNull(PlanReroll.window(week, "2026-12-14"))
    }

    @Test
    fun `the menu says why reroll is off`() {
        assertNull(PlanReroll.blocker(listOf(shrimpNight()), week, "2026-12-07"))
        assertEquals("No unlocked picks left this week", PlanReroll.blocker(listOf(shrimpNight(locked = true)), week, "2026-12-07"))
        assertEquals("This week is over", PlanReroll.blocker(listOf(shrimpNight()), week, "2026-12-14"))
    }

    // ---- header text -----------------------------------------------------------

    @Test
    fun `the week range drops the repeated month`() {
        assertEquals("Dec 7 to 13", PlanText.weekRange(LocalDate.parse("2026-12-07"), LocalDate.parse("2026-12-13")))
        assertEquals("Nov 29 to Dec 5", PlanText.weekRange(LocalDate.parse("2026-11-29"), LocalDate.parse("2026-12-05")))
    }

    @Test
    fun `grocery copy`() {
        assertEquals("Grocery list · 14", PlanText.groceryButton(14))
        assertEquals("14 to buy for this week", PlanText.grocerySub(14, 0))
        assertEquals("1 to buy for next week", PlanText.grocerySub(1, 1))
        assertEquals("Nothing to buy for this week", PlanText.grocerySub(0, 0))
        assertEquals("3 to buy for that week", PlanText.grocerySub(3, 4))
    }
}
