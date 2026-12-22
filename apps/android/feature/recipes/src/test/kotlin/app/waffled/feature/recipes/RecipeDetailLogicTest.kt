package app.waffled.feature.recipes

import app.waffled.core.food.CookbookRatings
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.RecipeCookDTO
import app.waffled.core.food.RecipePairingDTO
import app.waffled.core.network.WaffledJson
import app.waffled.feature.recipes.RecipeDetailLayout.Section
import app.waffled.feature.recipes.RecipeDetailLayout.TopAction
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.put
import java.time.LocalDate
import java.time.ZoneId
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The recipe page's pure rules, ported from iOS `RecipeDetailTests`. */
class RecipeDetailLogicTest {
    private val today = LocalDate.of(2026, 12, 2)

    // ---- decoding and the extras ----

    private val card = """{"type":"meal","id":"m1","title":"Shrimp night","dishes":[],"pools":[]}"""

    private fun decode(json: String) = WaffledJson.decodeFromString<RecipeSummary>(json)

    @Test
    fun aBadMealCardDropsOnlyThatMeal() {
        val r = decode("""{"id":"r1","title":"S","ratings":{"taste":5,"cost":null},"collectionIds":["c1"],"meals":[{"id":42},$card]}""")
        assertEquals(listOf("m1"), r.meals.map { it.id })
        assertEquals(5, r.ratings?.taste)
        assertNull(r.ratings?.cost)
    }

    @Test
    fun anOlderServerWithoutTheExtrasStillDecodes() {
        val r = decode("""{"id":"r1","title":"S"}""")
        assertNull(r.course)
        assertNull(r.collectionIds)
        assertTrue(r.meals.isEmpty())
    }

    @Test
    fun markCookedAnswersWithTheRecipeAndTheCook() {
        val r = WaffledJson.decodeFromString<CookLogged>(
            """{"recipe":{"id":"r1","title":"S","ratings":{"cost":2}},
                "cook":{"id":"k1","cookedOn":"2026-11-18","note":"Good call.","taste":4,"entryId":null}}""",
        )
        assertEquals(2, r.recipe.ratings?.cost)
        assertEquals("k1", r.cook?.id)
        assertNull(WaffledJson.decodeFromString<CookLogged>("""{"recipe":{"id":"r1","title":"S"}}""").cook)
    }

    @Test
    fun aResponseWithoutTheExtrasKeepsTheLoadedOnes() {
        val loaded = decode("""{"id":"r1","title":"S","ratings":{"taste":5},"collectionIds":["c1"],"meals":[$card]}""")
        val merged = decode("""{"id":"r1","title":"S","isFavorite":true}""").keepingExtras(loaded)
        assertTrue(merged.isFavorite)
        assertEquals(5, merged.ratings?.taste)
        assertEquals(listOf("c1"), merged.collectionIds)
        assertEquals(listOf("m1"), merged.meals.map { it.id })
    }

    @Test
    fun aResponseWithTheExtrasReplacesThem() {
        val loaded = decode("""{"id":"r1","title":"S","ratings":{"taste":5},"collectionIds":["c1"]}""")
        val merged = decode("""{"id":"r1","title":"S","ratings":{"taste":2},"collectionIds":[]}""").keepingExtras(loaded)
        assertEquals(2, merged.ratings?.taste)
        assertEquals(emptyList(), merged.collectionIds)
    }

    // ---- rate and note ----

    @Test
    fun anUntouchedCreateSendsOnlyWhatWasFilledIn() {
        val d = CookDraft(today)
        assertTrue(d.createBody(today).isEmpty())
        assertEquals(
            buildJsonObject { put("note", "Doubled the sauce."); put("taste", 5) },
            d.copy(note = "  Doubled the sauce.  ", taste = 5).createBody(today),
        )
    }

    @Test
    fun anEarlierDayIsSent() {
        val d = CookDraft(LocalDate.of(2026, 11, 30), note = "   ", cost = 2)
        assertEquals(buildJsonObject { put("date", "2026-11-30"); put("cost", 2) }, d.createBody(today))
    }

