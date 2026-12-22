package app.waffled.feature.recipes

import app.waffled.core.food.CollectionDTO
import app.waffled.core.food.CookbookFilterOptions
import app.waffled.core.food.MealInstanceDTO
import app.waffled.core.food.MealPool
import app.waffled.core.food.RecipePairingDTO
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonObject
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The builder's slot writes: the model half of `apps/ios/Tests/MealTemplateTests.swift`, and the edges around it. */
@OptIn(ExperimentalCoroutinesApi::class)
class MealBuilderSlotsTest {

    /** Answers every write with [after] and records it as one readable line. */
    private class SlotServer(var after: MealDTO) : MealBuilderApi {
        val calls = mutableListOf<String>()
        val bodies = mutableListOf<JsonObject>()
        var pool: MealPool? = null
        var failOn: String? = null
        var gate: CompletableDeferred<Unit>? = null
        var pairings: List<RecipePairingDTO> = emptyList()

        private suspend fun hit(line: String): MealDTO {
            gate?.await()
            calls += line
            if (failOn != null && line.startsWith(failOn!!)) throw IllegalStateException("offline")
            return after
        }

        override suspend fun fetch(id: String) = hit("fetch")
        override suspend fun create(name: String, servings: Int): MealDTO {
            calls += "create $name"
            return plateFixture(id = "m1", name = name, servings = servings)
        }
        override suspend fun update(id: String, name: String?, servings: Int?, isSaved: Boolean?) = hit("update")
        override suspend fun addDish(id: String, recipeId: String, role: String?) = hit("add $recipeId $role")
        override suspend fun flatten(id: String, savedMealId: String) = hit("flatten")
        override suspend fun patchDish(id: String, recipeId: String, role: String?, cook: CookAssignment) =
            hit("patch $recipeId $role $cook")
        override suspend fun removeDish(id: String, recipeId: String) = hit("remove $recipeId")
        override suspend fun reorder(id: String, recipeIds: List<String>) = hit("dishes $recipeIds")
        override suspend fun addToList(id: String) = 1.also { hit("list") }
        override suspend fun schedule(id: String, date: String, mealType: String, cookPersonId: String?) { hit("schedule") }
        override suspend fun toPool(id: String, recipeId: String, pool: MealPool): MealDTO {
            this.pool = pool
            return hit("toPool $recipeId")
        }
        override suspend fun toFixed(id: String, slotId: String, recipeId: String) = hit("toFixed $slotId $recipeId")
        override suspend fun reorderSlots(id: String, slotIds: List<String>) = hit("slots $slotIds")
        override suspend fun addPoolSlot(id: String, body: JsonObject) { bodies += body; hit("addPool $id") }
        override suspend fun patchPoolSlot(id: String, slotId: String, body: JsonObject) { bodies += body; hit("patchPool $slotId") }
        override suspend fun deletePoolSlot(id: String, slotId: String) { hit("deletePool $slotId") }
        override suspend fun instances(id: String) = listOf(MealInstanceDTO("e1", "2026-11-18")).also { calls += "instances" }
        override suspend fun pairings(recipeId: String) = pairings.also { calls += "pairings $recipeId" }
        override suspend fun recipeTags(recipeId: String) = listOf("Rice dishes").also { calls += "tags $recipeId" }
        override suspend fun collections() = listOf(CollectionDTO("c1", "Seafood"))
        override suspend fun filterOptions() = CookbookFilterOptions(tags = listOf("Green veg"))
    }

    private val full = shrimpTemplate()
    private val fixedOnly = shrimpTemplate(withPool = false)

    private fun builder(server: SlotServer, existing: MealDTO? = full, bus: RefreshBus? = null) =
        MealBuilderModel(server, existing, bus)

    private val MealBuilderModel.slots get() = state.value.slots
    private val MealBuilderModel.ids get() = slots.map { it.id }

