package app.waffled.feature.recipes

import app.waffled.core.food.MealSlotDTO
import app.waffled.core.food.RecipeCookDTO
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * Switching dishes is not starting a session — the Kotlin port of the
 * `CookSessionStoreTests` suite in `apps/ios/Tests/CookSessionTests.swift`, plus the
 * Android-only cases for the two things this platform has to prove for itself: that a
 * timer survives the **process** dying, and that every schedule/cancel actually reaches
 * the alarm.
 */
class CookSessionStoreTest {

    // ---- fakes -----------------------------------------------------------------

    /** A clock the test moves by hand. */
    private class FakeClock(var millis: Long = 0L) {
        operator fun invoke(): Long = millis
    }

    // ---- fixtures --------------------------------------------------------------

    private fun step(n: Int, text: String, timer: Int? = null) =
        RecipeStepDTO(stepNumber = n, instruction = text, timerSeconds = timer)

    private fun dish(id: String, title: String, steps: Int = 4, role: String? = null) = CookDish(
        id = id,
        title = title,
        role = role,
        steps = (1..steps).map { step(it, "$title step $it") },
        ingredients = listOf(RecipeIngredientDTO(id = "ing-$title", name = title)),
    )

    private var timerSeq = 0
    private val alarm = CookFakes.Alarm()
    private val clock = FakeClock()
    private val persistence = InMemoryCookStateStore()
    private val bus = RefreshBus()

    private fun store(api: CookApi = CookFakes.Api()) = CookSessionStore(
        api = api,
        alarm = alarm,
        persistence = persistence,
        now = clock::invoke,
        newTimerId = { "t${++timerSeq}" },
        refreshBus = bus,
    )

    private fun plateStore(api: CookApi = CookFakes.Api()): CookSessionStore {
        val s = store(api)
        s.start(
            CookSession.of(
                "plate-1", "BBQ Sunday",
                listOf(dish("main", "BBQ Chicken", role = "main"), dish("side", "Potato Salad", role = "side")),
            )!!,
        )
        return s
    }

    // ---- the iOS suite ---------------------------------------------------------

    @Test
    fun timersSurviveADishSwitch() {
        val store = plateStore()
        val t = assertNotNull(store.startTimer(secs = 600, stepIndex = 2, stepNumber = 3))
        assertEquals("main", t.dishId)
        assertEquals("BBQ Chicken", t.dishTitle) // a plate's timers name their dish

        store.switchToDish("side")

        assertEquals("side", store.activeDishId)
        assertEquals(1, store.timers.size)
        assertEquals(t.id, store.timers.first().id)
        assertTrue(store.timers.first().running)
        assertTrue(alarm.cancelled.isEmpty())
    }

    @Test
    fun timersAccumulateAcrossDishesAndTheDockCanTellThemApart() {
        val store = plateStore()
        store.startTimer(600, stepIndex = 2, stepNumber = 3)
        store.switchToDish("side")
        store.startTimer(300, stepIndex = 2, stepNumber = 3) // same step, other dish

        assertEquals(2, store.timers.size)
        assertEquals(2, store.timers.map { it.key }.toSet().size)
        assertEquals(1, store.dishTimers("main").size)
        assertEquals("Potato Salad", store.dishTimers("side").first().dishTitle)
    }

    /** Cooking a recipe that's already on the plate switches to it, plate intact. */
    @Test
    fun cookingAPlateDishSwitchesInsteadOfReplacing() {
        val store = plateStore()
        store.startTimer(600, stepIndex = 1, stepNumber = 2)

        // What the recipe detail's Cook button does — with a recipe already on the plate.
        store.start("side", "Potato Salad", listOf(step(1, "Boil"), step(2, "Chop")), emptyList())

        assertTrue(store.isPlate) // still cooking the whole plate
        assertEquals(2, store.dishes.size)
        assertEquals("side", store.activeDishId)
        assertEquals(1, store.timers.size) // …and the main's timer is untouched
    }

