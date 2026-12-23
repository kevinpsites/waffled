import Foundation
import Testing
@testable import Waffled

@MainActor @Suite struct ChoreRewardFieldsTests {
    @Test func someoneWhoCannotSetRewardsSendsNoRewardFields() {
        #expect(ChoreEditSheet.rewardFields(canSetReward: false, amount: 3, currency: "stars").isEmpty)
        #expect(ChoreEditSheet.rewardFields(canSetReward: false, amount: 0, currency: nil).isEmpty)
    }

    @Test func aManagerSendsTheAmountAndAChosenCurrency() {
        #expect(ChoreEditSheet.rewardFields(canSetReward: true, amount: 3, currency: "gems").keys.sorted()
                == ["rewardAmount", "rewardCurrency"])
        #expect(ChoreEditSheet.rewardFields(canSetReward: true, amount: 0, currency: nil).keys.sorted()
                == ["rewardAmount"])
    }
}
