import Foundation
import Testing
@testable import Waffled

private func pending(_ rewardId: String, for personId: String) -> WaffledAPI.RewardRedemption {
    .init(id: "r-\(rewardId)-\(personId)", rewardId: rewardId, personId: personId, personName: nil,
          personAvatar: nil, personColor: nil, title: "Movie night", emoji: nil, cost: 5,
          currency: "stars", status: "pending", decidedAt: nil, createdAt: "2026-06-01T00:00:00Z")
}

@MainActor private final class Server {
    var pending: [WaffledAPI.RewardRedemption] = []
    var down = false
    var redeems = 0
    struct Down: Error {}
    func fetch() throws -> [WaffledAPI.RewardRedemption] { if down { throw Down() }; return pending }
}

@MainActor @Suite struct PersonRedeemTests {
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

    @Test func twoQuickTapsSendOneRequest() async {
        let server = Server()
        let model = PersonOverviewModel(personId: "wally", fetchPending: { try server.fetch() })
        let give: () async -> Bool = { await MainActor.run { server.redeems += 1 }; return true }
        let first = model.redeem(give: give)
        let second = model.redeem(give: give)
        #expect(second == nil)
        _ = await first?.value
        _ = await second?.value
        #expect(server.redeems == 1)
        #expect(!model.redeeming)
    }

    @Test func onlyThisPersonsRequestsCount() async {
        let server = Server()
        server.pending = [pending("movie", for: "wally"), pending("lego", for: "ruby")]
        let model = PersonOverviewModel(personId: "wally", fetchPending: { try server.fetch() })
        #expect(model.pendingRewardIds == nil)
        await model.loadPending()
        #expect(model.pendingRewardIds == ["movie"])
    }

    @Test func aRequestWhoseReloadFailsDoesNotOfferRedeemAgain() async {
        let server = Server()
        let model = PersonOverviewModel(personId: "wally", fetchPending: { try server.fetch() })
        await model.loadPending()
        #expect(model.pendingRewardIds == [])
        let sent = model.redeem(give: { await MainActor.run { server.down = true }; return true })
        _ = await sent?.value
        #expect(model.pendingRewardIds == nil)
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