    @Test
    fun onlyATodayCookOffersThePantryUpdate() {
        assertTrue(CookDraft.offersPantryUpdate(CookDraft(today).createBody(today)))
        assertFalse(CookDraft.offersPantryUpdate(CookDraft(today.minusDays(1)).createBody(today)))
    }

    /** Null is how a cleared rating or note is cleared; a missing key means untouched. */
    @Test
    fun anEditSendsEveryFieldWithNullsForCleared() {
        assertEquals(
            buildJsonObject {
                put("date", "2026-11-18"); put("note", JsonNull); put("taste", 4)
                put("filling", JsonNull); put("cost", JsonNull)
            },
            CookDraft(LocalDate.of(2026, 11, 18), taste = 4).editBody(),
        )
    }

    @Test
    fun aDraftOpensFromALoggedCook() {
        val d = CookDraft.of(RecipeCookDTO("k1", "2026-11-18", note = "Good.", taste = 4, cost = 2))
        assertEquals(CookDraft(LocalDate.of(2026, 11, 18), "Good.", taste = 4, cost = 2), d)
        assertEquals(d, CookDraft.restore(d.saved()))
    }

    // ---- the log ----

    @Test
    fun datesReadShortThisYearAndCarryTheYearOtherwise() {
        assertEquals("Nov 18", CookLogFormat.dateLabel("2026-11-18", today))
        assertEquals("Oct 30, 2025", CookLogFormat.dateLabel("2025-10-30", today))
        assertEquals("garbage", CookLogFormat.dateLabel("garbage", today))
    }

    /** `lastCookedAt` is a moment, so an evening cook reads as that evening, not the UTC day. */
    @Test
    fun lastCookedIsShownInTheDevicesDay() {
        val la = ZoneId.of("America/Los_Angeles")
        assertEquals("Nov 18", CookLogFormat.lastCooked("2026-11-19T03:00:00.000Z", today, la))
        assertEquals("Nov 18", CookLogFormat.lastCooked("2026-11-18", today, la))
        assertNull(CookLogFormat.lastCooked(null, today, la))
    }

    @Test
    fun ratingsReadAsOneLine() {
        assertEquals("Taste 5 · Cost 2", CookLogFormat.ratings(5, null, 2))
        assertNull(CookLogFormat.ratings(null, null, null))
    }

    @Test
    fun theTitleMetaLine() {
        assertEquals(
            listOf("Serves 4", "35 min", "Cooked 12× · last Nov 18", "Taste 5", "Filling 3"),
            RecipeTitleMeta.parts(4, 35, 12, "Nov 18", CookbookRatings(taste = 5, filling = 3)),
        )
        assertEquals(listOf("Serves 2", "Not cooked yet"), RecipeTitleMeta.parts(2, null, 0, null, null))
    }

    // ---- pairings ----

    private fun recipe(id: String, tags: List<String> = emptyList()) = CookbookRecipeCard(id, "Dish", tags = tags)

    private fun draft() = PairingDraft.of(
        "r1",
        listOf(RecipePairingDTO("p1", recipe = recipe("r2")), RecipePairingDTO("p2", tag = "Green veg")),
    )

    @Test
    fun theBodyListsRecipesAndTagsInOrder() {
        assertEquals("""{"items":[{"recipeId":"r2"},{"tag":"Green veg"}]}""", draft().body().toString())
        assertFalse(draft().isDirty)
    }

    @Test
    fun addAndRemoveMakeItDirty() {
        val d = draft().adding(recipe("r5")).addingTag("  Noodles ")
        assertEquals(listOf("recipe:r2", "tag:green veg", "recipe:r5", "tag:noodles"), d.items.map { it.id })
        val less = d.removing("recipe:r2")
        assertEquals(listOf("tag:green veg", "recipe:r5", "tag:noodles"), less.items.map { it.id })
        assertTrue(less.isDirty)
        assertEquals(less, PairingDraft.restore(less.saved()))
    }