    /** A meal that is all shuffle slots is still a meal: Schedule and Keep must not grey out. */
    @Test
    fun aMealWithOnlyPoolSlotsIsNotEmpty() {
        val m = full.copy(recipes = emptyList(), slots = full.slots?.filter { it.kind == "pool" })
        val model = builder(SlotServer(m), m)
        assertFalse(model.isEmpty)
        assertEquals(listOf("s3"), model.ids)
        assertFalse(model.canCook)
        assertTrue(builder(SlotServer(full)).canCook)
    }

    /** Pool-slot writes answer with only the slot, so the model re-reads the meal. */
    @Test
    fun addingAPoolSlotRereadsTheMeal() = runTest {
        val server = SlotServer(full)
        val model = builder(server, fixedOnly)
        assertEquals(2, model.slots.size)
        model.addPoolSlot(SlotRole.Side, MealPool.Tag("Green veg"))
        assertEquals(listOf("addPool m1", "fetch"), server.calls)
        assertEquals(listOf("r1", "r2", "s3"), model.ids)
    }

    @Test
    fun aPoolSlotOnAFreshMealCreatesItFirst() = runTest {
        val server = SlotServer(full)
        val model = builder(server, existing = null)
        model.addPoolSlot(SlotRole.Main, MealPool.Tag("Green veg"))
        assertEquals(listOf("create New meal", "addPool m1", "fetch"), server.calls)
    }

    /** Saying the write failed would have the user add the same slot twice. */
    @Test
    fun aSavedPoolSlotWhoseRereadFailsIsNotAFailedWrite() = runTest {
        val server = SlotServer(full).apply { failOn = "fetch" }
        val bus = RefreshBus()
        val model = builder(server, fixedOnly, bus)
        model.addPoolSlot(SlotRole.Side, MealPool.Tag("Green veg"))
        assertEquals(MealBuilderModel.SAVED_NOT_SHOWN, model.message)
        assertEquals(1, bus.revisionOf(RefreshDomain.Meals))
        assertFalse(model.busy)
    }

    @Test
    fun aRemovedPoolSlotLeavesEvenWhenTheRereadFails() = runTest {
        val server = SlotServer(full).apply { failOn = "fetch" }
        val model = builder(server)
        model.removeSlot(model.slots[2])
        assertEquals(listOf("r1", "r2"), model.ids)
        assertNull(model.message)
    }

    @Test
    fun switchingAFixedDishToShuffleSendsItsDefaultPool() = runTest {
        val server = SlotServer(full)
        val model = builder(server, fixedOnly)
        model.toShuffle(model.slots[1])
        assertEquals(listOf("tags r2", "toPool r2"), server.calls)
        assertEquals(MealPool.Tag("Rice dishes"), server.pool)
    }

    @Test
    fun aPoolSlotTurnsFixedWithTheRecipeKept() = runTest {
        val server = SlotServer(fixedOnly)
        val model = builder(server)
        model.toFixed(model.slots[2], "v1")
        model.toFixed(full.let(MealTemplate::slots)[0], "v1")
        assertEquals(listOf("toFixed s3 v1"), server.calls)
        assertEquals(listOf("r1", "r2"), model.ids)
    }

    @Test
    fun aRoleChangeGoesToTheDishOrThePoolSlot() = runTest {
        val server = SlotServer(full)
        val model = builder(server)
        model.setRole(model.slots[1], SlotRole.Extra)
        model.setRole(model.slots[2], SlotRole.Extra)
        model.setRole(model.slots[0], SlotRole.Main)
        assertEquals(listOf("patch r2 extra Unchanged", "patchPool s3", "fetch"), server.calls)
        assertEquals("""{"role":"extra"}""", server.bodies.single().toString())
    }

    @Test
    fun anEmptyPoolPatchWritesNothing() = runTest {
        val server = SlotServer(full)
        val model = builder(server)
        model.updatePool(model.slots[2], PoolSlotPatch())
        model.updatePool(model.slots[0], PoolSlotPatch(pickCount = 2))
        assertTrue(server.calls.isEmpty())
    }

