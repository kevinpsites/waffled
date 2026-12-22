package app.waffled.feature.recipes

import app.waffled.core.food.CookbookFilterOptions
import app.waffled.core.food.MealInstanceDTO
import app.waffled.core.food.MealPool
import app.waffled.core.food.MealPoolDTO
import app.waffled.core.food.MealSlotDTO
import app.waffled.core.network.WaffledJson
import kotlinx.serialization.json.JsonObject
import java.time.LocalDate
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** The Kotlin twin of `apps/ios/Tests/MealTemplateTests.swift` (the model half is in MealBuilderSlotsTest). */
class MealTemplateTest {

    private val today = LocalDate.of(2026, 11, 30)
    private val slots = MealTemplate.slots(shrimpTemplate())

    private fun json(text: String) = WaffledJson.parseToJsonElement(text) as JsonObject

    // ---- decoding --------------------------------------------------------------

    @Test
    fun readsTheTemplateFields() {
        val m = shrimpTemplate(templateId = "t1")
        assertEquals("t1", m.templateId)
        assertEquals(listOf("Seafood", "Fried", "Rice dishes"), m.tags)
        assertEquals(8, m.cookedCount)
        assertEquals("2026-11-18", m.lastCookedOn)
    }

    @Test
    fun slotsComeOutInTheMealsOneOrder() {
        assertEquals(listOf("r1", "r2", "s3"), slots.map { it.id })
        assertEquals(listOf(false, false, true), slots.map { it.isPool })
        assertEquals(listOf(SlotRole.Main, SlotRole.Side, SlotRole.Side), slots.map { it.role })
        assertEquals("r1", slots[0].recipeId)
        assertEquals(1, slots[2].pickCount)
        assertTrue(slots[2].avoidLastPick)
        assertEquals(MealPool.Tag("Green veg"), slots[2].pool)
        assertEquals("Bok choy", slots[2].poolRecipes.first().title)
        assertEquals(6, slots[2].poolRecipes.size)
    }

    @Test
    fun aServerWithoutSlotsShowsTheDishesAsFixedSlots() {
        val m = plateFixture(
            dishes = listOf(
                plateDish("b", "Slaw", role = "side", sortOrder = 1),
                plateDish("a", "Ribs", role = "main", sortOrder = 0),
            ),
        )
        assertEquals(listOf("a", "b"), MealTemplate.slots(m).map { it.id })
        assertTrue(MealTemplate.slots(m).none { it.isPool })
    }

    @Test
    fun aSlotWithNoPlaceGoesLastAndOneWithNoIdIsDropped() {
        val m = plateFixture().copy(
            slots = listOf(
                MealSlotDTO(kind = "fixed", recipeId = "late"),
                MealSlotDTO(kind = "pool", sortOrder = 0),
                MealSlotDTO(kind = "fixed", id = "x", sortOrder = 1),
            ),
        )
        assertEquals(listOf("x", "late"), MealTemplate.slots(m).map { it.id })
        assertEquals("x", MealTemplate.slots(m).first().recipeId)
    }

    @Test
    fun eachPoolKindDecodes() {
        val pools = WaffledJson.decodeFromString<List<MealPoolDTO>>(
            """[{"kind":"collection","collectionId":"c1"},{"kind":"recipes","recipeIds":["a","b"]},{"kind":"tag","tag":"Rice"}]""",
        ).map { it.pool }
        assertEquals(listOf(MealPool.Collection("c1"), MealPool.Recipes(listOf("a", "b")), MealPool.Tag("Rice")), pools)
    }

    @Test
    fun poolsEncodeAsTheServerReadsThem() {
        assertEquals(json("""{"kind":"tag","tag":"Green veg"}"""), MealPool.Tag("Green veg").body)
        assertEquals(json("""{"kind":"collection","collectionId":"c1"}"""), MealPool.Collection("c1").body)
        assertEquals(json("""{"kind":"recipes","recipeIds":["a"]}"""), MealPool.Recipes(listOf("a")).body)
    }

    // ---- roles -----------------------------------------------------------------

    @Test
    fun fourRolesInOrder() =
        assertEquals(listOf("Main", "Side", "Extra", "Dessert"), SlotRole.entries.map { it.label })

    @Test
    fun anUnknownRoleReadsAsASide() {
        assertEquals(SlotRole.Side, SlotRole.of("bread"))
        assertEquals(SlotRole.Side, SlotRole.of(null))
        assertEquals(SlotRole.Extra, SlotRole.of("extra"))
    }

    @Test
    fun suggestionRoleFollowsTheCourse() {
        assertEquals(SlotRole.Side, SlotRole.forSuggestion("side"))
        assertEquals(SlotRole.Dessert, SlotRole.forSuggestion("dessert"))
        assertEquals(SlotRole.Side, SlotRole.forSuggestion("main"))
        assertEquals(SlotRole.Side, SlotRole.forSuggestion(null))
    }

    @Test
    fun aRoleSpeaksToTheAddDishSheet() =
        assertEquals(PlateRole("extra", "Extra", "Add an extra"), SlotRole.Extra.plateRole)

