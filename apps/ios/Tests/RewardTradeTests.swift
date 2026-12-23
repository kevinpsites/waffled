import Foundation
import Testing
@testable import Waffled

@Suite struct RewardTradeTests {
    @Test func tradeIsOfferedOnlyToThoseWhoMaySpend() {
        #expect(RewardSpending.offersTrade(hasConversions: true, maySpend: true))
        #expect(!RewardSpending.offersTrade(hasConversions: true, maySpend: false))
        #expect(!RewardSpending.offersTrade(hasConversions: false, maySpend: true))
    }
}
