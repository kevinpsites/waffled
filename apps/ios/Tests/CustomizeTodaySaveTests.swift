import Foundation
import Testing
@testable import Waffled

@MainActor @Suite struct CustomizeTodaySaveTests {
    private struct Down: Error {}

    @Test func aFailedSaveReportsAndDoesNotCountAsSaved() async {
        var saved = 0
        let message = await CustomizeTodaySheet.attempt({ throw Down() }, onSaved: { saved += 1 })
        #expect(message != nil)
        #expect(saved == 0)
    }

    @Test func aSuccessfulSaveReloadsAndReportsNothing() async {
        var saved = 0
        let message = await CustomizeTodaySheet.attempt({}, onSaved: { saved += 1 })
        #expect(message == nil)
        #expect(saved == 1)
    }
}
