import Foundation
import Testing
@testable import Waffled

// A birthday is a calendar day. The DatePicker shows and returns device-zone dates, so
// both directions have to use that zone.
@Suite struct PersonBirthdayTests {
    private let zones = ["America/Los_Angeles", "UTC", "Pacific/Auckland"].map { TimeZone(identifier: $0)! }

    private func day(_ d: Date, _ tz: TimeZone) -> DateComponents {
        Cal.gregorian(tz).dateComponents([.year, .month, .day], from: d)
    }

    @Test func thePickerShowsTheStoredDay() throws {
        for tz in zones {
            let d = try #require(PersonBirthday.parse("2015-03-09", tz: tz))
            #expect(day(d, tz) == DateComponents(year: 2015, month: 3, day: 9), "\(tz.identifier)")
        }
    }

    @Test func savingUntouchedKeepsTheDay() throws {
        for tz in zones {
            let d = try #require(PersonBirthday.parse("2015-03-09T00:00:00.000Z", tz: tz))
            #expect(PersonBirthday.format(d, tz: tz) == "2015-03-09", "\(tz.identifier)")
        }
    }

    @Test func aDayPickedLateInTheEveningIsSavedAsThatDay() {
        for tz in zones {
            let picked = Cal.gregorian(tz).date(from: DateComponents(year: 2015, month: 3, day: 9, hour: 21))!
            #expect(PersonBirthday.format(picked, tz: tz) == "2015-03-09", "\(tz.identifier)")
        }
    }

    // Beirut's clocks skip midnight when summer time starts.
    @Test func aDayWithNoMidnightStillParses() {
        let tz = TimeZone(identifier: "Asia/Beirut")!
        #expect(PersonBirthday.parse("2015-03-29", tz: tz).map { PersonBirthday.format($0, tz: tz) } == "2015-03-29")
    }

    @Test func noBirthdayIsNoDate() {
        #expect(PersonBirthday.parse(nil) == nil)
        #expect(PersonBirthday.parse("") == nil)
    }
}
