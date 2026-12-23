import Foundation
import Testing
@testable import Waffled

// Deleting a single event writes to the local mirror, so the server only knows once the
// upload queue drains. Refetching goals before that returns the old answer.
@Suite struct RefreshAfterUploadTests {
    private func fired(armed: Bool, _ queue: [Int?]) -> [Bool] {
        var r = RefreshAfterUpload()
        if armed { r.arm() }
        return queue.map { r.fires(pendingUploads: $0) }
    }

    @Test func waitsForTheQueueToDrainThenFiresOnce() {
        #expect(fired(armed: true, [2, 1, 0, 0]) == [false, false, true, false])
    }

    @Test func firesAtOnceWhenTheUploadAlreadyWentThrough() {
        #expect(fired(armed: true, [0]) == [true])
    }

    @Test func anUnreadableQueueIsNotADrainedOne() {
        #expect(fired(armed: true, [nil, 0]) == [false, true])
    }

    @Test func anOrdinaryUploadDoesNotRefreshGoals() {
        #expect(fired(armed: false, [1, 0]) == [false, false])
    }
}
