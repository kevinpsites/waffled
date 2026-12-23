import Foundation
import Testing
@testable import Waffled

// The recipe detail redesign (docs/product/cookbook-redesign-plan.md, PR C). Payloads mirror
// apps/api/src/modules/cookbook/{cook-log,pairings,collections,cards}.ts and the
// GET /api/recipes/:id merge in meals.routes.ts. The converter mirrors apps/web/src/lib/units.ts.

private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
    try WaffledAPI.decoder.decode(T.self, from: Data(json.utf8))
}

private let recipeCardJSON = """
{"type":"recipe","id":"r2","title":"White rice","emoji":"🍚","imageUrl":null,"course":"side",
 "cuisine":null,"tags":["Base"],"totalMinutes":20,"cookedCount":40,"lastCookedAt":null,
 "toTry":false,"isFavorite":false,"ratings":null,"badge":null,"plannedOn":null}
"""

private let mealCardJSON = """
{"type":"meal","id":"m1","title":"Honey Walnut Shrimp night",
 "dishes":[{"recipeId":"r1","title":"Honey walnut shrimp","emoji":"🍤","imageUrl":null,"role":"main"}],
 "pools":[{"role":"side","label":"Green veg"}],"tags":[],"cuisines":[],"totalMinutes":45,
 "cookedCount":3,"lastCookedOn":null}
"""

private let baseRecipeFields = """
"id":"r1","title":"Honey walnut shrimp","emoji":"🍤","category":null,"prepTimeMinutes":15,
"cookTimeMinutes":20,"servings":4,"imageUrl":null,"sourceName":null,"isFavorite":false,
"cookedCount":12,"lastCookedAt":"2026-11-18T19:00:00.000Z","mealType":null,"protein":null,
"base":null,"cuisine":"Chinese-American","effort":null,"cookMethod":null,"flavorProfile":null,
"dietary":[],"vegetables":[],"collection":null,"tags":["Seafood"],"addedTags":[],"notes":null,
"userNotes":"Dry the shrimp well.","overrides":{}
"""

private func ingredient(_ id: String, _ name: String, _ amount: Double?, _ unit: String?) -> WaffledAPI.RecipeIngredientDTO {
    WaffledAPI.RecipeIngredientDTO(id: id, name: name, amount: amount, unit: unit, prepNote: nil, display: nil,
                                   section: nil, aisle: nil, isStaple: false, sortOrder: nil, sub: nil)
}

private func recipeCard(_ id: String, title: String = "Dish", course: String = "side", tags: [String] = []) throws -> WaffledAPI.CookbookRecipeCard {
    try decode(WaffledAPI.CookbookRecipeCard.self, """
    {"type":"recipe","id":"\(id)","title":"\(title)","course":"\(course)","tags":[\(tags.map { "\"\($0)\"" }.joined(separator: ","))],
     "cookedCount":0,"toTry":false,"isFavorite":false}
    """)
}

// MARK: - decoding

@Suite struct RecipeDetailDecodingTests {
    @Test func theDetailCarriesTheCookbookExtras() throws {
        let d = try decode(WaffledAPI.RecipeDetailDTO.self, """
        {"recipe":{\(baseRecipeFields),"course":"main","toTry":true,
          "ratings":{"taste":5,"filling":3,"cost":null},"collectionIds":["c1","c2"],"meals":[\(mealCardJSON)]},
         "ingredients":[],"steps":[],"onHand":null,"toBuy":0,"toBuyNames":[]}
        """)
        #expect(d.recipe.course == "main")
        #expect(d.recipe.toTry == true)
        #expect(d.recipe.ratings?.taste == 5)
        #expect(d.recipe.ratings?.cost == nil)
        #expect(d.recipe.collectionIds == ["c1", "c2"])
        #expect(d.recipe.includedMeals.map(\.id) == ["m1"])
    }

    /// An older server sends none of them; the recipe must still open.
    @Test func anOlderServerWithoutTheExtrasStillDecodes() throws {
        let d = try decode(WaffledAPI.RecipeDetailDTO.self, """
        {"recipe":{\(baseRecipeFields)},"ingredients":[],"steps":[]}
        """)
        #expect(d.recipe.course == nil)
        #expect(d.recipe.toTry == nil)
        #expect(d.recipe.ratings == nil)
        #expect(d.recipe.collectionIds == nil)
        #expect(d.recipe.includedMeals.isEmpty)
    }

