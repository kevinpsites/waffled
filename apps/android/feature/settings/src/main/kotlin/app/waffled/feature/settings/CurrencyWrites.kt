package app.waffled.feature.settings

import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain

/** Writes to currencies and trade rates. Each one that lands tells Rewards, which draws both. */
internal class CurrencyWrites(private val api: SettingsApi, private val bus: RefreshBus?) {

    suspend fun save(key: String?, draft: SettingsApi.CurrencyDraft) = announced { api.saveCurrency(key, draft) }

    suspend fun delete(key: String) = announced { api.deleteCurrency(key) }

    suspend fun addRate(from: String, to: String, fromAmount: Int, toAmount: Int) =
        announced { api.createConversion(from, to, fromAmount, toAmount) }

    suspend fun deleteRate(id: String) = announced { api.deleteConversion(id) }

    private suspend fun announced(write: suspend () -> Unit) {
        write()
        bus?.bump(RefreshDomain.Rewards)
    }
}