    @Test
    fun removingAFixedSlotRemovesTheDish() = runTest {
        val server = SlotServer(full)
        val model = builder(server)
        model.removeSlot(model.slots[1])
        assertEquals(listOf("remove r2"), server.calls)
    }

    /** The new recipe keeps the old one's role and place. */
    @Test
    fun changingARecipeKeepsItsRoleAndPlace() = runTest {
        val server = SlotServer(full)
        val model = builder(server)
        model.changeRecipe(model.slots[0], "r9")
        assertEquals(listOf("add r9 main", "remove r1", "slots [r9, r2, s3]"), server.calls)

        val plain = SlotServer(fixedOnly)
        builder(plain, fixedOnly).let { it.changeRecipe(it.slots[1], "r9") }
        assertEquals(listOf("add r9 side", "remove r2", "dishes [r1, r9]"), plain.calls)
    }

    @Test
    fun changingToARecipeAlreadyOnTheMealWritesNothing() = runTest {
        val server = SlotServer(full)
        val model = builder(server)
        model.changeRecipe(model.slots[0], "r2")
        assertTrue(server.calls.isEmpty())
    }

    /** Three writes: when a later one fails the screen shows what the server now holds. */
    @Test
    fun aHalfDoneRecipeChangeShowsTheServersMeal() = runTest {
        val both = full.copy(slots = full.slots.orEmpty() + full.slots!!.first().copy(id = "r9", recipeId = "r9", sortOrder = 3))
        val server = SlotServer(both).apply { failOn = "remove" }
        val model = builder(server)
        model.changeRecipe(model.slots[0], "r9")
        assertEquals(MealBuilderModel.WRITE_FAILED, model.message)
        assertEquals(listOf("r1", "r2", "s3", "r9"), model.ids)
    }

    @Test
    fun aMovePaintsAtOnceAndSendsTheWholeOrder() = runTest {
        val gate = CompletableDeferred<Unit>()
        val server = SlotServer(full).apply { this.gate = gate }
        val model = builder(server)
        val job = launch { model.moveSlots(listOf("r2", "s3", "r1")) }
        runCurrent()
        assertEquals(listOf("r2", "s3", "r1"), model.ids)
        gate.complete(Unit)
        job.join()
        assertEquals(listOf("slots [r2, s3, r1]"), server.calls)
    }

    @Test
    fun aFailedMoveGoesBack() = runTest {
        val server = SlotServer(full).apply { failOn = "slots" }
        val model = builder(server)
        model.moveSlots(listOf("s3", "r1", "r2"))
        assertEquals(listOf("r1", "r2", "s3"), model.ids)
        assertEquals(MealBuilderModel.WRITE_FAILED, model.message)
    }

    /** A drag can end on a list that changed under it. */
    @Test
    fun anOrderOfOtherSlotsIsIgnored() = runTest {
        val server = SlotServer(full)
        val model = builder(server)
        model.moveSlots(listOf("r1", "gone", "s3"))
        model.moveSlots(listOf("r1", "r2", "s3"))
        assertTrue(server.calls.isEmpty())
    }

    /** Quick taps on Pick each count from what is on screen, not from the last reply. */
    @Test
    fun poolControlsPaintAtOnce() = runTest {
        val gate = CompletableDeferred<Unit>()
        val model = builder(SlotServer(full).apply { this.gate = gate })
        val job = launch { model.updatePool(model.slots[2], PoolSlotPatch(pickCount = 3, avoidLastPick = false, role = SlotRole.Extra)) }
        runCurrent()
        assertEquals(3, model.slots[2].pickCount)
        assertFalse(model.slots[2].avoidLastPick)
        assertEquals(SlotRole.Extra, model.slots[2].role)
        gate.complete(Unit)
        job.join()
        assertEquals(1, model.slots[2].pickCount)
    }

