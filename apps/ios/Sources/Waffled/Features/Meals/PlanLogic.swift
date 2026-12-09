import Foundation

// The Plan week / month's derived state, kept out of the views so it is built once per
// render pass and unit-tested (Tests/PlanWeekTests.swift). See
// docs/product/cookbook-redesign-plan.md, PR D.

/// What a planned slot holds. Only `recipe` and `meal` are nights to cook; the rest are
/// tinted cells.
enum PlanEntryKind: String, Equatable {
    case recipe, meal, leftovers, note
    case eatingOut = "eating_out"
    case tryNew = "try_new"

    var cooks: Bool { self == .recipe || self == .meal }

    var label: String {
        switch self {
        case .recipe: return "Recipe"
        case .meal: return "Meal"
        case .leftovers: return "Leftovers"
        case .eatingOut: return "Eating out"
        case .tryNew: return "Try something new"
        case .note: return "Note"
        }
    }

    var emoji: String {
        switch self {
        case .recipe, .meal: return "🍽️"
        case .leftovers: return "🥡"
        case .eatingOut: return "🍴"
        case .tryNew: return "✨"
        case .note: return "📝"
        }
    }

    /// The server's `kind`, except that a recipe or meal night whose recipe or meal is gone
    /// reads as a note (nothing left to cook or open).
    static func of(_ d: WaffledAPI.PlanningNightDinner) -> PlanEntryKind {
        guard let raw = d.kind, let k = PlanEntryKind(rawValue: raw) else {
            return infer(recipeId: d.recipeId, mealId: d.mealId, title: d.title)
        }
        return k
    }

    static func of(_ e: WaffledAPI.WeekEntryDTO) -> PlanEntryKind {
        guard let raw = e.kind, let k = PlanEntryKind(rawValue: raw) else {
            return infer(recipeId: e.recipeId, mealId: e.mealId, title: e.title)
        }
        if k == .recipe && e.recipeId == nil { return .note }
        if k == .meal && e.mealId == nil { return .note }
        return k
    }

