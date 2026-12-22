import Foundation

// Which recipes and planned meals a grocery row comes from, and the board's header line
// (docs/product/cookbook-redesign-plan.md, PR E). Tested in Tests/ToTryAndGroceryTests.swift.

enum GroceryProvenance {
    struct Line: Equatable {
        let text: String
        /// The recipes behind a combined row, on a second line.
        let detail: String?
    }

    /// One source names its recipe (or "Shrimp night · shuffled side" for a pick); several
    /// say "Combined from N recipes". Hand-added rows have none and say nothing.
    static func line(_ sources: [WaffledAPI.GrocerySourceDTO]?, pickRoles: [String: String]) -> Line? {
        guard let sources, let first = sources.first else { return nil }
        if sources.count > 1 {
            return Line(text: "Combined from \(sources.count) recipes", detail: sources.map(\.title).joined(separator: " · "))
        }
        if first.pick == true, let meal = first.mealTitle {
            return Line(text: "\(meal) · shuffled \(pickRoles[first.recipeId] ?? "pick")", detail: nil)
        }
        return Line(text: first.title, detail: nil)
    }

    /// The role of each night's shuffled pick, by recipe id, for "shuffled side".
    static func pickRoles(_ meals: [WaffledAPI.GroceryBoardDTO.Meal]) -> [String: String] {
        var out: [String: String] = [:]
        for m in meals {
            for d in m.recipes ?? [] where d.source == "pick" && out[d.recipeId] == nil { out[d.recipeId] = d.role }
        }
        return out
    }

    /// "from 4 planned meals · 3 of 17 checked".
    static func header(meals: Int, checked: Int, total: Int) -> String? {
        guard meals > 0 || total > 0 else { return nil }
        let counts = "\(checked) of \(total) checked"
        guard meals > 0 else { return counts }
        return "from \(meals) planned \(meals == 1 ? "meal" : "meals") · \(counts)"
    }

    /// By meal: the night's dishes, its shuffled picks marked.
    static func dishLine(_ meal: WaffledAPI.GroceryBoardDTO.Meal) -> String? {
        let parts = (meal.recipes ?? []).compactMap { d -> String? in
            guard let t = d.title else { return nil }
            return d.source == "pick" ? "\(t) (this week’s pick)" : t
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}
