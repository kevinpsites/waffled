import Foundation

/// Everything "Plan my week/month & build list" sends to the server, as an ordered value.
///
/// The sheets used to decide this inline — write these nights, clear those, then derive the
/// grocery weeks from what was touched. That left the interesting half untestable: a test
/// could check `GroceryWeeks.weekStarts` on its own, but nothing said an apply actually
/// *issues* those rebuilds. A review proved the gap by reverting either sheet to one
/// `rebuildGroceryFromWeek(weekStart: monthStart)` call — the original month bug — with
/// every iOS test still green.
///
/// So the decision is data and the sheets just execute it, the same shape
/// `MealPlanSwap.writes` already uses for drag-to-swap.
enum MealPlanApply {

    enum Op: Equatable, Sendable {
        /// Upsert one night. `recipeId` and `title` are mutually exclusive: a card backed
        /// by a recipe sends the id, a free-text card sends the words.
        case set(date: String, mealType: String, recipeId: String?, title: String?, cookPersonId: String? = nil)
        /// A night with no recipe (eating out, leftovers, try something new): its typed kind
        /// and one-line detail. A nil detail clears the line the night had.
        case placeholder(date: String, mealType: String, kind: String, title: String, detail: String?, cookPersonId: String? = nil)
        /// Put a plate on a night through `POST /api/meals/:id/schedule`, which copies a SAVED
        /// plate so editing this night never rewrites the library one.
        case schedulePlate(mealId: String, date: String, mealType: String, cookPersonId: String? = nil)
        case clear(date: String, mealType: String)
        case rebuild(weekStart: String)

        /// The night this writes; nil for a grocery rebuild.
        var night: String? {
            switch self {
            case let .set(date, _, _, _, _), let .placeholder(date, _, _, _, _, _),
                 let .schedulePlate(_, date, _, _), let .clear(date, _): return date
            case .rebuild: return nil
            }
        }
    }

    /// Send an apply. A night that fails doesn't stop the rest; the sheet keeps the unsaved
    /// ones on screen to try again, and passes `unbuilt` back as `owed` so a saved night's
    /// week still gets its list. A failed rebuild alone never counts as unsaved.
    @MainActor
    static func run(_ ops: [Op], owed: Set<String> = [], perform: (Op) async -> Bool) async
        -> (saved: Set<String>, unsaved: Set<String>, unbuilt: Set<String>) {
        var saved: Set<String> = [], unsaved: Set<String> = [], weeks = owed
        for op in ops {
            guard let night = op.night else {
                if case .rebuild(let week) = op, !saved.isEmpty { weeks.insert(week) }
                continue
            }
            if await perform(op) { saved.insert(night) } else { unsaved.insert(night) }
        }
        var unbuilt: Set<String> = []
        for week in weeks.sorted() where !(await perform(.rebuild(weekStart: week))) { unbuilt.insert(week) }
        return (saved, unsaved, unbuilt)
    }

    static func unsavedNotice(_ nights: Int) -> String {
        "\(nights == 1 ? "One night" : "\(nights) nights") didn’t save. Check your connection and try again."
    }

    /// What a picker handed back for one slot.
    enum Pick: Equatable, Sendable {
        case recipe(String)
        case plate(String)
    }

    /// The write for a calendar pick — the same plate rule the planners' apply uses.
    static func pick(_ choice: Pick, date: String, mealType: String) -> Op {
        switch choice {
        case let .recipe(id): return .set(date: date, mealType: mealType, recipeId: id, title: nil)
        case let .plate(id): return .schedulePlate(mealId: id, date: date, mealType: mealType)
        }
    }

    /// A planner night picked as a whole plate in "choose it yourself".
    static func plateCard(date: String, mealType: String, meal: WaffledAPI.MealDTO, servings: Int) -> WaffledAPI.PlanCardDTO {
        WaffledAPI.PlanCardDTO(date: date, mealType: mealType, title: meal.name, recipeId: nil, emoji: "🍽️",
                               minutes: meal.totalMinutes, servings: meal.servings > 0 ? meal.servings : servings,
                               note: "Your pick", mealId: meal.id)
    }

