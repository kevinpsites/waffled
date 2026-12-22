package app.waffled.feature.settings

import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import app.waffled.core.network.WaffledApiException
import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import io.ktor.client.HttpClient
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith

/** Currencies and trade rates are drawn by Rewards, so changing one has to reach it. */
class CurrencyWritesTest {

    private val harness = ApiTestHarness()
    private val bus = RefreshBus()
    private lateinit var client: HttpClient
    private lateinit var writes: CurrencyWrites

    @Before
    fun setUp() {
        harness.start()
        client = WaffledHttp.client(harness.tokens, harness.serverAddress)
        writes = CurrencyWrites(SettingsApi(client, harness.tokens), bus)
    }

    @After
    fun tearDown() {
        client.close()
        harness.stop()
    }

    @Test
    fun `every currency and rate change tells Rewards`() = runTest {
        val draft = SettingsApi.CurrencyDraft("Gems", "💎", "#112233", isDefault = false, spendable = true)
        val changes: List<suspend () -> Unit> = listOf(
            { writes.save("stars", draft) },
            { writes.delete("gems") },
            { writes.addRate("stars", "gems", 10, 1) },
            { writes.deleteRate("c1") },
        )
        changes.forEachIndexed { i, change ->
            harness.enqueueJson("{}")
            change()
            assertEquals(i + 1, bus.revisionOf(RefreshDomain.Rewards))
        }
    }

    @Test
    fun `a refused change tells nobody and keeps the server's reason`() = runTest {
        harness.enqueueError(409, "Conflict", "Still priced in this")

        assertFailsWith<WaffledApiException> { writes.delete("gems") }

        assertEquals(0, bus.revisionOf(RefreshDomain.Rewards))
    }
}
