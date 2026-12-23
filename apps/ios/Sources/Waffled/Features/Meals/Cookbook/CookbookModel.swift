import SwiftUI
import Observation

/// The Cookbook home's state: filters, the last home response, and what is derived from it
/// once per load (hero copy, row counts, filter values) rather than per render.
@MainActor
@Observable
final class CookbookModel {
    var filters = CookbookFilters()
    private(set) var home: WaffledAPI.CookbookHome?
    /// The hero carousel: this week's planned dinners (tonight's suggestion in its place),
    /// and the card it opens on.
    private(set) var heroes: [CookbookHeroContent] = []
    private(set) var heroStart = 0
    /// Row counts by row key, only from an unfiltered load (a filtered count would mislead
    /// the browse menu). `recipes` is the whole library.
    private(set) var counts: [String: Int] = [:]
    private(set) var facets = CookbookFacets(nil)
    private(set) var loading = true
    private(set) var error = false

    private let api = WaffledAPI()
    private let fetchHome: (CookbookFilters) async throws -> WaffledAPI.CookbookHome
    /// Loads are numbered as they start; `applied` is the newest one on screen.
    private var started = 0
    private var applied = 0
    /// The filters `home` answered.
    private var answered: CookbookFilters?

    init(filters: CookbookFilters = CookbookFilters(),
         fetchHome: @escaping (CookbookFilters) async throws -> WaffledAPI.CookbookHome = { try await WaffledAPI().cookbookHome(filters: $0) }) {
        self.filters = filters
        self.fetchHome = fetchHome
    }

    var rows: [WaffledAPI.CookbookRow] { home?.rows ?? [] }
    var rowOptions: [WaffledAPI.CookbookRowOption] { home?.rowOptions ?? [] }
    var hiddenRowTitles: [String] { rowOptions.filter(\.hidden).map(\.title) }

    var browseSections: [CookbookBrowseMenu.Section] {
        CookbookBrowseMenu.sections(rowOptions: rowOptions, counts: counts)
    }

    func load() async {
        let asked = filters
        // Rows for other filters stay up while these load, but no rows is not their answer.
        if asked != answered { loading = true }
        started += 1
        let number = started
        do {
            let h = try await fetchHome(asked)
            // A filter tapped while this was in flight has its own load coming, which also
            // ends `loading`: until then there is nothing to show yet, not an empty cookbook.
            guard asked == filters, number > applied else { return }
            applied = number
            answered = asked
            apply(h)
            error = false
        } catch {
            guard asked == filters, number == started else { return }
            if home == nil || (rows.isEmpty && asked != answered) { self.error = true }
        }
        loading = false
    }

    private func apply(_ h: WaffledAPI.CookbookHome) {
        home = h
        (heroes, heroStart) = CookbookHeroContent.slides(hero: h.hero, week: h.week, today: h.today)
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

    func reroll(entryId: String) async -> Bool {
        guard (try? await api.rerollNight(entryId: entryId)) != nil else { return false }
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

/// The Plan's day picker: the Cookbook home in pick mode. What a choice writes, the title
/// and the slot's starting filter are kept here so the week and month agree.
enum PlanSlotPick {
    enum Choice: Equatable {
        case recipe(String)
        case meal(String)
        /// Eating out, leftovers, try something new: a night with no recipe, and its one line
        /// (where you're eating, what you'll try).
        case placeholder(PlanEntryKind, detail: String?)
        /// A dish that's in no recipe, named as typed: a note night with that title.
        case typed(String)

        init(_ card: WaffledAPI.CookbookCard) {
            switch card {
            case .recipe(let r): self = .recipe(r.id)
            case .meal(let m): self = .meal(m.id)
            }
        }

        func write(date: String, mealType: String) -> MealPlanApply.Op {
            switch self {
            case .recipe(let id): return MealPlanApply.pick(.recipe(id), date: date, mealType: mealType)
            case .meal(let id): return MealPlanApply.pick(.plate(id), date: date, mealType: mealType)
            case let .placeholder(kind, detail):
                let line = detail?.trimmingCharacters(in: .whitespacesAndNewlines)
                return .placeholder(date: date, mealType: mealType, kind: kind.rawValue, title: kind.label,
                                    detail: line?.isEmpty == false ? line : nil)
            case .typed(let text):
                return .placeholder(date: date, mealType: mealType, kind: PlanEntryKind.note.rawValue,
                                    title: text.trimmingCharacters(in: .whitespacesAndNewlines), detail: nil)
            }
        }
    }

    static let placeholders: [PlanEntryKind] = [.eatingOut, .leftovers, .tryNew]

    /// The one optional line a placeholder night asks for; the web picker asks the same.
    struct Ask: Equatable {
        let label: String
        let hint: String
    }

    static func ask(_ kind: PlanEntryKind) -> Ask {
        switch kind {
        case .eatingOut: return Ask(label: "Where are you eating?", hint: "Monk’s Café")
        case .leftovers: return Ask(label: "What’s left over?", hint: "Sunday’s chili")
        case .tryNew: return Ask(label: "What do you want to try?", hint: "Shakshuka")
        default: return Ask(label: kind.label, hint: "")
        }
    }

    /// The night being changed, from the Plan's week or a Weekly Planning night.
    struct Current: Equatable {
        let kind: PlanEntryKind
        let detail: String?

        init(_ e: WaffledAPI.WeekEntryDTO) { kind = PlanEntryKind.of(e); detail = e.detail }
        init(_ d: WaffledAPI.PlanningNightDinner) { kind = PlanEntryKind.of(d); detail = d.detail }
        /// A planner's drafted night: only one picked by hand as a no-recipe night has a line.
        init?(_ c: WaffledAPI.PlanCardDTO) {
            guard c.recipeId == nil, c.mealId == nil, let k = c.kind.flatMap(PlanEntryKind.init(rawValue:)) else { return nil }
            kind = k
            detail = c.detail
        }
    }

    /// The line the question starts from: the changed night's own, when it is the same kind.
    static func startingDetail(_ kind: PlanEntryKind, current: Current?) -> String {
        guard let current, current.kind == kind else { return "" }
        return current.detail ?? ""
    }

    /// "Add a dinner · Tue Dec 8", or "Change dinner · …" when it replaces the night.
    static func title(mealType: String, date: String, change: Bool) -> String {
        let day = DateFmt.date(date, "yyyy-MM-dd", DateFmt.utc).map { DateFmt.string($0, "EEE MMM d", DateFmt.utc) } ?? date
        let meal = mealType.lowercased()
        return change ? "Change \(meal) · \(day)" : "Add a \(meal) · \(day)"
    }

    /// The Cookbook has no breakfast or lunch facet, so only a snack slot starts filtered.
    static func initialFilters(mealType: String) -> CookbookFilters {
        var f = CookbookFilters()
        if mealType == "snack" { f.course = "snack" }
        return f
    }
}
