import Foundation
import Testing
@testable import Waffled

/// A saved plate can be picked anywhere a recipe can: the Week and Month calendars and both AI
/// planners. One write rule covers all of them — a plate goes through the schedule endpoint
/// (which copies a saved plate), never `/api/meals/plan` as a bare title — and a plate card
/// keeps its `mealId` through every edit that moves or replaces the dish on a night.
@Suite struct MealPlanPlateTests {

    private func card(_ date: String, _ title: String, recipeId: String? = nil, mealId: String? = nil) -> WaffledAPI.PlanCardDTO {
        WaffledAPI.PlanCardDTO(date: date, mealType: "dinner", title: title, recipeId: recipeId,
                               emoji: nil, minutes: 30, servings: 4, note: nil, mealId: mealId)
    }

    private func plate(id: String = "m1", name: String = "BBQ Sunday") -> WaffledAPI.MealDTO {
        WaffledAPI.MealDTO(id: id, name: name, servings: 6, isSaved: true, createdBy: nil,
                           createdAt: "2026-08-01T00:00:00Z", recipeCount: 2, emojis: ["🍗"],
                           totalMinutes: 90, onHand: nil, toBuy: 0, toBuyNames: [], recipes: [])
    }

    @Test func aPlatePickedOnTheCalendarIsScheduled() {
        #expect(MealPlanApply.pick(.plate("m1"), date: "2026-12-09", mealType: "dinner")
            == .schedulePlate(mealId: "m1", date: "2026-12-09", mealType: "dinner"))
        #expect(MealPlanApply.pick(.recipe("r1"), date: "2026-12-09", mealType: "dinner")
            == .set(date: "2026-12-09", mealType: "dinner", recipeId: "r1", title: nil))
    }

    @Test func aDraftedWeekSchedulesItsPlateNights() {
        let ops = MealPlanApply.week(
            suggestions: [card("2026-12-09", "BBQ Sunday", mealId: "m1"), card("2026-12-10", "Tacos", recipeId: "r9")],
            firstDay: .sunday)
        #expect(Array(ops.prefix(2)) == [
            .schedulePlate(mealId: "m1", date: "2026-12-09", mealType: "dinner"),
            .set(date: "2026-12-10", mealType: "dinner", recipeId: "r9", title: nil),
        ])
        #expect(ops.last == .rebuild(weekStart: "2026-12-06"))
    }

    /// An existing plate night that was edited (swapped onto another date) is re-written as
    /// the plate, not flattened into its title.
    @Test func anEditedPlannedPlateNightStaysAPlate() {
        let ops = MealPlanApply.month(
            suggestions: [card("2026-12-09", "Old BBQ", mealId: "copy1")],
            plannedDates: ["2026-12-09"], dirty: ["2026-12-09"], skipped: [], firstDay: .sunday)
        #expect(ops.first == .schedulePlate(mealId: "copy1", date: "2026-12-09", mealType: "dinner"))
    }

    @Test func pickingAPlateInAPlannerMakesAPlateCard() {
        let c = MealPlanApply.plateCard(date: "2026-12-09", mealType: "dinner", meal: plate(), servings: 4)
        #expect(c.mealId == "m1")
        #expect(c.recipeId == nil)
        #expect(c.title == "BBQ Sunday")
        #expect(c.servings == 6)
    }

    @Test func aSwapMovesThePlateWithItsTitle() {
        let out = MealPlanApply.swapDishes(
            [card("a", "BBQ", mealId: "copy1"), card("b", "Tacos", recipeId: "r9")], "a", "b")
        #expect(out[0].date == "a" && out[0].title == "Tacos" && out[0].recipeId == "r9" && out[0].mealId == nil)
        #expect(out[1].date == "b" && out[1].title == "BBQ" && out[1].recipeId == nil && out[1].mealId == "copy1")
    }

    @Test func aDecodedCardWithoutAMealIdIsARecipeCard() throws {
        let json = #"{"date":"2026-12-09","mealType":"dinner","title":"Tacos","recipeId":"r9","emoji":null,"minutes":20,"servings":4,"note":null}"#
        let c = try JSONDecoder().decode(WaffledAPI.PlanCardDTO.self, from: Data(json.utf8))
        #expect(c.mealId == nil)
    }

    /// Plan my month lists the nights already planned; a plate night has to come back as a plate.
    @Test func anExistingPlateNightDecodesWithItsMealId() throws {
        let json = #"{"date":"2026-12-09","mealType":"dinner","title":"BBQ Sunday","recipeId":null,"mealId":"copy1","emoji":null,"minutes":null,"servings":4,"note":null}"#
        let c = try JSONDecoder().decode(WaffledAPI.PlanCardDTO.self, from: Data(json.utf8))
        #expect(c.mealId == "copy1")
    }

    /// The weekly-planning "plan the rest" planner hands its cards to the fill, which copies the
    /// plate server-side — so the plate has to travel.
    @Test func thePlanningFillCarriesThePlate() {
        let cards = PlanningMealsPlan.cards(
            from: [card("2026-12-09", "BBQ Sunday", mealId: "m1")], emptyDates: ["2026-12-09"])
        #expect(cards.count == 1)
        #expect(cards[0].mealId == "m1")
        #expect(cards[0].json == .object([
            "date": .string("2026-12-09"), "mealType": .string("dinner"), "title": .string("BBQ Sunday"),
            "recipeId": .null, "mealId": .string("m1"),
        ]))
    }
}
