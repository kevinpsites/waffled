import Foundation

// The To try screen's rules (docs/product/cookbook-redesign-plan.md, PR E, decision 9),
// tested in Tests/ToTryAndGroceryTests.swift.

enum ToTryLogic {
    struct Sections: Equatable {
        /// Cooked at least once: Keep, Edit then keep, or Discard.
        let decide: [WaffledAPI.CookbookRecipeCard]
        /// Not cooked yet: Plan it, or see when it's planned.
        let notCooked: [WaffledAPI.CookbookRecipeCard]
    }

    static func sections(_ cards: [WaffledAPI.CookbookRecipeCard]) -> Sections {
        let decide = cards.filter { $0.badge == "keep" || $0.cookedCount > 0 }
        let ids = Set(decide.map(\.id))
        return Sections(decide: decide, notCooked: cards.filter { !ids.contains($0.id) })
    }

    /// "Cooked Nov 29 · Taste 4".
    static func cookedLine(_ card: WaffledAPI.CookbookRecipeCard) -> String {
        var line = CookLogFormat.lastCooked(card.lastCookedAt).map { "Cooked \($0)" } ?? "Cooked"
        if let t = card.ratings?.taste { line += " · Taste \(t)" }
        return line
    }

    /// "Planned Fri" for a recipe already on the plan; nil offers Plan.
    static func plannedLabel(_ card: WaffledAPI.CookbookRecipeCard) -> String? {
        guard card.plannedOn != nil || card.badge == "planned" else { return nil }
        return card.badgeText ?? "Planned"
    }

    /// Where the editor's "Save to To try" switch starts: on for a new recipe, the recipe's
    /// own flag when editing, and off for "Edit, then keep".
    static func initialSaveToTry(creating: Bool, keepOnSave: Bool, loaded: Bool?) -> Bool {
        if creating { return true }
        return keepOnSave ? false : (loaded ?? false)
    }

    /// The `toTry` a recipe save sends. Creating always carries the switch; an edit sends it
    /// only when it moved (or for "Edit, then keep"), so a Keep from the page isn't undone.
    static func saveFields(creating: Bool, saveToTry: Bool, keepOnSave: Bool, loaded: Bool?) -> [String: JSONValue] {
        if creating || keepOnSave || saveToTry != (loaded ?? false) { return ["toTry": .bool(saveToTry)] }
        return [:]
    }
}
