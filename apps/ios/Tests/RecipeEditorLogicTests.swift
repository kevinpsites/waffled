import Foundation
import Testing
@testable import Waffled

// The recipe editor covers every field the recipe page shows: course (replacing the
// free-text meal type), real collections (replacing the free-text source folder) and the
// source. Mirrors apps/web/src/kiosk/RecipeEditor.fields.test.tsx.

@Suite struct RecipeEditorCourseTests {
    @Test func aMealTypeThatNamesACourseMapsToIt() {
        #expect(RecipeEditLogic.course(fromMealType: "side") == "side")
        #expect(RecipeEditLogic.course(fromMealType: "Dessert") == "dessert")
        #expect(RecipeEditLogic.course(fromMealType: "snack") == "snack")
        #expect(RecipeEditLogic.course(fromMealType: "full-meal") == "main")
        #expect(RecipeEditLogic.course(fromMealType: "main") == "main")
    }

    @Test func aMealTypeThatNamesNoCourseMapsToNothing() {
        #expect(RecipeEditLogic.course(fromMealType: "dinner") == nil)
        #expect(RecipeEditLogic.course(fromMealType: nil) == nil)
        #expect(RecipeEditLogic.course(fromMealType: "") == nil)
    }

    @Test func theEditorStartsFromTheSavedCourseElseMain() {
        #expect(RecipeEditLogic.initialCourse(course: "side", mealType: "full-meal") == "side")
        #expect(RecipeEditLogic.initialCourse(course: nil, mealType: "dessert") == "dessert")
        #expect(RecipeEditLogic.initialCourse(course: nil, mealType: nil) == "main")
        #expect(RecipeEditLogic.initialCourse(course: "appetizer", mealType: nil) == "main")
    }

    /// Meal type and the free-text collection are ingest provenance now: never sent, so an
    /// edit can't clear them.
    @Test func theDetailsBodySendsCourseAndNeverTheLegacyFields() {
        let body = RecipeEditLogic.detailsBody(meta: ["cuisine": "Thai", "mealType": "dinner", "collection": "Old", "base": " "], course: "side")
        #expect(body["course"] == .string("side"))
        #expect(body["cuisine"] == .string("Thai"))
        #expect(body["base"] == .null)
        #expect(body["mealType"] == nil)
        #expect(body["collection"] == nil)
    }
}

@Suite struct RecipeEditorCollectionsTests {
    @Test func aNewRecipeAlwaysSendsItsCollections() {
        #expect(RecipeEditLogic.collectionFields(creating: true, selected: [], loaded: []) == ["collectionIds": .array([])])
        #expect(RecipeEditLogic.collectionFields(creating: true, selected: ["c1"], loaded: []) == ["collectionIds": .array([.string("c1")])])
    }

    /// The recipe page changes membership on its own, so an untouched edit leaves it alone.
    @Test func anEditSendsCollectionsOnlyWhenChanged() {
        #expect(RecipeEditLogic.collectionFields(creating: false, selected: ["c2", "c1"], loaded: ["c1", "c2"]) == [:])
        #expect(RecipeEditLogic.collectionFields(creating: false, selected: ["c1"], loaded: ["c1", "c2"]) == ["collectionIds": .array([.string("c1")])])
    }
}

@Suite struct RecipeEditorPhotoTests {
    private func fields(_ link: String, loaded: String? = nil, key: String? = nil) -> [String: JSONValue] {
        RecipeEditLogic.photoFields(link: link, loadedLink: loaded, storageKey: key, contentType: key.map { _ in "image/jpeg" })
    }

    @Test func aPastedLinkReplacesTheUploadedPhoto() {
        let sent: [String: JSONValue] = ["imageUrl": .string("https://x.test/a.jpg"), "storageKey": .null, "contentType": .null]
        #expect(fields(" https://x.test/a.jpg ", loaded: "/media/h/old.jpg") == sent)
        #expect(fields("https://x.test/a.jpg") == sent)
        // Pasted after uploading in the same edit.
        #expect(fields("https://x.test/a.jpg", loaded: "/media/h/old.jpg", key: "h/new.jpg") == sent)
    }

