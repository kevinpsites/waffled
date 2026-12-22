package app.waffled.feature.recipes

import app.waffled.core.food.FoodApi
import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

class CollectionPickerTest {
    private val harness = ApiTestHarness()
    private val changes = mutableListOf<List<String>>()

    @Before fun setUp() = harness.start()
    @After fun tearDown() = harness.stop()

    private fun picker(recipeId: String?, vararg selected: String) = CollectionPicker(
        FoodApi(WaffledHttp.client(harness.tokens, harness.serverAddress), harness.tokens),
        recipeId,
        selected.toList(),
        onChange = { changes += it },
    )

    private fun sent() = harness.takeRequest().let { "${it.method} ${it.path} ${it.body.readUtf8()}".trim() }

    @Test
    fun aToggleSavesAtOnce() = runTest {
        val p = picker("r1", "c1")
        harness.enqueueJson("""{"ok":true}""")
        harness.enqueueJson("""{"ok":true}""")
        p.toggle("c2")
        p.toggle("c1")
        assertEquals("""POST /api/collections/c2/items {"recipeIds":["r1"],"mealIds":[]}""", sent())
        assertEquals("""DELETE /api/collections/c1/items {"recipeIds":["r1"],"mealIds":[]}""", sent())
        assertEquals(listOf(listOf("c1", "c2"), listOf("c2")), changes)
    }

    @Test
    fun aRefusedToggleTakesBackOnlyThatOne() = runTest {
        val p = picker("r1", "c1")
        harness.enqueueError(500)
        p.toggle("c2")
        assertEquals(listOf("c1"), p.state.value.selected)
        assertEquals(listOf("c1"), changes.last())
        assertTrue(p.state.value.failed)
    }

    /** The editor has no recipe to write to yet: the choice is saved with it. */
    @Test
    fun withoutARecipeAToggleOnlyReportsTheChoice() = runTest {
        picker(null).toggle("c2")
        assertEquals(listOf(listOf("c2")), changes)
        assertEquals(0, harness.requestCount)
    }

    @Test
    fun aNewCollectionIsListedInOrderAndTicked() = runTest {
        val p = picker(null)
        harness.enqueueJson("""{"collections":[{"id":"c1","name":"apples"},{"id":"c2","name":"Rice"}]}""")
        harness.enqueueJson("""{"collection":{"id":"c3","name":"Noodles"}}""")
        p.load()
        p.create("  Noodles ")
        assertEquals(listOf("apples", "Noodles", "Rice"), p.state.value.collections.map { it.name })
        assertEquals(listOf("c3"), p.state.value.selected)
        assertFalse(p.state.value.failed)
        p.create("   ")
        assertEquals(2, harness.requestCount)
    }

    /** "None yet" would be a lie when the list simply didn't load. */
    @Test
    fun aListThatDidNotLoadSaysSo() = runTest {
        val p = picker("r1")
        harness.enqueueError(500)
        p.load()
        assertTrue(p.state.value.loadFailed)
    }
}