    /// One meal card this build can't read drops that card, not the whole recipe.
    @Test func aBadMealCardDropsOnlyThatMeal() throws {
        let d = try decode(WaffledAPI.RecipeDetailDTO.self, """
        {"recipe":{\(baseRecipeFields),"meals":[{"id":42},\(mealCardJSON)]},"ingredients":[],"steps":[]}
        """)
        #expect(d.recipe.includedMeals.map(\.id) == ["m1"])
    }

    @Test func markCookedAnswersWithTheRecipeAndTheCook() throws {
        let r = try decode(WaffledAPI.CookLogged.self, """
        {"recipe":{\(baseRecipeFields),"ratings":{"taste":4,"filling":null,"cost":2},"collectionIds":[],"meals":[]},
         "cook":{"id":"k1","recipeId":"r1","cookedOn":"2026-11-18","note":"Doubled the sauce, good call.",
                 "taste":4,"filling":null,"cost":2,"entryId":null,"createdBy":"p1","createdAt":"2026-11-18T19:00:00.000Z"}}
        """)
        #expect(r.recipe.ratings?.cost == 2)
        #expect(r.cook?.id == "k1")
        #expect(r.cook?.cookedOn == "2026-11-18")
        #expect(r.cook?.note == "Doubled the sauce, good call.")
        #expect(r.cook?.taste == 4)
        #expect(r.cook?.filling == nil)
    }

    @Test func theCookLogDecodesWithASparseRow() throws {
        let cooks = try decode(WaffledAPI.RecipeCooksResponse.self, """
        {"cooks":[{"id":"k1","cookedOn":"2026-11-18","note":null,"taste":null,"filling":null,"cost":null},
                  {"id":"k2","cookedOn":"2026-10-30","note":"Fried too long."}]}
        """).cooks
        #expect(cooks.map(\.id) == ["k1", "k2"])
        #expect(cooks[1].note == "Fried too long.")
    }

    @Test func pairingsDecodeRecipesTagsAndSuggestions() throws {
        let p = try decode(WaffledAPI.RecipePairingsDTO.self, """
        {"pairings":[{"id":"p1","recipe":\(recipeCardJSON),"tag":null},
                     {"id":"p2","recipe":null,"tag":"Green veg"},
                     {"id":"p3","recipe":null,"tag":null}],
         "suggestions":[\(recipeCardJSON),{"type":"recipe"}]}
        """)
        // A row with neither a recipe nor a tag has nothing to show.
        #expect(p.pairings.map(\.id) == ["p1", "p2"])
        #expect(p.pairings[0].recipe?.title == "White rice")
        #expect(p.pairings[1].tag == "Green veg")
        #expect(p.suggestions.map(\.id) == ["r2"])
    }

    @Test func collectionsListIgnoresTheCounts() throws {
        let list = try decode(WaffledAPI.CollectionsResponse.self, """
        {"collections":[{"id":"c1","name":"Seafood","emoji":"🦐","createdAt":"x","recipeCount":4,"mealCount":1},
                        {"id":"c2","name":"Rice dishes","emoji":null}]}
        """).collections
        #expect(list.map(\.name) == ["Seafood", "Rice dishes"])
    }
}

// MARK: - keeping the extras across a PATCH

@Suite struct RecipeExtrasMergeTests {
    /// PATCH /api/recipes/:id answers with the bare recipe, so favoriting must not wipe
    /// the ratings, the collection toggles or the meals row.
    @Test func aPatchResponseKeepsTheLoadedExtras() throws {
        let loaded = try decode(WaffledAPI.RecipeSummary.self, """
        {\(baseRecipeFields),"ratings":{"taste":5},"collectionIds":["c1"],"meals":[\(mealCardJSON)]}
        """)
        let patched = try decode(WaffledAPI.RecipeSummary.self, "{\(baseRecipeFields),\"isFavorite\":true}".replacingOccurrences(of: "\"isFavorite\":false,", with: ""))
        let merged = patched.keepingExtras(from: loaded)
        #expect(merged.isFavorite)
        #expect(merged.ratings?.taste == 5)
        #expect(merged.collectionIds == ["c1"])
        #expect(merged.includedMeals.map(\.id) == ["m1"])
    }

