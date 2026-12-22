import Foundation
import Testing
@testable import Waffled

// The plan-month body: blanks and empty collections are left out so the server uses its
// defaults; the three guardrail flags are always sent.
struct PlanMonthRequestTests {
    @Test func minimalRequestSendsOnlyStartAndGuardrails() {
        let body = WaffledAPI.PlanMonthRequest(
            start: "2026-12-01", weekdays: [], keepInMind: "", useUp: [],
            allowRepeats: false, repeatGapDays: 14, weekdayThemes: [:], leftovers: true).body
        #expect(body == [
            "start": .string("2026-12-01"),
            "allowRepeats": .bool(false),
            "repeatGapDays": .int(14),
            "leftovers": .bool(true),
        ])
    }

    @Test func filledRequestSendsEveryField() {
        let body = WaffledAPI.PlanMonthRequest(
            start: "2026-12-01", weekdays: [1, 3], skipDates: ["2026-12-25"], dates: ["2026-12-02"],
            cookingFor: 4, keepInMind: "no nuts", useUp: ["kale"], avoidTitles: ["Tacos"],
            allowRepeats: true, repeatGapDays: 7, weekdayThemes: ["1": "pasta"],
            weeknightMaxMin: 30, leftovers: false).body
        #expect(body["weekdays"] == .array([.int(1), .int(3)]))
        #expect(body["skipDates"] == .array([.string("2026-12-25")]))
        #expect(body["dates"] == .array([.string("2026-12-02")]))
        #expect(body["cookingFor"] == .int(4))
        #expect(body["keepInMind"] == .string("no nuts"))
        #expect(body["useUp"] == .array([.string("kale")]))
        #expect(body["avoidTitles"] == .array([.string("Tacos")]))
        #expect(body["weekdayThemes"] == .object(["1": .string("pasta")]))
        #expect(body["weeknightMaxMin"] == .int(30))
        #expect(body.count == 13)
    }
}
