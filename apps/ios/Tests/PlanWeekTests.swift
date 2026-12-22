import Foundation
import Testing
@testable import Waffled

// The Plan week / month redesign (docs/product/cookbook-redesign-plan.md, PR D). Entries
// mirror `GET /api/meals/week` (apps/api/src/modules/meals/meals.routes.ts).

private func entry(_ json: String) throws -> WaffledAPI.WeekEntryDTO {
    try WaffledAPI.decoder.decode(WaffledAPI.WeekEntryDTO.self, from: Data(json.utf8))
}

/// A meal night: two fixed dishes and one shuffled side.
private func shrimpNight(date: String = "2026-12-07", status: String = "planned", locked: Bool = false) throws -> WaffledAPI.WeekEntryDTO {
    try entry("""
    {"id":"e1","date":"\(date)","mealType":"dinner","title":null,"recipeId":null,"mealId":"m1",
     "meal":{"id":"m1","name":"Honey Walnut Shrimp night","servings":4,"recipes":[]},
     "recipe":null,"cook":null,"kind":"meal","detail":null,"status":"\(status)",
     "dishes":[
       {"recipeId":"r1","title":"Shrimp","emoji":"🍤","imageUrl":null,"course":"main","role":"main","source":"fixed","slotId":"s1","pickIndex":null,"locked":null},
       {"recipeId":"r2","title":"White rice","emoji":"🍚","imageUrl":"/media/rice.jpg","course":"side","role":"side","source":"fixed","slotId":"s2","pickIndex":null,"locked":null},
       {"recipeId":"r3","title":"Bok choy with garlic","emoji":"🥬","imageUrl":null,"course":"side","role":"side","source":"pick","slotId":"s3","pickIndex":0,"locked":\(locked)}
     ]}
    """)
}

private func recipeNight(date: String, mealType: String = "dinner", status: String = "planned") throws -> WaffledAPI.WeekEntryDTO {
    try entry("""
    {"id":"r-\(date)-\(mealType)","date":"\(date)","mealType":"\(mealType)","title":null,"recipeId":"r9","mealId":null,"meal":null,
     "recipe":{"title":"Birria tacos","emoji":"🌮","category":"main","prepTimeMinutes":null,"cookTimeMinutes":null,"servings":4,"imageUrl":null},
     "cook":null,"kind":"recipe","detail":null,"status":"\(status)",
     "dishes":[{"recipeId":"r9","title":"Birria tacos","emoji":"🌮","imageUrl":null,"course":"main","role":null,"source":"recipe","slotId":null,"pickIndex":null,"locked":null}]}
    """)
}

private func plainNight(date: String, kind: String, title: String?, detail: String? = nil, mealType: String = "dinner") throws -> WaffledAPI.WeekEntryDTO {
    let t = title.map { "\"\($0)\"" } ?? "null"
    let d = detail.map { "\"\($0)\"" } ?? "null"
    return try entry("""
    {"id":"p-\(date)-\(mealType)","date":"\(date)","mealType":"\(mealType)","title":\(t),"recipeId":null,"mealId":null,"meal":null,
     "recipe":null,"cook":null,"kind":"\(kind)","detail":\(d),"status":"planned","dishes":[]}
    """)
}

private let week = ["2026-12-07", "2026-12-08", "2026-12-09", "2026-12-10", "2026-12-11", "2026-12-12", "2026-12-13"]

@Suite("Plan: what kind of night a slot is")
struct PlanEntryKindTests {
    @Test func theServersKindWins() throws {
        // A plate someone named "Takeout night" is still a meal to cook.
        let e = try entry("""
        {"id":"e","date":"2026-12-07","mealType":"dinner","title":"Takeout night","recipeId":null,"mealId":"m1",
         "meal":null,"recipe":null,"cook":null,"kind":"meal"}
        """)
        #expect(PlanEntryKind.of(e) == .meal)
        #expect(PlanEntryKind.of(e).cooks)
    }

    @Test func anOlderServerIsReadFromTheTitleLikeTheApiDoes() {
        #expect(PlanEntryKind.infer(recipeId: "r", mealId: nil, title: nil) == .recipe)
        #expect(PlanEntryKind.infer(recipeId: nil, mealId: "m", title: "Eating out") == .meal)
        #expect(PlanEntryKind.infer(recipeId: nil, mealId: nil, title: " Leftovers ") == .leftovers)
        #expect(PlanEntryKind.infer(recipeId: nil, mealId: nil, title: "Leftovers from Mon") == .note)
        #expect(PlanEntryKind.infer(recipeId: nil, mealId: nil, title: "Eating out") == .eatingOut)
        #expect(PlanEntryKind.infer(recipeId: nil, mealId: nil, title: "Take-out") == .eatingOut)
        #expect(PlanEntryKind.infer(recipeId: nil, mealId: nil, title: "Ordering in") == .eatingOut)
        #expect(PlanEntryKind.infer(recipeId: nil, mealId: nil, title: "Try something new") == .tryNew)
        #expect(PlanEntryKind.infer(recipeId: nil, mealId: nil, title: "Holiday dinner at Grandma's") == .note)
    }

