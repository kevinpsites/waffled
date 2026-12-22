package app.waffled.feature.recipes

import app.waffled.feature.recipes.RecipeUnits.Quantity
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

/** The US/Metric switch: the same cases as iOS `RecipeUnitsTests` and web `units.ts`. */
class RecipeUnitsTest {
    private val us = MeasureSystem.Us
    private val metric = MeasureSystem.Metric

    private fun near(expected: Quantity, actual: Quantity) {
        assertEquals(expected.unit, actual.unit)
        assertEquals(expected.amount, actual.amount, 0.0001)
    }

    @Test
    fun knowsUsAndMetricUnitsAndLeavesTheRestAlone() {
        for (u in listOf(
            "tsp", "teaspoons", "tbsp", "Tbsp.", "tablespoon", "cup", "cups", "c", "fl oz", "fl. oz.", "pint", "pt",
            "quarts", "qt", "gallon", "gal", "oz", "ounces", "lb", "lbs", "pounds",
        )) assertEquals(us, RecipeUnits.system(u), u)
        for (u in listOf("ml", "mL", "milliliters", "millilitres", "l", "L", "liter", "litres", "g", "grams", "kg", "kilograms")) {
            assertEquals(metric, RecipeUnits.system(u), u)
        }
        for (u in listOf(null, "", "clove", "cloves", "pinch", "can", "bunch", "large")) assertNull(RecipeUnits.system(u))
    }

    @Test
    fun usVolumeBecomesMillilitres() {
        near(Quantity(5.0, "ml"), RecipeUnits.convert(1.0, "tsp", metric))
        near(Quantity(15.0, "ml"), RecipeUnits.convert(1.0, "tbsp", metric))
        near(Quantity(30.0, "ml"), RecipeUnits.convert(1.0, "fl oz", metric))
        near(Quantity(235.0, "ml"), RecipeUnits.convert(1.0, "cup", metric))
    }

    @Test
    fun capitalTIsATablespoonAndSmallTATeaspoon() {
        near(Quantity(30.0, "ml"), RecipeUnits.convert(2.0, "T", metric))
        near(Quantity(10.0, "ml"), RecipeUnits.convert(2.0, "t", metric))
    }

    @Test
    fun litresFromAThousandMillilitres() {
        near(Quantity(945.0, "ml"), RecipeUnits.convert(1.0, "quart", metric))
        near(Quantity(3.79, "l"), RecipeUnits.convert(1.0, "gallon", metric))
        near(Quantity(1.42, "l"), RecipeUnits.convert(3.0, "pints", metric))
    }

    @Test
    fun weightConvertsAsWeight() {
        near(Quantity(115.0, "g"), RecipeUnits.convert(4.0, "oz", metric))
        near(Quantity(120.0, "ml"), RecipeUnits.convert(4.0, "fl oz", metric))
        near(Quantity(455.0, "g"), RecipeUnits.convert(1.0, "lb", metric))
        near(Quantity(1.36, "kg"), RecipeUnits.convert(3.0, "lbs", metric))
    }

    @Test
    fun aUnitAlreadyInTheTargetOrUnknownIsLeftAsWritten() {
        near(Quantity(200.0, "g"), RecipeUnits.convert(200.0, "g", metric))
        near(Quantity(3.0, "cloves"), RecipeUnits.convert(3.0, "cloves", metric))
        near(Quantity(2.0, null), RecipeUnits.convert(2.0, null, metric))
        near(Quantity(2.0, "cups"), RecipeUnits.convert(2.0, "cups", us))
        near(Quantity(1.0, "pinch"), RecipeUnits.convert(1.0, "pinch", us))
    }

    @Test
    fun metricBecomesTheUnitAUsCookReachesFor() {
        near(Quantity(1.0, "tsp"), RecipeUnits.convert(5.0, "ml", us))
        near(Quantity(2.0, "tbsp"), RecipeUnits.convert(30.0, "ml", us))
        near(Quantity(1.0, "cup"), RecipeUnits.convert(250.0, "ml", us))
        near(Quantity(4.25, "cups"), RecipeUnits.convert(1.0, "l", us))
        near(Quantity(1.0 / 3, "cup"), RecipeUnits.convert(80.0, "ml", us))
        near(Quantity(0.5, "tsp"), RecipeUnits.convert(2.5, "ml", us))
        near(Quantity(3.5, "oz"), RecipeUnits.convert(100.0, "g", us))
        near(Quantity(2.25, "lb"), RecipeUnits.convert(1.0, "kg", us))
    }

