import Foundation
import Testing
@testable import Waffled

// The meal template editor (docs/product/cookbook-redesign-plan.md, PR E): one slot list
// across fixed dishes and pool slots, Fixed ↔ Shuffle, the pool summary, Suggested for
// new slots and Past instances. Meals mirror `GET /api/meals/:id`
// (apps/api/src/modules/meals/meal-builder.service.ts, `mealTemplateFields`).

private func meal(_ json: String) throws -> WaffledAPI.MealDTO {
    try WaffledAPI.decoder.decode(WaffledAPI.MealDTO.self, from: Data(json.utf8))
}

/// Honey walnut shrimp + white rice fixed, then "pick 1 from tag green veg".
private func shrimpTemplate(templateId: String? = nil, withPool: Bool = true) throws -> WaffledAPI.MealDTO {
    let pool = withPool ? """
    ,{"kind":"pool","id":"s3","role":"side","sortOrder":2,"pickCount":1,"pool":{"kind":"tag","tag":"Green veg"},
      "avoidLastPick":true,
      "poolRecipes":[{"id":"v1","title":"Bok choy","emoji":"🥬"},{"id":"v2","title":"Garlic broccoli","emoji":null},
                     {"id":"v3","title":"Green beans","emoji":null},{"id":"v4","title":"Snap peas","emoji":null},
                     {"id":"v5","title":"Roasted asparagus","emoji":null},{"id":"v6","title":"Sauteed spinach","emoji":null}],
      "picks":[]}
    """ : ""
    let tid = templateId.map { "\"\($0)\"" } ?? "null"
    return try meal("""
    {"id":"m1","name":"Honey Walnut Shrimp night","servings":4,"isSaved":true,"createdBy":null,
     "createdAt":"2026-11-01T00:00:00Z","recipeCount":2,"emojis":["🍤","🍚"],"totalMinutes":45,
     "onHand":null,"toBuy":3,"toBuyNames":["shrimp","walnuts","rice"],
     "recipes":[
       {"recipeId":"r1","title":"Honey walnut shrimp","emoji":"🍤","category":null,"role":"main","sortOrder":0,
        "prepTimeMinutes":null,"cookTimeMinutes":null,"servings":null,"imageUrl":null,"cook":null,"onHand":null,"toBuy":0,"toBuyNames":[]},
       {"recipeId":"r2","title":"White rice","emoji":"🍚","category":null,"role":"side","sortOrder":1,
        "prepTimeMinutes":null,"cookTimeMinutes":null,"servings":null,"imageUrl":null,"cook":null,"onHand":null,"toBuy":0,"toBuyNames":[]}],
     "slots":[
       {"kind":"fixed","id":"r1","role":"main","sortOrder":0,"recipeId":"r1","title":"Honey walnut shrimp","emoji":"🍤"},
       {"kind":"fixed","id":"r2","role":"side","sortOrder":1,"recipeId":"r2","title":"White rice","emoji":"🍚"}\(pool)],
     "templateId":\(tid),"tags":["Seafood","Fried","Rice dishes"],"cookedCount":8,"lastCookedOn":"2026-11-18"}
    """)
}

private func card(_ id: String, _ title: String, course: String? = nil, tags: [String] = []) throws -> WaffledAPI.CookbookRecipeCard {
    let c = course.map { "\"\($0)\"" } ?? "null"
    let t = tags.map { "\"\($0)\"" }.joined(separator: ",")
    return try WaffledAPI.decoder.decode(WaffledAPI.CookbookRecipeCard.self, from: Data("""
    {"id":"\(id)","title":"\(title)","emoji":null,"imageUrl":null,"course":\(c),"cuisine":null,"tags":[\(t)],
     "totalMinutes":null,"cookedCount":0,"lastCookedAt":null,"toTry":false,"isFavorite":false,"ratings":null,
     "badge":null,"plannedOn":null}
    """.utf8))
}

private func pairings(_ json: String) throws -> WaffledAPI.RecipePairingsDTO {
    try WaffledAPI.decoder.decode(WaffledAPI.RecipePairingsDTO.self, from: Data(json.utf8))
}

// MARK: decoding the template