    /** "Add to a meal" from a side seeds it as a side, not as the main. */
    @Test
    fun aRecipesCoursePicksItsRole() {
        assertEquals("side", PlateRoles.forCourse("side").key)
        assertEquals("dessert", PlateRoles.forCourse("dessert").key)
        assertEquals("main", PlateRoles.forCourse("main").key)
        assertEquals("main", PlateRoles.forCourse(null).key)
    }

    // ---- the shuffle slot's summary --------------------------------------------

    @Test
    fun poolSummaries() {
        assertEquals("Pool of 6 · tag Green veg", MealTemplate.poolSummary(slots[2], null))
        val shelf = TemplateSlot.pool("s", SlotRole.Side, MealPool.Collection("c1"), listOf("A", "B"))
        assertEquals("Pool of 2 · Seafood", MealTemplate.poolSummary(shelf, "Seafood"))
        assertEquals("Pool of 2 · a collection", MealTemplate.poolSummary(shelf, null))
        val picked = TemplateSlot.pool("s", SlotRole.Side, MealPool.Recipes(listOf("a", "b", "c")), listOf("A", "B", "C"))
        assertEquals("3 hand-picked", MealTemplate.poolSummary(picked, null))
        assertEquals("Pool of 3", MealTemplate.poolSummary(picked.copy(pool = null), null))
    }

    @Test
    fun previewShowsTheFirstFourThenACount() {
        assertEquals("Bok choy, Garlic broccoli, Green beans, Snap peas, +2", MealTemplate.poolPreview(slots[2]))
        val empty = TemplateSlot.pool("s", SlotRole.Side, MealPool.Tag("Nothing"), emptyList())
        assertEquals("Nothing in this pool yet", MealTemplate.poolPreview(empty))
    }

    // ---- the pool editor's tag list --------------------------------------------

    private val serverTags = CookbookFilterOptions(tags = listOf("seafood", "Green veg", "Seafood", " Rice dishes "))

    @Test
    fun tagChoicesAreTheServersDedupedAndSorted() {
        assertEquals(listOf("Green veg", "Rice dishes", "seafood"), MealTemplate.tagChoices(serverTags, null))
    }

    @Test
    fun tagChoicesKeepThePoolsOwnTag() {
        assertEquals(
            listOf("Green veg", "Rice dishes", "seafood", "Weeknight"),
            MealTemplate.tagChoices(serverTags, "Weeknight"),
        )
        assertEquals(listOf("Green veg", "Rice dishes", "seafood"), MealTemplate.tagChoices(serverTags, "green VEG"))
        assertEquals(listOf("Green veg"), MealTemplate.tagChoices(null, "Green veg"))
        assertTrue(MealTemplate.tagChoices(null, null).isEmpty())
    }

    // ---- Fixed / Shuffle defaults ----------------------------------------------

    @Test
    fun shuffleDefaultsToTheFirstTagElseAHandPickedPool() {
        assertEquals(MealPool.Tag("Rice dishes"), MealTemplate.defaultPool("r2", listOf("Rice dishes", "Base")))
        assertEquals(MealPool.Recipes(listOf("r2")), MealTemplate.defaultPool("r2", emptyList()))
        assertEquals(MealPool.Recipes(listOf("r2")), MealTemplate.defaultPool("r2", listOf("  ")))
    }

    @Test
    fun fixedDefaultsToTheFirstPoolRecipeElseThePick() {
        assertEquals("v1", MealTemplate.defaultFixedRecipe(slots[2]))
        val drawn = TemplateSlot.pool("s", SlotRole.Side, MealPool.Tag("x"), emptyList())
            .copy(picks = listOf(MealSlotDTO.Pick(index = 0, recipeId = "p9", title = "Kale")))
        assertEquals("p9", MealTemplate.defaultFixedRecipe(drawn))
    }

    // ---- request bodies --------------------------------------------------------

    @Test
    fun aNewPoolSlotSendsRolePoolAndCount() = assertEquals(
        json("""{"role":"extra","pool":{"kind":"tag","tag":"Sauce"},"pickCount":2}"""),
        MealTemplateRequest.poolSlot(SlotRole.Extra, MealPool.Tag("Sauce"), pickCount = 2),
    )

    @Test
    fun aPatchSendsOnlyWhatChanged() {
        assertEquals(json("""{"avoidLastPick":false}"""), MealTemplateRequest.poolPatch(PoolSlotPatch(avoidLastPick = false)))
        assertEquals(json("""{"pickCount":3}"""), MealTemplateRequest.poolPatch(PoolSlotPatch(pickCount = 3)))
        assertEquals(json("""{"role":"dessert"}"""), MealTemplateRequest.poolPatch(PoolSlotPatch(role = SlotRole.Dessert)))
    }

    @Test
    fun slotOrderSendsEveryId() =
        assertEquals(json("""{"slotIds":["r1","s3"]}"""), MealTemplateRequest.slotOrder(listOf("r1", "s3")))