    @Test func aNightWhoseRecipeWasDeletedReadsAsANote() throws {
        let e = try entry("""
        {"id":"e","date":"2026-12-07","mealType":"dinner","title":"Old stew","recipeId":null,"mealId":null,
         "meal":null,"recipe":null,"cook":null,"kind":"recipe"}
        """)
        #expect(PlanEntryKind.of(e) == .note)
        #expect(!PlanEntryKind.of(e).cooks)
    }
}

@Suite("Plan: past, today, future")
struct PlanDayStateTests {
    @Test func comparesHouseholdDates() {
        #expect(PlanDayState.of("2026-12-06", today: "2026-12-07") == .past)
        #expect(PlanDayState.of("2026-12-07", today: "2026-12-07") == .today)
        #expect(PlanDayState.of("2026-12-08", today: "2026-12-07") == .future)
        #expect(PlanDayState.of("2025-12-31", today: "2026-01-01") == .past)
    }
}

@Suite("Plan: a night card")
struct PlanNightTests {
    @Test func aMealNightListsItsFixedDishesAndItsPick() throws {
        let n = PlanNight(try shrimpNight(), today: "2026-12-07")
        #expect(n.title == "Honey Walnut Shrimp night")
        #expect(n.fixedLine == "Shrimp · White rice")
        #expect(n.picks.count == 1)
        #expect(n.picks.first?.title == "Bok choy with garlic")
        #expect(n.picks.first?.slotId == "s3")
        #expect(n.picks.first?.index == 0)
        #expect(n.picks.first?.eyebrow == "This week’s side")
        #expect(n.tiles.count == 3)
        #expect(n.tiles[1].imageUrl == "/media/rice.jpg")
    }

    @Test func onlyTodaysUncookedNightOffersStartCooking() throws {
        #expect(PlanNight(try shrimpNight(), today: "2026-12-07").canStartCooking)
        #expect(!PlanNight(try shrimpNight(), today: "2026-12-06").canStartCooking)
        #expect(!PlanNight(try shrimpNight(status: "cooked"), today: "2026-12-07").canStartCooking)
        let leftovers = try plainNight(date: "2026-12-07", kind: "leftovers", title: "Leftovers")
        #expect(!PlanNight(leftovers, today: "2026-12-07").canStartCooking)
    }

    @Test func aPastNightShowsCookedOrOffersMarkCooked() throws {
        let cooked = PlanNight(try shrimpNight(status: "cooked"), today: "2026-12-09")
        #expect(cooked.showsCooked)
        #expect(!cooked.canMarkCooked)

        let missed = PlanNight(try shrimpNight(), today: "2026-12-09")
        #expect(!missed.showsCooked)
        #expect(missed.canMarkCooked)

        // A future night can't be marked cooked yet; nor can a night with nothing to cook.
        #expect(!PlanNight(try shrimpNight(), today: "2026-12-01").canMarkCooked)
        let out = try plainNight(date: "2026-12-07", kind: "eating_out", title: "Eating out")
        #expect(!PlanNight(out, today: "2026-12-09").canMarkCooked)
    }

    @Test func onlyAnUncookedNightFromTodayOnCanRerollOrLockItsPicks() throws {
        #expect(PlanNight(try shrimpNight(), today: "2026-12-07").picksEditable)
        #expect(PlanNight(try shrimpNight(), today: "2026-12-01").picksEditable)
        #expect(!PlanNight(try shrimpNight(), today: "2026-12-09").picksEditable)
        #expect(!PlanNight(try shrimpNight(status: "cooked"), today: "2026-12-07").picksEditable)
    }

    @Test func aRecipeNightReadsAsARecipe() throws {
        let n = PlanNight(try recipeNight(date: "2026-12-11"), today: "2026-12-07")
        #expect(n.title == "Birria tacos")
        #expect(n.fixedLine == "Recipe")
        #expect(n.picks.isEmpty)
        #expect(n.tiles.first?.emoji == "🌮")
    }