@Suite struct MealTemplateDecodingTests {
    @Test func readsTheTemplateFields() throws {
        let m = try shrimpTemplate(templateId: "t1")
        #expect(m.templateId == "t1")
        #expect(m.tags == ["Seafood", "Fried", "Rice dishes"])
        #expect(m.cookedCount == 8)
        #expect(m.lastCookedOn == "2026-11-18")
    }

    @Test func slotsComeOutInTheMealsOneOrder() throws {
        let slots = MealTemplate.slots(of: try shrimpTemplate())
        #expect(slots.map(\.id) == ["r1", "r2", "s3"])
        #expect(slots.map(\.isPool) == [false, false, true])
        #expect(slots.map(\.role) == [.main, .side, .side])
        #expect(slots[0].recipeId == "r1")
        #expect(slots[2].pickCount == 1)
        #expect(slots[2].avoidLastPick == true)
        #expect(slots[2].pool == .tag("Green veg"))
        #expect(slots[2].poolRecipes.map(\.title) == ["Bok choy", "Garlic broccoli", "Green beans",
                                                      "Snap peas", "Roasted asparagus", "Sauteed spinach"])
    }

    @Test func aServerWithoutSlotsShowsTheDishesAsFixedSlots() throws {
        let m = plateFixture(dishes: [plateDish("b", "Slaw", role: "side", sortOrder: 1),
                                      plateDish("a", "Ribs", role: "main", sortOrder: 0)])
        let slots = MealTemplate.slots(of: m)
        #expect(slots.map(\.id) == ["a", "b"])
        #expect(slots.allSatisfy { !$0.isPool })
    }

    @Test func eachPoolKindDecodes() throws {
        let json = """
        [{"kind":"collection","collectionId":"c1"},{"kind":"recipes","recipeIds":["a","b"]},{"kind":"tag","tag":"Rice"}]
        """
        let pools = try WaffledAPI.decoder.decode([MealPool].self, from: Data(json.utf8))
        #expect(pools == [.collection("c1"), .recipes(["a", "b"]), .tag("Rice")])
    }

    @Test func poolsEncodeAsTheServerReadsThem() {
        #expect(MealPool.tag("Green veg").body == .object(["kind": .string("tag"), "tag": .string("Green veg")]))
        #expect(MealPool.collection("c1").body == .object(["kind": .string("collection"), "collectionId": .string("c1")]))
        #expect(MealPool.recipes(["a"]).body == .object(["kind": .string("recipes"), "recipeIds": .array([.string("a")])]))
    }
}

// MARK: roles

@Suite struct SlotRoleTests {
    @Test func fourRolesInOrder() {
        #expect(SlotRole.allCases.map(\.label) == ["Main", "Side", "Extra", "Dessert"])
    }

    @Test func anUnknownRoleReadsAsASide() {
        #expect(SlotRole.of("bread") == .side)
        #expect(SlotRole.of(nil) == .side)
        #expect(SlotRole.of("extra") == .extra)
    }

    /// A suggestion's slot comes from the paired recipe's course; a main pairing is a side.
    @Test func suggestionRoleFollowsTheCourse() {
        #expect(SlotRole.forSuggestion(course: "side") == .side)
        #expect(SlotRole.forSuggestion(course: "dessert") == .dessert)
        #expect(SlotRole.forSuggestion(course: "main") == .side)
        #expect(SlotRole.forSuggestion(course: nil) == .side)
    }
}

// MARK: the shuffle slot's summary

@Suite struct PoolSummaryTests {
    @Test func tagPoolNamesTheTagAndTheCount() throws {
        let slot = MealTemplate.slots(of: try shrimpTemplate())[2]
        #expect(MealTemplate.poolSummary(slot, collectionName: nil) == "Pool of 6 · tag Green veg")
    }

    @Test func collectionPoolNamesTheCollection() {
        let slot = TemplateSlot.pool(id: "s", role: .side, pool: .collection("c1"), names: ["A", "B"])
        #expect(MealTemplate.poolSummary(slot, collectionName: "Seafood") == "Pool of 2 · Seafood")
        #expect(MealTemplate.poolSummary(slot, collectionName: nil) == "Pool of 2 · a collection")
    }

