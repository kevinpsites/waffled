package app.waffled.feature.recipes

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * The pantry-off render decision and the footer stat — the Kotlin port of the
 * `OnHandClaimTests` and `PlateStatsTests` suites in
 * `apps/ios/Tests/MealBuilderTests.swift`.
 */
class PlateRolesTest {

    /** Three scaffold groups in plate order — Main, Sides, Dessert. */
    /** Pantry ON, nothing left to buy → the one case that may claim "all on hand". */
    @Test
    fun pantryOnAndNothingToBuyClaimsAllOnHand() {
        assertEquals(OnHandClaim.AllOnHand, OnHandClaim.of(OnHandCount(5, 5), toBuy = 0))
    }

    /**
     * Pantry OFF and nothing to buy → say NOTHING. `onHand == null` means "we can't say",
     * so neither "✓ all on hand" nor a "0 of N" badge is honest here. This is the branch
     * that gets missed.
     */
    @Test
    fun pantryOffAndNothingToBuySaysNothing() {
        assertEquals(OnHandClaim.NothingToSay, OnHandClaim.of(null, toBuy = 0))
    }

    /** "N to buy" is not pantry-derived, so it works either way. */
    @Test
    fun toBuyWorksWithOrWithoutThePantry() {
        assertEquals(OnHandClaim.ToBuy(6), OnHandClaim.of(null, toBuy = 6))
        assertEquals(OnHandClaim.ToBuy(2), OnHandClaim.of(OnHandCount(3, 5), toBuy = 2))
    }

    // ---- footer stats ----------------------------------------------------------

    @Test
    fun formatsHandsOnTime() {
        assertEquals("—", MealBuilderModel.hoursMinutes(null))
        assertEquals("—", MealBuilderModel.hoursMinutes(0))
        assertEquals("45m", MealBuilderModel.hoursMinutes(45))
        assertEquals("1h", MealBuilderModel.hoursMinutes(60))
        assertEquals("1h 15m", MealBuilderModel.hoursMinutes(75))
    }
}
