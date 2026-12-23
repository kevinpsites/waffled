import SwiftUI

// The recipe page's pure rules — layout, copy, the rate-and-note request, the pairings
// draft, collection toggles — kept out of the views so RecipeDetailTests can pin them.

extension WaffledAPI.RecipeSummary {
    var includedMeals: [WaffledAPI.CookbookMealCard] { meals?.items ?? [] }

    /// A response without `collectionIds` doesn't carry the extras (ratings, collections,
    /// meals), so keep the ones already on screen.
    func keepingExtras(from old: WaffledAPI.RecipeSummary) -> WaffledAPI.RecipeSummary {
        guard collectionIds == nil else { return self }
        var out = self
        out.ratings = old.ratings
        out.collectionIds = old.collectionIds
        out.meals = old.meals
        return out
    }

    /// A copy with a flipped favorite flag, for optimistic UI before the PATCH lands.
    func withFavorite(_ value: Bool) -> WaffledAPI.RecipeSummary {
        var out = self
        out.isFavorite = value
        return out
    }
}

/// The page's metadata chips (course + New lead, then metadata + veg + dietary), most
/// meaningful first so the ones before "+N more" are the useful ones. Only fields the
/// recipe editor edits: the legacy meal type and source folder are ingest provenance.
enum RecipeDetailChips {
    static func chips(_ r: WaffledAPI.RecipeSummary) -> [TagChip.Chip] {
        var out: [TagChip.Chip] = []
        if let c = r.course { out.append(.init(text: c.capitalized, style: .plain)) }
        // Favorite stays the heart in the toolbar (no redundant tag); New leads the row.
        if r.cookedCount == 0 { out.append(.init(text: "🆕 New", style: .new)) }
        if let c = r.cuisine { out.append(.init(text: c, style: .plain)) }
        if let e = r.effort { out.append(.init(text: "⏱️ \(e)", style: .plain)) }
        for v in r.vegetables ?? [] { out.append(.init(text: "🥬 \(v)", style: .veg)) }
        if let p = r.protein { out.append(.init(text: "🥩 \(p)", style: .plain)) }
        if let b = r.base { out.append(.init(text: "🍚 \(b)", style: .plain)) }
        if let cm = r.cookMethod { out.append(.init(text: "🍳 \(cm)", style: .plain)) }
        for d in r.dietary ?? [] { out.append(.init(text: d, style: .dietary)) }
        return out
    }
}

enum RecipeDetailLayout {
    enum Section: Hashable { case ingredients, method, notes, pairings, meals }
    enum TopAction: Hashable { case favorite, grocery, edit, schedule, share, more }

    struct Plan: Equatable {
        let columns: [[Section]]
        let below: [Section]
    }

    /// Below this the page stacks (iPhone, iPad portrait, an iPad sheet).
    static let twoColumnMinWidth: CGFloat = 900

    static func plan(width: CGFloat) -> Plan {
        if width >= twoColumnMinWidth {
            return Plan(columns: [[.ingredients], [.method, .notes]], below: [.pairings, .meals])
        }
        return Plan(columns: [[.ingredients, .method, .notes, .pairings, .meals]], below: [])
    }

    /// Saving the editor replaces every field, the ingredients and the steps, so it opens only
    /// on the recipe as the server has it, never on the card the page started from.
    static func canEdit(loading: Bool, error: Bool) -> Bool { !loading && !error }

    /// iPhone keeps today's favorite + "more" menu; iPad and wider get five icon buttons.
    static func topActions(compact: Bool) -> [TopAction] {
        compact ? [.favorite, .more] : [.favorite, .grocery, .edit, .schedule, .share]
    }
}

enum RecipeDetailCopy {
    struct Band: Equatable {
        let title: String
        let body: String
    }

    static func mealTileLabel(course: String?) -> String {
        course == "side" ? "Add to a meal" : "Build a meal around this"
    }

    static func timerLabel(_ seconds: Int) -> String {
        if seconds % 60 == 0, let m = CookbookFormat.minutes(seconds / 60) { return "Timer \(m)" }
        return "Timer \(CookTimer.mmss(seconds))"
    }

    /// The To-try band: nil once the recipe is kept.
    static func toTry(toTry: Bool?, cookedCount: Int) -> Band? {
        guard toTry == true else { return nil }
        if cookedCount == 0 {
            return Band(title: "On your To try shelf", body: "Cook it once, then decide whether it stays in your cookbook.")
        }
        let times = cookedCount == 1 ? "once" : "\(cookedCount) times"
        return Band(title: "Keep it?", body: "You’ve cooked this \(times). Keep it in your cookbook, or let it go.")
    }
}

extension PlateRoles {
    /// "Add to a meal" from a side seeds it as a side, not as the main.
    static func forCourse(_ course: String?) -> PlateRole {
        switch course {
        case "side": return side
        case "dessert": return dessert
        default: return main
        }
    }
}