    @Test func handPickedPoolCountsThem() {
        let slot = TemplateSlot.pool(id: "s", role: .side, pool: .recipes(["a", "b", "c"]), names: ["A", "B", "C"])
        #expect(MealTemplate.poolSummary(slot, collectionName: nil) == "3 hand-picked")
    }

    @Test func previewShowsTheFirstFourThenACount() throws {
        let slot = MealTemplate.slots(of: try shrimpTemplate())[2]
        #expect(MealTemplate.poolPreview(slot) == "Bok choy, Garlic broccoli, Green beans, Snap peas, +2")
    }

    @Test func anEmptyPoolSaysSo() {
        let slot = TemplateSlot.pool(id: "s", role: .side, pool: .tag("Nothing"), names: [])
        #expect(MealTemplate.poolPreview(slot) == "Nothing in this pool yet")
    }
}

// MARK: Edit pool's tag list

/// The tags come from the server's whole-library `filterOptions`, not the recipes this
/// device happens to have loaded; the pool's own tag stays offered even if no recipe has it.
@Suite struct PoolTagChoicesTests {
    private let server = WaffledAPI.CookbookFilterOptions(courses: [], cuisines: [], tags: ["seafood", "Green veg", "Seafood", " Rice dishes "])

    @Test func usesTheServersTagsDedupedAndSorted() {
        #expect(PoolEditorSheet.tagChoices(server, current: nil) == ["Green veg", "Rice dishes", "seafood"])
    }

    @Test func keepsThePoolsOwnTagWhenTheServerNoLongerHasIt() {
        #expect(PoolEditorSheet.tagChoices(server, current: "Weeknight") == ["Green veg", "Rice dishes", "seafood", "Weeknight"])
        #expect(PoolEditorSheet.tagChoices(server, current: "green VEG") == ["Green veg", "Rice dishes", "seafood"])
    }

    @Test func anOlderServerWithoutOptionsOffersOnlyThePoolsTag() {
        #expect(PoolEditorSheet.tagChoices(nil, current: "Green veg") == ["Green veg"])
        #expect(PoolEditorSheet.tagChoices(nil, current: nil).isEmpty)
    }
}

// MARK: Fixed ↔ Shuffle defaults

@Suite struct FixedShuffleDefaultsTests {
    @Test func shuffleDefaultsToTheRecipesFirstTag() {
        #expect(MealTemplate.defaultPool(recipeId: "r2", tags: ["Rice dishes", "Base"]) == .tag("Rice dishes"))
    }

    @Test func aRecipeWithNoTagShufflesFromAHandPickedPoolHoldingIt() {
        #expect(MealTemplate.defaultPool(recipeId: "r2", tags: []) == .recipes(["r2"]))
        #expect(MealTemplate.defaultPool(recipeId: "r2", tags: ["  "]) == .recipes(["r2"]))
    }

    @Test func fixedDefaultsToTheFirstPoolRecipe() throws {
        let slot = MealTemplate.slots(of: try shrimpTemplate())[2]
        #expect(MealTemplate.defaultFixedRecipe(slot) == "v1")
    }

    @Test func anEmptyPoolFallsBackToItsPick() {
        var slot = TemplateSlot.pool(id: "s", role: .side, pool: .tag("x"), names: [])
        slot.picks = [.init(index: 0, recipeId: "p9", title: "Kale", emoji: nil, locked: false)]
        #expect(MealTemplate.defaultFixedRecipe(slot) == "p9")
    }

    @Test func pickCountStaysBetweenOneAndTen() {
        #expect(MealTemplate.clampPickCount(0) == 1)
        #expect(MealTemplate.clampPickCount(4) == 4)
        #expect(MealTemplate.clampPickCount(11) == 10)
    }
}

// MARK: request bodies

@Suite struct MealTemplateRequestTests {
    @Test func aNewPoolSlotSendsRolePoolAndCount() {
        let body = MealTemplateRequest.poolSlot(role: .extra, pool: .tag("Sauce"), pickCount: 2, avoidLastPick: nil)
        #expect(body == ["role": .string("extra"), "pool": MealPool.tag("Sauce").body, "pickCount": .int(2)])
    }