    @Test
    fun cookingAnUnrelatedRecipeReplacesTheSessionAndDropsItsTimers() {
        val store = plateStore()
        val t = assertNotNull(store.startTimer(600, stepIndex = 1, stepNumber = 2))

        store.start("other", "Pancakes", listOf(step(1, "Whisk")), emptyList())

        assertFalse(store.isPlate)
        assertEquals(listOf("other"), store.dishes.map { it.id })
        assertTrue(store.timers.isEmpty())
        // and the dropped timer's pending alert really went with it
        assertTrue(alarm.cancelled.contains(t.id))
    }

    @Test
    fun reTappingTheRecipeAlreadyCookingKeepsItsTimersAndItsStep() {
        val store = store()
        val steps = listOf(step(1, "a"), step(2, "b"), step(3, "c"))
        store.start("r1", "Tacos", steps, emptyList())
        store.index = 2
        store.startTimer(60, stepIndex = 2, stepNumber = 3)

        store.start("r1", "Tacos", steps, emptyList())

        assertEquals(2, store.index)
        assertEquals(1, store.timers.size)
    }

    @Test
    fun aLoneRecipesTimersDoNotCarryADishName() {
        val store = store()
        store.start("r1", "Tacos", listOf(step(1, "a")), emptyList())
        val t = assertNotNull(store.startTimer(60, stepIndex = 0, stepNumber = 1))
        assertNull(t.dishTitle)
        assertEquals("Step 1", t.label)
    }

    @Test
    fun endingTheSessionCancelsEveryDishesTimers() {
        val store = plateStore()
        store.startTimer(600, stepIndex = 1, stepNumber = 2)
        store.switchToDish("side")
        store.startTimer(600, stepIndex = 1, stepNumber = 2)
        assertEquals(2, store.timers.size)

        store.end()

        assertTrue(store.timers.isEmpty())
        assertFalse(store.isActive)
        assertTrue(store.dishes.isEmpty())
        assertEquals(2, alarm.cancelled.size)
        assertEquals(1, alarm.stopped)
    }

    /** Tapping another dish's timer jumps to THAT dish's step. */
    @Test
    fun jumpingToATimerMovesItsOwnDish() {
        val store = plateStore()
        val t = assertNotNull(store.startTimer(600, stepIndex = 2, stepNumber = 3))
        store.switchToDish("side")
        store.index = 1

        store.jump(t)

        assertEquals("main", store.activeDishId)
        assertEquals(2, store.index)
        // The side kept its own place rather than being dragged to step 3.
        store.switchToDish("side")
        assertEquals(1, store.index)
    }

    /** A fired timer's notification reopens its dish at its step. */
    @Test
    fun aNotificationOpensTheRightDish() = runTest {
        val store = plateStore()
        store.index = 3

        store.openFromNotification(CookTimerLink("side", 2, "plate-1"))

        assertEquals("side", store.activeDishId)
        assertEquals(2, store.index)
        assertTrue(store.isPlate)
    }

    /** A notification for a dish we aren't cooking re-fetches its whole plate. */
    @Test
    fun aNotificationForAnUnloadedPlateFetchesIt() = runTest {
        val meal = MealDTO(
            id = "plate-9", name = "Taco Night",
            recipes = listOf(MealDishDTO("r1", "Tacos", role = "main", sortOrder = 0)),
        )
        val api = CookFakes.Api(
            details = mapOf(
                "r1" to RecipeDetailDTO(
                    recipe = RecipeSummary("r1", "Tacos"),
                    steps = listOf(step(1, "a"), step(2, "b"), step(3, "c")),
                ),
            ),
            meals = mapOf("plate-9" to meal),
        )
        val store = store(api)

        store.openFromNotification(CookTimerLink("r1", 2, "plate-9"))

        assertEquals("plate-9", store.session?.plateId)
        assertEquals("r1", store.activeDishId)
        assertEquals(2, store.index)
    }

    /** With no plate named, the single recipe is fetched instead. */
    @Test
    fun aNotificationForALoneRecipeFetchesJustThatRecipe() = runTest {
        val api = CookFakes.Api(
            details = mapOf(
                "r1" to RecipeDetailDTO(
                    recipe = RecipeSummary("r1", "Tacos"),
                    steps = listOf(step(1, "a"), step(2, "b")),
                ),
            ),
        )
        val store = store(api)

        store.openFromNotification(CookTimerLink("r1", 1, null))

        assertFalse(store.isPlate)
        assertEquals("r1", store.activeDishId)
        assertEquals(1, store.index)
    }