enum RecipeTitleMeta {
    /// The title band's meta line; the view puts a star before the taste rating.
    static func parts(servings: Int, minutes: Int?, cookedCount: Int, lastCooked: String?,
                      ratings: WaffledAPI.CookbookRatings?) -> [String] {
        var out = ["Serves \(servings)"]
        if let m = CookbookFormat.minutes(minutes) { out.append(m) }
        if cookedCount == 0 { out.append("Not cooked yet") }
        else { out.append("Cooked \(cookedCount)×" + (lastCooked.map { " · last \($0)" } ?? "")) }
        if let t = ratings?.taste { out.append("Taste \(t)") }
        if let f = ratings?.filling { out.append("Filling \(f)") }
        if let c = ratings?.cost { out.append("Cost \(c)") }
        return out
    }
}

enum CookLogFormat {
    private static let ymd: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private static func formatter(_ pattern: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.calendar = Calendar(identifier: .gregorian)
        f.timeZone = TimeZone(identifier: "UTC")
        f.dateFormat = pattern
        return f
    }

    private static let short = formatter("MMM d")
    private static let long = formatter("MMM d, yyyy")
    private static let year = formatter("yyyy")

    /// A cook's day ("YYYY-MM-DD", a calendar date, so read in UTC): "Nov 18", or with the
    /// year when it isn't this one.
    static func dateLabel(_ ymdString: String, now: Date) -> String {
        guard let d = ymd.date(from: String(ymdString.prefix(10))) else { return ymdString }
        return year.string(from: d) == year.string(from: now) ? short.string(from: d) : long.string(from: d)
    }

    private static let iso: ISO8601DateFormatter = {
        let f = ISO8601DateFormatter()
        f.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        return f
    }()

    private static func localFormatter(_ pattern: String) -> DateFormatter {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = pattern
        return f
    }

    private static let localShort = localFormatter("MMM d")
    private static let localLong = localFormatter("MMM d, yyyy")

    /// `lastCookedAt` is a timestamp, so it is shown in the device's day, with the year when
    /// it isn't this one.
    static func lastCooked(_ iso8601: String?, now: Date = Date()) -> String? {
        guard let s = iso8601 else { return nil }
        if let d = iso.date(from: s) ?? ISO8601DateFormatter().date(from: s) {
            let thisYear = Calendar.current.isDate(d, equalTo: now, toGranularity: .year)
            return (thisYear ? localShort : localLong).string(from: d)
        }
        return dateLabel(s, now: now)
    }

