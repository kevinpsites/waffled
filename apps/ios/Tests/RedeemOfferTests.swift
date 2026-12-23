import Foundation
import Testing
@testable import Waffled

@Suite struct RedeemOfferTests {
    private func offer(_ pending: Set<String>?, maySpend: Bool = true, affordable: Bool = true,
                       sending: Bool = false) -> RedeemOffer {
        RewardSpending.redeemOffer(rewardId: "movie", maySpend: maySpend, affordable: affordable,
                                   pending: pending, sending: sending)
    }

    @Test func redeemWaitsUntilPendingRequestsAreKnown() {
        #expect(offer(nil) == .unavailable)
        #expect(offer([]) == .offer)
    }

    @Test func aRequestStillWaitingReplacesRedeem() {
        #expect(offer(["movie"]) == .waiting)
        #expect(offer(["movie"], affordable: false) == .waiting)
        #expect(offer(["other"]) == .offer)
    }

    @Test func redeemIsBusyWhileOneIsBeingSent() {
        #expect(offer([], sending: true) == .sending)
        #expect(offer(nil, sending: true) == .sending)
    }

    @Test func redeemNeedsPermissionAndEnoughStars() {
        #expect(offer([], maySpend: false) == .unavailable)
        #expect(offer(["movie"], maySpend: false) == .unavailable)
        #expect(offer([], affordable: false) == .unavailable)
    }
}

@Suite struct RewardSpendingTests {
    @Test func youMaySpendYourOwnBalanceOrAnyoneIfYouManageRewards() {
        #expect(RewardSpending.maySpend(personId: "wally", currentPersonId: "wally", canManageRewards: false))
        #expect(RewardSpending.maySpend(personId: "wally", currentPersonId: "mom", canManageRewards: true))
        #expect(!RewardSpending.maySpend(personId: "wally", currentPersonId: "ruby", canManageRewards: false))
        #expect(!RewardSpending.maySpend(personId: "wally", currentPersonId: nil, canManageRewards: false))
    }
}
