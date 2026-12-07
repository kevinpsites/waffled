import Foundation
import Testing
@testable import Waffled

// PR E's To try screen, the "Save to To try" rule on create, grocery provenance, and the
// Plan's Swap once (docs/product/cookbook-redesign-plan.md).

private func card(_ id: String, badge: String? = nil, cooked: Int = 0, plannedOn: String? = nil,
                  lastCookedAt: String? = nil, taste: Int? = nil) throws -> WaffledAPI.CookbookRecipeCard {
    func q(_ s: String?) -> String { s.map { "\"\($0)\"" } ?? "null" }
    let ratings = taste.map { "{\"taste\":\($0),\"filling\":null,\"cost\":null}" } ?? "null"
    return try WaffledAPI.decoder.decode(WaffledAPI.CookbookRecipeCard.self, from: Data("""
    {"id":"\(id)","title":"\(id)","emoji":null,"imageUrl":null,"course":"main","cuisine":null,"tags":[],
     "totalMinutes":null,"cookedCount":\(cooked),"lastCookedAt":\(q(lastCookedAt)),"toTry":true,"isFavorite":false,
     "ratings":\(ratings),"badge":\(q(badge)),"plannedOn":\(q(plannedOn))}
    """.utf8))
}

@Suite struct ToTrySectionTests {
    @Test func cookedRecipesWaitForADecision() throws {
        let cards = [try card("a"), try card("b", badge: "keep", cooked: 1), try card("c", badge: "planned", plannedOn: "2026-12-11"),
                     try card("d", cooked: 2)]
        let s = ToTryLogic.sections(cards)
        #expect(s.decide.map(\.id) == ["b", "d"])
        #expect(s.notCooked.map(\.id) == ["a", "c"])
    }

    @Test func aCookedLineNamesTheDateAndTaste() throws {
        let c = try card("b", badge: "keep", cooked: 1, lastCookedAt: "2026-11-29T18:00:00Z", taste: 4)
        let line = ToTryLogic.cookedLine(c)
        #expect(line.hasPrefix("Cooked "))
        #expect(line.hasSuffix(" · Taste 4"))
        #expect(ToTryLogic.cookedLine(try card("x", cooked: 1)) == "Cooked")
    }

    @Test func aPlannedRecipeSaysWhen() throws {
        #expect(ToTryLogic.plannedLabel(try card("c", badge: "planned", plannedOn: "2026-12-11")) == "Planned Fri")
        #expect(ToTryLogic.plannedLabel(try card("a")) == nil)
    }
}

@Suite struct SaveToTryRuleTests {
    @Test func aNewRecipeCarriesTheToggle() {
        #expect(ToTryLogic.saveFields(creating: true, saveToTry: true, keepOnSave: false, loaded: nil) == ["toTry": .bool(true)])
        #expect(ToTryLogic.saveFields(creating: true, saveToTry: false, keepOnSave: false, loaded: nil) == ["toTry": .bool(false)])
    }

    /// An edit sends To try only when the switch moved, so the recipe page's Keep isn't undone.
    @Test func anEditSendsToTryOnlyWhenChanged() {
        #expect(ToTryLogic.saveFields(creating: false, saveToTry: true, keepOnSave: false, loaded: true) == [:])
        #expect(ToTryLogic.saveFields(creating: false, saveToTry: true, keepOnSave: false, loaded: false) == ["toTry": .bool(true)])
        #expect(ToTryLogic.saveFields(creating: false, saveToTry: false, keepOnSave: false, loaded: true) == ["toTry": .bool(false)])
    }

    /// "Edit, then keep" starts the switch off and always sends it.
    @Test func editThenKeepKeeps() {
        #expect(ToTryLogic.initialSaveToTry(creating: false, keepOnSave: true, loaded: true) == false)
        #expect(ToTryLogic.initialSaveToTry(creating: false, keepOnSave: false, loaded: true) == true)
        #expect(ToTryLogic.initialSaveToTry(creating: true, keepOnSave: false, loaded: nil) == true)
        #expect(ToTryLogic.saveFields(creating: false, saveToTry: false, keepOnSave: true, loaded: true) == ["toTry": .bool(false)])
    }
}

