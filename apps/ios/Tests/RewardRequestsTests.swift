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

@MainActor @Suite struct RewardRequestsTests {
    @Test func twoQuickTapsSendOneRequest() async {
        let server = Server()
        let requests = RewardRequests(fetchPending: { try server.fetch() })
        let first = requests.redeem({ server.redeems += 1 }, then: { _ in })
        let second = requests.redeem({ server.redeems += 1 }, then: { _ in })
        #expect(second == nil)
        await first?.value
        #expect(server.redeems == 1)
        #expect(!requests.sending)
    }

    @Test func redeemStaysBusyWhileTheCallerReloads() async {
        let requests = RewardRequests(fetchPending: { [] })
        var busyDuringReload = false
        await requests.redeem({}, then: { _ in busyDuringReload = requests.sending })?.value
        #expect(busyDuringReload)
    }

    // The shop keeps one instance while the person tabs switch under it.
    @Test func eachPersonSeesOnlyTheirOwnRequests() async {
        let server = Server()
        server.pending = [pending("movie", for: "wally"), pending("lego", for: "ruby")]
        let requests = RewardRequests(fetchPending: { try server.fetch() })
        #expect(requests.pendingRewardIds(for: "wally") == nil)
        await requests.load()
        #expect(requests.pendingRewardIds(for: "wally") == ["movie"])
        #expect(requests.pendingRewardIds(for: "ruby") == ["lego"])
        #expect(requests.pendingRewardIds(for: "mom") == [])
    }

    @Test func aRequestWhoseReloadFailsDoesNotOfferRedeemAgain() async {
        let server = Server()
        let requests = RewardRequests(fetchPending: { try server.fetch() })
        await requests.load()
        #expect(requests.pendingRewardIds(for: "wally") == [])
        await requests.redeem({ server.down = true }, then: { _ in })?.value
        #expect(requests.pendingRewardIds(for: "wally") == nil)
    }

    private func outcome(_ give: @escaping () async throws -> Void) async -> String? {
        var shown: String?
        await RewardRequests(fetchPending: { [] }).redeem(give, then: { shown = $0 })?.value
        return shown
    }

    @Test func aRefusalShowsWhatTheServerSaid() async {
        for said in ["This reward is already waiting for approval.", "not enough stars"] {
            let body = #"{"error":"Conflict","message":"\#(said)"}"#
            #expect(await outcome { throw WaffledAPI.APIError.http(409, body) } == said)
        }
    }

    @Test func aDroppedConnectionStillSaysToCheckIt() async {
        let shown = await outcome { throw URLError(.notConnectedToInternet) }
        #expect(shown?.contains("Check your connection") == true)
    }

    @Test func successHasNothingToExplain() async {
        #expect(await outcome {} == nil)
    }
}
