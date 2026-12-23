import Foundation
import Testing
@testable import Waffled

// A module that is switched off hides its pin; it must not lose it.
@Suite struct KioskRailPinsTests {
    private func on(except off: KioskNav...) -> (KioskNav) -> Bool { { !off.contains($0) } }

    @Test func reorderingKeepsAHiddenPinInItsPlace() {
        let raw = KioskRail.updating(raw: "meals,pantry,family", shown: [.family, .meals], isEnabled: on(except: .pantry))
        #expect(raw == "family,pantry,meals")
    }

    @Test func removingAPinKeepsTheHiddenOnes() {
        let raw = KioskRail.updating(raw: "meals,pantry,family", shown: [.family], isEnabled: on(except: .pantry))
        #expect(raw == "family,pantry")
        #expect(KioskRail.updating(raw: "meals,pantry", shown: [], isEnabled: on(except: .pantry)) == "pantry")
    }

    @Test func addingAPinKeepsTheHiddenOnes() {
        let raw = KioskRail.updating(raw: "pantry,meals", shown: [.meals, .goals], isEnabled: on(except: .pantry))
        #expect(raw == "pantry,meals,goals")
        #expect(KioskRail.pinned(raw: raw, isEnabled: on()) == [.pantry, .meals, .goals])
    }

    @Test func hiddenPinsDoNotUseUpTheFiveSlots() {
        let raw = "pantry,meals,family,goals,lists,photos"
        #expect(KioskRail.pinned(raw: raw, isEnabled: on(except: .pantry)) == [.meals, .family, .goals, .lists, .photos])
    }

    @Test func everyEnabledPageIsOnTheRailOrInMoreNeverBothOrNeither() {
        let raw = "pantry,meals,family,goals,lists,photos"
        for enabled in [on(), on(except: .pantry), on(except: .meals, .photos)] {
            let shown = KioskRail.pinned(raw: raw, isEnabled: enabled)
            let more = KioskRail.overflow(raw: raw, isEnabled: enabled)
            #expect(shown.count <= KioskRail.maxItems)
            #expect(Set(shown).isDisjoint(with: more))
            #expect(Set(shown).union(more) == Set(KioskRail.choosable.filter(enabled)))
        }
    }
}