    /// The drafted night, replaced by what the planner's picker (`PlanPickerSheet`) handed back.
    /// Nil when it names a recipe or meal the planner hasn't loaded, rather than a wrong dish.
    static func pickedCard(
        _ choice: PlanSlotPick.Choice, onto c: WaffledAPI.PlanCardDTO,
        recipes: [WaffledAPI.RecipeSummary], meals: [WaffledAPI.MealDTO]
    ) -> WaffledAPI.PlanCardDTO? {
        let servings = c.servings ?? 0
        switch choice {
        case .recipe(let id):
            guard let r = recipes.first(where: { $0.id == id }) else { return nil }
            return WaffledAPI.PlanCardDTO(date: c.date, mealType: c.mealType, title: r.title, recipeId: r.id, emoji: r.emoji,
                                          minutes: r.cookTimeMinutes, servings: c.servings, note: "Your pick")
        case .meal(let id):
            guard let m = meals.first(where: { $0.id == id }) else { return nil }
            return plateCard(date: c.date, mealType: c.mealType, meal: m, servings: servings)
        case let .placeholder(kind, detail):
            let line = detail?.trimmingCharacters(in: .whitespacesAndNewlines)
            let kept = line?.isEmpty == false ? line : nil
            return WaffledAPI.PlanCardDTO(date: c.date, mealType: c.mealType, title: kind.label, recipeId: nil, emoji: kind.emoji,
                                          minutes: nil, servings: c.servings, note: kept ?? "Your pick",
                                          kind: kind.rawValue, detail: kept)
        case .typed(let text):
            return WaffledAPI.PlanCardDTO(date: c.date, mealType: c.mealType, title: text.trimmingCharacters(in: .whitespacesAndNewlines),
                                          recipeId: nil, emoji: PlanEntryKind.note.emoji, minutes: nil, servings: c.servings,
                                          note: "Your pick", kind: PlanEntryKind.note.rawValue)
        }
    }

    /// Where a drafted dish comes from. A night with no recipe on purpose has none: it isn't a
    /// "✨ New dish" to go and find.
    static func sourceTag(_ c: WaffledAPI.PlanCardDTO) -> String? {
        if c.mealId != nil { return "🍽️ Saved meal" }
        if c.recipeId != nil { return "📖 From library" }
        return c.kind == nil ? "✨ New dish" : nil
    }

    /// Exchange the dishes on two nights; the dates stay put. Every field naming the dish moves
    /// together, or a plate's id stays behind on the old night under the new night's title.
    static func swapDishes(_ cards: [WaffledAPI.PlanCardDTO], _ a: String, _ b: String) -> [WaffledAPI.PlanCardDTO] {
        guard let ca = cards.first(where: { $0.date == a }), let cb = cards.first(where: { $0.date == b }) else { return cards }
        func move(_ dish: WaffledAPI.PlanCardDTO, onto night: WaffledAPI.PlanCardDTO) -> WaffledAPI.PlanCardDTO {
            WaffledAPI.PlanCardDTO(date: night.date, mealType: night.mealType, title: dish.title, recipeId: dish.recipeId,
                                   emoji: dish.emoji, minutes: dish.minutes, servings: dish.servings, note: dish.note,
                                   mealId: dish.mealId, kind: dish.kind, detail: dish.detail, cookPersonId: dish.cookPersonId)
        }
        return cards.map { $0.date == a ? move(cb, onto: $0) : $0.date == b ? move(ca, onto: $0) : $0 }
    }

    /// The week's nights to draft: the chosen ones, less any holding a locked card for this meal.
    static func nightsToDraft(_ chosen: Set<String>, current: [WaffledAPI.PlanCardDTO],
                              locked: Set<String>, mealType: String) -> [String] {
        let kept = current.filter { locked.contains($0.date) && $0.mealType == mealType }.map(\.date)
        return chosen.subtracting(kept).sorted()
    }

    /// The month's review after planning it again: locked cards stay as they are, the rest is
    /// what the server sent. `dirty` keeps the locked cards that still have to be written over
    /// a planned night.
    static func replanned(drafted: [WaffledAPI.PlanCardDTO], existing: [WaffledAPI.PlanCardDTO],
                          current: [WaffledAPI.PlanCardDTO], locked: Set<String>,
                          plannedDates: Set<String>, dirty: Set<String>) -> (cards: [WaffledAPI.PlanCardDTO], dirty: Set<String>) {
        let kept = current.filter { locked.contains($0.date) }
        let keptDates = Set(kept.map(\.date))
        let cards = kept + (drafted + existing).filter { !keptDates.contains($0.date) }
        return (cards.sorted { $0.date < $1.date },
                keptDates.filter { dirty.contains($0) || !plannedDates.contains($0) })
    }

