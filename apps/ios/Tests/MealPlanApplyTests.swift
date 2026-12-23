import Foundation
import Testing
@testable import Waffled

/// What "Plan my week/month & build list" actually sends, as data.
///
/// The week-derivation used to live inline in each sheet's `apply()`, which meant the only
/// tests possible were of `GroceryWeeks.weekStarts` in isolation — nothing asserted that an
/// apply *issues* those rebuilds. A code review found the consequence: reverting either
/// sheet to a single `rebuildGroceryFromWeek(weekStart: monthStart)` left every iOS test
/// green, restoring the exact bug this branch set out to fix.
///
/// So the decision is a value now, the way `MealPlanSwap.writes` already does it for drags,
/// and the sheets are dumb executors of it. Mirrors that file's FakeMealServer pattern.
@Suite struct MealPlanApplyTests {

    private func card(_ date: String, _ title: String, recipeId: String? = nil) -> WaffledAPI.PlanCardDTO {
        WaffledAPI.PlanCardDTO(date: date, mealType: "dinner", title: title, recipeId: recipeId,
                               emoji: nil, minutes: 30, servings: 4, note: nil)
    }

    private func rebuilds(_ ops: [MealPlanApply.Op]) -> [String] {
        ops.compactMap { if case let .rebuild(week) = $0 { return week } else { return nil } }
    }
    private func writes(_ ops: [MealPlanApply.Op]) -> [String] {
        ops.compactMap { if case let .set(date, _, _, _, _) = $0 { return date } else { return nil } }
    }
    private func clears(_ ops: [MealPlanApply.Op]) -> [String] {
        ops.compactMap { if case let .clear(date, _) = $0 { return date } else { return nil } }
    }

    // MARK: month

    /// The original bug, now unrevertable without failing here: a month is 4–6 grocery
    /// weeks and a rebuild covers exactly one, so one call leaves the rest never shopped
    /// for. Wednesdays across September 2026 — four distinct weeks under either cut.
    @Test func aMonthRebuildsEveryWeekItTouches() {
        let ops = MealPlanApply.month(
            suggestions: ["2026-09-02", "2026-09-09", "2026-09-16", "2026-09-23"].map { card($0, "Dish \($0)") },
            plannedDates: [], dirty: [], skipped: [], firstDay: .sunday
        )
        #expect(rebuilds(ops) == ["2026-08-30", "2026-09-06", "2026-09-13", "2026-09-20"])
    }

    /// Ordering is not cosmetic: a rebuild reads the plan back off the server, so one
    /// issued before its night is written builds the list from the OLD plan.
    @Test func everyWriteHappensBeforeAnyRebuild() {
        let ops = MealPlanApply.month(
            suggestions: ["2026-09-02", "2026-09-09"].map { card($0, "Dish \($0)") },
            plannedDates: ["2026-09-16"], dirty: [], skipped: ["2026-09-16"], firstDay: .sunday
        )
        let firstRebuild = ops.firstIndex { if case .rebuild = $0 { return true } else { return false } }
        let lastMutation = ops.lastIndex {
            switch $0 { case .set, .placeholder, .schedulePlate, .clear: return true; case .rebuild: return false }
        }
        #expect(firstRebuild != nil && lastMutation != nil)
        #expect(lastMutation! < firstRebuild!)
    }

    /// A night the user skipped that WAS planned has to be cleared — and its week rebuilt,
    /// or its shopping stays on the list for a dinner nobody is cooking.
    @Test func aSkippedNightIsClearedAndItsWeekStillRebuilt() {
        let ops = MealPlanApply.month(
            suggestions: [card("2026-09-02", "Kept")],
            plannedDates: ["2026-09-16"], dirty: [], skipped: ["2026-09-16"], firstDay: .sunday
        )
        #expect(clears(ops) == ["2026-09-16"])
        #expect(rebuilds(ops).contains("2026-09-13"))   // the cleared night's week
        #expect(rebuilds(ops).contains("2026-08-30"))   // the written night's week
    }

