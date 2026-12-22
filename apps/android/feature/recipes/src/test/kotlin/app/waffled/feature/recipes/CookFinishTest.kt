package app.waffled.feature.recipes

import app.waffled.core.food.RecipeCookDTO
import app.waffled.core.network.WaffledJson
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The Kotlin twin of `apps/ios/Tests/CookFinishTests.swift`, plus sessions saved by an older version. */
class CookFinishTest {

    private fun dish(id: String, steps: Int = 3) =
        CookDish(id = id, title = id, steps = (1..steps).map { RecipeStepDTO(stepNumber = it, instruction = "Step $it") })

    private fun plate(vararg ids: String, entryId: String? = null) =
        CookSession.of("m1", "Shrimp night", ids.map { dish(it) }, entryId)!!

    private fun alone(entryId: String? = null) = CookSession.of(null, "Ragu", listOf(dish("ragu")), entryId)!!

    // ---- the last-step button --------------------------------------------------

    @Test
    fun beforeTheLastStepItIsNext() =
        assertEquals(CookSession.PrimaryAction.Next, plate("shrimp", "rice").primaryAction)

    @Test
    fun aLoneRecipesLastStepMarksItCooked() =
        assertEquals(CookSession.PrimaryAction.MarkCooked, alone().withIndex(2).primaryAction)

    @Test
    fun aRecipeWithNoStepsCanStillBeMarkedCooked() {
        val s = CookSession.of(null, "Toast", listOf(CookDish("t", "Toast")))!!
        assertEquals(CookSession.PrimaryAction.MarkCooked, s.primaryAction)
        assertEquals("not started", s.status("t"))
    }

    @Test
    fun aPlateMovesOnUntilTheLastUnfinishedDish() {
        var s = plate("shrimp", "rice", "bokchoy").withIndex(2)
        assertEquals(CookSession.PrimaryAction.NextDish, s.primaryAction)
        s = s.finishDish()
        assertEquals("rice", s.activeDishId)
        s = s.withIndex(2)
        assertEquals(CookSession.PrimaryAction.NextDish, s.primaryAction)
        s = s.finishDish()
        assertEquals("bokchoy", s.activeDishId)
        assertEquals(CookSession.PrimaryAction.MarkCooked, s.withIndex(2).primaryAction)
    }

    /** Done dishes are skipped, wrapping round to one before the current tab. */
    @Test
    fun nextDishSkipsFinishedOnesAndWraps() {
        var s = plate("shrimp", "rice", "bokchoy").activate("bokchoy")!!.withIndex(2).finishDish()
        assertEquals("shrimp", s.activeDishId)
        s = s.activate("rice")!!.withIndex(2).finishDish()
        assertEquals("shrimp", s.activeDishId)
        assertEquals(CookSession.PrimaryAction.MarkCooked, s.withIndex(2).primaryAction)
    }

    // ---- swiping between steps -------------------------------------------------

    @Test
    fun onlyAClearlySidewaysSwipeTurnsTheStep() {
        assertEquals(1, CookSession.swipe(dx = -60f, dy = 10f, reach = 44f))
        assertEquals(-1, CookSession.swipe(dx = 60f, dy = 10f, reach = 44f))
        assertEquals(0, CookSession.swipe(dx = -40f, dy = 0f, reach = 44f))
        assertEquals(0, CookSession.swipe(dx = -60f, dy = 50f, reach = 44f))
    }

    // ---- the tabs' progress ----------------------------------------------------

    @Test
    fun tabsSayHowFarEachDishIs() {
        val s = plate("shrimp", "rice")
        assertEquals("step 1 of 3", s.status("shrimp"))
        assertEquals("not started", s.status("rice"))
        assertEquals("step 2 of 3", s.activate("rice")!!.withIndex(1).status("rice"))
        assertEquals("✓ done", s.withIndex(2).finishDish().status("shrimp"))
        assertEquals("step 1 of 3", s.jump("rice", 0)!!.status("rice"))
        assertEquals("", s.status("gone"))
    }

    // ---- one logging path per cook ---------------------------------------------

    /** Logging a night and its recipes both would double-count the cooks. */
    @Test
    fun aNightLogsOnceThroughTheNight() {
        assertEquals(CookSession.LogTarget.Night("e1"), plate("shrimp", "rice", entryId = "e1").logTarget)
        assertEquals(CookSession.LogTarget.Night("e2"), alone(entryId = "e2").logTarget)
    }

    @Test
    fun withoutANightEachRecipeIsLogged() {
        assertEquals(CookSession.LogTarget.Recipes(listOf("ragu")), alone().logTarget)
        assertEquals(CookSession.LogTarget.Recipes(listOf("shrimp", "rice")), plate("shrimp", "rice").logTarget)
    }

    // ---- "Note from last time" -------------------------------------------------

    private val today = LocalDate.of(2026, 12, 1)

    @Test
    fun theNewestNonEmptyNoteWins() {
        val note = assertNotNull(
            CookNotes.latest(
                listOf(
                    RecipeCookDTO("c3", "2026-11-30", note = "  "),
                    RecipeCookDTO("c2", "2026-10-30", note = " Fried too long, shrimp got tough. "),
                    RecipeCookDTO("c1", "2026-10-02", note = "Great"),
                ),
                today,
            ),
        )
        assertEquals("Fried too long, shrimp got tough.", note.text)
        assertEquals("2026-10-30", note.cookedOn)
        assertEquals("Oct 30", note.dateLabel)
    }

    @Test
    fun noNoteNoCard() = assertNull(CookNotes.latest(listOf(RecipeCookDTO("c3", "2026-11-30")), today))

    // ---- a session an older version saved --------------------------------------

    private val savedByAnOlderVersion =
        """{"session":{"plateId":"m1","title":"BBQ Sunday","activeDishId":"main","dishes":[
             {"id":"main","title":"Chicken","role":"main","steps":[{"stepNumber":1,"instruction":"a"},{"stepNumber":2,"instruction":"b"}]},
             {"id":"side","title":"Slaw","role":"side","index":1,"steps":[{"stepNumber":1,"instruction":"a"},{"stepNumber":2,"instruction":"b"}]},
             {"id":"pie","title":"Pie","role":"dessert","steps":[{"stepNumber":1,"instruction":"a"}]}]},
           "timers":[{"id":"t1","dishId":"main","stepIndex":0,"stepNumber":1,"total":60,"fireAtMillis":60000,"pausedRemaining":60}]}"""

    @Test
    fun aSessionFromAnOlderVersionStillLoads() {
        val saved = WaffledJson.decodeFromString<CookPersistedState>(savedByAnOlderVersion)
        val store = CookSessionStore(CookFakes.Api(), NoCookAlarm, InMemoryCookStateStore(saved), now = { 0L })
        store.restore()

        assertTrue(store.isPlate)
        assertNull(store.session?.entryId)
        assertEquals(1, store.timers.size)
        // Its dishes never recorded being opened; the one on screen and any past step 1 were.
        assertEquals("step 1 of 2", store.status("main"))
        assertEquals("step 2 of 2", store.status("side"))
        assertEquals("not started", store.status("pie"))
    }
}
