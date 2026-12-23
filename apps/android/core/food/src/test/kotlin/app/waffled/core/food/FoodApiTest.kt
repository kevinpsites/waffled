package app.waffled.core.food

import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put

class FoodApiTest {
    private val harness = ApiTestHarness()
    private lateinit var api: FoodApi

    @BeforeTest
    fun setUp() {
        harness.start()
        api = FoodApi(WaffledHttp.client(harness.tokens, harness.serverAddress), harness.tokens)
    }

    @AfterTest
    fun tearDown() = harness.stop()

    private fun sent() = harness.takeRequest().let { "${it.method} ${it.path} ${it.body.readUtf8()}".trim() }

    @Test
    fun homeDecodesAndDropsOnlyTheCardItCannotRead() = runTest {
        harness.enqueueJson(
            """{"today":"2026-12-08","hero":{"kind":"tonight","entry":{"id":"e1","date":"2026-12-08",
            "mealType":"dinner","mealId":"m1","kind":"meal","status":"planned","detail":null,"meal":null,"recipe":null,
            "dishes":[{"recipeId":"r1","title":"Shrimp","source":"fixed","locked":null},
                      {"recipeId":"r2","title":"Broccoli","role":"side","source":"pick","slotId":"s1","pickIndex":0,"locked":true}]}},
            "week":[],"rows":[{"key":"to_try","kind":"shelf","title":"To try","rule":null,"count":3,"items":[
              {"type":"recipe","id":"r9","title":"Laksa","emoji":null,"tags":[],"badge":"planned","plannedOn":"2026-12-11","ratings":null},
              {"type":"hologram","id":"x"},
              {"type":"meal","id":"m2","title":"Taco night","dishes":[],"pools":[{"role":"side","label":"Green veg"}]}]}],
            "rowOptions":[{"key":"to_try","title":"To try","kind":"shelf","hidden":true}],
            "filterOptions":{"courses":["main"],"cuisines":[],"tags":["weeknight"]}}""",
        )
        val home = api.cookbookHome(listOf("course" to "side", "tag" to "mac & cheese"))

        assertEquals("GET /api/cookbook/home?course=side&tag=mac+%26+cheese", sent())
        val night = assertIs<CookbookHero.Tonight>(home.hero).entry
        assertEquals(listOf("fixed", "pick"), night.dishes?.map { it.source })
        val items = home.rows.single().items
        assertEquals(listOf("recipe:r9", "meal:m2"), items.map { it.key })
        assertEquals("Planned Fri", (items[0] as CookbookRecipeCard).badgeText)
        assertEquals("Green veg", (items[1] as CookbookMealCard).pools.single().label)
        assertEquals(true, home.rowOptions.single().hidden)
    }

    @Test
    fun aHeroThisBuildCannotReadIsNoHero() = runTest {
        harness.enqueueJson("""{"today":"2026-12-08","hero":{"kind":"parade"},"rows":[]}""")
        val home = api.cookbookHome(emptyList())
        assertNull(home.hero)
        assertEquals("2026-12-08", home.today)
    }

    @Test
    fun rowsAreSavedWholeInOrder() = runTest {
        harness.enqueueJson("{}")
        api.saveCookbookRows(
            listOf(
                CookbookRowOption("collection:c1", "Soups", "collection", hidden = false),
                CookbookRowOption("to_try", "To try", "shelf", hidden = true),
            ),
        )
        assertEquals(
            """PUT /api/cookbook/rows {"rows":[{"key":"collection:c1","hidden":false},{"key":"to_try","hidden":true}]}""",
            sent(),
        )
    }

    @Test
    fun aNightsPicksAreRerolledLockedAndSwapped() = runTest {
        repeat(4) { harness.enqueueJson("""{"entry":{"id":"e1","date":"2026-12-08","mealType":"dinner"}}""") }
        api.rerollNight("e1")
        api.rerollNight("e1", "s1", 1)
        api.lockPick("e1", "s1", 0, true)
        assertEquals("e1", api.swapPick("e1", "s1", 0, "r7")?.id)

        assertEquals("POST /api/meals/entries/e1/reroll {}", sent())
        assertEquals("""POST /api/meals/entries/e1/reroll {"slotId":"s1","index":1}""", sent())
        assertEquals("""PATCH /api/meals/entries/e1/picks {"slotId":"s1","index":0,"locked":true}""", sent())
        assertEquals("""PATCH /api/meals/entries/e1/picks {"slotId":"s1","index":0,"recipeId":"r7"}""", sent())
    }

    @Test
    fun aClearedRatingGoesOnTheWireAsNull() = runTest {
        harness.enqueueJson("""{"cook":{"id":"c1","cookedOn":"2026-12-02","note":null,"taste":null}}""")
        val cook = api.updateCook("r1", "c1", buildJsonObject { put("taste", JsonNull); put("note", "Less salt") })
        assertEquals("""PATCH /api/recipes/r1/cooks/c1 {"taste":null,"note":"Less salt"}""", sent())
        assertNull(cook.taste)
    }

    @Test
    fun aCollectionItemIsRemovedWithABody() = runTest {
        harness.enqueueJson("{}")
        api.removeFromCollection("c1", recipeIds = listOf("r1"))
        assertEquals("""DELETE /api/collections/c1/items {"recipeIds":["r1"],"mealIds":[]}""", sent())
    }

    @Test
    fun aPairingWhoseRecipeIsGoneIsLeftOut() = runTest {
        harness.enqueueJson(
            """{"pairings":[{"id":"p1","recipe":null,"tag":null},{"id":"p2","recipe":null,"tag":"green veg"},
            {"id":"p3","recipe":{"id":"r2","title":"Rice"},"tag":null}],"suggestions":[{"nope":1},{"id":"r3","title":"Slaw"}]}""",
        )
        val out = api.recipePairings("r1")
        assertEquals(listOf("p2", "p3"), out.pairings.map { it.id })
        assertEquals(listOf("r3"), out.suggestions.map { it.id })
    }

    @Test
    fun filterOptionsItCannotReadDoNotFailTheHome() = runTest {
        harness.enqueueJson("""{"today":"2026-12-08","rows":[],"filterOptions":["surprise"]}""")
        assertNull(api.cookbookHome(emptyList()).filterOptions)
    }
}