    /// A response that does carry them (Mark cooked) wins.
    @Test func aResponseWithExtrasReplacesThem() throws {
        let loaded = try decode(WaffledAPI.RecipeSummary.self, "{\(baseRecipeFields),\"ratings\":{\"taste\":5},\"collectionIds\":[\"c1\"]}")
        let fresh = try decode(WaffledAPI.RecipeSummary.self, "{\(baseRecipeFields),\"ratings\":{\"taste\":2},\"collectionIds\":[]}")
        let merged = fresh.keepingExtras(from: loaded)
        #expect(merged.ratings?.taste == 2)
        #expect(merged.collectionIds == [])
    }

    @Test func favoritingACopyKeepsTheExtras() throws {
        let loaded = try decode(WaffledAPI.RecipeSummary.self, "{\(baseRecipeFields),\"course\":\"side\",\"collectionIds\":[\"c1\"]}")
        let flipped = loaded.withFavorite(true)
        #expect(flipped.isFavorite)
        #expect(flipped.course == "side")
        #expect(flipped.collectionIds == ["c1"])
    }
}

// MARK: - US / Metric

@Suite struct RecipeUnitsTests {
    @Test func knowsUSAndMetricUnitsAndLeavesTheRestAlone() {
        for u in ["tsp", "teaspoons", "tbsp", "Tbsp.", "tablespoon", "cup", "cups", "c", "fl oz", "fl. oz.", "pint", "pt",
                  "quarts", "qt", "gallon", "gal", "oz", "ounces", "lb", "lbs", "pounds"] {
            #expect(RecipeUnits.system(of: u) == .us, "\(u)")
        }
        for u in ["ml", "mL", "milliliters", "millilitres", "l", "L", "liter", "litres", "g", "grams", "kg", "kilograms"] {
            #expect(RecipeUnits.system(of: u) == .metric, "\(u)")
        }
        for u: String? in [nil, "", "clove", "cloves", "pinch", "can", "bunch", "large"] {
            #expect(RecipeUnits.system(of: u) == nil)
        }
    }

    @Test func usVolumeBecomesMillilitres() {
        #expect(RecipeUnits.convert(1, unit: "tsp", to: .metric) == .init(amount: 5, unit: "ml"))
        #expect(RecipeUnits.convert(1, unit: "tbsp", to: .metric) == .init(amount: 15, unit: "ml"))
        #expect(RecipeUnits.convert(1, unit: "fl oz", to: .metric) == .init(amount: 30, unit: "ml"))
        #expect(RecipeUnits.convert(1, unit: "cup", to: .metric) == .init(amount: 235, unit: "ml"))
    }

    @Test func capitalTIsATablespoonAndSmallTATeaspoon() {
        #expect(RecipeUnits.convert(2, unit: "T", to: .metric) == .init(amount: 30, unit: "ml"))
        #expect(RecipeUnits.convert(2, unit: "t", to: .metric) == .init(amount: 10, unit: "ml"))
    }

    @Test func litresFromAThousandMillilitres() {
        #expect(RecipeUnits.convert(1, unit: "quart", to: .metric) == .init(amount: 945, unit: "ml"))
        #expect(RecipeUnits.convert(1, unit: "gallon", to: .metric) == .init(amount: 3.79, unit: "l"))
        #expect(RecipeUnits.convert(3, unit: "pints", to: .metric) == .init(amount: 1.42, unit: "l"))
    }

    @Test func ozIsWeightAndFlOzIsVolume() {
        #expect(RecipeUnits.convert(4, unit: "oz", to: .metric) == .init(amount: 115, unit: "g"))
        #expect(RecipeUnits.convert(4, unit: "fl oz", to: .metric) == .init(amount: 120, unit: "ml"))
    }

    @Test func poundsBecomeGramsThenKilograms() {
        #expect(RecipeUnits.convert(1, unit: "lb", to: .metric) == .init(amount: 455, unit: "g"))
        #expect(RecipeUnits.convert(3, unit: "lbs", to: .metric) == .init(amount: 1.36, unit: "kg"))
    }