    /** The server rejects the whole list on a self-pair. */
    @Test
    fun neverItselfNeverTwice() {
        val d = draft().adding(recipe("r1")).adding(recipe("r2")).addingTag("green VEG").addingTag("   ")
        assertEquals(2, d.items.size)
    }

    @Test
    fun searchSkipsThisRecipeAndWhatsAdded() =
        assertEquals(listOf("r7"), draft().available(listOf(recipe("r1"), recipe("r2"), recipe("r7"))).map { it.id })

    @Test
    fun theTagOfferIsTheTrimmedTextUnlessAlreadyPaired() {
        assertEquals("Rice", draft().tagOffer("  Rice "))
        assertNull(draft().tagOffer("green veg"))
        assertNull(draft().tagOffer("  "))
        assertEquals(60, draft().tagOffer("x".repeat(80))?.length)
    }

    @Test
    fun aSuggestionAPairedTagAlreadyCoversSaysSo() {
        assertEquals("Green veg", draft().coveredBy(recipe("r8", listOf("green veg", "Quick"))))
        assertNull(draft().coveredBy(recipe("r9", listOf("Soup"))))
    }

    // ---- layout, copy, collections ----

    @Test
    fun wideIsTwoColumnsWithPairingsAndMealsBelow() {
        val plan = RecipeDetailLayout.plan(1180f)
        assertEquals(listOf(listOf(Section.Ingredients), listOf(Section.Method, Section.Notes)), plan.columns)
        assertEquals(listOf(Section.Pairings, Section.Meals), plan.below)
    }

    @Test
    fun narrowIsOneColumnInOrder() {
        for (w in listOf(390f, 820f, 899f)) {
            val plan = RecipeDetailLayout.plan(w)
            assertEquals(
                listOf(listOf(Section.Ingredients, Section.Method, Section.Notes, Section.Pairings, Section.Meals)),
                plan.columns,
            )
            assertTrue(plan.below.isEmpty())
        }
    }

    @Test
    fun aTabletShowsFiveActionsAndAPhoneTwo() {
        assertEquals(
            listOf(TopAction.Favorite, TopAction.Grocery, TopAction.Edit, TopAction.Schedule, TopAction.Share),
            RecipeDetailLayout.topActions(compact = false),
        )
        assertEquals(listOf(TopAction.Favorite, TopAction.More), RecipeDetailLayout.topActions(compact = true))
    }

    @Test
    fun aSideIsAddedToAMealAndAnythingElseBuildsOne() {
        assertEquals("Add to a meal", RecipeDetailCopy.mealTileLabel("side"))
        assertEquals("Build a meal around this", RecipeDetailCopy.mealTileLabel("main"))
        assertEquals("Build a meal around this", RecipeDetailCopy.mealTileLabel(null))
    }

    @Test
    fun timerPillsReadInMinutes() {
        assertEquals("Timer 5 min", RecipeDetailCopy.timerLabel(300))
        assertEquals("Timer 1 hr 30", RecipeDetailCopy.timerLabel(5400))
        assertEquals("Timer 1:30", RecipeDetailCopy.timerLabel(90))
    }

    @Test
    fun theToTryBandAsksOnceCooked() {
        assertNull(RecipeDetailCopy.toTry(null, 0))
        assertNull(RecipeDetailCopy.toTry(false, 3))
        assertEquals("On your To try shelf", RecipeDetailCopy.toTry(true, 0)?.title)
        assertEquals("You’ve cooked this once. Keep it in your cookbook, or let it go.", RecipeDetailCopy.toTry(true, 1)?.body)
        assertEquals("You’ve cooked this 3 times. Keep it in your cookbook, or let it go.", RecipeDetailCopy.toTry(true, 3)?.body)
    }

    @Test
    fun togglingACollectionAddsOrRemovesAndSaysWhich() {
        assertEquals(listOf("c1", "c2") to true, CollectionMembership.toggled(listOf("c1"), "c2"))
        assertEquals(listOf("c2") to false, CollectionMembership.toggled(listOf("c1", "c2"), "c1"))
    }
}
