package app.waffled.feature.recipes

import app.waffled.core.food.CookbookCard
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runTest

/** `CookbookCollectStateTests` on iOS. */
class CookbookCollectStateTest {
    private val recipe: CookbookCard = recipeCard
    private val meal: CookbookCard = mealCard

    @Test
    fun marksWhatIsAlreadyInTheCollection() {
        val state = CookbookCollectState("Rice dishes")
        assertEquals("Tap a recipe or meal to add it to Rice dishes.", state.status)
        state.loaded(listOf(recipe))
        assertEquals("✓ Added", state.mark(recipe))
        assertNull(state.mark(meal))
    }

    @Test
    fun aTapAddsAtOnceAndMarksTheCard() = runTest {
        val state = CookbookCollectState("Rice dishes")
        val sent = mutableListOf<String>()
        state.add(meal) { sent += it.key }
        assertEquals("✓ Added", state.mark(meal))
        assertEquals("Added Honey Walnut Shrimp night", state.status)
        assertFalse(state.failed)
        state.add(meal) { sent += it.key }
        assertEquals(listOf("meal:m1"), sent)
    }

    @Test
    fun saysSoWhenAddingFailsAndLeavesTheCardToTryAgain() = runTest {
        val state = CookbookCollectState("Rice dishes")
        state.add(recipe) { error("boom") }
        assertNull(state.mark(recipe))
        assertTrue(state.failed)
        assertEquals("Couldn’t add Miso glazed salmon to Rice dishes.", state.status)
    }

    @Test
    fun saysSoWhenItCantTellWhatIsIn() {
        val state = CookbookCollectState("Rice dishes")
        state.lookupFailed()
        assertEquals("Couldn’t check what’s already in Rice dishes, so nothing is shown as added.", state.status)
    }

    /** Done right after a tap: the add still lands, and the shelves behind hear about it once. */
    @Test
    fun anAddOutlivesThePickerAndSettlesOnce() = runTest {
        var settled = 0
        val state = CookbookCollectState("Rice dishes") { settled++ }
        val gate = CompletableDeferred<Unit>()
        val sheet = launch { state.add(meal) { gate.await() } }
        testScheduler.runCurrent()
        assertEquals("Adding…", state.mark(meal))
        state.close()
        sheet.cancel()
        assertEquals(0, settled)
        gate.complete(Unit)
        testScheduler.runCurrent()
        assertEquals(1, settled)
        assertEquals("✓ Added", state.mark(meal))
    }

    @Test
    fun closingWithNothingAddedChangesNothing() {
        var settled = 0
        CookbookCollectState("Rice dishes") { settled++ }.close()
        assertEquals(0, settled)
    }
}