    // ---- starting a plate ------------------------------------------------------

    @Test
    fun startingAPlateFetchesEveryDishesMethod() = runTest {
        val meal = MealDTO(
            id = "plate-9", name = "BBQ Sunday",
            recipes = listOf(
                MealDishDTO("side", "Potato Salad", role = "side", sortOrder = 2),
                MealDishDTO("main", "BBQ Chicken", role = "main", sortOrder = 1),
            ),
        )
        val api = CookFakes.Api(
            details = mapOf(
                "main" to RecipeDetailDTO(RecipeSummary("main", "BBQ Chicken"), steps = listOf(step(1, "a"))),
                "side" to RecipeDetailDTO(RecipeSummary("side", "Potato Salad"), steps = listOf(step(1, "b"))),
            ),
            meals = mapOf("plate-9" to meal),
        )
        val store = store(api)
        store.startPlate(meal)
        assertEquals(listOf("main", "side"), store.dishes.map { it.id })
    }

    /** Re-starting the plate already cooking keeps its timers and per-dish progress. */
    @Test
    fun reStartingTheSamePlateIsANoOp() = runTest {
        val store = plateStore()
        val t = assertNotNull(store.startTimer(600, stepIndex = 1, stepNumber = 2))
        store.startPlate(MealDTO(id = "plate-1", name = "BBQ Sunday"))
        assertEquals(listOf(t.id), store.timers.map { it.id })
        assertEquals(2, store.dishes.size)
    }

    // ---- getting back ----------------------------------------------------------

    @Test
    fun theStoreOffersTheWayBackAfterATimerJump() {
        val store = plateStore()
        store.index = 3
        val t = assertNotNull(store.startTimer(600, stepIndex = 1, stepNumber = 2))
        store.switchToDish("side")
        store.index = 2
        store.jump(t)

        assertEquals("Potato Salad", store.pendingReturnTitle)
        assertEquals("side", store.pendingReturn?.dishId)
        assertEquals(2, store.pendingReturn?.step)
        store.goBack()
        assertEquals("side", store.activeDishId)
        assertEquals(2, store.index)
        assertNull(store.pendingReturn)
    }

    @Test
    fun dismissingTheOfferLeavesYouWhereYouAre() {
        val store = plateStore()
        store.index = 3
        val t = assertNotNull(store.startTimer(600, stepIndex = 1, stepNumber = 2))
        store.switchToDish("side")
        store.jump(t)
        store.dismissReturn()
        assertNull(store.pendingReturn)
        assertEquals("main", store.activeDishId)
    }

    // ---- surviving the process dying (Android-only) ----------------------------

    /**
     * The behaviour the whole feature turns on: an in-memory coroutine dies with the
     * process, so a timer has to be an absolute instant on disk. Kill the store, build a
     * fresh one over the same persistence, and the timer must come back counting from the
     * wall clock — not restarted, not lost.
     */
    @Test
    fun aTimerSurvivesTheProcessBeingKilled() {
        clock.millis = 1_000_000L
        val first = plateStore()
        val t = assertNotNull(first.startTimer(secs = 600, stepIndex = 2, stepNumber = 3))
        assertEquals(1_600_000L, t.fireAtMillis)

        // …the process dies. Four minutes pass. A new store comes up over the same disk.
        clock.millis = 1_240_000L
        val revived = store()
        revived.restore()

        assertEquals("BBQ Sunday", revived.title)
        assertEquals("main", revived.activeDishId)
        val back = revived.timers.single()
        assertEquals(t.id, back.id)
        assertEquals(360, back.remaining(clock.millis)) // six of the ten minutes left
        assertFalse(back.firing)
    }

    /** A timer that came due while the app was dead comes back already ringing. */
    @Test
    fun aTimerThatFiredWhileTheAppWasDeadComesBackRinging() {
        clock.millis = 1_000_000L
        plateStore().startTimer(secs = 60, stepIndex = 0, stepNumber = 1)

        clock.millis = 5_000_000L
        val revived = store()
        revived.restore()

        assertTrue(revived.timers.single().firing)
        assertEquals(0, revived.timers.single().remaining(clock.millis))
    }