    @Test func aPatchSendsOnlyWhatChanged() {
        #expect(MealTemplateRequest.poolPatch(PoolSlotPatch(avoidLastPick: false)) == ["avoidLastPick": .bool(false)])
        #expect(MealTemplateRequest.poolPatch(PoolSlotPatch(pickCount: 3)) == ["pickCount": .int(3)])
        #expect(MealTemplateRequest.poolPatch(PoolSlotPatch(role: .dessert)) == ["role": .string("dessert")])
    }

    @Test func slotOrderSendsEveryId() {
        #expect(MealTemplateRequest.slotOrder(["r1", "s3"]) == ["slotIds": .array([.string("r1"), .string("s3")])])
    }

    /// `PUT …/recipes/order` knows nothing of pool slots, so it is only safe on an
    /// all-fixed meal.
    @Test func aMealWithPoolSlotsReordersThroughSlotOrder() throws {
        let withPool = MealTemplate.slots(of: try shrimpTemplate())
        #expect(MealTemplate.reorder(withPool, from: IndexSet(integer: 2), to: 0) == .slots(["s3", "r1", "r2"]))
        let fixedOnly = MealTemplate.slots(of: try shrimpTemplate(withPool: false))
        #expect(MealTemplate.reorder(fixedOnly, from: IndexSet(integer: 1), to: 0) == .dishes(["r2", "r1"]))
    }

    @Test func aDropInPlaceWritesNothing() throws {
        let slots = MealTemplate.slots(of: try shrimpTemplate())
        #expect(MealTemplate.reorder(slots, from: IndexSet(integer: 1), to: 1) == nil)
        #expect(MealTemplate.reorder(slots, from: IndexSet(integer: 1), to: 2) == nil)
    }
}

// MARK: Suggested for new slots

@Suite struct TemplateSuggestionTests {
    @Test func listsTheMainsPairingsNotAlreadyOnTheMeal() throws {
        let slots = MealTemplate.slots(of: try shrimpTemplate())
        let p = try pairings("""
        {"pairings":[
          {"id":"p1","recipe":{"id":"r9","title":"Egg drop soup","emoji":null,"imageUrl":null,"course":"side","cuisine":null,"tags":[],"totalMinutes":null,"cookedCount":0,"lastCookedAt":null,"toTry":false,"isFavorite":false,"ratings":null,"badge":null,"plannedOn":null},"tag":null},
          {"id":"p2","recipe":null,"tag":"green veg"},
          {"id":"p3","recipe":{"id":"r2","title":"White rice","emoji":null,"imageUrl":null,"course":"side","cuisine":null,"tags":[],"totalMinutes":null,"cookedCount":0,"lastCookedAt":null,"toTry":false,"isFavorite":false,"ratings":null,"badge":null,"plannedOn":null},"tag":null},
          {"id":"p4","recipe":null,"tag":"Pickles"}],
         "suggestions":[]}
        """)
        let out = MealTemplate.suggestions(p.pairings, slots: slots)
        #expect(out.map(\.id) == ["recipe:r9", "tag:Pickles"])
        #expect(out.map(\.role) == [.side, .side])
    }

    @Test func aDessertPairingSuggestsADessertSlot() throws {
        let p = try pairings("""
        {"pairings":[{"id":"p1","recipe":{"id":"d1","title":"Mochi","emoji":null,"imageUrl":null,"course":"dessert","cuisine":null,"tags":[],"totalMinutes":null,"cookedCount":0,"lastCookedAt":null,"toTry":false,"isFavorite":false,"ratings":null,"badge":null,"plannedOn":null},"tag":null}],"suggestions":[]}
        """)
        #expect(MealTemplate.suggestions(p.pairings, slots: []).first?.role == .dessert)
    }

    @Test func theMainIsTheFirstFixedMain() throws {
        let slots = MealTemplate.slots(of: try shrimpTemplate())
        #expect(MealTemplate.mainRecipeId(slots) == "r1")
        #expect(MealTemplate.mainRecipeId([]) == nil)
    }
}

// MARK: Past instances

@Suite struct PastInstanceTests {
    private func instances(_ json: String) throws -> [MealInstanceDTO] {
        try WaffledAPI.decoder.decode(MealInstancesResponse.self, from: Data(json.utf8)).instances
    }

