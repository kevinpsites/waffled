import Foundation
import Testing
@testable import Waffled

/// The planners' "choose it yourself" is the Plan's picker (`PlanPickerSheet`), so a drafted night
/// can become anything the Plan's night can: a recipe, a saved meal, Eating out / Leftovers / Try
/// something new with its line, or a typed dish. Each has to survive the draft, the drag-swap,
/// the apply, and Weekly Planning's fill.
@Suite struct MealPlanPickTests {

    private let draft = WaffledAPI.PlanCardDTO(date: "2026-12-09", mealType: "dinner", title: "Tacos", recipeId: "r9",
                                               emoji: "🌮", minutes: 20, servings: 4, note: "Shuffled")

    private func recipe(_ id: String, _ title: String) -> WaffledAPI.RecipeSummary {
        .placeholder(id: id, title: title, emoji: "🍤", category: nil, cookTimeMinutes: 25, servings: 4)
    }

    private func plate() -> WaffledAPI.MealDTO {
        WaffledAPI.MealDTO(id: "m1", name: "BBQ Sunday", servings: 6, isSaved: true, createdBy: nil,
                           createdAt: "2026-08-01T00:00:00Z", recipeCount: 2, emojis: ["🍗"],
                           totalMinutes: 90, onHand: nil, toBuy: 0, toBuyNames: [], recipes: [])
    }

    private func pick(_ choice: PlanSlotPick.Choice) -> WaffledAPI.PlanCardDTO? {
        MealPlanApply.pickedCard(choice, onto: draft, recipes: [recipe("r1", "Honey walnut shrimp")], meals: [plate()])
    }

    @Test func aPickedRecipeReplacesTheDraftedDish() throws {
        let c = try #require(pick(.recipe("r1")))
        #expect(c.date == "2026-12-09" && c.title == "Honey walnut shrimp" && c.recipeId == "r1")
        #expect(c.mealId == nil && c.kind == nil && c.detail == nil)
        #expect(c.emoji == "🍤" && c.minutes == 25 && c.note == "Your pick")
    }

    @Test func aPickedMealIsAPlateCard() throws {
        let c = try #require(pick(.meal("m1")))
        #expect(c.title == "BBQ Sunday" && c.mealId == "m1" && c.recipeId == nil && c.servings == 6)
    }

    /// The picker can name a recipe the planner hasn't loaded (one made in it a moment ago):
    /// that is no card at all, rather than a card with the wrong dish.
    @Test func aRecipeThePlannerDoesNotKnowIsNoCard() {
        #expect(pick(.recipe("r-new")) == nil)
    }

    @Test func eatingOutKeepsItsKindAndLine() throws {
        let c = try #require(pick(.placeholder(.eatingOut, detail: "  Monk’s Café ")))
        #expect(c.title == "Eating out" && c.kind == "eating_out" && c.detail == "Monk’s Café")
        #expect(c.recipeId == nil && c.mealId == nil && c.minutes == nil)
        #expect(c.emoji == PlanEntryKind.eatingOut.emoji)
        #expect(c.note == "Monk’s Café")
    }

    @Test func aTypedDishIsANote() throws {
        let c = try #require(pick(.typed(" Takeout Tuesday ")))
        #expect(c.title == "Takeout Tuesday" && c.kind == "note" && c.detail == nil && c.recipeId == nil)
    }

    /// Without its kind the server guesses from the words, and "Takeout Tuesday" reads as eating out.
    @Test func applyingWritesANoRecipeNightWithItsKind() throws {
        let out = try #require(pick(.placeholder(.eatingOut, detail: "Monk’s Café")))
        var typed = try #require(pick(.typed("Takeout Tuesday")))
        typed = WaffledAPI.PlanCardDTO(date: "2026-12-10", mealType: "dinner", title: typed.title, recipeId: nil,
                                       emoji: typed.emoji, minutes: nil, servings: 4, note: nil, kind: typed.kind)
        let ops = MealPlanApply.week(suggestions: [out, typed], firstDay: .sunday)
        #expect(Array(ops.prefix(2)) == [
            .placeholder(date: "2026-12-09", mealType: "dinner", kind: "eating_out", title: "Eating out", detail: "Monk’s Café"),
            .placeholder(date: "2026-12-10", mealType: "dinner", kind: "note", title: "Takeout Tuesday", detail: nil),
        ])
    }

    @Test func aSwapMovesTheKindAndLineWithTheNight() throws {
        let out = try #require(pick(.placeholder(.eatingOut, detail: "Monk’s Café")))
        let other = WaffledAPI.PlanCardDTO(date: "2026-12-10", mealType: "dinner", title: "Lasagne", recipeId: "r2",
                                           emoji: nil, minutes: 60, servings: 4, note: nil)
        let swapped = MealPlanApply.swapDishes([out, other], "2026-12-09", "2026-12-10")
        #expect(swapped[0].title == "Lasagne" && swapped[0].kind == nil && swapped[0].detail == nil)
        #expect(swapped[1].title == "Eating out" && swapped[1].kind == "eating_out" && swapped[1].detail == "Monk’s Café")
    }

    @Test func changingAPickedNightStartsFromItsLine() throws {
        let out = try #require(pick(.placeholder(.eatingOut, detail: "Monk’s Café")))
        let current = try #require(PlanSlotPick.Current(out))
        #expect(PlanSlotPick.startingDetail(.eatingOut, current: current) == "Monk’s Café")
        #expect(PlanSlotPick.Current(draft) == nil)
    }

    /// A night with no recipe on purpose isn't a "✨ New dish" to go and find.
    @Test func aNoRecipeNightCarriesNoSourceTag() throws {
        #expect(MealPlanApply.sourceTag(try #require(pick(.placeholder(.leftovers, detail: nil)))) == nil)
        #expect(MealPlanApply.sourceTag(draft) == "📖 From library")
        #expect(MealPlanApply.sourceTag(try #require(pick(.meal("m1")))) == "🍽️ Saved meal")
        let aiNew = WaffledAPI.PlanCardDTO(date: "2026-12-09", mealType: "dinner", title: "Shakshuka", recipeId: nil,
                                           emoji: nil, minutes: nil, servings: 4, note: nil)
        #expect(MealPlanApply.sourceTag(aiNew) == "✨ New dish")
    }

    /// Weekly Planning's "Plan the rest" hands its cards to the fill, which writes the kind and line.
    @Test func thePlanningFillCarriesTheKindAndLine() throws {
        let out = try #require(pick(.placeholder(.eatingOut, detail: "Monk’s Café")))
        let cards = PlanningMealsPlan.cards(from: [out], emptyDates: ["2026-12-09"])
        #expect(cards.count == 1)
        #expect(cards[0].json == .object([
            "date": .string("2026-12-09"), "mealType": .string("dinner"), "title": .string("Eating out"),
            "recipeId": .null, "kind": .string("eating_out"), "detail": .string("Monk’s Café"),
        ]))
    }
}