    /** Each dish's own place survives too — that is what makes a plate resumable. */
    @Test
    fun everyDishesStepSurvivesTheProcessBeingKilled() {
        val first = plateStore()
        first.index = 3
        first.switchToDish("side")
        first.index = 2

        val revived = store()
        revived.restore()

        assertEquals("side", revived.activeDishId)
        assertEquals(2, revived.index)
        revived.switchToDish("main")
        assertEquals(3, revived.index)
    }

    /** Ending Cook Mode clears the disk too — a finished cook must not come back. */
    @Test
    fun endingClearsWhatWasSaved() {
        val store = plateStore()
        store.startTimer(600, stepIndex = 0, stepNumber = 1)
        store.end()

        val revived = store()
        revived.restore()
        assertFalse(revived.isActive)
        assertTrue(revived.timers.isEmpty())
    }

    /** Nothing saved is simply nothing to restore. */
    @Test
    fun restoringWithNothingSavedDoesNothing() {
        val revived = store()
        revived.restore()
        assertFalse(revived.isActive)
    }

    // ---- pause / resume / +1:00 ------------------------------------------------

    @Test
    fun pausingCancelsThePendingAlertAndResumingRebooksIt() {
        clock.millis = 0L
        val store = plateStore()
        val t = assertNotNull(store.startTimer(600, stepIndex = 0, stepNumber = 1))
        assertEquals(listOf(t.id), alarm.scheduled.map { it.first })

        store.pauseTimer(store.timers.single())
        assertFalse(store.timers.single().running)
        assertTrue(alarm.cancelled.contains(t.id))

        clock.millis = 120_000L
        store.resumeTimer(store.timers.single())
        val resumed = store.timers.single()
        assertTrue(resumed.running)
        // The full ten minutes are still left — pausing froze it, it didn't keep running.
        assertEquals(600, resumed.remaining(clock.millis))
        assertEquals(2, alarm.scheduled.size)
    }

    @Test
    fun addingAMinuteRebooksTheAlertAndStopsTheRinging() {
        clock.millis = 0L
        val store = plateStore()
        store.startTimer(60, stepIndex = 0, stepNumber = 1)
        clock.millis = 60_000L
        assertTrue(store.tick())
        assertTrue(store.timers.single().firing)

        store.addMinute(store.timers.single())
        assertFalse(store.timers.single().firing)
        assertEquals(60, store.timers.single().remaining(clock.millis))
    }

    /** The ticker only reports a change when something actually came due. */
    @Test
    fun tickingWithNothingDueChangesNothing() {
        clock.millis = 0L
        val store = plateStore()
        store.startTimer(600, stepIndex = 0, stepNumber = 1)
        clock.millis = 59_000L
        assertFalse(store.tick())
        assertFalse(store.timers.single().firing)
    }

    /** The alarm carries the dish AND its plate, so a tap re-opens the whole plate. */
    @Test
    fun theScheduledAlertNamesTheDishAndItsPlate() {
        val store = plateStore()
        store.switchToDish("side")
        store.startTimer(600, stepIndex = 1, stepNumber = 2)
        val (_, link) = alarm.scheduled.single()
        assertEquals(CookTimerLink("side", 1, "plate-1"), link)
    }

    @Test
    fun removingATimerDropsItsPendingAlert() {
        val store = plateStore()
        val t = assertNotNull(store.startTimer(600, stepIndex = 0, stepNumber = 1))
        store.removeTimer(t)
        assertTrue(store.timers.isEmpty())
        assertEquals(listOf(t.id), alarm.cancelled)
    }

    /** With nothing cooking there is no dish to hang a timer on. */
    @Test
    fun aTimerNeedsSomethingToBeCooking() {
        assertNull(store().startTimer(600, stepIndex = 0, stepNumber = 1))
    }

    // ---- marking cooked ----------------------------------------------------------

    private val body = buildJsonObject { put("taste", 5) }
    private val refreshed get() = bus.revisionOf(RefreshDomain.Meals)