    /// Clearing the key deletes the stored photo, so an edit of something else must not.
    @Test func anUntouchedPhotoIsLeftAlone() {
        #expect(fields("/media/h/old.jpg", loaded: "/media/h/old.jpg") == [:])
        #expect(fields("https://x.test/a.jpg", loaded: "https://x.test/a.jpg") == [:])
    }

    @Test func anUploadSendsItsKeyAndRemovingClearsEverything() {
        #expect(fields("", loaded: "/media/h/old.jpg", key: "h/new.jpg")
                == ["storageKey": .string("h/new.jpg"), "contentType": .string("image/jpeg")])
        #expect(fields("", loaded: "/media/h/old.jpg") == ["imageUrl": .null, "storageKey": .null, "contentType": .null])
    }
}

@Suite struct RecipeEditorSaveTests {
    @Test func saveWaitsForAPhotoStillUploading() {
        #expect(!RecipeEditLogic.canSave(title: "Rice", saving: false, uploadingPhoto: true))
        #expect(RecipeEditLogic.canSave(title: "Rice", saving: false, uploadingPhoto: false))
        #expect(!RecipeEditLogic.canSave(title: " ", saving: false, uploadingPhoto: false))
        #expect(!RecipeEditLogic.canSave(title: "Rice", saving: true, uploadingPhoto: false))
    }
}

@Suite struct RecipeEditorImportTests {
    @Test func anImportedStepKeepsItsTimer() throws {
        let p = try WaffledAPI.decoder.decode(WaffledAPI.ParsedRecipe.self, from: Data("""
        {"recipe":{"title":"Rice"},"ingredients":[{"name":"rice","amount":2,"unit":"cups"}],
         "steps":[{"instruction":"Simmer","ingredients":["2 cups rice"],"timerSeconds":1080},
                  {"instruction":"Fluff","ingredients":[],"timerSeconds":null},
                  {"instruction":"Serve"}]}
        """.utf8))
        let ings = p.ingredients.map { EditIng(parsed: $0) }
        let steps = p.steps.map { EditStep(parsed: $0, ings: ings) }
        #expect(steps.map(\.timerSeconds) == [1080, nil, nil])
        #expect(steps[0].picks.map(\.amount) == ["2 cups"])
    }
}

@Suite struct RecipeEditorSourceTests {
    @Test func anEditSendsTheSourceOnlyWhenChanged() {
        #expect(RecipeEditLogic.sourceFields(creating: false, source: "NYT Cooking", loaded: "NYT Cooking") == [:])
        #expect(RecipeEditLogic.sourceFields(creating: false, source: " Grandma ", loaded: "NYT Cooking") == ["sourceName": .string("Grandma")])
        #expect(RecipeEditLogic.sourceFields(creating: false, source: "", loaded: "NYT Cooking") == ["sourceName": .null])
        #expect(RecipeEditLogic.sourceFields(creating: true, source: "", loaded: nil) == [:])
        #expect(RecipeEditLogic.sourceFields(creating: true, source: "Grandma", loaded: nil) == ["sourceName": .string("Grandma")])
    }
}

@Suite struct RecipeDetailChipsTests {
    /// The page shows only what the editor edits: course, not the legacy meal type or folder.
    @Test func thePageLeavesOutTheLegacyMealTypeAndFolder() throws {
        let r = try WaffledAPI.decoder.decode(WaffledAPI.RecipeSummary.self, from: Data("""
        {"id":"r1","title":"Garlic rice","emoji":null,"category":null,"prepTimeMinutes":null,"cookTimeMinutes":null,
         "servings":4,"imageUrl":null,"sourceName":null,"isFavorite":false,"cookedCount":2,"lastCookedAt":null,
         "mealType":"full-meal","protein":null,"base":null,"cuisine":"Thai","effort":null,"cookMethod":null,
         "flavorProfile":null,"dietary":[],"vegetables":[],"collection":"Old folder","tags":[],"addedTags":[],
         "notes":null,"userNotes":null,"overrides":{},"course":"side"}
        """.utf8))
        let texts = RecipeDetailChips.chips(r).map(\.text)
        #expect(texts == ["Side", "Thai"])
    }
}
