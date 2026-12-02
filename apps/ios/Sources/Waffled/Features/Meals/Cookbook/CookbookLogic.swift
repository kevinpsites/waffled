import SwiftUI

// The Cookbook's pure rules — request building, the browse menu, Edit rows, the hero and
// card copy, grid sizing — kept out of the views so CookbookTests can pin them.

/// The home + browse filter row. Values go to the server as-is; it lowercases them.
struct CookbookFilters: Hashable, Sendable {
    enum Kind: String, CaseIterable, Identifiable, Sendable {
        case everything, recipes, meals
        var id: String { rawValue }
        var label: String { rawValue.capitalized }
    }

    static let courses = ["main", "side", "dessert", "snack"]

    var type: Kind = .everything
    var course: String?
    var cuisine: String?
    var tag: String?
    var minTaste: Int?

    var isActive: Bool { type != .everything || course != nil || cuisine != nil || tag != nil || minTaste != nil }

    var queryItems: [(String, String)] {
        var out: [(String, String)] = []
        if type != .everything { out.append(("type", type.rawValue)) }
        if let course { out.append(("course", course)) }
        if let cuisine { out.append(("cuisine", cuisine)) }
        if let tag { out.append(("tag", tag)) }
        if let minTaste { out.append(("minTaste", String(minTaste))) }
        return out
    }
}

enum CookbookSort: String, CaseIterable, Identifiable, Sendable {
    case az, cooked, recent, quick
    var id: String { rawValue }
    var label: String {
        switch self {
        case .az: return "A to Z"
        case .cooked: return "Most cooked"
        case .recent: return "Recently cooked"
        case .quick: return "Quickest"
        }
    }
}

/// One browsable set: what `GET /api/cookbook/browse?set=` names.
enum CookbookSet: Hashable, Sendable {
    case recipes, meals
    case shelf(String)
    case collection(String)

    var queryValue: String {
        switch self {
        case .recipes: return "recipes"
        case .meals: return "meals"
        case .shelf(let k): return "shelf:\(k)"
        case .collection(let id): return "collection:\(id)"
        }
    }

    init?(queryValue v: String) {
        if v == "recipes" { self = .recipes }
        else if v == "meals" { self = .meals }
        else if v.hasPrefix("shelf:"), v.count > 6 { self = .shelf(String(v.dropFirst(6))) }
        else if v.hasPrefix("collection:"), v.count > 11 { self = .collection(String(v.dropFirst(11))) }
        else { return nil }
    }

    /// Home row keys are bare for shelves (`to_try`) but browse wants `shelf:to_try`.
    static func forRow(key: String, kind: String) -> CookbookSet? {
        switch kind {
        case "shelf": return .shelf(key)
        case "meals": return .meals
        case "collection": return CookbookSet(queryValue: key)
        default: return nil
        }
    }

    /// The sort the server applies when none is sent: A–Z for Browse all, else the set's own order.
    var defaultSortLabel: String {
        switch self {
        case .recipes, .meals: return CookbookSort.az.label
        case .shelf: return "Shelf order"
        case .collection: return "Collection order"
        }
    }

    var collectionId: String? {
        if case .collection(let id) = self { return id }
        return nil
    }
}

enum CookbookRequest {
    /// `.urlQueryAllowed` leaves `&`, `+` and `=` alone, which would split or mangle a value.
    private static let allowed = CharacterSet.urlQueryAllowed.subtracting(CharacterSet(charactersIn: "&+=?#/:"))

    static func encode(_ s: String) -> String { s.addingPercentEncoding(withAllowedCharacters: allowed) ?? s }

    private static func path(_ base: String, _ items: [(String, String)]) -> String {
        items.isEmpty ? base : base + "?" + items.map { "\($0.0)=\(encode($0.1))" }.joined(separator: "&")
    }

    static func homePath(filters: CookbookFilters) -> String {
        path("/api/cookbook/home", filters.queryItems)
    }