    private fun nightStore(api: CookApi) = store(api).also {
        it.start(CookSession.of("m1", "Shrimp night", listOf(dish("main", "Shrimp"), dish("side", "Rice")), entryId = "e1")!!)
    }

    @Test
    fun aPlannedNightLogsOnceAndNeverPerRecipe() = runTest {
        val api = CookFakes.Api()
        val store = nightStore(api)
        assertTrue(store.logCook(body))
        assertEquals(listOf("""night e1 {"taste":5}"""), api.logged)

        // The rate sheet is still closing over Cook Mode.
        assertTrue(store.isActive)
        store.completeAfterLog()
        assertFalse(store.isActive)
        assertEquals(1, refreshed)
        assertEquals(1, alarm.stopped)
    }

    @Test
    fun withoutANightEveryDishIsLogged() = runTest {
        val api = CookFakes.Api()
        val store = plateStore(api)
        assertTrue(store.logCook(body))
        assertEquals(listOf("""recipe main {"taste":5}""", """recipe side {"taste":5}"""), api.logged)
    }

    @Test
    fun aRetryAfterAPartialFailureSkipsWhatWasLogged() = runTest {
        val api = CookFakes.Api().apply { failOn = setOf("side") }
        val store = plateStore(api)
        assertFalse(store.logCook(body))
        assertTrue(store.isActive)

        // Even when the app was killed between the two tries.
        api.failOn = emptySet()
        val revived = store(api).also { it.restore() }
        assertTrue(revived.logCook(body))
        assertEquals(listOf("recipe main", "recipe side"), api.logged.map { it.substringBefore(" {") })
        revived.completeAfterLog()
        assertEquals(1, refreshed)
    }

    /** Leaving after a partial log still changed what the Plan and Cookbook show. */
    @Test
    fun leavingAfterAPartialLogStillRefreshesMeals() = runTest {
        val api = CookFakes.Api().apply { failOn = setOf("side") }
        val store = plateStore(api)
        store.logCook(body)
        store.end()
        assertEquals(1, refreshed)
    }

    @Test
    fun cancellingTheRateSheetStaysOnTheLastStep() = runTest {
        val store = plateStore()
        store.index = 3
        store.completeAfterLog()
        assertTrue(store.isActive)
        assertEquals(3, store.index)
        assertEquals(0, refreshed)
    }

    /** Killed while the sheet was closing: the cook is logged, so it must not come back to be logged again. */
    @Test
    fun aLoggedCookDoesNotComeBackAfterTheProcessDies() = runTest {
        val store = plateStore()
        store.logCook(body)
        store.index = 1
        val revived = store().also { it.restore() }
        assertFalse(revived.isActive)
    }

    @Test
    fun aNewSessionForgetsTheLastOnesLog() = runTest {
        val api = CookFakes.Api().apply { failOn = setOf("side") }
        val store = plateStore(api)
        store.logCook(body)
        store.end()
        api.failOn = emptySet()
        api.logged.clear()
        store.start("main", "BBQ Chicken", listOf(step(1, "a")), emptyList())
        store.completeAfterLog()
        assertTrue(store.isActive)
        store.logCook(body)
        assertEquals(1, api.logged.size)
    }

    /** The offer is for the dish on screen; several dishes' matches could use one item twice. */
    @Test
    fun cookingTodayOffersThePantryForTheDishOnScreen() = runTest {
        val api = CookFakes.Api()
        api.matches = listOf(RecipeMatch(id = "p1", name = "Potatoes", suggested = "used_up"))
        val store = plateStore(api)
        store.switchToDish("side")
        store.logCook(body)
        assertNull(store.pendingPantryReconcile.value)
        store.completeAfterLog()

        assertEquals(listOf("side"), api.matchedFor)
        assertEquals("Potato Salad", store.pendingPantryReconcile.value?.title)
        store.clearPantryReconcile()
        assertNull(store.pendingPantryReconcile.value)
    }

    @Test
    fun noMatchesOffersNothing() = runTest {
        val store = plateStore()
        store.logCook(body)
        store.completeAfterLog()
        assertNull(store.pendingPantryReconcile.value)
    }

