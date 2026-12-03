import SwiftUI
import Observation

/// The Cookbook home's state: filters, the last home response, and what is derived from it
/// once per load (hero copy, row counts, filter values) rather than per render.
@MainActor
@Observable
final class CookbookModel {
    var filters = CookbookFilters()
    private(set) var home: WaffledAPI.CookbookHome?
    private(set) var hero: CookbookHeroContent?
    /// Row counts by row key, only from an unfiltered load (a filtered count would mislead
    /// the browse menu). `recipes` is the whole library.
    private(set) var counts: [String: Int] = [:]
    private(set) var facets = CookbookFacets(nil)
    private(set) var loading = true
    private(set) var error = false

    private let api = WaffledAPI()

    var rows: [WaffledAPI.CookbookRow] { home?.rows ?? [] }
    var rowOptions: [WaffledAPI.CookbookRowOption] { home?.rowOptions ?? [] }
    var hiddenRowTitles: [String] { rowOptions.filter(\.hidden).map(\.title) }

    var browseSections: [CookbookBrowseMenu.Section] {
        CookbookBrowseMenu.sections(rowOptions: rowOptions, counts: counts)
    }

    func load() async {
        let asked = filters
        do {
            let h = try await api.cookbookHome(filters: asked)
            // A filter tapped while this was in flight has its own load coming.
            if asked == filters {
                apply(h)
                error = false
            }
        } catch {
            if home == nil { self.error = true }
        }
        loading = false
    }

    private func apply(_ h: WaffledAPI.CookbookHome) {
        home = h
        hero = h.hero.map(CookbookHeroContent.init)
        // The whole library's values whatever the filters, so every load refreshes them.
        facets = CookbookFacets(h.filterOptions)
        if !filters.isActive {
            var c = counts
            for r in h.rows { c[r.key] = r.count }
            counts = c
        }
    }

    func libraryLoaded(_ recipes: [WaffledAPI.RecipeSummary]) {
        counts["recipes"] = recipes.count
    }

    func reroll() async -> Bool {
        guard case .tonight(let entry)? = home?.hero else { return false }
        guard (try? await api.rerollNight(entryId: entry.id)) != nil else { return false }
        await load()
        return true
    }

    func saveRows(_ editor: CookbookRowEditor) async throws {
        try await api.saveCookbookRows(editor)
        await load()
    }

    func createCollection(name: String) async throws -> WaffledAPI.CollectionDTO {
        let c = try await api.createCollection(name: name)
        await load()
        return c
    }

    func add(recipeId: String? = nil, mealId: String? = nil, to collectionId: String) async throws {
        try await api.addToCollection(id: collectionId, recipeIds: recipeId.map { [$0] } ?? [],
                                      mealIds: mealId.map { [$0] } ?? [])
        await load()
    }
}
