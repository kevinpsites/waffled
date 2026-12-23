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

    /// Browse all opens what the home shows: both together, or only recipes / only meals.
    var browseAllSet: CookbookSet {
        switch type {
        case .everything: return .all
        case .recipes: return .recipes
        case .meals: return .meals
        }
    }

    /// A picker held to one type: Clear keeps it, and it alone is nothing to clear.
    func isNarrowed(locked: Kind?) -> Bool {
        locked == nil ? isActive : course != nil || cuisine != nil || tag != nil || minTaste != nil
    }

    /// Whether an empty grid is down to what was asked for ("Nothing matches") rather than
    /// to the set having nothing in it.
    func narrowsGrid(query: String, locked: Kind?) -> Bool {
        !query.isEmpty || isNarrowed(locked: locked)
    }

    func cleared(locked: Kind?) -> CookbookFilters {
        var f = CookbookFilters()
        if let locked { f.type = locked }
        return f
    }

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
    /// `all` is recipes and meals together: the search under Everything.
    case recipes, meals, all
    case shelf(String)
    case collection(String)

    var queryValue: String {
        switch self {
        case .recipes: return "recipes"
        case .meals: return "meals"
        case .all: return "all"
        case .shelf(let k): return "shelf:\(k)"
        case .collection(let id): return "collection:\(id)"
        }
    }

    init?(queryValue v: String) {
        if v == "recipes" { self = .recipes }
        else if v == "meals" { self = .meals }
        else if v == "all" { self = .all }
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
        case .recipes, .meals, .all: return CookbookSort.az.label
        case .shelf: return "Shelf order"
        case .collection: return "Collection order"
        }
    }

    var collectionId: String? {
        if case .collection(let id) = self { return id }
        return nil
    }

    /// A picker held to recipes opens All recipes where it would open a set with meals.
    func limited(recipesOnly: Bool) -> CookbookSet {
        guard recipesOnly else { return self }
        return self == .meals || self == .all ? .recipes : self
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
    /// `recipesOnly` drops the sets with meals; `hiding` is the collection being filled.
    static func sections(rowOptions: [WaffledAPI.CookbookRowOption], counts: [String: Int],
                         recipesOnly: Bool = false, hiding: String? = nil) -> [Section] {
        let recipes = Item(set: .recipes, title: "All recipes", count: counts["recipes"])
        var out = [Section(title: nil, items: recipesOnly ? [recipes] : [
            Item(set: .all, title: "Recipes and meals", count: nil),
            recipes,
            Item(set: .meals, title: "All meals", count: counts["meals"]),
        ])]
        let shelves = rowOptions.filter { $0.kind == "shelf" }
            .map { Item(set: .shelf($0.key), title: $0.title, count: counts[$0.key]) }
        let collections = rowOptions.filter { $0.kind == "collection" }
            .compactMap { o in CookbookSet(queryValue: o.key).map { Item(set: $0, title: o.title, count: counts[o.key]) } }
            .filter { hiding == nil || $0.set.collectionId != hiding }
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

/// One hero card: a planned night of this week, or tonight's suggestion. The Cookbook home
/// swipes through the week's cards starting on tonight; only tonight's card cooks.
struct CookbookHeroContent: Identifiable {
    enum Open: Equatable { case meal(id: String), recipe(id: String) }

    /// What Start cooking cooks: the night's own plate when the server listed its dishes,
    /// else the meal by id (which loads its picks too), else a single recipe.
    enum CookTarget: Equatable {
        case plate(WaffledAPI.MealDTO)
        case meal(id: String)
        case recipe(id: String)
    }

    /// The planned night's entry id, or "suggestion".
    let id: String
    let entry: WaffledAPI.WeekEntryDTO?
    let suggestion: WaffledAPI.CookbookRecipeCard?
    /// "Tonight", "Tomorrow" or the weekday: the card's accessibility name and page dot.
    let dayLabel: String
    let eyebrow: String
    let title: String
    let dishLine: String?
    let meta: String?
    let cookTarget: CookTarget?
    let isTonight: Bool
    var canCook: Bool { isTonight && cookTarget != nil }
    let canReroll: Bool
    let open: Open?
    let tiles: [CollageTile]

    /// The hero as the server sends it: tonight's night, or the suggestion.
    init(_ hero: WaffledAPI.CookbookHero) {
        switch hero {
        case .tonight(let e):
            self.init(night: e, today: e.date)
        case .suggestion(let r):
            self.init(suggestion: r)
        }
    }

    private init(suggestion r: WaffledAPI.CookbookRecipeCard) {
        id = "suggestion"
        entry = nil
        suggestion = r
        dayLabel = "Tonight"
        eyebrow = "Nothing planned tonight · how about"
        title = r.title
        dishLine = r.cuisine?.capitalized
        meta = CookbookFormat.meta(minutes: r.totalMinutes, cookedCount: r.cookedCount)
        cookTarget = .recipe(id: r.id)
        isTonight = true
        canReroll = false
        open = .recipe(id: r.id)
        tiles = [CollageTile(emoji: r.emoji, imageUrl: r.imageUrl, course: r.course)]
    }

    /// A planned night, named by its day relative to `today` (both `yyyy-MM-dd`).
    init(night e: WaffledAPI.WeekEntryDTO, today: String) {
        let dishes = e.dishes ?? []
        let target = Self.cookTarget(e)
        let day = Self.day(e.date, today: today)
        id = e.id
        entry = e
        suggestion = nil
        dayLabel = day.label
        switch day.when {
        case .tonight: eyebrow = "Tonight · from your plan"
        case .tomorrow: eyebrow = "Tomorrow"
        case .later: eyebrow = "\(day.label) · from your plan"
        case .past where target == nil: eyebrow = "\(day.label) · from your plan"
        case .past: eyebrow = e.status == "cooked" ? "\(day.label) · cooked ✓" : "\(day.label) · not cooked"
        }
        title = e.displayTitle
        dishLine = dishes.isEmpty ? e.detail : dishes.compactMap(\.title).joined(separator: " · ")
        meta = e.meal?.servings.map { "Serves \($0)" }
        cookTarget = target
        isTonight = day.when == .tonight
        canReroll = day.when != .past && dishes.contains { $0.source == "pick" && $0.locked != true }
        open = e.mealId.map { .meal(id: $0) } ?? e.recipeId.map { .recipe(id: $0) }
        tiles = dishes.map { CollageTile(emoji: $0.emoji, imageUrl: $0.imageUrl, course: $0.course ?? $0.role) }
    }

    private enum When { case past, tonight, tomorrow, later }

    private static func day(_ date: String, today: String) -> (label: String, when: When) {
        if date == today { return ("Tonight", .tonight) }
        let d = DateFmt.date(date, "yyyy-MM-dd", DateFmt.utc)
        let weekday = d.map { DateFmt.string($0, "EEE", DateFmt.utc) } ?? date
        if date < today { return (weekday, .past) }
        let tomorrow = DateFmt.date(today, "yyyy-MM-dd", DateFmt.utc)
            .map { DateFmt.string($0.addingTimeInterval(86_400), "yyyy-MM-dd", DateFmt.utc) }
        return date == tomorrow ? ("Tomorrow", .tomorrow) : (weekday, .later)
    }

    /// The week's dinners in date order, with the hero in tonight's place when the week has
    /// nothing tonight. Starts on tonight, else the next planned night, else the last.
    static func slides(hero: WaffledAPI.CookbookHero?, week: [WaffledAPI.WeekEntryDTO],
                       today: String) -> (slides: [CookbookHeroContent], start: Int) {
        var slides = week.map { CookbookHeroContent(night: $0, today: today) }
        var dates = week.map(\.date)
        if let hero, !dates.contains(today) {
            let at = dates.firstIndex { $0 > today } ?? dates.count
            switch hero {
            case .tonight(let e): slides.insert(CookbookHeroContent(night: e, today: e.date), at: at)
            case .suggestion: slides.insert(CookbookHeroContent(hero), at: at)
            }
            dates.insert(today, at: at)
        }
        let start = dates.firstIndex(of: today) ?? dates.firstIndex { $0 > today } ?? max(0, slides.count - 1)
        return (slides, start)
    }

    /// `dishes` nil is an older server: it can't say what the night holds, so go by id.
    static func cookTarget(_ e: WaffledAPI.WeekEntryDTO) -> CookTarget? {
        if let dishes = e.dishes {
            guard let first = dishes.first else { return nil }
            if let plate = nightPlate(e) { return .plate(plate) }
            return .recipe(id: e.recipeId ?? first.recipeId)
        }
        if let id = e.mealId { return .meal(id: id) }
        return e.recipeId.map { .recipe(id: $0) }
    }

    /// The NIGHT as a plate for Cook Mode: fixed dishes plus tonight's picks, already in the
    /// hero response, so Start cooking needs no `GET /api/meals/:id` round-trip first.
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

/// Course / cuisine / tag values for the filter menus, from the server's `filterOptions`
/// (the whole library, which this device may not have loaded). Built once per response.
struct CookbookFacets: Equatable {
    let courses: [String]
    let cuisines: [String]
    let tags: [String]

    /// Without options (an older server) only the fixed course list is offered.
    init(_ options: WaffledAPI.CookbookFilterOptions?) {
        courses = options?.courses ?? CookbookFilters.courses
        // The server's `distinct` is case-sensitive; "Italian" and "italian" render alike.
        cuisines = Self.unique(options?.cuisines ?? [])
        tags = Self.unique(options?.tags ?? [])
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

/// What the Cookbook home draws under its filter row, from the rows this home offers: a
/// picker held to recipes shows no meal row; one filling a collection doesn't offer it.
enum CookbookHomeContent: Equatable {
    case rows([WaffledAPI.CookbookRow])
    case nothingMatches
    /// The library has something, but no shelf holds it (all hidden, or every recipe kept
    /// and cooked lately).
    case noShelves
    case emptyLibrary

    static func of(_ rows: [WaffledAPI.CookbookRow], recipesOnly: Bool = false, hiding: String? = nil,
                   narrowed: Bool, librarySize: Int) -> CookbookHomeContent {
        let visible = rows.filter { row in
            !(recipesOnly && row.kind == "meals") && (hiding == nil || row.collectionId != hiding)
        }
        if !visible.isEmpty { return .rows(visible) }
        if narrowed { return .nothingMatches }
        return librarySize > 0 ? .noShelves : .emptyLibrary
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

/// Filling a collection from the Cookbook: each tap adds at once, so moving between shelves,
/// collections and a search never loses a pick. What is in the collection is marked.
@MainActor
@Observable
final class CookbookCollectState {
    let name: String
    private(set) var inside: Set<String> = []
    private(set) var adding: Set<String> = []
    private(set) var status: String
    private(set) var failed = false

    init(name: String) {
        self.name = name
        status = "Tap a recipe or meal to add it to \(name)."
    }

    func loaded(_ cards: [WaffledAPI.CookbookCard]) {
        inside.formUnion(cards.map(\.id))
    }

    func lookupFailed() {
        status = "Couldn’t check what’s already in \(name), so nothing is shown as added."
    }

    func mark(_ card: WaffledAPI.CookbookCard) -> String? {
        inside.contains(card.id) ? "✓ Added" : adding.contains(card.id) ? "Adding…" : nil
    }

    func add(_ card: WaffledAPI.CookbookCard, using send: (WaffledAPI.CookbookCard) async throws -> Void) async {
        await add(card.id, title: card.title) { try await send(card) }
    }

    /// A recipe written from inside the picker goes in as if its card had been tapped.
    func add(created recipe: WaffledAPI.RecipeSummary, using send: (String) async throws -> Void) async {
        await add("recipe:\(recipe.id)", title: recipe.title) { try await send(recipe.id) }
    }

    private func add(_ cardId: String, title: String, send: () async throws -> Void) async {
        guard !inside.contains(cardId), !adding.contains(cardId) else { return }
        adding.insert(cardId)
        defer { adding.remove(cardId) }
        do {
            try await send()
            inside.insert(cardId)
            status = "Added \(title)"
            failed = false
        } catch {
            status = "Couldn’t add \(title) to \(name)."
            failed = true
        }
    }
}

extension WaffledAPI.CookbookRecipeCard {
    /// The card's two pills: its course, then its tags. A recipe is often tagged with its
    /// own course too.
    var pills: [String] {
        guard let course, !course.isEmpty else { return Array(tags.prefix(2)) }
        let others = tags.filter { $0.caseInsensitiveCompare(course) != .orderedSame }
        return Array(([course.capitalized] + others).prefix(2))
    }
}

extension WaffledAPI.CookbookCard {
    var title: String {
        switch self {
        case .recipe(let r): return r.title
        case .meal(let m): return m.title
        }
    }
}
