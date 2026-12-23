import Foundation
import Testing
@testable import Waffled

private func inst(_ title: String) -> WaffledAPI.ChoreInstanceDTO {
    let obj: [String: Any] = ["id": title, "choreId": title, "choreTitle": title, "status": "pending",
                              "rewardAmount": 0, "requiresApproval": false, "requiresPhoto": false, "streak": 0]
    return try! JSONDecoder().decode(WaffledAPI.ChoreInstanceDTO.self, from: JSONSerialization.data(withJSONObject: obj))
}

private struct Down: Error {}

@MainActor private final class Gate {
    var waiter: CheckedContinuation<Void, Never>?
    func wait() async { await withCheckedContinuation { waiter = $0 } }
}

@MainActor @Suite struct ChoresDayLoadTests {
    @Test func aDayThatFailsToLoadShowsNoneOfThePreviousDaysChores() async {
        let model = ChoresModel(date: "2026-06-01") { day in
            if day != "2026-06-01" { throw Down() }
            return [inst("Dishes")]
        }
        await model.load()
        #expect(model.instances.map(\.id) == ["Dishes"])
        await model.shift(1)
        #expect(model.date == "2026-06-02")
        #expect(model.instances.isEmpty)
        #expect(model.error)
    }

    @Test func aFailedRefreshOfTheSameDayKeepsItsChores() async {
        var down = false
        let model = ChoresModel(date: "2026-06-01") { _ in
            if down { throw Down() }
            return [inst("Dishes")]
        }
        await model.load()
        down = true
        await model.load()
        #expect(model.instances.map(\.id) == ["Dishes"])
        #expect(model.error)
    }

    @Test func aSlowAnswerForADayAlreadyLeftIsIgnored() async {
        let gate = Gate()
        let model = ChoresModel(date: "2026-06-01") { day in
            if day == "2026-06-01" { await gate.wait() }
            return [inst(day)]
        }
        let slow = Task { await model.load() }
        while gate.waiter == nil { await Task.yield() }
        await model.shift(1)
        gate.waiter?.resume()
        await slow.value
        #expect(model.instances.map(\.id) == ["2026-06-02"])
        #expect(!model.loading)
    }
}