    @Test
    fun aCookOnAnotherDayDoesNotTouchThePantry() = runTest {
        val api = CookFakes.Api()
        api.matches = listOf(RecipeMatch(id = "p1", name = "Potatoes", suggested = "used_up"))
        val store = plateStore(api)
        store.logCook(buildJsonObject { put("date", "2026-11-01") })
        store.completeAfterLog()
        assertTrue(api.matchedFor.isEmpty())
        assertNull(store.pendingPantryReconcile.value)
    }

    @Test
    fun withNothingCookingThereIsNothingToLog() = runTest {
        assertFalse(store().logCook(body))
    }

    // ---- the planned night -----------------------------------------------------

    @Test
    fun startingFromThePlanKeepsTheNight() = runTest {
        val store = store()
        store.start("r1", "Tacos", listOf(step(1, "a")), emptyList(), entryId = "e7")
        assertEquals("e7", store.session?.entryId)

        val meal = MealDTO(id = "m9", recipes = listOf(MealDishDTO("r2", "Slaw")))
        val api = CookFakes.Api(details = mapOf("r2" to RecipeDetailDTO(RecipeSummary("r2", "Slaw"))), meals = mapOf("m9" to meal))
        val plates = store(api)
        plates.startPlate("m9", entryId = "e8")
        assertEquals("e8", plates.session?.entryId)
        val revived = store(api).also { it.restore() }
        assertEquals("e8", revived.session?.entryId)
    }

    /** Opened from the Cookbook first, then started from the Plan: it is tonight's dinner. */
    @Test
    fun startingTheSameCookFromThePlanTakesOnTheNight() = runTest {
        val store = store()
        store.start("r1", "Tacos", listOf(step(1, "a")), emptyList())
        store.startTimer(60, 0, 1)
        store.start("r1", "Tacos", listOf(step(1, "a")), emptyList(), entryId = "e7")
        assertEquals("e7", store.session?.entryId)
        assertEquals(1, store.timers.size)
        store.start("r1", "Tacos", listOf(step(1, "a")), emptyList())
        assertEquals("e7", store.session?.entryId)

        // One dish of a plate being a planned night doesn't make the plate that night.
        val plate = plateStore()
        plate.start("side", "Potato Salad", emptyList(), emptyList(), entryId = "e9")
        assertNull(plate.session?.entryId)
        plate.startPlate(MealDTO(id = "plate-1"), entryId = "e10")
        assertEquals("e10", plate.session?.entryId)
    }

    @Test
    fun aPlateCooksItsPoolPicksToo() = runTest {
        val meal = MealDTO(
            id = "m9",
            recipes = listOf(MealDishDTO("r1", "Shrimp", role = "main", sortOrder = 0)),
            slots = listOf(MealSlotDTO("pool", sortOrder = 1, id = "s", picks = listOf(MealSlotDTO.Pick(0, "r5", "Bok choy")))),
        )
        val api = CookFakes.Api(details = listOf("r1", "r5").associateWith { RecipeDetailDTO(RecipeSummary(it, it)) })
        val store = store(api)
        store.startPlate(meal)
        assertEquals(listOf("r1", "r5"), store.dishes.map { it.id })
    }

    // ---- notes from last time --------------------------------------------------

    @Test
    fun eachDishLoadsItsLastNote() = runTest {
        val api = CookFakes.Api().apply {
            cooks = mapOf("side" to listOf(RecipeCookDTO("c1", "2026-11-18", note = "More salt")))
        }
        val store = plateStore(api)
        store.loadNotes()
        assertEquals(setOf("side"), store.state.value.lastNotes.keys)
        assertEquals("More salt", store.state.value.lastNotes["side"]?.text)

        store.start("other", "Pancakes", emptyList(), emptyList())
        assertTrue(store.state.value.lastNotes.isEmpty())
    }

    @Test
    fun finishingADishMovesOnAndIsRemembered() {
        val store = plateStore()
        store.index = 3
        store.finishDish()
        assertEquals("side", store.activeDishId)
        assertEquals("✓ done", store.status("main"))
        val revived = store().also { it.restore() }
        assertEquals("✓ done", revived.status("main"))
    }

    // ---- who rings: Cook Mode or the notification --------------------------------