    @Test func aUnitAlreadyInTheTargetOrUnknownIsLeftAsWritten() {
        #expect(RecipeUnits.convert(200, unit: "g", to: .metric) == .init(amount: 200, unit: "g"))
        #expect(RecipeUnits.convert(3, unit: "cloves", to: .metric) == .init(amount: 3, unit: "cloves"))
        #expect(RecipeUnits.convert(2, unit: nil, to: .metric) == .init(amount: 2, unit: nil))
        #expect(RecipeUnits.convert(2, unit: "cups", to: .us) == .init(amount: 2, unit: "cups"))
        #expect(RecipeUnits.convert(1, unit: "pinch", to: .us) == .init(amount: 1, unit: "pinch"))
    }

    @Test func metricVolumePicksTeaspoonsTablespoonsOrCups() {
        #expect(RecipeUnits.convert(5, unit: "ml", to: .us) == .init(amount: 1, unit: "tsp"))
        #expect(RecipeUnits.convert(30, unit: "ml", to: .us) == .init(amount: 2, unit: "tbsp"))
        #expect(RecipeUnits.convert(250, unit: "ml", to: .us) == .init(amount: 1, unit: "cup"))
        #expect(RecipeUnits.convert(1, unit: "l", to: .us) == .init(amount: 4.25, unit: "cups"))
    }

    @Test func usAmountsSnapToRecipeFractions() {
        #expect(RecipeUnits.convert(80, unit: "ml", to: .us) == .init(amount: 1.0 / 3, unit: "cup"))
        #expect(RecipeUnits.convert(2.5, unit: "ml", to: .us) == .init(amount: 0.5, unit: "tsp"))
    }

    @Test func gramsBecomeOuncesThenPounds() {
        #expect(RecipeUnits.convert(100, unit: "g", to: .us) == .init(amount: 3.5, unit: "oz"))
        #expect(RecipeUnits.convert(1, unit: "kg", to: .us) == .init(amount: 2.25, unit: "lb"))
    }

    /// Same rule as web: written-out units and lb/lbs follow the amount; abbreviations
    /// and unknown words stay as written.
    @Test func aWrittenOutUnitAgreesWithItsAmount() {
        #expect(RecipeUnits.format(2, unit: "cups", ratio: 0.25, system: nil) == "½ cup")
        #expect(RecipeUnits.format(1, unit: "pound", ratio: 3, system: nil) == "3 pounds")
        #expect(RecipeUnits.format(1, unit: "lb", ratio: 2, system: nil) == "2 lbs")
        #expect(RecipeUnits.format(2, unit: "lbs", ratio: 0.5, system: nil) == "1 lb")
        #expect(RecipeUnits.format(1, unit: "tbsp", ratio: 2, system: nil) == "2 tbsp")
        #expect(RecipeUnits.format(1, unit: "clove", ratio: 2, system: nil) == "2 clove")
    }

    @Test func formatScalesThenConvertsThenWrites() {
        #expect(RecipeUnits.format(1, unit: "cup", ratio: 2, system: .us) == "2 cups")
        #expect(RecipeUnits.format(0.5, unit: "cup", ratio: 1, system: .us) == "½ cup")
        #expect(RecipeUnits.format(1, unit: "cup", ratio: 2, system: .metric) == "475 ml")
        #expect(RecipeUnits.format(1, unit: "gallon", system: .metric) == "3.79 l")
        #expect(RecipeUnits.format(0.5, unit: "l", system: .metric) == "0.5 l")
        #expect(RecipeUnits.format(nil, unit: "cup", system: .us) == "")
        #expect(RecipeUnits.format(2, unit: nil, ratio: 1.5, system: .metric) == "3")
        #expect(RecipeUnits.format(0.125, unit: "tsp", system: .us) == "⅛ tsp")
    }

    @Test func theRecipeSystemIsWhatMostIngredientsUse() {
        #expect(RecipeUnits.recipeSystem(["g", "ml", "cup"]) == .metric)
        #expect(RecipeUnits.recipeSystem(["cup", "tbsp", "g"]) == .us)
        #expect(RecipeUnits.recipeSystem(["clove", nil]) == .us)
    }