    @Test
    fun aRefusedPoolControlGoesBack() = runTest {
        val model = builder(SlotServer(full).apply { failOn = "patchPool" })
        model.updatePool(model.slots[2], PoolSlotPatch(pickCount = 3))
        assertEquals(1, model.slots[2].pickCount)
        assertEquals(MealBuilderModel.WRITE_FAILED, model.message)
    }

    @Test
    fun aSavedPoolControlStaysWhenTheRereadFails() = runTest {
        val model = builder(SlotServer(full).apply { failOn = "fetch" })
        model.updatePool(model.slots[2], PoolSlotPatch(pickCount = 3))
        assertEquals(3, model.slots[2].pickCount)
        assertNull(model.message)
    }

    @Test
    fun twoRefusedPoolEditsGoAllTheWayBack() = runTest {
        val gate = CompletableDeferred<Unit>()
        val model = builder(SlotServer(full).apply { this.gate = gate; failOn = "patchPool" })
        val slot = model.slots[2]
        launch { model.updatePool(slot, PoolSlotPatch(pickCount = 2)) }
        runCurrent()
        launch { model.updatePool(slot, PoolSlotPatch(pickCount = 3)) }
        runCurrent()
        assertEquals(3, model.slots[2].pickCount)
        gate.complete(Unit)
        runCurrent()
        assertEquals(1, model.slots[2].pickCount)
    }

    @Test
    fun twoRefusedMovesGoAllTheWayBack() = runTest {
        val gate = CompletableDeferred<Unit>()
        val model = builder(SlotServer(full).apply { this.gate = gate; failOn = "slots" })
        launch { model.moveSlots(listOf("r2", "r1", "s3")) }
        runCurrent()
        launch { model.moveSlots(listOf("s3", "r2", "r1")) }
        runCurrent()
        assertEquals(listOf("s3", "r2", "r1"), model.ids)
        gate.complete(Unit)
        runCurrent()
        assertEquals(listOf("r1", "r2", "s3"), model.ids)
    }

    @Test
    fun twoRefusedServingsGoAllTheWayBack() = runTest {
        val gate = CompletableDeferred<Unit>()
        val model = builder(SlotServer(full).apply { this.gate = gate; failOn = "update" })
        val before = model.servings
        launch { model.changeServings(before + 1) }
        runCurrent()
        launch { model.changeServings(before + 2) }
        runCurrent()
        gate.complete(Unit)
        runCurrent()
        assertEquals(before, model.servings)
    }

    /** Showing "saved" for a meal that isn't would let a picker plan the unsaved one. */
    @Test
    fun twoRefusedKeepsGoAllTheWayBack() = runTest {
        val gate = CompletableDeferred<Unit>()
        val model = builder(SlotServer(full).apply { this.gate = gate; failOn = "update" })
        val before = model.isSaved
        repeat(2) {
            launch { model.toggleSaved() }
            runCurrent()
        }
        gate.complete(Unit)
        runCurrent()
        assertEquals(before, model.isSaved)
    }

    /** Leaving cancels whoever asked; the night is planned and the list filled all the same. */
    @Test
    fun planAndListLandAfterTheBuilderIsLeft() = runTest {
        for (write in listOf<suspend (MealBuilderModel) -> Unit>({ it.addToGrocery() }, { it.schedule("2026-12-04", "dinner") })) {
            val gate = CompletableDeferred<Unit>()
            val server = SlotServer(full).apply { this.gate = gate }
            val bus = RefreshBus()
            val before = bus.revisionOf(RefreshDomain.Meals)
            val model = builder(server, bus = bus)
            val job = launch { write(model) }
            runCurrent()
            job.cancel()
            gate.complete(Unit)
            job.join()
            assertEquals(1, server.calls.size)
            assertEquals(before + 1, bus.revisionOf(RefreshDomain.Meals))
            assertFalse(model.busy)
        }
    }

