import Foundation
import Testing
@testable import Waffled

@Suite struct GoalCopyTests {
    @Test func theRestOfAListDoesNotSayGoalsTwice() {
        #expect(GoalCopy.moreTitle(listName: "Family goals") == "More Family goals · A–Z")
        #expect(GoalCopy.moreTitle(listName: "Goals") == "More Goals · A–Z")
        #expect(GoalCopy.moreTitle(listName: "Wally") == "More Wally goals · A–Z")
        #expect(GoalCopy.moreTitle(listName: nil) == "More goals · A–Z")
    }

    @Test func countsAgreeWithTheirNoun() {
        #expect(GoalCopy.count(1, "goal") == "1 goal")
        #expect(GoalCopy.count(0, "goal") == "0 goals")
        #expect(GoalCopy.count(1, "active day") == "1 active day")
        #expect(GoalCopy.count(12, "active day") == "12 active days")
    }

    @Test func oneOfAUnitIsSingular() {
        #expect(GoalUnit.suffix("hours", for: 1) == " hour")
        #expect(GoalUnit.suffix("hours", for: 1.5) == " hours")
        #expect(GoalUnit.suffix("hours", for: 0) == " hours")
        #expect(GoalUnit.suffix("hours", for: nil) == " hours")
        #expect(GoalUnit.suffix("mi", for: 1) == " mi")
        #expect(GoalUnit.suffix(nil, for: 1) == "")
    }

    @Test func singularHandlesTheUnitsPeopleType() {
        let pairs = ["books": "book", "miles": "mile", "glasses": "glass", "exercises": "exercise",
                     "dishes": "dish", "boxes": "box", "stories": "story", "movies": "movie",
                     "calories": "calorie", "class": "class", "s": "s", "Hours": "Hour"]
        for (many, one) in pairs { #expect(GoalUnit.singular(many) == one, "\(many)") }
    }

    @Test func targetsAgreeWithTheTargetNotTheProgress() {
        #expect(GoalDisplay.weekPlanAmount(.init(weekStart: "2026-06-01", target: 1, done: 0, current: true), unit: "hours") == "0 of 1 hour")
        #expect(GoalDisplay.weekPlanAmount(.init(weekStart: "2026-06-01", target: 3, done: 1, current: true), unit: "hours") == "1 of 3 hours")
    }

    @Test func theWeeklyRecapAgreesWithItsTarget() {
        let one = WaffledAPI.PlanningRecapWeekTarget(goalId: "g", title: "Outside", emoji: nil, unit: "hours", target: 1, done: 0)
        #expect(PlanningRecapText.targetLine(one) == "0 of 1 hour")
    }

    @Test func theNewGoalPreviewNamesWhatItCounts() {
        func preview(_ type: String, target: String = "", unit: String = "", per: String = "5", period: String = "week") -> String {
            GoalCopy.previewProgress(goalType: type, target: target, unit: unit, habitPer: per, habitPeriod: period)
        }
        #expect(preview("habit") == "0 of 5 this week · just getting started")
        #expect(preview("habit", target: "1000", unit: "hours", per: "1", period: "day") == "0 of 1 today · just getting started")
        #expect(preview("habit", per: "") == "Just getting started")
        #expect(preview("total", target: "1000", unit: " hours ") == "0 of 1000 hours · just getting started")
        #expect(preview("count", target: "12") == "0 of 12 · just getting started")
        #expect(preview("count", target: "1", unit: "books") == "0 of 1 book · just getting started")
        #expect(preview("total", unit: "hours") == "Just getting started")
    }
}