    @Test func aCookedNightNamesItsPicksAndTaste() throws {
        let list = try instances("""
        {"instances":[{"entryId":"e1","date":"2026-11-18","mealType":"dinner","status":"cooked","note":"Less honey",
          "taste":5,"picks":[{"recipeId":"v2","title":"Garlic broccoli"}]}]}
        """)
        let i = try #require(list.first)
        #expect(MealTemplate.instanceTitle(i, now: Date(timeIntervalSince1970: 1_796_000_000)) == "Nov 18 · with Garlic broccoli")
        #expect(MealTemplate.instanceStatus(i) == "✓ Cooked · Taste 5")
        #expect(i.note == "Less honey")
    }

    @Test func aPlannedNightWithNoPicksSaysPlanned() throws {
        let list = try instances("""
        {"instances":[{"entryId":"e2","date":"2026-12-07","mealType":"dinner","status":"planned","note":null,"taste":null,"picks":[]}]}
        """)
        let i = try #require(list.first)
        #expect(MealTemplate.instanceTitle(i, now: Date(timeIntervalSince1970: 1_796_000_000)) == "Dec 7")
        #expect(MealTemplate.instanceStatus(i) == "Planned")
    }
}

// MARK: the builder model

private final class Recorder: @unchecked Sendable {
    var bodies: [[String: JSONValue]] = []
    var toPool: [(String, MealPool)] = []
}

@Suite @MainActor struct MealTemplateModelTests {
    private func api(fetched: WaffledAPI.MealDTO) -> MealBuilderAPI {
        MealBuilderAPI(
            fetch: { _ in fetched },
            create: { _, _ in fetched }, update: { _, _, _, _ in fetched },
            addDish: { _, _, _ in fetched }, flatten: { _, _ in fetched },
            patchDish: { _, _, _, _ in fetched }, removeDish: { _, _ in fetched },
            reorder: { _, _ in fetched }, addToList: { _ in 0 }, schedule: { _, _, _, _ in })
    }

    /// A meal that is all shuffle slots is still a meal: Schedule and Keep must not grey out.
    @Test func aMealWithOnlyPoolSlotsIsNotEmpty() throws {
        var m = try shrimpTemplate()
        m = WaffledAPI.MealDTO(id: m.id, name: m.name, servings: 4, isSaved: true, createdBy: nil,
                               createdAt: m.createdAt, recipeCount: 0, emojis: [], totalMinutes: nil,
                               onHand: nil, toBuy: 0, toBuyNames: [], recipes: [],
                               slots: m.slots?.filter { $0.kind == "pool" })
        let model = MealBuilderModel(api: api(fetched: m), existing: m)
        #expect(!model.isEmpty)
        #expect(model.slots.map(\.id) == ["s3"])
    }

    /// Pool-slot writes answer with only the slot, so the model re-reads the meal.
    @Test func addingAPoolSlotRereadsTheMeal() async throws {
        let after = try shrimpTemplate()
        let rec = Recorder()
        var a = api(fetched: after)
        a.addPoolSlot = { _, body in rec.bodies.append(body) }
        let model = MealBuilderModel(api: a, existing: try shrimpTemplate(withPool: false))
        #expect(model.slots.count == 2)
        await model.addPoolSlot(role: .side, pool: .tag("Green veg"))
        #expect(rec.bodies.count == 1)
        #expect(model.slots.map(\.id) == ["r1", "r2", "s3"])
    }

    @Test func switchingAFixedDishToShuffleSendsItsDefaultPool() async throws {
        let rec = Recorder()
        let after = try shrimpTemplate()
        var a = api(fetched: after)
        a.toPool = { _, recipeId, pool in rec.toPool.append((recipeId, pool)); return after }
        let model = MealBuilderModel(api: a, existing: try shrimpTemplate(withPool: false))
        await model.toShuffle(model.slots[1], tags: ["Rice dishes"])
        #expect(rec.toPool.count == 1)
        #expect(rec.toPool.first?.0 == "r2")
        #expect(rec.toPool.first?.1 == .tag("Rice dishes"))
    }
}