@Suite struct GroceryProvenanceTests {
    private func src(_ id: String, _ title: String, meal: String? = nil, pick: Bool = false) -> WaffledAPI.GrocerySourceDTO {
        WaffledAPI.GrocerySourceDTO(recipeId: id, title: title, mealTitle: meal, pick: pick)
    }

    @Test func aHandAddedItemSaysNothing() {
        #expect(GroceryProvenance.line([], pickRoles: [:]) == nil)
        #expect(GroceryProvenance.line(nil, pickRoles: [:]) == nil)
    }

    @Test func oneSourceNamesTheRecipe() {
        #expect(GroceryProvenance.line([src("r1", "Honey walnut shrimp", meal: "Shrimp night")], pickRoles: [:])
                == GroceryProvenance.Line(text: "Honey walnut shrimp", detail: nil))
    }

    @Test func aShuffledPickNamesTheMealAndRole() {
        #expect(GroceryProvenance.line([src("v1", "Bok choy", meal: "Shrimp night", pick: true)], pickRoles: ["v1": "side"])?.text
                == "Shrimp night · shuffled side")
        #expect(GroceryProvenance.line([src("v1", "Bok choy", meal: "Shrimp night", pick: true)], pickRoles: [:])?.text
                == "Shrimp night · shuffled pick")
    }

    @Test func severalSourcesAreCombined() {
        let line = GroceryProvenance.line([src("a", "Shrimp"), src("b", "Tikka masala")], pickRoles: [:])
        #expect(line == GroceryProvenance.Line(text: "Combined from 2 recipes", detail: "Shrimp · Tikka masala"))
    }

    @Test func theHeaderCountsMealsAndChecks() {
        #expect(GroceryProvenance.header(meals: 4, checked: 3, total: 17) == "from 4 planned meals · 3 of 17 checked")
        #expect(GroceryProvenance.header(meals: 1, checked: 0, total: 2) == "from 1 planned meal · 0 of 2 checked")
        #expect(GroceryProvenance.header(meals: 0, checked: 1, total: 2) == "1 of 2 checked")
        #expect(GroceryProvenance.header(meals: 0, checked: 0, total: 0) == nil)
    }

    @Test func picksAreMarkedInTheMealsDishLine() throws {
        let meal = try WaffledAPI.decoder.decode(WaffledAPI.GroceryBoardDTO.Meal.self, from: Data("""
        {"recipeId":null,"mealId":"m1","title":"Shrimp night","emoji":null,"color":"#f00","date":"2026-12-07","mealType":"dinner",
         "recipes":[{"recipeId":"r1","title":"Shrimp","emoji":null,"role":"main","source":"fixed"},
                    {"recipeId":"v1","title":"Bok choy","emoji":null,"role":"side","source":"pick"}]}
        """.utf8))
        #expect(GroceryProvenance.dishLine(meal) == "Shrimp · Bok choy (this week’s pick)")
        #expect(GroceryProvenance.pickRoles([meal]) == ["v1": "side"])
    }

    @Test func itemsDecodeTheirSources() throws {
        let item = try WaffledAPI.decoder.decode(WaffledAPI.ListItemDTO.self, from: Data("""
        {"id":"i1","name":"Bok choy","quantity":"1 lb","checked":false,"section":null,
         "sources":[{"recipeId":"v1","title":"Bok choy","mealTitle":"Shrimp night","pick":true}]}
        """.utf8))
        #expect(item.sources?.first?.pick == true)
    }
}

@Suite struct SwapOnceRequestTests {
    @Test func swapSendsTheSlotIndexAndRecipe() {
        #expect(PlanRequest.swap(slotId: "s3", index: 0, recipeId: "v4")
                == ["slotId": .string("s3"), "index": .int(0), "recipeId": .string("v4")])
    }
}