    private fun ringingStore(): CookSessionStore {
        val store = plateStore()
        store.startTimer(60, stepIndex = 0, stepNumber = 1)
        clock.millis = 60_000L
        return store
    }

    /** On screen the in-app chime answers, so the notification must not ring over it. */
    @Test
    fun aTimerDueOnScreenSilencesItsNotification() {
        val store = ringingStore()
        val id = store.timers.single().id
        assertTrue(alarm.cancelled.isEmpty())
        store.tick()
        store.tick()
        assertEquals(listOf(id), alarm.cancelled)
    }

    @Test
    fun leavingTheAppHandsARingingTimerToTheNotification() {
        val store = ringingStore()
        store.tick()
        val id = store.timers.single().id
        assertTrue(store.onHidden())
        assertEquals(listOf(id), alarm.rung)

        alarm.cancelled.clear()
        store.tick()
        assertEquals(listOf(id), alarm.cancelled)
        assertTrue(store.timers.single().firing)
    }

    /** With notifications off the chime is all there is. */
    @Test
    fun theChimeKeepsGoingWhenTheNotificationCannotRing() {
        val store = ringingStore()
        store.tick()
        alarm.canRing = false
        assertFalse(store.onHidden())
    }

    @Test
    fun leavingWithNothingRingingRingsNothing() {
        plateStore().also { it.startTimer(60, 0, 1) }.onHidden()
        assertTrue(alarm.rung.isEmpty())
    }

    @Test
    fun aTimerThatFiredWhileTheAppWasDeadIsSilencedOnReturn() {
        ringingStore()
        val revived = store().also { it.restore() }
        revived.tick()
        assertEquals(1, alarm.cancelled.size)
    }

    @Test
    fun stopOnTheNotificationRemovesTheTimer() {
        val store = ringingStore()
        val id = store.timers.single().id
        alarm.tapStop(id)
        assertTrue(store.timers.isEmpty())
        assertTrue(store.isActive)
        val revived = store().also { it.restore() }
        assertTrue(revived.timers.isEmpty())
        alarm.tapStop("unknown")
    }

    /** Stop with no live app edits what is on disk. */
    @Test
    fun aStoppedTimerLeavesTheSavedSession() {
        val saved = CookPersistedState(plateStore().session, listOf(ringingStore().timers.single()))
        assertTrue(saved.without(saved.timers.single().id).timers.isEmpty())
        assertEquals(saved, saved.without("unknown"))
    }

    /** The alarm can come due just as Cook Mode takes over, or after a pause. */
    @Test
    fun onlyATimerStillWaitingPostsItsNotification() {
        val store = ringingStore()
        val id = store.timers.single().id
        fun rings() = persistence.load()!!.awaits(id)
        assertTrue(rings())
        store.tick()
        assertFalse(rings())
        store.addMinute(store.timers.single())
        assertTrue(rings())
        store.pauseTimer(store.timers.single())
        assertFalse(rings())
        assertFalse(CookPersistedState().awaits(id))
    }

    @Test
    fun aNotificationTapBringsBackTheSavedSession() = runTest {
        val first = ringingStore()
        first.switchToDish("side")
        val revived = store()
        revived.openFromNotification(CookTimerLink("main", 0, "plate-1"))
        assertEquals(2, revived.dishes.size)
        assertEquals("main", revived.activeDishId)
        assertTrue(revived.timers.single().firing)
    }

    @Test
    fun aTickSurvivesTheProcessAndADishSwitch() {
        val store = plateStore()
        store.toggleTick("ing-BBQ Chicken")
        assertEquals(1, store.tickedCount)
        store.switchToDish("side")
        assertEquals(0, store.tickedCount)

        val revived = store()
        revived.restore()
        revived.switchToDish("main")
        assertTrue(revived.isTicked("ing-BBQ Chicken"))
    }

    // ---- coming back, and not coming back ----------------------------------------

    private val hour = 3_600_000L

    /** A reboot or an app update drops every alarm the phone held. */
    @Test
    fun restoringSchedulesTheTimersStillRunning() {
        val first = plateStore()
        val running = first.startTimer(600, stepIndex = 0, stepNumber = 1)!!
        first.pauseTimer(first.startTimer(600, stepIndex = 1, stepNumber = 2)!!)
        first.startTimer(5, stepIndex = 2, stepNumber = 3)
        clock.millis += 60_000
        alarm.scheduled.clear()

        store().restore()
        assertEquals(listOf(running.id), alarm.scheduled.map { it.first })
    }