    /// Skipping a planned night and then planning again brings the night back on screen; a
    /// night the review shows must never be cleared.
    @Test func aSkippedNightThatIsBackInTheReviewIsNotCleared() {
        let ops = MealPlanApply.month(
            suggestions: [card("2026-09-16", "Back again")],
            plannedDates: ["2026-09-16"], dirty: [], skipped: ["2026-09-16"], firstDay: .sunday
        )
        #expect(ops.isEmpty)
    }

    /// A night that was already planned and wasn't edited is left alone — rewriting it
    /// would be pointless traffic, and its groceries are already on the list.
    @Test func anUntouchedExistingNightIsNotRewritten() {
        let ops = MealPlanApply.month(
            suggestions: [card("2026-09-02", "Already there"), card("2026-09-09", "New")],
            plannedDates: ["2026-09-02"], dirty: [], skipped: [], firstDay: .sunday
        )
        #expect(writes(ops) == ["2026-09-09"])
        #expect(rebuilds(ops) == ["2026-09-06"])
    }

    /// ...unless it was edited, in which case it is written and its week rebuilt.
    @Test func anEditedExistingNightIsRewritten() {
        let ops = MealPlanApply.month(
            suggestions: [card("2026-09-02", "Changed my mind")],
            plannedDates: ["2026-09-02"], dirty: ["2026-09-02"], skipped: [], firstDay: .sunday
        )
        #expect(writes(ops) == ["2026-09-02"])
        #expect(rebuilds(ops) == ["2026-08-30"])
    }

    /// A recipe-backed card sends its id and no title; a free-text card sends the reverse.
    /// Sending both is what made a picked recipe land as a plain string.
    @Test func aRecipeCardSendsItsIdAndAFreeTextCardItsTitle() {
        let ops = MealPlanApply.month(
            suggestions: [card("2026-09-02", "Tacos", recipeId: "r1"), card("2026-09-03", "Leftovers")],
            plannedDates: [], dirty: [], skipped: [], firstDay: .sunday
        )
        #expect(ops.contains(.set(date: "2026-09-02", mealType: "dinner", recipeId: "r1", title: nil)))
        #expect(ops.contains(.set(date: "2026-09-03", mealType: "dinner", recipeId: nil, title: "Leftovers")))
    }

