import Foundation
import Testing
@testable import Waffled

// Cook mode's finish (docs/product/cookbook-redesign-plan.md, PR E): the last-step button,
// the dish tabs' progress, and the ONE cook-logging path per mode. Logging a night and its
// recipes both would double-count `cookedCount`.

private func step(_ n: Int) -> WaffledAPI.RecipeStepDTO {
    WaffledAPI.RecipeStepDTO(stepNumber: n, instruction: "Step \(n)", ingredients: [], timerSeconds: nil, note: nil)
}

private func dish(_ id: String, steps: Int = 3) -> CookDish {
    CookDish(id: id, title: id.capitalized, role: nil, steps: (1...steps).map(step), ingredients: [])
}

private func plate(_ ids: [String], entryId: String? = nil) -> CookSession {
    CookSession(plateId: "m1", title: "Shrimp night", dishes: ids.map { dish($0) }, entryId: entryId)!
}

@Suite struct CookFinishButtonTests {
    @Test func beforeTheLastStepItIsNext() {
        let s = plate(["shrimp", "rice"])
        #expect(s.primaryAction == .next)
    }

    @Test func aLoneRecipesLastStepMarksItCooked() {
        var s = CookSession(plateId: nil, title: "Ragu", dishes: [dish("ragu")])!
        s.index = 2
        #expect(s.primaryAction == .markCooked)
    }

    @Test func aPlateMovesOnUntilTheLastUnfinishedDish() {
        var s = plate(["shrimp", "rice", "bokchoy"])
        s.index = 2
        #expect(s.primaryAction == .nextDish)
        let moved = s.finishDish()
        #expect(moved)
        #expect(s.activeDishId == "rice")
        s.index = 2
        #expect(s.primaryAction == .nextDish)
        _ = s.finishDish()
        #expect(s.activeDishId == "bokchoy")
        s.index = 2
        #expect(s.primaryAction == .markCooked)
    }

    /// Done dishes are skipped, wrapping round to one before the current tab.
    @Test func nextDishSkipsFinishedOnesAndWraps() {
        var s = plate(["shrimp", "rice", "bokchoy"])
        _ = s.activate("bokchoy")
        s.index = 2
        _ = s.finishDish()
        #expect(s.activeDishId == "shrimp")
        _ = s.activate("rice")
        s.index = 2
        _ = s.finishDish()
        #expect(s.activeDishId == "shrimp")
        s.index = 2
        #expect(s.primaryAction == .markCooked)
    }
}

@Suite struct CookTabStatusTests {
    @Test func untouchedDishesAreNotStarted() {
        let s = plate(["shrimp", "rice"])
        #expect(s.status(of: "shrimp") == "step 1 of 3")
        #expect(s.status(of: "rice") == "not started")
    }

    @Test func aVisitedDishShowsItsStep() {
        var s = plate(["shrimp", "rice"])
        _ = s.activate("rice")
        s.index = 1
        #expect(s.status(of: "rice") == "step 2 of 3")
    }

    @Test func aFinishedDishIsDone() {
        var s = plate(["shrimp", "rice"])
        s.index = 2
        _ = s.finishDish()
        #expect(s.status(of: "shrimp") == "✓ done")
    }
}

@Suite struct CookLogTargetTests {
    @Test func aNightLogsOnceThroughTheNight() {
        #expect(plate(["shrimp", "rice"], entryId: "e1").logTarget == .night("e1"))
        let recipeNight = CookSession(plateId: nil, title: "Ragu", dishes: [dish("ragu")], entryId: "e2")!
        #expect(recipeNight.logTarget == .night("e2"))
    }

    @Test func aRecipeOnItsOwnLogsTheRecipe() {
        #expect(CookSession(plateId: nil, title: "Ragu", dishes: [dish("ragu")])!.logTarget == .recipes(["ragu"]))
    }

    @Test func aMealFromTheCookbookLogsEachDish() {
        #expect(plate(["shrimp", "rice"]).logTarget == .recipes(["shrimp", "rice"]))
    }
}

@Suite struct LastCookNoteTests {
    private func cooks(_ json: String) throws -> [WaffledAPI.RecipeCookDTO] {
        try WaffledAPI.decoder.decode(WaffledAPI.RecipeCooksResponse.self, from: Data(json.utf8)).cooks
    }

    @Test func theNewestNonEmptyNoteWins() throws {
        let list = try cooks("""
        {"cooks":[{"id":"c3","cookedOn":"2026-11-30","note":"  ","taste":4,"filling":null,"cost":null},
                  {"id":"c2","cookedOn":"2026-10-30","note":"Fried too long, shrimp got tough.","taste":3,"filling":null,"cost":null},
                  {"id":"c1","cookedOn":"2026-10-02","note":"Great","taste":5,"filling":null,"cost":null}]}
        """)
        let note = try #require(CookNotes.latest(list))
        #expect(note.text == "Fried too long, shrimp got tough.")
        #expect(note.cookedOn == "2026-10-30")
    }

    @Test func noNoteNoCard() throws {
        let list = try cooks("""
        {"cooks":[{"id":"c3","cookedOn":"2026-11-30","note":null,"taste":4,"filling":null,"cost":null}]}
        """)
        #expect(CookNotes.latest(list) == nil)
    }
}