    @Test
    fun aCookLeftOverTwelveHoursAgoIsDropped() {
        plateStore().startTimer(600, stepIndex = 0, stepNumber = 1)
        clock.millis += 12 * hour + 1
        alarm.cancelled.clear()

        val revived = store().also { it.restore() }
        assertNull(revived.session)
        assertNull(persistence.load())
        assertEquals(listOf("t1"), alarm.cancelled)
    }

    @Test
    fun aCookTouchedWithinTwelveHoursComesBack() {
        val first = plateStore()
        clock.millis += 8 * hour
        first.index = 1
        clock.millis += 8 * hour
        assertNotNull(store().also { it.restore() }.session)
    }

    /** Saved by a version with no timestamp: kept, and its twelve hours start now. */
    @Test
    fun aSavedCookWithoutATimeIsKeptOnceAndStamped() {
        plateStore()
        persistence.save(persistence.load()!!.copy(touchedAtMillis = null))
        clock.millis += 100 * hour
        assertNotNull(store().also { it.restore() }.session)
        clock.millis += 12 * hour + 1
        assertNull(store().also { it.restore() }.session)
    }

    @Test
    fun anotherSessionNeverSeesThisCook() = runTest {
        val s = plateStore()
        val timer = s.startTimer(600, stepIndex = 0, stepNumber = 1)!!
        s.forget()
        assertNull(s.session)
        assertTrue(s.timers.isEmpty())
        assertNull(persistence.load())
        assertTrue(timer.id in alarm.cancelled)
        assertNull(s.pendingPantryReconcile.value)
    }

    /** Still loading its dishes when the account changed. */
    @Test
    fun aPlateStillLoadingDoesNotStartInTheNextSession() = runTest {
        lateinit var s: CookSessionStore
        val api = object : CookApi by CookFakes.Api() {
            override suspend fun recipeDetail(id: String): RecipeDetailDTO {
                s.forget()
                return RecipeDetailDTO(RecipeSummary(id = id, title = "Tacos"), steps = listOf(step(1, "Fry")))
            }
        }
        s = store(api)
        s.startPlate(plateFixture(id = "m1", dishes = listOf(plateDish("r1", "Tacos"))))
        assertNull(s.session)
        s.openFromNotification(CookTimerLink("r1", 0, null))
        assertNull(s.session)
    }

    /** Exact alarms were just allowed: the ones already set were not exact. */
    @Test
    fun reschedulingSetsEveryRunningTimerAgain() {
        val s = plateStore()
        val running = s.startTimer(600, stepIndex = 0, stepNumber = 1)!!
        s.pauseTimer(s.startTimer(600, stepIndex = 1, stepNumber = 2)!!)
        alarm.scheduled.clear()
        s.rescheduleTimers()
        assertEquals(listOf(running.id), alarm.scheduled.map { it.first })
    }

    /** After a reboot: what still counts down, and what came due just now with the phone off. */
    @Test
    fun aRebootRearmsRunningAndJustDueTimers() {
        val s = plateStore()
        val soon = s.startTimer(60, stepIndex = 0, stepNumber = 1)!!
        val later = s.startTimer(3600, stepIndex = 1, stepNumber = 2)!!
        s.pauseTimer(s.startTimer(600, stepIndex = 2, stepNumber = 3)!!)
        fun rearm() = persistence.load()!!.timersToRearm(clock.millis).map { it.id }
        clock.millis += 5 * 60_000
        assertEquals(listOf(soon.id, later.id), rearm())
        clock.millis += 10 * 60_000
        assertEquals(listOf(later.id), rearm())
    }

    /** The JVM lets a private companion through; Android throws when the cook is saved. */
    @Test
    fun `the saved cook's serializer is reachable on Android`() {
        assertTrue(java.lang.reflect.Modifier.isPublic(CookPersistedState::class.java.getDeclaredField("Companion").modifiers))
    }
}