    /// The server's already-planned cards carry no kind, line or cook, so a planned night
    /// dragged in the review would be rewritten without them.
    @Test func aPlannedNightDraggedInTheReviewKeepsItsKindLineAndCook() {
        let jerry = WaffledAPI.WeekEntryDTO.Cook(personId: "p1", name: "Jerry", avatarEmoji: nil, colorHex: nil)
        var out = WaffledAPI.WeekEntryDTO(id: "a", date: "2026-09-02", mealType: "dinner", title: "Date night",
                                          recipeId: nil, recipe: nil, cook: nil)
        out.kind = "eating_out"
        out.detail = "Monk’s Café"
        let tacos = WaffledAPI.WeekEntryDTO(id: "b", date: "2026-09-03", mealType: "dinner", title: nil,
                                            recipeId: "r1", recipe: nil, cook: jerry)
        let cards = MealPlanApply.describing([card("2026-09-02", "Date night"), card("2026-09-03", "Tacos", recipeId: "r1")],
                                             from: [out, tacos])
        let ops = MealPlanApply.month(
            suggestions: MealPlanApply.swapDishes(cards, "2026-09-02", "2026-09-03"),
            plannedDates: ["2026-09-02", "2026-09-03"], dirty: ["2026-09-02", "2026-09-03"], skipped: [], firstDay: .sunday
        )
        #expect(ops.contains(.placeholder(date: "2026-09-03", mealType: "dinner", kind: "eating_out",
                                          title: "Date night", detail: "Monk’s Café")))
        #expect(ops.contains(.set(date: "2026-09-02", mealType: "dinner", recipeId: "r1", title: nil, cookPersonId: "p1")))
    }

    /// The planner behind the sheet may be out of date; its line belongs to another dish then.
    @Test func aNightThatChangedSinceIsNotDescribedFromTheOldOne() {
        var old = WaffledAPI.WeekEntryDTO(id: "a", date: "2026-09-02", mealType: "dinner", title: "Date night",
                                          recipeId: nil, recipe: nil, cook: nil)
        old.kind = "eating_out"
        let cards = MealPlanApply.describing([card("2026-09-02", "Tacos", recipeId: "r1")], from: [old])
        #expect(cards == [card("2026-09-02", "Tacos", recipeId: "r1")])
    }

    // MARK: planning again around locked nights

    /// Planning the month again drafts around a locked night: its card stays, whether the
    /// server drafted over it or sent back what was planned there before the edit.
    @Test func planningTheMonthAgainKeepsLockedNights() {
        let out = MealPlanApply.replanned(
            drafted: [card("2026-09-02", "New A"), card("2026-09-03", "New B")],
            existing: [card("2026-09-04", "Planned"), card("2026-09-07", "Was here")],
            current: [card("2026-09-02", "Loved it"), card("2026-09-03", "Meh"), card("2026-09-04", "My edit"), card("2026-09-07", "Was here")],
            locked: ["2026-09-02", "2026-09-04"], plannedDates: ["2026-09-04", "2026-09-07"], dirty: ["2026-09-04"]
        )
        #expect(out.cards.map(\.title) == ["Loved it", "New B", "My edit", "Was here"])
        // The locked edit still has to be written over what is planned there.
        #expect(out.dirty.contains("2026-09-04"))
        #expect(!out.dirty.contains("2026-09-07"))
    }

    /// A drafted night that got planned elsewhere meanwhile: the locked card wins and is written.
    @Test func aLockedDraftIsWrittenOverANightPlannedSince() {
        let out = MealPlanApply.replanned(
            drafted: [], existing: [card("2026-09-02", "Someone else’s")], current: [card("2026-09-02", "Loved it")],
            locked: ["2026-09-02"], plannedDates: [], dirty: []
        )
        let ops = MealPlanApply.month(suggestions: out.cards, plannedDates: ["2026-09-02"], dirty: out.dirty,
                                      skipped: [], firstDay: .sunday)
        #expect(out.cards.map(\.title) == ["Loved it"])
        #expect(writes(ops) == ["2026-09-02"])
    }

    @Test func planningTheWeekAgainLeavesLockedNightsOut() {
        let cards = [card("2026-09-07", "Loved it"), card("2026-09-08", "Meh")]
        let days: Set = ["2026-09-07", "2026-09-08", "2026-09-09"]
        #expect(MealPlanApply.nightsToDraft(days, current: cards, locked: ["2026-09-07"], mealType: "dinner")
                == ["2026-09-08", "2026-09-09"])
        // A locked dinner doesn't stand in the way of planning lunches.
        #expect(MealPlanApply.nightsToDraft(days, current: cards, locked: ["2026-09-07"], mealType: "lunch") == days.sorted())
    }

    // MARK: running it

    /// One night that won't save doesn't stop the others, and the weeks that did change still
    /// get their shopping. The caller learns which nights to keep on screen.
    @MainActor
    @Test func aFailedNightIsReportedAndTheRestStillSave() async {
        let ops = MealPlanApply.month(
            suggestions: ["2026-09-02", "2026-09-09"].map { card($0, "Dish \($0)") },
            plannedDates: ["2026-09-16"], dirty: [], skipped: ["2026-09-16"], firstDay: .sunday
        )
        var sent: [MealPlanApply.Op] = []
        let result = await MealPlanApply.run(ops) { op in
            sent.append(op)
            return op.night != "2026-09-02"
        }
        #expect(result.unsaved == ["2026-09-02"])
        #expect(result.saved == ["2026-09-09", "2026-09-16"])
        #expect(sent == ops)
    }

    /// Nothing changed, so rebuilding would only un-tick a shopper's list.
    @MainActor
    @Test func whenNothingSavesNoListIsRebuilt() async {
        let ops = MealPlanApply.week(suggestions: [card("2026-09-07", "Dish")], firstDay: .monday)
        var sent: [MealPlanApply.Op] = []
        let result = await MealPlanApply.run(ops) { op in sent.append(op); return false }
        #expect(result.unsaved == ["2026-09-07"])
        #expect(rebuilds(sent).isEmpty)
    }

    /// The connection drops halfway: a night saves, then another and every rebuild fail.
    /// Trying again sends only the unsaved night, but the saved one's week is still owed.
    @MainActor
    @Test func aRebuildThatFailedIsOwedToTheNextTry() async {
        let first = MealPlanApply.week(suggestions: ["2026-09-07", "2026-09-14"].map { card($0, "Dish") }, firstDay: .monday)
        let result = await MealPlanApply.run(first) { $0.night == "2026-09-07" }
        #expect(result.unbuilt == ["2026-09-07", "2026-09-14"])

        let retry = MealPlanApply.week(suggestions: [card("2026-09-14", "Dish")], firstDay: .monday)
        var sent: [MealPlanApply.Op] = []
        let again = await MealPlanApply.run(retry, owed: result.unbuilt) { op in sent.append(op); return true }
        #expect(rebuilds(sent).sorted() == ["2026-09-07", "2026-09-14"])
        #expect(again.unbuilt.isEmpty)
    }

    /// A list that didn't rebuild isn't a night that didn't save.
    @MainActor
    @Test func aFailedRebuildIsNotAnUnsavedNight() async {
        let ops = MealPlanApply.week(suggestions: [card("2026-09-07", "Dish")], firstDay: .monday)
        let result = await MealPlanApply.run(ops) { $0.night != nil }
        #expect(result.unsaved.isEmpty)
    }

    @Test func theNoticeCountsTheNights() {
        #expect(MealPlanApply.unsavedNotice(1) == "One night didn’t save. Check your connection and try again.")
        #expect(MealPlanApply.unsavedNotice(3) == "3 nights didn’t save. Check your connection and try again.")
    }

    @Test func onlyA404MeansTheNightWasAlreadyEmpty() {
        #expect(WaffledAPI.APIError.http(404, "").isNotFound)
        #expect(!WaffledAPI.APIError.http(500, "").isNotFound)
    }

    // MARK: week

    /// A week of planning is usually one grocery week — but the planner grid snaps to the
    /// DEVICE's first day while the list is keyed by the HOUSEHOLD's, so a Sun–Sat grid can
    /// straddle two household weeks. Both get built.
    @Test func aWeekThatStraddlesTwoHouseholdWeeksBuildsBoth() {
        let ops = MealPlanApply.week(
            suggestions: ["2026-09-06", "2026-09-07"].map { card($0, "Dish \($0)") },
            firstDay: .monday
        )
        #expect(rebuilds(ops) == ["2026-08-31", "2026-09-07"])
    }

    @Test func aWeekWritesEveryDraftedNight() {
        let ops = MealPlanApply.week(
            suggestions: ["2026-09-07", "2026-09-08"].map { card($0, "Dish \($0)") },
            firstDay: .monday
        )
        #expect(writes(ops) == ["2026-09-07", "2026-09-08"])
        #expect(rebuilds(ops) == ["2026-09-07"])
    }

    /// Nothing drafted means nothing sent — not a stray rebuild of the current week.
    @Test func anEmptyPlanSendsNothing() {
        #expect(MealPlanApply.week(suggestions: [], firstDay: .sunday).isEmpty)
        #expect(MealPlanApply.month(suggestions: [], plannedDates: [], dirty: [], skipped: [], firstDay: .sunday).isEmpty)
    }

    /// Unknown preference → cover both cuts, same rule as GroceryWeeks.
    @Test func anUnknownPreferenceCoversBothCuts() {
        let ops = MealPlanApply.week(suggestions: [card("2026-09-09", "Dish")], firstDay: nil)
        #expect(rebuilds(ops) == ["2026-09-06", "2026-09-07"])
    }
}