    @Test
    fun aWrittenOutUnitAgreesWithItsAmount() {
        assertEquals("½ cup", RecipeUnits.format(2.0, "cups", 0.25))
        assertEquals("3 pounds", RecipeUnits.format(1.0, "pound", 3.0))
        assertEquals("2 lbs", RecipeUnits.format(1.0, "lb", 2.0))
        assertEquals("1 lb", RecipeUnits.format(2.0, "lbs", 0.5))
        assertEquals("2 tbsp", RecipeUnits.format(1.0, "tbsp", 2.0))
        assertEquals("2 clove", RecipeUnits.format(1.0, "clove", 2.0))
    }

    @Test
    fun formatScalesThenConvertsThenWrites() {
        assertEquals("2 cups", RecipeUnits.format(1.0, "cup", 2.0, us))
        assertEquals("½ cup", RecipeUnits.format(0.5, "cup", 1.0, us))
        assertEquals("475 ml", RecipeUnits.format(1.0, "cup", 2.0, metric))
        assertEquals("3.79 l", RecipeUnits.format(1.0, "gallon", 1.0, metric))
        assertEquals("0.5 l", RecipeUnits.format(0.5, "l", 1.0, metric))
        assertEquals("", RecipeUnits.format(null, "cup", 1.0, us))
        assertEquals("3", RecipeUnits.format(2.0, null, 1.5, metric))
        assertEquals("⅛ tsp", RecipeUnits.format(0.125, "tsp", 1.0, us))
    }

    @Test
    fun theDisplayedSystemIsTheStoredChoiceElseTheRecipes() {
        assertEquals(metric, RecipeUnits.recipeSystem(listOf("g", "ml", "cup")))
        assertEquals(us, RecipeUnits.recipeSystem(listOf("cup", "tbsp", "g")))
        assertEquals(us, RecipeUnits.recipeSystem(listOf("clove", null)))
        assertEquals(metric, RecipeUnits.displayed("", listOf("g", "g")))
        assertEquals(us, RecipeUnits.displayed("us", listOf("g", "g")))
        assertEquals(us, RecipeUnits.displayed("nonsense", listOf("cup")))
    }

    // ---- amounts ----

    @Test
    fun eighthsGetTheirGlyphs() {
        assertEquals("⅛", RecipeAmount.format(0.125))
        assertEquals("1⅜", RecipeAmount.format(1.375))
        assertEquals("⅝", RecipeAmount.format(0.625))
        assertEquals("2⅞", RecipeAmount.format(2.875))
        assertEquals("0.42", RecipeAmount.format(0.42))
    }

    // ---- step chips ----

    private val rows = listOf(
        RecipeIngredientDTO("i1", "walnut halves", 1.0, "cup"),
        RecipeIngredientDTO("i2", "shrimp", 1.0, "lb"),
        RecipeIngredientDTO("i3", "eggs", 2.0),
    )

    private fun chip(text: String, ratio: Double, system: MeasureSystem) = StepChipText.label(text, rows, ratio, system)

    @Test
    fun aBareNameBorrowsTheRowsScaledAmount() {
        assertEquals("2 cups walnut halves", chip("walnut halves", 2.0, us))
        assertEquals("455 g Shrimp", chip("Shrimp", 1.0, metric))
    }

    @Test
    fun aLeadingQuantityIsScaledAndConverted() {
        assertEquals("1 cup walnut halves", chip("1/2 cup walnut halves", 2.0, us))
        assertEquals("3 tbsp honey", chip("1 1/2 tbsp honey", 2.0, us))
        assertEquals("120 ml cornstarch", chip("½ cup cornstarch", 1.0, metric))
        assertEquals("60 ml soy sauce", chip("2 fl oz soy sauce", 1.0, metric))
        assertEquals("3 eggs", chip("2 eggs", 1.5, us))
        assertEquals("3 cups flour", chip("1½ cups flour", 2.0, us))
    }

    @Test
    fun wordsWithoutAQuantityStayAsWritten() {
        assertEquals("a pinch of salt", chip("a pinch of salt", 2.0, metric))
        assertEquals("Half the garlic", chip("Half the garlic", 2.0, us))
    }
}
