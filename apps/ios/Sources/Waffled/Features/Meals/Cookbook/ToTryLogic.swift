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

    /// The `toTry` a recipe save sends. Creating carries the "Save to To try" toggle;
    /// editing never changes it, except "Edit, then keep", which keeps the recipe.
    static func saveFields(creating: Bool, saveToTry: Bool, keepOnSave: Bool) -> [String: JSONValue] {
        if creating { return ["toTry": .bool(saveToTry)] }
        return keepOnSave ? ["toTry": .bool(false)] : [:]
    }
}