    /// `plan-month` sends the nights already planned without their kind, line or cook; fill
    /// those in from the planner's own entries, so moving one in the review keeps them.
    static func describing(_ existing: [WaffledAPI.PlanCardDTO], from entries: [WaffledAPI.WeekEntryDTO]) -> [WaffledAPI.PlanCardDTO] {
        let night = Dictionary(entries.map { ("\($0.date)|\($0.mealType)", $0) }, uniquingKeysWith: { a, _ in a })
        return existing.map { card in
            guard let e = night["\(card.date)|\(card.mealType)"], e.recipeId == card.recipeId, e.mealId == card.mealId
            else { return card }
            var out = card
            if card.recipeId == nil && card.mealId == nil {
                guard e.title == card.title else { return card }
                out.kind = PlanEntryKind.of(e).rawValue
                out.detail = e.detail
            }
            out.cookPersonId = e.cook?.personId
            return out
        }
    }

    /// "Plan my week": every drafted night is written, then the grocery weeks those dates
    /// fall in are rebuilt.
    static func week(suggestions: [WaffledAPI.PlanCardDTO], firstDay: HouseholdWeekStart?) -> [Op] {
        let writes = suggestions.map(setOp)
        return writes + rebuildOps(for: suggestions.map(\.date), firstDay: firstDay, whenEmpty: writes.isEmpty)
    }

    /// "Plan my month": new and edited nights are written, nights that were planned before
    /// and have since been skipped are cleared, and every grocery week touched either way
    /// is rebuilt. A night that already existed and wasn't edited is deliberately left
    /// alone — its shopping is already on the list, and rewriting it is pointless traffic.
    static func month(
        suggestions: [WaffledAPI.PlanCardDTO],
        plannedDates: Set<String>,
        dirty: Set<String>,
        skipped: Set<String>,
        firstDay: HouseholdWeekStart?
    ) -> [Op] {
        var ops: [Op] = []
        var touched: [String] = []
        for card in suggestions where !plannedDates.contains(card.date) || dirty.contains(card.date) {
            ops.append(setOp(card))
            touched.append(card.date)
        }
        // Planning again brings a skipped night back as a card, and a night on screen is kept.
        let shown = Set(suggestions.map(\.date))
        for date in skipped.sorted() where plannedDates.contains(date) && !shown.contains(date) {
            ops.append(.clear(date: date, mealType: "dinner"))
            // A cleared night's shopping has to come back OFF the list, so its week is
            // every bit as "touched" as one that gained a dinner.
            touched.append(date)
        }
        return ops + rebuildOps(for: touched, firstDay: firstDay, whenEmpty: ops.isEmpty)
    }

    private static func setOp(_ card: WaffledAPI.PlanCardDTO) -> Op {
        if let mealId = card.mealId { return .schedulePlate(mealId: mealId, date: card.date, mealType: card.mealType, cookPersonId: card.cookPersonId) }
        if card.recipeId == nil, let kind = card.kind {
            return .placeholder(date: card.date, mealType: card.mealType, kind: kind, title: card.title, detail: card.detail,
                                cookPersonId: card.cookPersonId)
        }
        return .set(date: card.date, mealType: card.mealType,
             recipeId: card.recipeId,
             title: card.recipeId == nil ? card.title : nil,
             cookPersonId: card.cookPersonId)
    }

    /// Rebuilds always come after every write. Not cosmetic: a rebuild reads the plan back
    /// off the server, so one issued before its night is written builds the list from the
    /// plan as it was.
    private static func rebuildOps(for dates: [String], firstDay: HouseholdWeekStart?, whenEmpty: Bool) -> [Op] {
        // An apply that wrote nothing rebuilds nothing — a stray rebuild of the current
        // week would un-tick a shopper's list for no reason at all.
        guard !whenEmpty else { return [] }
        return GroceryWeeks.weekStarts(dates, firstDay: firstDay).map { .rebuild(weekStart: $0) }
    }
}