    /// The switch remembers a choice per device; until then it shows the recipe as written.
    @Test func theDisplayedSystemIsTheStoredChoiceElseTheRecipes() {
        #expect(RecipeUnits.displayed(stored: "", units: ["g", "g"]) == .metric)
        #expect(RecipeUnits.displayed(stored: "us", units: ["g", "g"]) == .us)
        #expect(RecipeUnits.displayed(stored: "nonsense", units: ["cup"]) == .us)
    }
}

@Suite struct RecipeAmountTests {
    @Test func eighthsGetTheirGlyphs() {
        #expect(RecipeAmount.format(0.125) == "⅛")
        #expect(RecipeAmount.format(1.375) == "1⅜")
        #expect(RecipeAmount.format(0.625) == "⅝")
        #expect(RecipeAmount.format(2.875) == "2⅞")
    }

    @Test func theExistingGlyphsAndDecimalsStay() {
        #expect(RecipeAmount.format(0.5) == "½")
        #expect(RecipeAmount.format(1.0 / 3) == "⅓")
        #expect(RecipeAmount.format(2) == "2")
        #expect(RecipeAmount.format(0.42) == "0.42")
    }
}

// MARK: - step chips

@Suite struct StepChipTextTests {
    private let ings = [
        ingredient("i1", "walnut halves", 1, "cup"),
        ingredient("i2", "shrimp", 1, "lb"),
        ingredient("i3", "eggs", 2, nil),
    ]

    /// The editor writes a picked ingredient with no per-step amount as its bare name.
    @Test func aBareNameBorrowsTheRowsScaledAmount() {
        #expect(StepChipText.label("walnut halves", ingredients: ings, ratio: 2, system: .us) == "2 cups walnut halves")
        #expect(StepChipText.label("Shrimp", ingredients: ings, ratio: 1, system: .metric) == "455 g Shrimp")
    }

    @Test func aLeadingQuantityIsScaledAndConverted() {
        #expect(StepChipText.label("1/2 cup walnut halves", ingredients: ings, ratio: 2, system: .us) == "1 cup walnut halves")
        #expect(StepChipText.label("1 1/2 tbsp honey", ingredients: ings, ratio: 2, system: .us) == "3 tbsp honey")
        #expect(StepChipText.label("½ cup cornstarch", ingredients: ings, ratio: 1, system: .metric) == "120 ml cornstarch")
        #expect(StepChipText.label("2 fl oz soy sauce", ingredients: ings, ratio: 1, system: .metric) == "60 ml soy sauce")
        #expect(StepChipText.label("2 eggs", ingredients: ings, ratio: 1.5, system: .us) == "3 eggs")
    }

    @Test func wordsWithoutAQuantityStayAsWritten() {
        #expect(StepChipText.label("a pinch of salt", ingredients: ings, ratio: 2, system: .metric) == "a pinch of salt")
        #expect(StepChipText.label("Half the garlic", ingredients: ings, ratio: 2, system: .us) == "Half the garlic")
    }
}

// MARK: - rate and note

@Suite struct CookDraftTests {
    private var cal: Calendar {
        var c = Calendar(identifier: .gregorian)
        c.timeZone = TimeZone(identifier: "America/Los_Angeles")!
        return c
    }

    private func day(_ y: Int, _ m: Int, _ d: Int, hour: Int = 21) -> Date {
        cal.date(from: DateComponents(year: y, month: m, day: d, hour: hour))!
    }

    /// Today is left to the server, which knows the household's date; an evening cook
    /// formatted in UTC would land tomorrow.
    @Test func anUntouchedCreateSendsOnlyWhatWasFilledIn() {
        var d = CookDraft(date: day(2026, 12, 2))
        #expect(d.createBody(today: day(2026, 12, 2, hour: 22), calendar: cal).isEmpty)
        d.note = "  Doubled the sauce.  "
        d.taste = 5
        #expect(d.createBody(today: day(2026, 12, 2), calendar: cal) == ["note": .string("Doubled the sauce."), "taste": .int(5)])
    }

