package app.waffled.core.sync

import app.waffled.core.model.Person
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The synced `persons` row has no `is_admin` / `capabilities` (see `PersonRowMapper`), so
 * every `can()` gate reads false off it alone.
 */
class ViewerTest {

    private val synced = Person(id = "p1", name = "Jerry (synced)", avatarEmoji = "🥣")
    private val rest = Person(id = "p1", name = "Jerry", isAdmin = false, capabilities = listOf("reward.manage"))

    @Test
    fun syncedRowGainsTheRestGrants() {
        val v = Viewer.resolve(listOf(synced), "p1", rest)!!
        assertEquals("Jerry (synced)", v.name)
        assertEquals("🥣", v.avatarEmoji)
        assertTrue(v.can("reward.manage"))
    }

    @Test
    fun restAloneWhenSyncHasNotDeliveredTheRoster() {
        assertEquals(rest, Viewer.resolve(emptyList(), "p1", rest))
    }

    @Test
    fun syncedAloneBeforeTheRestReadReturns() {
        assertEquals(synced, Viewer.resolve(listOf(synced), "p1", null))
    }

    @Test
    fun aDifferentPersonNeverInheritsSomeoneElsesGrants() {
        val v = Viewer.resolve(listOf(synced, synced.copy(id = "p2")), "p2", rest)!!
        assertEquals("p2", v.id)
        assertFalse(v.can("reward.manage"))
    }

    @Test
    fun nobodyOnAnUnclaimedDevice() {
        assertNull(Viewer.resolve(listOf(synced), null, rest))
    }
}
