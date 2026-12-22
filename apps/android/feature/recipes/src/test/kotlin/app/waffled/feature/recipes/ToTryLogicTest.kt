package app.waffled.feature.recipes

import app.waffled.core.food.CookbookRatings
import app.waffled.core.food.CookbookRecipeCard
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** The To try half of `apps/ios/Tests/ToTryAndGroceryTests.swift`. */
class ToTryLogicTest {
    private val utc = ZoneId.of("UTC")
    private val now = LocalDate.of(2026, 12, 22)

    private fun card(
        id: String, badge: String? = null, cooked: Int = 0, plannedOn: String? = null, lastCookedAt: String? = null, taste: Int? = null,
    ) = CookbookRecipeCard(
        id, id, course = "main", cookedCount = cooked, lastCookedAt = lastCookedAt, toTry = true,
        ratings = taste?.let { CookbookRatings(taste = it) }, badge = badge, plannedOn = plannedOn,
    )

    @Test
    fun cookedRecipesWaitForADecision() {
        val s = ToTryLogic.sections(
            listOf(card("a"), card("b", "keep", 1), card("c", "planned", plannedOn = "2026-12-11"), card("d", cooked = 2)),
        )
        assertEquals(listOf("b", "d"), s.decide.map { it.id })
        assertEquals(listOf("a", "c"), s.notCooked.map { it.id })
    }

    @Test
    fun aCookedLineNamesTheDateAndTaste() {
        val c = card("b", "keep", 1, lastCookedAt = "2026-11-29T18:00:00Z", taste = 4)
        assertEquals("Cooked Nov 29 · Taste 4", ToTryLogic.cookedLine(c, now, utc))
        assertEquals("Cooked", ToTryLogic.cookedLine(card("x", cooked = 1), now, utc))
    }

    /** A bare date is a calendar day, not midnight somewhere; another year says so. */
    @Test
    fun aBareCookedDateIsReadAsTheDayItNames() {
        val tokyo = ZoneId.of("Asia/Tokyo")
        assertEquals("Cooked Nov 29", ToTryLogic.cookedLine(card("b", cooked = 1, lastCookedAt = "2026-11-29"), now, tokyo))
        assertEquals("Cooked Nov 29, 2025", ToTryLogic.cookedLine(card("b", cooked = 1, lastCookedAt = "2025-11-29"), now, tokyo))
    }

    @Test
    fun aPlannedRecipeSaysWhen() {
        assertEquals("Planned Fri", ToTryLogic.plannedLabel(card("c", "planned", plannedOn = "2026-12-11")))
        assertEquals("Planned", ToTryLogic.plannedLabel(card("c", plannedOn = "2026-12-11")))
        assertNull(ToTryLogic.plannedLabel(card("a")))
    }

    // ---- the editor's "Save to To try" switch -----------------------------------------

    @Test
    fun aNewRecipeCarriesTheToggle() {
        assertEquals(true, ToTryLogic.savedToTry(creating = true, saveToTry = true, keepOnSave = false, loaded = null))
        assertEquals(false, ToTryLogic.savedToTry(creating = true, saveToTry = false, keepOnSave = false, loaded = null))
    }

    /** An edit sends To try only when the switch moved, so the recipe page's Keep isn't undone. */
    @Test
    fun anEditSendsToTryOnlyWhenChanged() {
        assertNull(ToTryLogic.savedToTry(creating = false, saveToTry = true, keepOnSave = false, loaded = true))
        assertEquals(true, ToTryLogic.savedToTry(creating = false, saveToTry = true, keepOnSave = false, loaded = false))
        assertEquals(false, ToTryLogic.savedToTry(creating = false, saveToTry = false, keepOnSave = false, loaded = true))
    }

    @Test
    fun editThenKeepKeeps() {
        assertEquals(false, ToTryLogic.initialSaveToTry(creating = false, keepOnSave = true, loaded = true))
        assertEquals(true, ToTryLogic.initialSaveToTry(creating = false, keepOnSave = false, loaded = true))
        assertEquals(true, ToTryLogic.initialSaveToTry(creating = true, keepOnSave = false, loaded = null))
        assertEquals(false, ToTryLogic.savedToTry(creating = false, saveToTry = false, keepOnSave = true, loaded = true))
    }
}
