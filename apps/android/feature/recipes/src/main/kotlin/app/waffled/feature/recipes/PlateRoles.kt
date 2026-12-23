package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable

/** A role to add a dish under; see [SlotRole] for the ones the builder offers. */
@Immutable
data class PlateRole(
    val key: String,
    val label: String,
    /** The add-a-dish sheet's title. */
    val addLabel: String,
)

object PlateRoles {
    val main = PlateRole("main", "Main", "Add a main")
    val side = PlateRole("side", "Sides", "Add a side")
    val dessert = PlateRole("dessert", "Dessert", "Add a dessert")

    /** Building a meal around a side seeds it as a side, not as the main. */
    fun forCourse(course: String?): PlateRole = when (course) {
        side.key -> side
        dessert.key -> dessert
        else -> main
    }
}

/**
 * What a dish (or a whole plate) may honestly say about the pantry.
 *
 * [OnHandCount] is null whenever the pantry module is off, and that means "we can't say" —
 * not "you have none of these". Three outcomes, and the middle one is the trap: with the
 * pantry off and nothing left to buy there is simply nothing to render. A "0 of N" badge
 * or a "✓ all on hand" tick would both be claims the server never made.
 */
sealed interface OnHandClaim {
    data object NothingToSay : OnHandClaim
    data object AllOnHand : OnHandClaim
    data class ToBuy(val count: Int) : OnHandClaim

    companion object {
        fun of(onHand: OnHandCount?, toBuy: Int): OnHandClaim = when {
            toBuy > 0 -> ToBuy(toBuy)
            onHand == null -> NothingToSay
            else -> AllOnHand
        }
    }
}