    /** `PUT …/recipes/order` knows nothing of pool slots, so it is only safe on an all-fixed meal. */
    @Test
    fun aMealWithPoolSlotsReordersThroughSlotOrder() {
        assertEquals(SlotOrderWrite.Slots(listOf("s3", "r1", "r2")), MealTemplate.reorder(slots, from = 2, to = 0))
        val fixedOnly = MealTemplate.slots(shrimpTemplate(withPool = false))
        assertEquals(SlotOrderWrite.Dishes(listOf("r2", "r1")), MealTemplate.reorder(fixedOnly, from = 1, to = 0))
    }

    /** [MealTemplate.reorder] takes the row's final index, so down needs no off-by-one. */
    @Test
    fun movingDownLandsOnTheIndexNamed() {
        assertEquals(listOf("r2", "r1", "s3"), MealTemplate.reorder(slots, from = 0, to = 1)?.ids)
        assertEquals(listOf("r2", "s3", "r1"), MealTemplate.reorder(slots, from = 0, to = 2)?.ids)
    }

    @Test
    fun aDropInPlaceOrOffTheEndWritesNothing() {
        assertNull(MealTemplate.reorder(slots, from = 1, to = 1))
        assertNull(MealTemplate.reorder(slots, from = 2, to = 3))
        assertNull(MealTemplate.reorder(slots, from = -1, to = 0))
    }

    // ---- Suggested for new slots -----------------------------------------------

    @Test
    fun listsTheMainsPairingsNotAlreadyOnTheMeal() {
        val p = pairingsOf(
            """[{"id":"p1","recipe":{"id":"r9","title":"Egg drop soup","course":"side"},"tag":null},
                {"id":"p2","recipe":null,"tag":"green veg"},
                {"id":"p3","recipe":{"id":"r2","title":"White rice","course":"side"},"tag":null},
                {"id":"p4","recipe":null,"tag":"Pickles"}]""",
        )
        val out = MealTemplate.suggestions(p, slots)
        assertEquals(listOf("recipe:r9", "tag:Pickles"), out.map { it.id })
        assertEquals(listOf("Egg drop soup", "Tag: Pickles"), out.map { it.title })
        assertEquals(listOf(SlotRole.Side, SlotRole.Side), out.map { it.role })
    }

    @Test
    fun aRecipeInAHandPickedPoolIsAlreadyOnTheMeal() {
        val p = pairingsOf("""[{"id":"p1","recipe":{"id":"r9","title":"Soup"},"tag":null}]""")
        val picked = TemplateSlot.pool("s", SlotRole.Side, MealPool.Recipes(listOf("r9")), listOf("Soup"))
        assertTrue(MealTemplate.suggestions(p, listOf(picked)).isEmpty())
    }

    @Test
    fun aDessertPairingSuggestsADessertSlot() {
        val p = pairingsOf("""[{"id":"p1","recipe":{"id":"d1","title":"Mochi","course":"dessert"},"tag":null}]""")
        assertEquals(SlotRole.Dessert, MealTemplate.suggestions(p, emptyList()).first().role)
    }

    @Test
    fun theMainIsTheFirstFixedMain() {
        assertEquals("r1", MealTemplate.mainRecipeId(slots))
        assertNull(MealTemplate.mainRecipeId(emptyList()))
    }

    // ---- Past instances --------------------------------------------------------

    @Test
    fun aCookedNightNamesItsPicksAndTaste() {
        val i = MealInstanceDTO(
            entryId = "e1", date = "2026-11-18", status = "cooked", note = "Less honey", taste = 5,
            picks = listOf(MealInstanceDTO.Pick("v2", "Garlic broccoli")),
        )
        assertEquals("Nov 18 · with Garlic broccoli", MealTemplate.instanceTitle(i, today))
        assertEquals("✓ Cooked · Taste 5", MealTemplate.instanceStatus(i))
        assertEquals("✓ Cooked", MealTemplate.instanceStatus(i.copy(taste = null)))
    }

    @Test
    fun aPlannedNightWithNoPicksSaysPlanned() {
        val i = MealInstanceDTO(entryId = "e2", date = "2026-12-07", status = "planned")
        assertEquals("Dec 7", MealTemplate.instanceTitle(i, today))
        assertEquals("Planned", MealTemplate.instanceStatus(i))
    }

    @Test
    fun schedulingNamesTheDay() =
        assertEquals("Scheduled for Friday dinner.", MealTemplate.scheduledMessage("2026-12-04", "dinner"))

    @Test
    fun theInheritsLineReadsTagsThenHistory() {
        val m = shrimpTemplate()
        assertEquals("Seafood · Fried · Rice dishes · Cooked 8 times · last Nov 18", MealTemplate.inheritsLine(m, today))
        assertEquals("Cooked once", MealTemplate.inheritsLine(m.copy(tags = null, cookedCount = 1, lastCookedOn = null), today))
        assertNull(MealTemplate.inheritsLine(plateFixture(), today))
    }
}
