import Foundation
import Testing
@testable import Waffled

@MainActor @Suite struct CaptureMealDayTests {
    private let zones = ["America/Los_Angeles", "UTC", "Pacific/Auckland"].map { TimeZone(identifier: $0)! }

    @Test func aBareDayLandsOnThatDay() {
        for tz in zones {
            let d = CaptureSheet.mealDay("2026-06-12", tz: tz)
            #expect(d.map { DateFmt.string($0, "yyyy-MM-dd", tz) } == "2026-06-12", "\(tz.identifier)")
        }
    }

    // The picker draws in the device's zone while the save formats in the household's.
    @Test func aDeviceInANearbyZoneShowsTheSameDay() {
        let d = CaptureSheet.mealDay("2026-06-12", tz: TimeZone(identifier: "America/New_York")!)
        let device = TimeZone(identifier: "America/Los_Angeles")!
        #expect(d.map { DateFmt.string($0, "yyyy-MM-dd", device) } == "2026-06-12")
    }

    @Test func aFullInstantStillParses() {
        #expect(CaptureSheet.mealDay("2026-06-12T17:00:00Z", tz: DateFmt.utc) == Date(timeIntervalSince1970: 1_781_283_600))
        #expect(CaptureSheet.mealDay("2026-06-12T17:00:00.000Z", tz: DateFmt.utc) == Date(timeIntervalSince1970: 1_781_283_600))
    }

    @Test func noDayOrNonsenseIsNil() {
        #expect(CaptureSheet.mealDay(nil, tz: DateFmt.utc) == nil)
        #expect(CaptureSheet.mealDay("Friday", tz: DateFmt.utc) == nil)
    }
}
