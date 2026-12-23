package app.waffled.feature.rewards

import org.junit.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** What a trade costs and gains, before anything is sent. */
class TradeQuoteTest {

    private val rate = RewardsApi.Conversion(
        id = "c1",
        fromCurrency = "stars",
        toCurrency = "sticks",
        fromAmount = 10,
        toAmount = 1,
        from = RewardsApi.Conversion.Side(key = "stars", label = "Stars", symbol = "⭐"),
        to = RewardsApi.Conversion.Side(key = "sticks", label = null, symbol = null),
    )

    @Test
    fun `cost and gain scale with how many times`() {
        val quote = TradeQuote(rate, times = 2, have = 25)
        assertEquals(20, quote.cost)
        assertEquals(2, quote.gain)
        assertTrue(quote.canAfford)
    }

    @Test
    fun `an exact balance is enough and one short is not`() {
        assertTrue(TradeQuote(rate, times = 2, have = 20).canAfford)
        assertFalse(TradeQuote(rate, times = 2, have = 19).canAfford)
    }

    @Test
    fun `a rate reads as a sentence and falls back where the household set no label`() {
        assertEquals("10 ⭐ Stars  →  1 • sticks", TradeQuote.rateLabel(rate))
        assertEquals("Not enough Stars to trade 3×.", TradeQuote(rate, times = 3, have = 5).shortfall)
    }

    @Test
    fun `a refusal is worded for the person trading`() {
        assertEquals("Not enough to trade that many times.", TradeQuote.errorText("not enough stars"))
        assertEquals("Couldn’t complete that trade.", TradeQuote.errorText("conversion not found"))
        assertEquals("Couldn’t complete that trade.", TradeQuote.errorText(null))
    }

    @Test
    fun `a saving choice says whether it is affordable and what it costs`() {
        val option = RewardsApi.PersonRewardOverview.ShopReward(id = "r1", cost = 10, have = 7, toGo = 3)
        assertEquals("3 to go · ⭐10", savingOptionDetail(option, "⭐"))
        assertEquals("Can afford · ⭐10", savingOptionDetail(option.copy(have = 10, toGo = 0), "⭐"))
    }
}