    @Test func aPlainNightShowsItsDetailAndAFallbackTitle() throws {
        let n = PlanNight(try plainNight(date: "2026-12-08", kind: "leftovers", title: nil, detail: "No cooking tonight"),
                          today: "2026-12-07")
        #expect(n.kind == .leftovers)
        #expect(n.title == "Leftovers")
        #expect(n.fixedLine == "No cooking tonight")
        #expect(n.tiles.isEmpty)
    }
}

@Suite("Plan: the week summary line")
struct PlanWeekSummaryTests {
    // Same rule as the web Plan (apps/web/src/kiosk/Meals.tsx weekSummary): only today
    // and later count as to cook or open.
    @Test func countsDinnersToCookAndOpenNights() throws {
        let entries = [
            try shrimpNight(date: "2026-12-07"),
            try plainNight(date: "2026-12-08", kind: "leftovers", title: "Leftovers"),
            try shrimpNight(date: "2026-12-09"),
            try plainNight(date: "2026-12-10", kind: "eating_out", title: "Eating out"),
            try recipeNight(date: "2026-12-11"),
            try recipeNight(date: "2026-12-13"),
            // Breakfast never counts as a dinner.
            try recipeNight(date: "2026-12-12", mealType: "breakfast"),
        ]
        #expect(PlanWeekSummary.line(entries: entries, dates: week, today: "2026-12-07") == "4 dinners to cook · 1 open night")
    }

    @Test func aCookedDinnerIsNoLongerToCook() throws {
        let entries = [try shrimpNight(date: "2026-12-07", status: "cooked"), try recipeNight(date: "2026-12-08")]
        #expect(PlanWeekSummary.line(entries: entries, dates: week, today: "2026-12-07") == "1 dinner to cook · 5 open nights")
    }

    @Test func pastNightsAreNeitherToCookNorOpen() throws {
        // Today is Thu 10: Mon–Wed are behind us, planned or not.
        let entries = [try recipeNight(date: "2026-12-08"), try recipeNight(date: "2026-12-11")]
        #expect(PlanWeekSummary.line(entries: entries, dates: week, today: "2026-12-10") == "1 dinner to cook · 3 open nights")
    }

    @Test func aFinishedWeekCountsWhatWasCooked() throws {
        let entries = [try shrimpNight(date: "2026-12-07", status: "cooked"),
                       try recipeNight(date: "2026-12-08", status: "cooked"),
                       try recipeNight(date: "2026-12-09")]
        #expect(PlanWeekSummary.line(entries: entries, dates: week, today: "2026-12-20") == "2 dinners cooked")
        #expect(PlanWeekSummary.line(entries: [], dates: week, today: "2026-12-20") == "Nothing left to cook")
    }

    @Test func emptyAndFullWeeks() throws {
        #expect(PlanWeekSummary.line(entries: [], dates: week, today: "2026-12-07") == "Nothing planned yet")
        let allOut = try week.map { try plainNight(date: $0, kind: "eating_out", title: "Eating out") }
        #expect(PlanWeekSummary.line(entries: allOut, dates: week, today: "2026-12-07") == "Nothing left to cook")
        let allCook = try week.map { try recipeNight(date: $0) }
        #expect(PlanWeekSummary.line(entries: allCook, dates: week, today: "2026-12-07") == "7 dinners to cook")
    }

    @Test func ignoresEntriesOutsideTheWeek() throws {
        let entries = [try recipeNight(date: "2026-12-20")]
        #expect(PlanWeekSummary.line(entries: entries, dates: week, today: "2026-12-01") == "Nothing planned yet")
    }
}

@Suite("Plan: which meal rows show")
struct PlanRowsTests {
    @Test func theWeekShowsDinnerPlusTheMealsItUses() throws {
        let entries = [try recipeNight(date: "2026-12-09", mealType: "lunch")]
        #expect(PlanRows.week(entries: entries, dates: Set(week)) == ["lunch", "dinner"])
        // Dinner keeps its row even on an empty week.
        #expect(PlanRows.week(entries: [], dates: Set(week)) == ["dinner"])
    }

    @Test func anEntryOutsideTheWeekAddsNoRow() throws {
        let entries = [try recipeNight(date: "2026-12-20", mealType: "breakfast")]
        #expect(PlanRows.week(entries: entries, dates: Set(week)) == ["dinner"])
    }

    @Test func aPhoneDayShowsDinnerThenItsOtherMeals() throws {
        let day = [try recipeNight(date: "2026-12-07", mealType: "snack"),
                   try recipeNight(date: "2026-12-07", mealType: "lunch")]
        #expect(PlanRows.phone(dayEntries: day) == ["dinner", "lunch", "snack"])
        #expect(PlanRows.phone(dayEntries: []) == ["dinner"])
    }

