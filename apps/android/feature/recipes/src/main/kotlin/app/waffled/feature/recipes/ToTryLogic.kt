package app.waffled.feature.recipes

import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.model.WaffledDates
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/** The To try screen's rules, and the recipe editor's "Save to To try" switch. */
object ToTryLogic {
    /** [decide]: cooked at least once, so keep or discard. [notCooked]: plan it. */
    data class Sections(val decide: List<CookbookRecipeCard>, val notCooked: List<CookbookRecipeCard>)

    fun sections(cards: List<CookbookRecipeCard>): Sections {
        val (decide, notCooked) = cards.partition { it.badge == "keep" || it.cookedCount > 0 }
        return Sections(decide, notCooked)
    }

    /** "Cooked Nov 29 · Taste 4". */
    fun cookedLine(card: CookbookRecipeCard, today: LocalDate, zone: ZoneId): String = buildString {
        append("Cooked")
        card.lastCookedAt?.let { append(" ${cookedOn(it, today, zone)}") }
        card.ratings?.taste?.let { append(" · Taste $it") }
    }

    /** A timestamp is shown in the device's day; a bare date is the day it names. */
    private fun cookedOn(raw: String, today: LocalDate, zone: ZoneId): String {
        val day = runCatching { LocalDate.parse(raw) }.getOrNull()
        if (day != null) return day.format(if (day.year == today.year) SHORT else LONG)
        return WaffledDates.parseInstant(raw, zone)?.let { WaffledDates.localDay(it, zone).format(SHORT) } ?: raw
    }

    /** "Planned Fri" for a recipe already on the plan; null offers Plan. */
    fun plannedLabel(card: CookbookRecipeCard): String? =
        if (card.plannedOn == null && card.badge != "planned") null else card.badgeText ?: "Planned"

    /**
     * Where the editor's switch starts: on for a new recipe, the recipe's own flag when
     * editing, and off for "Edit, then keep".
     */
    fun initialSaveToTry(creating: Boolean, keepOnSave: Boolean, loaded: Boolean?): Boolean =
        creating || (!keepOnSave && loaded == true)

    /**
     * The `toTry` a recipe save sends; null leaves it out. An edit sends it only when it moved
     * (or for "Edit, then keep"), so a Keep from the recipe page isn't undone.
     */
    fun savedToTry(creating: Boolean, saveToTry: Boolean, keepOnSave: Boolean, loaded: Boolean?): Boolean? =
        saveToTry.takeIf { creating || keepOnSave || saveToTry != (loaded ?: false) }

    private val SHORT = DateTimeFormatter.ofPattern("MMM d", Locale.US)
    private val LONG = DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.US)
}