    static func browsePath(set: CookbookSet, query: String, sort: CookbookSort?, filters: CookbookFilters) -> String {
        var items: [(String, String)] = [("set", set.queryValue)]
        let q = query.trimmingCharacters(in: .whitespacesAndNewlines)
        if !q.isEmpty { items.append(("q", q)) }
        if let sort { items.append(("sort", sort.rawValue)) }
        return path("/api/cookbook/browse", items + filters.queryItems)
    }
}

/// The browse grid's title menu: All recipes, All meals, every shelf, every collection.
enum CookbookBrowseMenu {
    struct Item: Hashable, Identifiable {
        let set: CookbookSet
        let title: String
        let count: Int?
        var id: String { self.set.queryValue }
    }

    struct Section: Hashable, Identifiable {
        let title: String?
        let items: [Item]
        var id: String { title ?? "" }
    }

    /// `rowOptions`, not `rows`: a row hidden on the home (or emptied by a filter) is still browsable.
    static func sections(rowOptions: [WaffledAPI.CookbookRowOption], counts: [String: Int]) -> [Section] {
        var out = [Section(title: nil, items: [
            Item(set: .recipes, title: "All recipes", count: counts["recipes"]),
            Item(set: .meals, title: "All meals", count: counts["meals"]),
        ])]
        let shelves = rowOptions.filter { $0.kind == "shelf" }
            .map { Item(set: .shelf($0.key), title: $0.title, count: counts[$0.key]) }
        let collections = rowOptions.filter { $0.kind == "collection" }
            .compactMap { o in CookbookSet(queryValue: o.key).map { Item(set: $0, title: o.title, count: counts[o.key]) } }
        if !shelves.isEmpty { out.append(Section(title: "Smart shelves", items: shelves)) }
        if !collections.isEmpty { out.append(Section(title: "Your collections", items: collections)) }
        return out
    }
}

/// The Edit rows sheet's draft: every row in order with its hidden flag, saved whole.
struct CookbookRowEditor: Equatable {
    struct Row: Identifiable, Equatable {
        let key: String
        let title: String
        let kind: String
        var hidden: Bool
        var id: String { key }
    }

    var rows: [Row]

    init(options: [WaffledAPI.CookbookRowOption]) {
        rows = options.map { Row(key: $0.key, title: $0.title, kind: $0.kind, hidden: $0.hidden) }
    }

    mutating func move(from source: IndexSet, to destination: Int) {
        rows.move(fromOffsets: source, toOffset: destination)
    }

    mutating func toggleHidden(_ key: String) {
        if let i = rows.firstIndex(where: { $0.key == key }) { rows[i].hidden.toggle() }
    }

    var body: [String: JSONValue] {
        ["rows": .array(rows.map { .object(["key": .string($0.key), "hidden": .bool($0.hidden)]) })]
    }
}

/// What the hero shows and offers, from either tonight's planned night or a suggestion.
struct CookbookHeroContent {
    enum Open: Equatable { case meal(id: String), recipe(id: String) }

    let eyebrow: String
    let title: String
    let dishLine: String?
    let meta: String?
    let canCook: Bool
    let canReroll: Bool
    let open: Open?
    let tiles: [CollageTile]

    init(_ hero: WaffledAPI.CookbookHero) {
        switch hero {
        case .tonight(let e):
            let dishes = e.dishes ?? []
            eyebrow = "Tonight · from your plan"
            title = e.displayTitle
            dishLine = dishes.isEmpty ? e.detail : dishes.compactMap(\.title).joined(separator: " · ")
            meta = e.meal?.servings.map { "Serves \($0)" }
            canCook = e.dishes.map { !$0.isEmpty } ?? e.isOpenable
            canReroll = dishes.contains { $0.source == "pick" && $0.locked != true }
            open = e.mealId.map { .meal(id: $0) } ?? e.recipeId.map { .recipe(id: $0) }
            tiles = dishes.map { CollageTile(emoji: $0.emoji, imageUrl: $0.imageUrl, course: $0.course ?? $0.role) }
        case .suggestion(let r):
            eyebrow = "Nothing planned tonight · how about"
            title = r.title
            dishLine = r.cuisine?.capitalized
            meta = CookbookFormat.meta(minutes: r.totalMinutes, cookedCount: r.cookedCount)
            canCook = true
            canReroll = false
            open = .recipe(id: r.id)
            tiles = [CollageTile(emoji: r.emoji, imageUrl: r.imageUrl, course: r.course)]
        }
    }