    static func ratings(taste: Int?, filling: Int?, cost: Int?) -> String? {
        let parts = [taste.map { "Taste \($0)" }, filling.map { "Filling \($0)" }, cost.map { "Cost \($0)" }].compactMap { $0 }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

/// The rate-and-note sheet's draft, for a new cook (Mark cooked) or an edit of a logged one.
struct CookDraft: Equatable {
    var date: Date
    var note = ""
    var taste: Int?
    var filling: Int?
    var cost: Int?

    init(date: Date) { self.date = date }

    init(cook: WaffledAPI.RecipeCookDTO, calendar: Calendar = .current) {
        date = Self.date(cook.cookedOn, calendar: calendar) ?? Date()
        note = cook.note ?? ""
        taste = cook.taste
        filling = cook.filling
        cost = cook.cost
    }

    /// Tapping the chosen value again clears it: every rating is optional.
    static func tapped(_ value: Int, current: Int?) -> Int? { current == value ? nil : value }

    private var trimmedNote: String { note.trimmingCharacters(in: .whitespacesAndNewlines) }

    /// Only a cook made today asks to update the pantry (web does the same).
    func offersPantryUpdate(today: Date, calendar: Calendar = .current) -> Bool {
        calendar.isDate(date, inSameDayAs: today)
    }

    /// POST body. Today is left out so the server logs the household's date.
    func createBody(today: Date, calendar: Calendar = .current) -> [String: JSONValue] {
        var out: [String: JSONValue] = [:]
        if !calendar.isDate(date, inSameDayAs: today) { out["date"] = .string(Self.ymd(date, calendar: calendar)) }
        if !trimmedNote.isEmpty { out["note"] = .string(trimmedNote) }
        if let taste { out["taste"] = .int(taste) }
        if let filling { out["filling"] = .int(filling) }
        if let cost { out["cost"] = .int(cost) }
        return out
    }

    /// PATCH body: absent means untouched on the server, so a cleared field goes as null.
    func editBody(calendar: Calendar = .current) -> [String: JSONValue] {
        [
            "date": .string(Self.ymd(date, calendar: calendar)),
            "note": trimmedNote.isEmpty ? .null : .string(trimmedNote),
            "taste": taste.map(JSONValue.int) ?? .null,
            "filling": filling.map(JSONValue.int) ?? .null,
            "cost": cost.map(JSONValue.int) ?? .null,
        ]
    }

    static func ymd(_ date: Date, calendar: Calendar) -> String {
        let c = calendar.dateComponents([.year, .month, .day], from: date)
        return String(format: "%04d-%02d-%02d", c.year ?? 0, c.month ?? 0, c.day ?? 0)
    }

    static func date(_ ymd: String, calendar: Calendar) -> Date? {
        let p = ymd.prefix(10).split(separator: "-").compactMap { Int($0) }
        guard p.count == 3 else { return nil }
        return calendar.date(from: DateComponents(year: p[0], month: p[1], day: p[2], hour: 12))
    }
}

/// The Edit pairings sheet's draft, saved whole on Done (`PUT /api/recipes/:id/pairings`).
struct PairingDraft: Equatable {
    enum Item: Equatable, Identifiable {
        case recipe(WaffledAPI.CookbookRecipeCard)
        case tag(String)

        var id: String {
            switch self {
            case .recipe(let r): return "recipe:\(r.id)"
            case .tag(let t): return "tag:\(t.lowercased())"
            }
        }
    }

    static let maxTagLength = 60

    let recipeId: String
    private(set) var items: [Item]
    private let original: [Item]

    init(recipeId: String, pairings: [WaffledAPI.RecipePairingDTO]) {
        self.recipeId = recipeId
        let items: [Item] = pairings.compactMap { p in
            if let r = p.recipe { return .recipe(r) }
            if let t = p.tag, !t.isEmpty { return .tag(t) }
            return nil
        }
        self.items = items
        original = items
    }

    var isDirty: Bool { items.map(\.id) != original.map(\.id) }

    private var pairedRecipeIds: Set<String> {
        Set(items.compactMap { if case .recipe(let r) = $0 { return r.id } else { return nil } })
    }

    private var pairedTags: [String] {
        items.compactMap { if case .tag(let t) = $0 { return t } else { return nil } }
    }

    mutating func addRecipe(_ card: WaffledAPI.CookbookRecipeCard) {
        guard card.id != recipeId, !pairedRecipeIds.contains(card.id) else { return }
        items.append(.recipe(card))
    }

    mutating func addTag(_ text: String) {
        guard let tag = tagOffer(for: text) else { return }
        items.append(.tag(tag))
    }

    mutating func remove(_ id: String) { items.removeAll { $0.id == id } }

    /// Search results and suggestions minus this recipe and anything already paired.
    func available(_ cards: [WaffledAPI.CookbookRecipeCard]) -> [WaffledAPI.CookbookRecipeCard] {
        let taken = pairedRecipeIds
        return cards.filter { $0.id != recipeId && !taken.contains($0.id) }
    }

    /// The "Add tag '…'" row: the trimmed text, unless that tag is already paired.
    func tagOffer(for text: String) -> String? {
        let t = String(text.trimmingCharacters(in: .whitespacesAndNewlines).prefix(Self.maxTagLength))
        guard !t.isEmpty, !pairedTags.contains(where: { $0.lowercased() == t.lowercased() }) else { return nil }
        return t
    }

    /// A paired tag the card already carries ("already covered by Green veg").
    func coveredBy(_ card: WaffledAPI.CookbookRecipeCard) -> String? {
        let tags = Set(card.tags.map { $0.lowercased() })
        return pairedTags.first { tags.contains($0.lowercased()) }
    }

    var body: [String: JSONValue] {
        ["items": .array(items.map {
            switch $0 {
            case .recipe(let r): return .object(["recipeId": .string(r.id)])
            case .tag(let t): return .object(["tag": .string(t)])
            }
        })]
    }
}

enum CollectionMembership {
    static func toggled(_ ids: [String], _ id: String) -> (ids: [String], adding: Bool) {
        ids.contains(id) ? (ids.filter { $0 != id }, false) : (ids + [id], true)
    }

    static func body(recipeId: String) -> [String: JSONValue] {
        ["recipeIds": .array([.string(recipeId)])]
    }
}

/// The Add to collection sheet's ticks. Each toggle shows at once and saves on its own, so a
/// failed one is put back alone, over whatever has been ticked since.
@MainActor
@Observable
final class CollectionPicks {
    private(set) var selected: [String]
    var failed = false
    private let onChange: ([String]) -> Void
    /// The sheet can be closed before a save fails, so its host is told too.
    private let onFailure: () -> Void

    init(selected: [String], onChange: @escaping ([String]) -> Void, onFailure: @escaping () -> Void = {}) {
        self.selected = selected
        self.onChange = onChange
        self.onFailure = onFailure
    }

    /// `send` is told whether it is adding; nil saves later, with the recipe.
    func toggle(_ id: String, send: ((Bool) async throws -> Void)?) async {
        let next = CollectionMembership.toggled(selected, id)
        update(next.ids)
        failed = false
        guard let send else { return }
        do {
            try await send(next.adding)
        } catch {
            if selected.contains(id) == next.adding { update(CollectionMembership.toggled(selected, id).ids) }
            failed = true
            onFailure()
        }
    }

    private func update(_ ids: [String]) {
        selected = ids
        onChange(ids)
    }
}
