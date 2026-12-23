import Foundation
import Testing
@testable import Waffled

@Suite struct KioskCalendarRolloverTests {
    private let tz = TimeZone(identifier: "America/Los_Angeles")!
    private func d(_ key: String) -> Date { DateFmt.date(key, "yyyy-MM-dd", tz)! }
    private func month(_ date: Date) -> String { DateFmt.string(date, "yyyy-MM", tz) }

    @Test func aCalendarLeftOnTodayMovesToTheNewDayAndMonth() {
        let p = KioskCalendarRollover.roll(.init(selectedDay: "2026-06-30", monthAnchor: d("2026-06-30"), miniAnchor: d("2026-06-30")),
                                           from: "2026-06-30", to: "2026-07-01", tz: tz)
        #expect(p.selectedDay == "2026-07-01")
        #expect(month(p.monthAnchor) == "2026-07")
        #expect(month(p.miniAnchor) == "2026-07")
    }

    @Test func aDaySomeoneIsLookingAtStaysPut() {
        let before = KioskCalendarRollover.Position(selectedDay: "2026-06-12", monthAnchor: d("2026-06-12"), miniAnchor: d("2026-06-12"))
        let p = KioskCalendarRollover.roll(before, from: "2026-06-30", to: "2026-07-01", tz: tz)
        #expect(p.selectedDay == "2026-06-12")
        #expect(month(p.monthAnchor) == "2026-06")
    }

    @Test func aMonthBrowsedToStaysPut() {
        let before = KioskCalendarRollover.Position(selectedDay: "2026-06-30", monthAnchor: d("2026-09-15"), miniAnchor: d("2026-08-15"))
        let p = KioskCalendarRollover.roll(before, from: "2026-06-30", to: "2026-07-01", tz: tz)
        #expect(p.selectedDay == "2026-07-01")
        #expect(month(p.monthAnchor) == "2026-09")
        #expect(month(p.miniAnchor) == "2026-08")
    }

    @Test func nothingMovesOnTheSameDay() {
        let before = KioskCalendarRollover.Position(selectedDay: "2026-06-30", monthAnchor: d("2026-06-02"), miniAnchor: d("2026-06-02"))
        #expect(KioskCalendarRollover.roll(before, from: "2026-06-30", to: "2026-06-30", tz: tz) == before)
    }
}