    // ---- coming back to a builder ----------------------------------------------

    /** The host's model can be rebuilt (a rotation, a page opened on top); the meal is on the server. */
    @Test
    fun aRebuiltBuilderPicksUpItsMeal() = runTest {
        val server = SlotServer(full)
        val model = builder(server, existing = null)
        model.resume("m1", typedName = "Half typed")
        assertEquals(listOf("r1", "r2", "s3"), model.ids)
        assertEquals("Half typed", model.name)
        model.commitRename()
        assertEquals(listOf("fetch", "update"), server.calls)
    }

    /** A host may rebuild the model from the meal it first opened, which is stale by now. */
    @Test
    fun resumingRefreshesTheMealItWasOpenedWith() = runTest {
        val server = SlotServer(full)
        val model = builder(server, existing = full.copy(slots = emptyList()))
        model.resume("m1", typedName = "")
        assertEquals(listOf("r1", "r2", "s3"), model.ids)
    }

    @Test
    fun resumingIgnoresAnotherMeal() = runTest {
        val server = SlotServer(full)
        builder(server, fixedOnly).resume("other", typedName = "x")
        assertTrue(server.calls.isEmpty())
    }

    /** Offline on return: writes still go to the same meal rather than a second one. */
    @Test
    fun aResumeThatCannotLoadStillKnowsItsMeal() = runTest {
        val server = SlotServer(full).apply { failOn = "fetch" }
        val model = builder(server, existing = null)
        model.resume("m1", typedName = "")
        server.calls.clear()
        model.addFixed("r9", SlotRole.Side)
        assertEquals(listOf("add r9 side"), server.calls)
    }

    // ---- extras ----------------------------------------------------------------

    @Test
    fun extrasLoadThePastNightsAndTheMainsPairings() = runTest {
        val server = SlotServer(full).apply { pairings = pairingsOf("""[{"id":"p","recipe":null,"tag":"Pickles"}]""") }
        val model = builder(server)
        model.loadExtras()
        assertEquals(1, model.state.value.instances.size)
        assertEquals(listOf("tag:Pickles"), model.state.value.suggestions.map { it.id })

        // The same main keeps its pairings; only the nights are read again.
        server.calls.clear()
        model.loadExtras()
        assertEquals(listOf("instances"), server.calls)
    }

    @Test
    fun aSuggestionLeavesOnceItIsOnTheMeal() = runTest {
        val server = SlotServer(full).apply { pairings = pairingsOf("""[{"id":"p","recipe":null,"tag":"green veg"}]""") }
        val model = builder(server, fixedOnly)
        model.loadExtras()
        assertEquals(1, model.state.value.suggestions.size)
        model.addPoolSlot(SlotRole.Side, MealPool.Tag("Green veg"))
        assertTrue(model.state.value.suggestions.isEmpty())
    }

    @Test
    fun aFreshMealHasNoExtrasToLoad() = runTest {
        val server = SlotServer(full)
        builder(server, existing = null).loadExtras()
        assertTrue(server.calls.isEmpty())
    }

    @Test
    fun poolChoicesNameTheCollections() = runTest {
        val model = builder(SlotServer(full))
        assertNull(model.state.value.collections)
        model.loadPoolChoices()
        assertEquals("Seafood", assertNotNull(model.state.value.collections).single().name)
        assertEquals(listOf("Green veg"), model.state.value.tagOptions?.tags)
    }

    /** The rest of the app hears of every slot write. */
    @Test
    fun everySlotWriteRefreshesMeals() = runTest {
        val bus = RefreshBus()
        val model = builder(SlotServer(full), bus = bus)
        model.addFixed("r9", SlotRole.Side)
        model.updatePool(model.slots[2], PoolSlotPatch(pickCount = 2))
        assertEquals(2, bus.revisionOf(RefreshDomain.Meals))
    }
}
