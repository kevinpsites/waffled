package app.waffled.feature.recipes

import app.waffled.core.food.RecipePairingDTO
import app.waffled.core.food.RecipePairingsDTO
import app.waffled.core.network.WaffledJson

/** Honey walnut shrimp + white rice fixed, then "pick 1 from tag Green veg". */
fun shrimpTemplate(templateId: String? = null, withPool: Boolean = true): MealDTO {
    val pool = if (withPool) {
        """,{"kind":"pool","id":"s3","role":"side","sortOrder":2,"pickCount":1,"pool":{"kind":"tag","tag":"Green veg"},
          "avoidLastPick":true,
          "poolRecipes":[{"id":"v1","title":"Bok choy","emoji":"🥬"},{"id":"v2","title":"Garlic broccoli","emoji":null},
                         {"id":"v3","title":"Green beans","emoji":null},{"id":"v4","title":"Snap peas","emoji":null},
                         {"id":"v5","title":"Roasted asparagus","emoji":null},{"id":"v6","title":"Sauteed spinach","emoji":null}],
          "picks":[]}"""
    } else {
        ""
    }
    val tid = templateId?.let { "\"$it\"" } ?: "null"
    return WaffledJson.decodeFromString(
        """{"id":"m1","name":"Honey Walnut Shrimp night","servings":4,"isSaved":true,"createdBy":null,
         "createdAt":"2026-11-01T00:00:00Z","recipeCount":2,"emojis":["🍤","🍚"],"totalMinutes":45,
         "onHand":null,"toBuy":3,"toBuyNames":["shrimp","walnuts","rice"],
         "recipes":[
           {"recipeId":"r1","title":"Honey walnut shrimp","emoji":"🍤","role":"main","sortOrder":0},
           {"recipeId":"r2","title":"White rice","emoji":"🍚","role":"side","sortOrder":1}],
         "slots":[
           {"kind":"fixed","id":"r1","role":"main","sortOrder":0,"recipeId":"r1","title":"Honey walnut shrimp","emoji":"🍤"},
           {"kind":"fixed","id":"r2","role":"side","sortOrder":1,"recipeId":"r2","title":"White rice","emoji":"🍚"}$pool],
         "templateId":$tid,"tags":["Seafood","Fried","Rice dishes"],"cookedCount":8,"lastCookedOn":"2026-11-18"}""",
    )
}

fun pairingsOf(json: String): List<RecipePairingDTO> =
    WaffledJson.decodeFromString<RecipePairingsDTO>("""{"pairings":$json,"suggestions":[]}""").pairings