    /// The NIGHT as a plate for Cook Mode: fixed dishes plus tonight's picks. `GET
    /// /api/meals/:id` lists only the fixed dishes, so `startPlate(mealId:)` would drop the picks.
    static func nightPlate(_ e: WaffledAPI.WeekEntryDTO) -> WaffledAPI.MealDTO? {
        guard let mealId = e.mealId, let dishes = e.dishes, !dishes.isEmpty else { return nil }
        return .placeholder(id: mealId, name: e.displayTitle, servings: e.meal?.servings ?? 4,
                            dishes: dishes.map { ($0.recipeId, $0.title, $0.emoji, $0.role ?? "main") })
    }
}

enum CookbookFormat {
    static func minutes(_ m: Int?) -> String? {
        guard let m, m > 0 else { return nil }
        if m < 60 { return "\(m) min" }
        return m % 60 == 0 ? "\(m / 60) hr" : "\(m / 60) hr \(m % 60)"
    }

    static func meta(minutes m: Int?, cookedCount: Int) -> String {
        [minutes(m), cookedCount == 0 ? "Not cooked yet" : "Cooked \(cookedCount)×"]
            .compactMap { $0 }.joined(separator: " · ")
    }

    static func mealLine(dishes: [String], pools: [String]) -> String {
        let parts = dishes + pools.map { "shuffled \($0.lowercased())" }
        return parts.isEmpty ? "No dishes yet" : parts.joined(separator: " · ")
    }

    private static let ymd: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private static let weekday: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "EEE"
        return f
    }()

    static func badge(_ badge: String?, plannedOn: String?) -> String? {
        switch badge {
        case "keep": return "Keep it?"
        case "planned":
            guard let d = plannedOn.flatMap({ ymd.date(from: $0) }) else { return "Planned" }
            return "Planned \(weekday.string(from: d))"
        default: return nil
        }
    }
}

/// Cuisine + tag values for the filter menus, from the full recipe library (the home
/// response carries row options, not filter values). Built once per library load.
struct CookbookFacets: Equatable {
    let cuisines: [String]
    let tags: [String]

    init(recipes: [WaffledAPI.RecipeSummary]) {
        self.init(cuisines: recipes.map(\.cuisine), tags: recipes.map { $0.tags ?? [] })
    }

    init(cuisines: [String?], tags: [[String]]) {
        self.cuisines = Self.unique(cuisines.compactMap { $0 })
        self.tags = Self.unique(tags.flatMap { $0 })
    }

    private static func unique(_ values: [String]) -> [String] {
        var seen = Set<String>()
        var out: [String] = []
        for v in values {
            let t = v.trimmingCharacters(in: .whitespaces)
            if !t.isEmpty, seen.insert(t.lowercased()).inserted { out.append(t) }
        }
        return out.sorted { $0.localizedCaseInsensitiveCompare($1) == .orderedAscending }
    }
}

/// Card and grid sizing from the measured content width (the iPad rail eats some screen).
enum CookbookLayout {
    static let edge: CGFloat = 16
    static let gap: CGFloat = 12
    static let compactLimit: CGFloat = 600

    static func edge(for width: CGFloat) -> CGFloat { width < compactLimit ? edge : 24 }

    static func gridColumns(width: CGFloat) -> Int {
        if width >= 960 { return 5 }
        if width >= 640 { return 4 }
        if width >= 480 { return 3 }
        return 2
    }

    /// iPhone shows ~2.3 cards so the cut-off one invites a scroll; iPad uses a fixed width.
    static func recipeCardWidth(width: CGFloat) -> CGFloat {
        width < compactLimit ? (width - edge) / 2.3 - gap : 200
    }

    static func mealCardWidth(width: CGFloat) -> CGFloat {
        width < compactLimit ? (width - edge) / 1.3 - gap : 330
    }
}