    @Test func anEarlierDayIsSentInTheDevicesCalendar() {
        var d = CookDraft(date: day(2026, 11, 30))
        d.cost = 2
        d.note = "   "
        #expect(d.createBody(today: day(2026, 12, 2), calendar: cal) == ["date": .string("2026-11-30"), "cost": .int(2)])
    }

    /// The pantry update only follows a cook made today, matching web: a back-dated cook
    /// is history, and its ingredients are long gone from the shelf.
    @Test func onlyATodayCookOffersThePantryUpdate() {
        #expect(CookDraft(date: day(2026, 12, 2, hour: 7)).offersPantryUpdate(today: day(2026, 12, 2), calendar: cal))
        #expect(!CookDraft(date: day(2026, 11, 2)).offersPantryUpdate(today: day(2026, 12, 2), calendar: cal))
    }

    /// Editing sends every field: null is how a cleared rating or note is cleared.
    @Test func anEditSendsEveryFieldWithNullsForCleared() {
        var d = CookDraft(date: day(2026, 11, 18))
        d.taste = 4
        #expect(d.editBody(calendar: cal) == [
            "date": .string("2026-11-18"), "note": .null, "taste": .int(4), "filling": .null, "cost": .null,
        ])
    }

    @Test func aDraftOpensFromALoggedCook() throws {
        let cook = try decode(WaffledAPI.RecipeCookDTO.self, """
        {"id":"k1","cookedOn":"2026-11-18","note":"Good.","taste":4,"filling":null,"cost":2}
        """)
        let d = CookDraft(cook: cook, calendar: cal)
        let parts = cal.dateComponents([.year, .month, .day], from: d.date)
        #expect(parts.year == 2026 && parts.month == 11 && parts.day == 18)
        #expect(d.note == "Good.")
        #expect(d.taste == 4 && d.filling == nil && d.cost == 2)
        #expect(d.editBody(calendar: cal)["date"] == .string("2026-11-18"))
    }

    @Test func tappingTheChosenRatingClearsIt() {
        #expect(CookDraft.tapped(3, current: nil) == 3)
        #expect(CookDraft.tapped(3, current: 4) == 3)
        #expect(CookDraft.tapped(3, current: 3) == nil)
    }
}

@Suite struct CookLogFormatTests {
    private let now = ISO8601DateFormatter().date(from: "2026-12-02T12:00:00Z")!

    @Test func datesReadShortThisYearAndCarryTheYearOtherwise() {
        #expect(CookLogFormat.dateLabel("2026-11-18", now: now) == "Nov 18")
        #expect(CookLogFormat.dateLabel("2025-10-30", now: now) == "Oct 30, 2025")
        #expect(CookLogFormat.dateLabel("garbage", now: now) == "garbage")
    }

    @Test func lastCookedCarriesTheYearWhenItIsntThisOne() {
        #expect(CookLogFormat.lastCooked("2026-11-18T12:00:00.000Z", now: now) == "Nov 18")
        #expect(CookLogFormat.lastCooked("2025-10-30T12:00:00.000Z", now: now) == "Oct 30, 2025")
        #expect(CookLogFormat.lastCooked("2024-10-30T12:00:00Z", now: now) == "Oct 30, 2024")
        #expect(CookLogFormat.lastCooked(nil, now: now) == nil)
    }

    @Test func ratingsReadAsOneLine() {
        #expect(CookLogFormat.ratings(taste: 5, filling: nil, cost: 2) == "Taste 5 · Cost 2")
        #expect(CookLogFormat.ratings(taste: nil, filling: nil, cost: nil) == nil)
    }

    @Test func theTitleMetaLine() {
        let ratings = WaffledAPI.CookbookRatings(taste: 5, filling: 3, cost: nil)
        #expect(RecipeTitleMeta.parts(servings: 4, minutes: 35, cookedCount: 12, lastCooked: "Nov 18", ratings: ratings)
                == ["Serves 4", "35 min", "Cooked 12× · last Nov 18", "Taste 5", "Filling 3"])
        #expect(RecipeTitleMeta.parts(servings: 2, minutes: nil, cookedCount: 0, lastCooked: nil, ratings: nil)
                == ["Serves 2", "Not cooked yet"])
    }
}

// MARK: - pairings

