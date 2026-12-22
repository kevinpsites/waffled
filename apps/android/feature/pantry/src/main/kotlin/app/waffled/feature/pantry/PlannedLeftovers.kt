package app.waffled.feature.pantry

import java.time.LocalDate
import java.time.format.DateTimeFormatter
import java.util.Locale

/** One planned night, as much of it as a leftover needs to find itself on the plan. */
data class PlannedNight(val title: String?, val date: LocalDate)

/** Which ready-to-eat items are already on the meal plan, matched by name as iOS does. */
class PlannedLeftovers(nights: List<PlannedNight> = emptyList(), today: LocalDate = LocalDate.MIN) {

    private val labels = buildMap {
        for (night in nights.sortedBy { it.date }) {
            if (night.title != null && night.date >= today) {
                put(key(night.title), "✓ " + if (night.date == today) "today" else DAY.format(night.date))
            }
        }
    }

    /** "✓ today", "✓ Mon", or null while it isn't planned. */
    fun label(name: String): String? = labels[key(name)]

    private fun key(name: String) = name.trim().lowercase()

    companion object {
        /** How far ahead to look. */
        const val DAYS = 21
        private val DAY = DateTimeFormatter.ofPattern("EEE", Locale.getDefault())
    }
}
