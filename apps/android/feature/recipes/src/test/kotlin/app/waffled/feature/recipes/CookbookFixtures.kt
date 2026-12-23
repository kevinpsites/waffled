package app.waffled.feature.recipes

import app.waffled.core.food.CookbookCard
import app.waffled.core.food.CookbookMealCard
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.CookbookRowOption
import app.waffled.core.network.WaffledJson

/** The card payloads of `apps/ios/Tests/CookbookTests.swift`. */
internal const val RECIPE_CARD_JSON = """
{"type":"recipe","id":"r1","title":"Miso glazed salmon","emoji":"🐟","imageUrl":null,
 "course":"main","cuisine":"japanese","tags":["Seafood","Main"],"totalMinutes":30,
 "cookedCount":1,"lastCookedAt":"2026-11-20T00:00:00.000Z","toTry":true,"isFavorite":false,
 "ratings":{"taste":4,"filling":null,"cost":null},"badge":"keep","plannedOn":null}
"""

internal const val MEAL_CARD_JSON = """
{"type":"meal","id":"m1","title":"Honey Walnut Shrimp night",
 "dishes":[{"recipeId":"r2","title":"Honey walnut shrimp","emoji":"🍤","imageUrl":null,"role":"main"},
           {"recipeId":"r3","title":"White rice","emoji":"🍚","imageUrl":"/media/rice.jpg","role":"side"}],
 "pools":[{"role":"side","label":"Green veg"}],"tags":["Seafood"],"cuisines":["chinese"],
 "totalMinutes":45,"cookedCount":3,"lastCookedOn":"2026-11-02"}
"""

internal inline fun <reified T> decode(json: String): T = WaffledJson.decodeFromString<T>(json)

internal val recipeCard get() = decode<CookbookCard>(RECIPE_CARD_JSON) as CookbookRecipeCard
internal val mealCard get() = decode<CookbookCard>(MEAL_CARD_JSON) as CookbookMealCard

internal fun rowOption(key: String, title: String, kind: String = "shelf", hidden: Boolean = false) =
    CookbookRowOption(key, title, kind, hidden)