@Suite struct PairingDraftTests {
    private func draft() throws -> PairingDraft {
        let p = try decode(WaffledAPI.RecipePairingsDTO.self, """
        {"pairings":[{"id":"p1","recipe":\(recipeCardJSON),"tag":null},{"id":"p2","recipe":null,"tag":"Green veg"}],
         "suggestions":[]}
        """)
        return PairingDraft(recipeId: "r1", pairings: p.pairings)
    }

    @Test func theBodyListsRecipesAndTagsInOrder() throws {
        let d = try draft()
        #expect(d.body == ["items": .array([.object(["recipeId": .string("r2")]), .object(["tag": .string("Green veg")])])])
        #expect(!d.isDirty)
    }

    @Test func addAndRemoveMakeItDirty() throws {
        var d = try draft()
        d.addRecipe(try recipeCard("r5", title: "Potstickers"))
        d.addTag("  Noodles ")
        #expect(d.items.map(\.id) == ["recipe:r2", "tag:green veg", "recipe:r5", "tag:noodles"])
        d.remove("recipe:r2")
        #expect(d.items.map(\.id) == ["tag:green veg", "recipe:r5", "tag:noodles"])
        #expect(d.isDirty)
    }

    /// The server rejects the whole PUT on a self-pair, and duplicates are noise.
    @Test func neverItselfNeverTwice() throws {
        var d = try draft()
        d.addRecipe(try recipeCard("r1"))
        d.addRecipe(try recipeCard("r2"))
        d.addTag("green VEG")
        d.addTag("   ")
        #expect(d.items.count == 2)
    }

    @Test func searchAndSuggestionsSkipThisRecipeAndWhatsAdded() throws {
        let d = try draft()
        let cards = [try recipeCard("r1"), try recipeCard("r2"), try recipeCard("r7")]
        #expect(d.available(cards).map(\.id) == ["r7"])
    }

    @Test func theTagOfferIsTheTrimmedTextUnlessAlreadyPaired() throws {
        let d = try draft()
        #expect(d.tagOffer(for: "  Rice ") == "Rice")
        #expect(d.tagOffer(for: "green veg") == nil)
        #expect(d.tagOffer(for: "  ") == nil)
        #expect(d.tagOffer(for: String(repeating: "x", count: 80))?.count == 60)
    }

    @Test func aSuggestionAPairedTagAlreadyCoversSaysSo() throws {
        let d = try draft()
        #expect(d.coveredBy(try recipeCard("r8", tags: ["green veg", "Quick"])) == "Green veg")
        #expect(d.coveredBy(try recipeCard("r9", tags: ["Soup"])) == nil)
    }
}

// MARK: - layout, copy, collections

@Suite struct RecipeDetailLayoutTests {
    @Test func wideIsTwoColumnsWithPairingsAndMealsBelow() {
        let plan = RecipeDetailLayout.plan(width: 1180)
        #expect(plan.columns == [[.ingredients], [.method, .notes]])
        #expect(plan.below == [.pairings, .meals])
    }

    /// iPad portrait and iPhone stack in the handoff's order.
    @Test func narrowIsOneColumnInOrder() {
        for w: CGFloat in [390, 820, 899] {
            let plan = RecipeDetailLayout.plan(width: w)
            #expect(plan.columns == [[.ingredients, .method, .notes, .pairings, .meals]])
            #expect(plan.below.isEmpty)
        }
    }

    @Test func editWaitsForTheWholeRecipe() {
        #expect(!RecipeDetailLayout.canEdit(loading: true, error: false))
        #expect(!RecipeDetailLayout.canEdit(loading: false, error: true))
        #expect(RecipeDetailLayout.canEdit(loading: false, error: false))
    }

    @Test func iPadShowsFiveActionsAndIPhoneTwo() {
        #expect(RecipeDetailLayout.topActions(compact: false) == [.favorite, .grocery, .edit, .schedule, .share])
        #expect(RecipeDetailLayout.topActions(compact: true) == [.favorite, .more])
    }
}

@Suite struct RecipeDetailCopyTests {
    @Test func aSideIsAddedToAMealAndAnythingElseBuildsOne() {
        #expect(RecipeDetailCopy.mealTileLabel(course: "side") == "Add to a meal")
        #expect(RecipeDetailCopy.mealTileLabel(course: "main") == "Build a meal around this")
        #expect(RecipeDetailCopy.mealTileLabel(course: nil) == "Build a meal around this")
    }