    /// The row bar under the grid puts up an empty row; it sits in meal order like any other.
    @Test func aRowPutUpFromTheBarShowsInMealOrder() throws {
        let entries = [try recipeNight(date: "2026-12-09", mealType: "lunch")]
        #expect(PlanRows.week(entries: entries, dates: Set(week), extra: ["snack", "breakfast"])
                == ["breakfast", "lunch", "dinner", "snack"])
    }

    @Test func theBarOffersTheRowsNotShown() {
        #expect(PlanRows.hidden(shown: ["lunch", "dinner"]) == ["breakfast", "snack"])
        #expect(PlanRows.hidden(shown: PlanRows.all) == [])
    }

    @Test func aDayHeaderAddsTheMealsThatDayLacks() throws {
        let day = [try recipeNight(date: "2026-12-07", mealType: "lunch"),
                   try recipeNight(date: "2026-12-07", mealType: "dinner")]
        #expect(PlanRows.addable(dayEntries: day) == ["breakfast", "snack"])
        #expect(PlanRows.addable(dayEntries: []) == ["breakfast", "lunch", "snack"])
    }
}

@Suite("Plan: a month cell")
struct PlanMonthCellTests {
    @Test func aCookedNightSaysCooked() throws {
        let c = PlanMonthCell(try shrimpNight(status: "cooked"))
        #expect(c.title == "Honey Walnut Shrimp night")
        #expect(c.line == .cooked)
        #expect(!c.muted)
        #expect(c.tile != nil)
    }

    @Test func aMealNightShowsItsPickAndWhetherItIsLocked() throws {
        #expect(PlanMonthCell(try shrimpNight()).line == .pick("Side: Bok choy with garlic", locked: false))
        #expect(PlanMonthCell(try shrimpNight(locked: true)).line == .pick("Side: Bok choy with garlic", locked: true))
    }

    @Test func leftoversAndNotesAreOneMutedLine() throws {
        let c = PlanMonthCell(try plainNight(date: "2026-12-25", kind: "note", title: "Holiday dinner at Grandma's"))
        #expect(c.muted)
        #expect(c.title == "Holiday dinner at Grandma's")
        #expect(c.line == nil)
        #expect(c.tile == nil)
        #expect(c.emoji == "📝")
    }

    @Test func aPlainRecipeNightHasNoLine() throws {
        #expect(PlanMonthCell(try recipeNight(date: "2026-12-11")).line == nil)
    }
}

@Suite("Plan: Reroll unlocked")
struct PlanRerollTests {
    @Test func offeredOnlyWhileAnUnlockedPickIsStillAhead() throws {
        #expect(PlanReroll.hasUnlockedPick([try shrimpNight()], today: "2026-12-07"))
        #expect(!PlanReroll.hasUnlockedPick([try shrimpNight(locked: true)], today: "2026-12-07"))
        #expect(!PlanReroll.hasUnlockedPick([try recipeNight(date: "2026-12-07")], today: "2026-12-07"))
        // An eaten night keeps what was eaten.
        #expect(!PlanReroll.hasUnlockedPick([try shrimpNight()], today: "2026-12-08"))
        #expect(!PlanReroll.hasUnlockedPick([try shrimpNight(status: "cooked")], today: "2026-12-07"))
    }

    @Test func rerollsFromTodayOnLikeTheWeb() {
        #expect(PlanReroll.window(dates: week, today: "2026-12-01") == PlanReroll.Window(start: "2026-12-07", days: 7))
        #expect(PlanReroll.window(dates: week, today: "2026-12-10") == PlanReroll.Window(start: "2026-12-10", days: 4))
        #expect(PlanReroll.window(dates: week, today: "2026-12-14") == nil)
    }

    @Test func theMenuSaysWhyRerollIsOff() throws {
        #expect(PlanReroll.blocker([try shrimpNight()], dates: week, today: "2026-12-07") == nil)
        #expect(PlanReroll.blocker([try shrimpNight(locked: true)], dates: week, today: "2026-12-07")
                == "No unlocked picks left this week")
        #expect(PlanReroll.blocker([try shrimpNight()], dates: week, today: "2026-12-14") == "This week is over")
    }
}