    /// An older server sends no `kind`: same patterns as the API's `inferEntryKind`.
    static func infer(recipeId: String?, mealId: String?, title: String?) -> PlanEntryKind {
        if recipeId != nil { return .recipe }
        if mealId != nil { return .meal }
        let t = title ?? ""
        func matches(_ pattern: String) -> Bool {
            t.range(of: pattern, options: [.regularExpression, .caseInsensitive]) != nil
        }
        if matches(#"^\s*leftovers\s*$"#) { return .leftovers }
        if matches(#"\b(eating|eat|dining|going)\s*out|take\s*-?out|order(ing)?\s+in|delivery|takeaway\b"#) { return .eatingOut }
        if matches("try something new|try new") { return .tryNew }
        return .note
    }
}

enum PlanDayState: Equatable {
    case past, today, future

    /// Both sides are household `yyyy-MM-dd` strings, which order the same as the dates.
    static func of(_ ymd: String, today: String) -> PlanDayState {
        ymd < today ? .past : (ymd == today ? .today : .future)
    }
}

/// One shuffled pick on a planned night: the "This week's side" box.
struct PlanPick: Equatable, Identifiable {
    let slotId: String
    let index: Int
    let recipeId: String
    let title: String
    let role: String
    let locked: Bool

    var id: String { "\(slotId)#\(index)" }
    /// The pick carries its slot role, not the pool's label, so this reads "side" where
    /// the mock says "veg".
    var eyebrow: String { "This week’s \(role)" }
    var roleLabel: String { role.prefix(1).uppercased() + role.dropFirst() }
}

/// A planned slot as the cards draw it.
struct PlanNight: Equatable {
    let entry: WaffledAPI.WeekEntryDTO
    let kind: PlanEntryKind
    let state: PlanDayState
    let title: String
    /// Fixed dishes ("Shrimp · White rice"), "Recipe", or a plain night's detail.
    let fixedLine: String?
    let picks: [PlanPick]
    let tiles: [CollageTile]
    let cooked: Bool

    var canStartCooking: Bool { kind.cooks && state == .today && !cooked }
    var canMarkCooked: Bool { kind.cooks && state == .past && !cooked }
    var showsCooked: Bool { kind.cooks && cooked }
    /// A past or cooked night's picks are what was eaten: shown, not rerolled.
    var picksEditable: Bool { state != .past && !cooked }

    init(_ e: WaffledAPI.WeekEntryDTO, today: String) {
        entry = e
        kind = PlanEntryKind.of(e)
        state = PlanDayState.of(e.date, today: today)
        cooked = e.status == "cooked"
        let dishes = e.dishes ?? []
        guard kind.cooks else {
            title = e.title ?? kind.label
            fixedLine = e.detail
            picks = []
            tiles = []
            return
        }
        title = e.displayTitle
        picks = dishes.compactMap { d in
            guard d.source == "pick", let slot = d.slotId else { return nil }
            return PlanPick(slotId: slot, index: d.pickIndex ?? 0, recipeId: d.recipeId,
                            title: d.title ?? "Recipe", role: d.role ?? d.course ?? "pick", locked: d.locked == true)
        }
        if kind == .recipe {
            fixedLine = e.detail.map { "Recipe · \($0)" } ?? "Recipe"
        } else {
            let fixed = dishes.filter { $0.source != "pick" }.compactMap(\.title)
            let fallback = (e.meal?.recipes ?? []).compactMap(\.title)
            let names = dishes.isEmpty ? fallback : fixed
            fixedLine = names.isEmpty ? e.detail : names.joined(separator: " · ")
        }
        if !dishes.isEmpty {
            tiles = dishes.map { CollageTile(emoji: $0.emoji, imageUrl: $0.imageUrl, course: $0.course ?? $0.role) }
        } else if let r = e.recipe {
            tiles = [CollageTile(emoji: r.emoji, imageUrl: r.imageUrl, course: r.category)]
        } else {
            tiles = (e.meal?.recipes ?? []).map { CollageTile(emoji: $0.emoji, course: $0.role) }
        }
    }
}

enum PlanWeekSummary {
    /// "4 dinners to cook · 1 open night", counting today on (leftovers and eating out are
    /// neither). Matches the web Plan's `weekSummary`.
    static func line(entries: [WaffledAPI.WeekEntryDTO], dates: [String], today: String) -> String {
        let dinner = Dictionary(entries.filter { $0.mealType == "dinner" }.map { ($0.date, $0) },
                                uniquingKeysWith: { a, _ in a })
        var toCook = 0, open = 0, cooked = 0
        for date in dates {
            let e = dinner[date]
            if e?.status == "cooked" { cooked += 1 }
            if date < today { continue }
            if let e {
                if PlanEntryKind.of(e).cooks && e.status != "cooked" { toCook += 1 }
            } else {
                open += 1
            }
        }
        if toCook == 0 && open == dates.count { return "Nothing planned yet" }
        func plural(_ n: Int, _ word: String) -> String { "\(n) \(word)\(n == 1 ? "" : "s")" }
        var parts: [String] = []
        if toCook > 0 { parts.append("\(plural(toCook, "dinner")) to cook") }
        if open > 0 { parts.append(plural(open, "open night")) }
        if parts.isEmpty { return cooked > 0 ? "\(plural(cooked, "dinner")) cooked" : "Nothing left to cook" }
        return parts.joined(separator: " · ")
    }
}

enum PlanRows {
    static let all = ["breakfast", "lunch", "dinner", "snack"]

    static func label(_ slot: String) -> String { slot.prefix(1).uppercased() + slot.dropFirst() }

    /// The week grid's rows, in meal order: dinner always, the others when some day that week
    /// has one or the row bar put one up empty (`extra`, never saved). A day header's + adds one too.
    static func week(entries: [WaffledAPI.WeekEntryDTO], dates: Set<String>, extra: [String] = []) -> [String] {
        let used = Set(entries.filter { dates.contains($0.date) }.map(\.mealType)).union(extra)
        return all.filter { $0 == "dinner" || used.contains($0) }
    }

    /// What the row bar under the grid offers: the rows the week isn't showing.
    static func hidden(shown: [String]) -> [String] { all.filter { !shown.contains($0) } }

    /// iPhone day card: dinner first (an open dinner is its dashed add), then the day's other meals.
    static func phone(dayEntries: [WaffledAPI.WeekEntryDTO]) -> [String] {
        let planned = Set(dayEntries.map(\.mealType))
        return ["dinner"] + all.filter { $0 != "dinner" && planned.contains($0) }
    }

    /// What a day header's + menu offers: the breakfast, lunch or snack that day lacks.
    static func addable(dayEntries: [WaffledAPI.WeekEntryDTO]) -> [String] {
        let planned = Set(dayEntries.map(\.mealType))
        return all.filter { $0 != "dinner" && !planned.contains($0) }
    }
}

/// A month cell: dinners only, one thumbnail and name.
struct PlanMonthCell: Equatable {
    enum Line: Equatable {
        case cooked
        case pick(String, locked: Bool)
    }

    let title: String
    /// Leftovers, eating out and notes: one muted line, no thumbnail.
    let muted: Bool
    let emoji: String?
    let tile: CollageTile?
    let line: Line?

    init(_ e: WaffledAPI.WeekEntryDTO) {
        let night = PlanNight(e, today: "")
        title = night.title
        guard night.kind.cooks else {
            muted = true
            emoji = night.kind.emoji
            tile = nil
            line = nil
            return
        }
        muted = false
        emoji = nil
        tile = night.tiles.first ?? CollageTile(emoji: "🍽️", course: "main")
        if night.cooked {
            line = .cooked
        } else if let first = night.picks.first {
            let names = night.picks.map(\.title).joined(separator: ", ")
            line = .pick("\(first.roleLabel): \(names)", locked: night.picks.allSatisfy(\.locked))
        } else {
            line = nil
        }
    }
}

/// "Reroll unlocked" reshuffles from today on (as the web does): a night already eaten
/// keeps what was eaten.
enum PlanReroll {
    struct Window: Equatable {
        let start: String
        let days: Int
    }

    static func hasUnlockedPick(_ entries: [WaffledAPI.WeekEntryDTO], today: String) -> Bool {
        entries.contains { e in
            e.date >= today && e.status != "cooked"
                && (e.dishes ?? []).contains { $0.source == "pick" && $0.locked != true }
        }
    }

    /// Why Reroll unlocked picks is off in the Plan my week menu, or nil when it can run.
    static func blocker(_ entries: [WaffledAPI.WeekEntryDTO], dates: [String], today: String) -> String? {
        guard let w = window(dates: dates, today: today) else { return "This week is over" }
        return hasUnlockedPick(entries, today: w.start) ? nil : "No unlocked picks left this week"
    }

    /// The days to send, or nil once the whole week is behind us.
    static func window(dates: [String], today: String) -> Window? {
        guard let first = dates.firstIndex(where: { $0 >= today }) else { return nil }
        return Window(start: dates[first], days: dates.count - first)
    }
}

enum PlanText {
    /// "Dec 7 to 13", or "Nov 29 to Dec 5" across a month.
    static func weekRange(_ start: Date, _ end: Date, _ tz: TimeZone) -> String {
        let sameMonth = DateFmt.string(start, "yyyy-MM", tz) == DateFmt.string(end, "yyyy-MM", tz)
        return "\(DateFmt.string(start, "MMM d", tz)) to \(DateFmt.string(end, sameMonth ? "d" : "MMM d", tz))"
    }

    static func groceryButton(_ toBuy: Int) -> String { "Grocery list · \(toBuy)" }

    static func grocerySub(toBuy: Int, weekOffset: Int) -> String {
        let week: String
        switch weekOffset {
        case 0: week = "this week"
        case 1: week = "next week"
        case -1: week = "last week"
        default: week = "that week"
        }
        return toBuy == 0 ? "Nothing to buy for \(week)" : "\(toBuy) to buy for \(week)"
    }
}

/// Where the Plan's Grocery list button goes: the household week the count is for, and
/// how far that is from this week (it labels the list's week switcher).
struct PlanGroceryLink: Hashable {
    let weekStart: String
    let toBuy: Int
    let weekOffset: Int
}

enum MealsWeekRequest {
    static func path(start: String, days: Int?, grocery: Bool) -> String {
        var path = "/api/meals/week?start=\(start)"
        if let days { path += "&days=\(days)" }
        if grocery { path += "&grocery=1" }
        return path
    }
}

enum PlanRequest {
    static func reroll(slotId: String?, index: Int?) -> [String: JSONValue] {
        var out: [String: JSONValue] = [:]
        if let slotId { out["slotId"] = .string(slotId) }
        if let index { out["index"] = .int(index) }
        return out
    }

    static func lock(slotId: String, index: Int, locked: Bool) -> [String: JSONValue] {
        ["slotId": .string(slotId), "index": .int(index), "locked": .bool(locked)]
    }

    static func swap(slotId: String, index: Int, recipeId: String) -> [String: JSONValue] {
        ["slotId": .string(slotId), "index": .int(index), "recipeId": .string(recipeId)]
    }

    static func planReroll(start: String, days: Int) -> [String: JSONValue] {
        ["start": .string(start), "days": .int(days)]
    }
}
