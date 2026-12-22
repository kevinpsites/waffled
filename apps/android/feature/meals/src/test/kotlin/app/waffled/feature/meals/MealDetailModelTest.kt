package app.waffled.feature.meals

import app.waffled.core.network.WaffledHttp
import app.waffled.core.testing.ApiTestHarness
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.launch
import kotlinx.coroutines.test.runCurrent
import kotlinx.coroutines.test.runTest
import org.junit.After
import org.junit.Before
import java.io.IOException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

@OptIn(ExperimentalCoroutinesApi::class)
/** What the plate detail groups, claims and writes. */
class MealDetailModelTest {

    private val harness = ApiTestHarness()
    private lateinit var model: MealDetailModel
    private val plate = MealDTO(id = "m1", name = "Cookout")

    @Before
    fun setUp() {
        harness.start()
        model = MealDetailModel(
            MealsApi(WaffledHttp.client(harness.tokens, harness.serverAddress), harness.tokens),
            plate,
        )
    }

    @After
    fun tearDown() = harness.stop()

    /** Sides is the catch-all, so a dish filed under a role we don't know still shows. */
    @Test
    fun rolesReadAsHeadingsAndAnUnknownRoleIsASide() {
        val meal = plate.copy(
            recipes = listOf(
                MealDishDTO("r3", role = "dessert", sortOrder = 3),
                MealDishDTO("r2", role = "drink", sortOrder = 2),
                MealDishDTO("r1", role = "main", sortOrder = 0),
                MealDishDTO("r4", role = "side", sortOrder = 1),
            ),
        )
        assertEquals(
            listOf("Main" to listOf("r1"), "Sides" to listOf("r4", "r2"), "Dessert" to listOf("r3")),
            model.groups(meal).map { (label, dishes) -> label to dishes.map { it.recipeId } },
        )
    }

    /** No on-hand count means the pantry is off: say nothing rather than "0 of N". */
    @Test
    fun aDishClaimsStockOnlyWhenTheServerCounted() {
        assertEquals(DishStock.Unknown, DishStock.of(MealDishDTO("r")))
        assertEquals(DishStock.AllOnHand, DishStock.of(MealDishDTO("r", onHand = OnHandCount(3, 3))))
        assertEquals(DishStock.ToBuy(2), DishStock.of(MealDishDTO("r", toBuy = 2)))
    }

    @Test
    fun schedulingNamesTheNightItLandedOn() = runTest {
        harness.enqueueJson("{}")
        assertTrue(model.schedule("2026-07-22", "dinner"))
        assertEquals("/api/meals/m1/schedule", harness.takeRequest().path)
        assertEquals("Scheduled for Wednesday dinner.", model.message.value)
    }

    /** False keeps the sheet open; it says so itself. */
    @Test
    fun aFailedScheduleClaimsNothing() = runTest {
        harness.enqueueError(500, "boom")
        assertFalse(model.schedule("2026-07-22", "dinner"))
        assertEquals(null, model.message.value)
    }

    @Test
    fun aDishWithNoMethodSaysSoAndStaysPut() = runTest {
        model.cookDish(MealDishDTO("r")) { false }
        assertEquals("That recipe has no method steps to cook yet.", model.message.value)
    }

    @Test
    fun aDishThatStartsCookingSaysNothing() = runTest {
        model.cookDish(MealDishDTO("r")) { true }
        assertEquals(null, model.message.value)
    }

    /** Being offline is not the same as the recipe having no method. */
    @Test
    fun aRecipeThatCannotBeReadAsksToTryAgain() = runTest {
        model.cookDish(MealDishDTO("r")) { throw IOException("offline") }
        assertEquals("Couldn’t open that recipe. Try again.", model.message.value)
    }

    @Test
    fun aSecondTapWhileOneIsOpeningDoesNothing() = runTest {
        val gate = CompletableDeferred<Boolean>()
        var opened = 0
        val first = launch { model.cookDish(MealDishDTO("r")) { opened++; gate.await() } }
        runCurrent()
        model.cookDish(MealDishDTO("r2")) { opened++; true }
        gate.complete(true)
        first.join()
        model.cookDish(MealDishDTO("r2")) { opened++; true }
        assertEquals(2, opened)
    }
}