@Suite("Plan: Mark cooked on a past night")
struct PlanMarkCookedTests {
    // Characterizes PR C's CookDraft as the night's sheet uses it: in the household's
    // calendar, a past night sends its own date (the server would use it anyway).
    @Test func aPastNightsDraftSendsTheNightsDate() throws {
        var cal = Calendar(identifier: .gregorian)
        cal.timeZone = TimeZone(identifier: "Pacific/Auckland")!
        let night = try #require(CookDraft.date("2026-12-05", calendar: cal))
        let today = try #require(CookDraft.date("2026-12-07", calendar: cal))
        var draft = CookDraft(date: night)
        draft.taste = 4
        #expect(draft.createBody(today: today, calendar: cal) == ["date": .string("2026-12-05"), "taste": .int(4)])
    }
}

@Suite("Plan: header text")
struct PlanTextTests {
    private let tz = TimeZone(identifier: "America/Chicago")!
    private func day(_ s: String) -> Date { DateFmt.date(s, "yyyy-MM-dd", tz)! }

    @Test func weekRangeDropsTheRepeatedMonth() {
        #expect(PlanText.weekRange(day("2026-12-07"), day("2026-12-13"), tz) == "Dec 7 to 13")
        #expect(PlanText.weekRange(day("2026-11-29"), day("2026-12-05"), tz) == "Nov 29 to Dec 5")
    }

    @Test func groceryCopy() {
        #expect(PlanText.groceryButton(14) == "Grocery list · 14")
        #expect(PlanText.grocerySub(toBuy: 14, weekOffset: 0) == "14 to buy for this week")
        #expect(PlanText.grocerySub(toBuy: 1, weekOffset: 1) == "1 to buy for next week")
        #expect(PlanText.grocerySub(toBuy: 0, weekOffset: 0) == "Nothing to buy for this week")
        #expect(PlanText.grocerySub(toBuy: 3, weekOffset: 4) == "3 to buy for that week")
    }
}

@Suite("Plan: requests")
struct PlanRequestTests {
    @Test func weekPathAsksForTheGroceryCountOnlyWhenWanted() {
        #expect(MealsWeekRequest.path(start: "2026-12-06", days: nil, grocery: false) == "/api/meals/week?start=2026-12-06")
        #expect(MealsWeekRequest.path(start: "2026-12-06", days: 42, grocery: false) == "/api/meals/week?start=2026-12-06&days=42")
        #expect(MealsWeekRequest.path(start: "2026-12-06", days: nil, grocery: true) == "/api/meals/week?start=2026-12-06&grocery=1")
    }

    @Test func bodies() {
        #expect(PlanRequest.reroll(slotId: nil, index: nil) == [:])
        #expect(PlanRequest.reroll(slotId: "s3", index: 0) == ["slotId": .string("s3"), "index": .int(0)])
        #expect(PlanRequest.lock(slotId: "s3", index: 1, locked: true)
                == ["slotId": .string("s3"), "index": .int(1), "locked": .bool(true)])
        #expect(PlanRequest.planReroll(start: "2026-12-06", days: 7) == ["start": .string("2026-12-06"), "days": .int(7)])
    }

    @Test func decodesTheGroceryCountPresentNullOrAbsent() throws {
        func week(_ json: String) throws -> WaffledAPI.MealsWeekDTO {
            try WaffledAPI.decoder.decode(WaffledAPI.MealsWeekDTO.self, from: Data(json.utf8))
        }
        let on = try week(#"{"start":"2026-12-06","entries":[],"grocery":{"weekStart":"2026-12-06","toBuy":14}}"#)
        #expect(on.grocery == WaffledAPI.GroceryCountDTO(weekStart: "2026-12-06", toBuy: 14))
        // null = the Lists module is off, so the Plan hides its button.
        #expect(try week(#"{"start":"2026-12-06","entries":[],"grocery":null}"#).grocery == nil)
        #expect(try week(#"{"start":"2026-12-06","entries":[]}"#).grocery == nil)
    }

    @Test func decodesAPicksSlotIndexAndLock() throws {
        let pick = try shrimpNight(locked: true).dishes?.last
        #expect(pick?.source == "pick")
        #expect(pick?.slotId == "s3")
        #expect(pick?.pickIndex == 0)
        #expect(pick?.locked == true)
    }
}

@Suite("Plan: the Grocery list button opens the planned week's list")
@MainActor
struct PlanGroceryOpenTests {
    @Test func theListAsksForTheWeekItWasOpenedOn() {
        let grocery = WaffledAPI.ListSummary(id: "grocery", name: "Grocery", emoji: "🛒", listType: "grocery", itemCount: 14)
        #expect(ListDetailModel(list: grocery, requestedWeekStart: "2026-12-13").requestedWeekStart == "2026-12-13")
        #expect(ListDetailModel(list: grocery).requestedWeekStart == nil)
    }
}