    @Test func theBuilderSeedsTheRecipeInItsCoursesSlot() {
        #expect(PlateRoles.forCourse("side").key == "side")
        #expect(PlateRoles.forCourse("dessert").key == "dessert")
        #expect(PlateRoles.forCourse("main").key == "main")
        #expect(PlateRoles.forCourse(nil).key == "main")
    }

    @Test func timerPillsReadInMinutes() {
        #expect(RecipeDetailCopy.timerLabel(300) == "Timer 5 min")
        #expect(RecipeDetailCopy.timerLabel(5400) == "Timer 1 hr 30")
        #expect(RecipeDetailCopy.timerLabel(90) == "Timer 1:30")
    }

    @Test func theToTryBandAsksOnceCooked() {
        #expect(RecipeDetailCopy.toTry(toTry: nil, cookedCount: 0) == nil)
        #expect(RecipeDetailCopy.toTry(toTry: false, cookedCount: 3) == nil)
        #expect(RecipeDetailCopy.toTry(toTry: true, cookedCount: 0)?.title == "On your To try shelf")
        #expect(RecipeDetailCopy.toTry(toTry: true, cookedCount: 1)?.title == "Keep it?")
        #expect(RecipeDetailCopy.toTry(toTry: true, cookedCount: 1)?.body.contains("once") == true)
        #expect(RecipeDetailCopy.toTry(toTry: true, cookedCount: 3)?.body.contains("3 times") == true)
    }
}

@MainActor
@Suite struct CollectionPicksTests {
    private struct Offline: Error {}

    @Test func aFailedToggleIsPutBackAlone() async {
        var reported: [String] = []
        let picks = CollectionPicks(selected: ["c1"]) { reported = $0 }
        await picks.toggle("c2") { adding in
            #expect(adding)
            // While c2 is still saving, c3 goes on and c1 comes off.
            await picks.toggle("c3") { _ in }
            await picks.toggle("c1") { _ in }
            throw Offline()
        }
        #expect(picks.selected == ["c3"])
        #expect(reported == ["c3"])
        #expect(picks.failed)
    }

    @Test func theHostHearsAboutAFailedSave() async {
        var failures = 0
        let picks = CollectionPicks(selected: [], onChange: { _ in }, onFailure: { failures += 1 })
        await picks.toggle("c1") { _ in }
        #expect(failures == 0)
        await picks.toggle("c2") { _ in throw Offline() }
        #expect(failures == 1)
    }

    @Test func aFailedRemovalIsPutBack() async {
        let picks = CollectionPicks(selected: ["c1", "c2"]) { _ in }
        await picks.toggle("c1") { _ in throw Offline() }
        #expect(Set(picks.selected) == ["c1", "c2"])
    }

    /// Ticked, then unticked before the first save failed: it is already back where it was.
    @Test func aToggleUndoneMeanwhileIsNotFlippedAgain() async {
        let picks = CollectionPicks(selected: []) { _ in }
        await picks.toggle("c1") { _ in
            await picks.toggle("c1") { _ in }
            throw Offline()
        }
        #expect(picks.selected.isEmpty)
    }

    @Test func withoutASaveItOnlyReportsTheChoice() async {
        var reported: [String] = []
        let picks = CollectionPicks(selected: []) { reported = $0 }
        await picks.toggle("c1", send: nil)
        #expect(reported == ["c1"])
        #expect(!picks.failed)
    }
}

@Suite struct CollectionMembershipTests {
    @Test func togglingAddsOrRemovesAndSaysWhich() {
        let added = CollectionMembership.toggled(["c1"], "c2")
        #expect(added.ids == ["c1", "c2"] && added.adding)
        let removed = CollectionMembership.toggled(["c1", "c2"], "c1")
        #expect(removed.ids == ["c2"] && !removed.adding)
    }

    @Test func itemsBodyNamesThisRecipe() {
        #expect(CollectionMembership.body(recipeId: "r1") == ["recipeIds": .array([.string("r1")])])
    }
}
