import Foundation

/// One dish being cooked — a recipe with its own method and, crucially, its own place in
/// it. A plate ("BBQ Sunday" = BBQ Chicken + Potato Salad + Coleslaw + Peach Cobbler) is
/// several of these on the go at once, so bringing the side forward must never rewind the
/// main.
struct CookDish: Identifiable, Equatable {
    /// The recipe id — also how this dish's timers are keyed.
    let id: String
    let title: String
    /// `main` / `side` / `dessert` — the plate's free-text role; nil when a recipe is
    /// cooked on its own.
    let role: String?
    let steps: [WaffledAPI.RecipeStepDTO]
    let ingredients: [WaffledAPI.RecipeIngredientDTO]
    /// Where this dish is in its own method — kept while another dish is on screen.
    var index: Int = 0
    /// Which of this dish's ingredients have gone in. Per dish for the same reason
    /// `index` is: bringing the side forward must not tick anything off the main.
    /// Session-only — nothing about a tick is written to the server.
    var ticked: Set<String> = []
    /// Opened at least once — a tab that never was reads "not started".
    var visited = false
    /// Stepped through to the end on a plate ("Next dish" from its last step).
    var done = false

    /// Clamp a step to one this dish actually has.
    func clamp(_ i: Int) -> Int { steps.isEmpty ? 0 : min(max(0, i), steps.count - 1) }
}

/// A dish's fetched method. Keeps the (pure) plate builder independent of the recipe
/// detail DTO the store fetches, so composing a plate is testable without a network.
struct CookMethod: Equatable, Sendable {
    let title: String
    let steps: [WaffledAPI.RecipeStepDTO]
    let ingredients: [WaffledAPI.RecipeIngredientDTO]
}

/// What is being cooked, minus every side effect: the dishes, which one is on screen, and
/// where each one is. `CookSessionStore` owns one of these and wraps it in the async /
/// alarm / notification shell — the rules live here so they can be tested directly.
struct CookSession: Equatable {
    /// The plate these dishes came from; nil ⇒ one recipe cooked on its own. A ONE-dish
    /// plate is still a plate (its timers name the dish, and a tapped notification
    /// re-opens the plate), so this — never `dishes.count` — is the test for "is a plate".
    let plateId: String?
    /// The plate's name, or the lone recipe's title.
    let title: String
    private(set) var dishes: [CookDish]
    private(set) var activeDishId: String
    /// Where a timer jump pulled you off, so one tap can put you back.
    ///
    /// A fired timer moves you to ITS dish and ITS step, which is right — the beeping
    /// pan is the live one — but it costs you the place you were reading. On a plate
    /// that's a dish you can at least tab back to; when the timer belongs to the dish
    /// you're already on, nothing else remembers.
    private(set) var returnMark: Mark?

    struct Mark: Equatable, Sendable {
        let dishId: String
        let step: Int
    }

    /// The planned night being cooked, when Cook mode was started from the Plan. Its
    /// presence decides how the cook is logged — see `logTarget`.
    private(set) var entryId: String?

    /// nil when there's nothing to cook — a session always has at least one dish.
    init?(plateId: String?, title: String, dishes: [CookDish], entryId: String? = nil) {
        guard let first = dishes.first else { return nil }
        self.plateId = plateId
        self.title = title
        self.dishes = dishes
        self.dishes[0].visited = true
        self.activeDishId = first.id
        self.entryId = entryId
    }

    var isPlate: Bool { plateId != nil }

    /// Started again, this time from the Plan.
    mutating func adoptNight(_ entryId: String) { self.entryId = entryId }

    // MARK: finishing

    enum PrimaryAction: Equatable { case next, nextDish, markCooked }

    /// The nav bar's forward button: Next step, then on a plate "Next dish" until the
    /// last unfinished dish, whose last step is "Mark cooked".
    var primaryAction: PrimaryAction {
        guard let dish = activeDish else { return .markCooked }
        if dish.index < dish.steps.count - 1 { return .next }
        if isPlate && dishes.contains(where: { !$0.done && $0.id != activeDishId }) { return .nextDish }
        return .markCooked
    }

    /// Mark the dish on screen done and bring up the next unfinished one (wrapping). False
    /// when none is left.
    @discardableResult
    mutating func finishDish() -> Bool {
        guard let i = activeSlot else { return false }
        dishes[i].done = true
        let order = Array(dishes.indices[(i + 1)...]) + Array(dishes.indices[..<i])
        guard let next = order.first(where: { !dishes[$0].done }) else { return false }
        activeDishId = dishes[next].id
        dishes[next].visited = true
        return true
    }

    /// A dish tab's progress: "step 2 of 5", "not started" or "✓ done".
    func status(of dishId: String) -> String {
        guard let d = dishes.first(where: { $0.id == dishId }) else { return "" }
        if d.done { return "✓ done" }
        if !d.visited || d.steps.isEmpty { return "not started" }
        return "step \(d.index + 1) of \(d.steps.count)"
    }

    /// How "Mark cooked" is logged. Exactly one path per cook: a night logs every dish
    /// itself, so posting the recipes too would count each cook twice.
    enum LogTarget: Equatable {
        /// `POST /api/meals/entries/:id/cooked`.
        case night(String)
        /// `POST /api/recipes/:id/cooked`, once per recipe, same input.
        case recipes([String])
    }

    var logTarget: LogTarget {
        if let entryId { return .night(entryId) }
        return .recipes(dishes.map(\.id))
    }

    private var activeSlot: Int? { dishes.firstIndex { $0.id == activeDishId } }
    var activeDish: CookDish? { activeSlot.map { dishes[$0] } }
    var steps: [WaffledAPI.RecipeStepDTO] { activeDish?.steps ?? [] }
    var ingredients: [WaffledAPI.RecipeIngredientDTO] { activeDish?.ingredients ?? [] }

    /// The step the dish *on screen* is on. Every dish keeps its own, so this reads and
    /// writes through to the active one (clamped to that dish's method).
    var index: Int {
        get { activeDish?.index ?? 0 }
        set {
            guard let i = activeSlot else { return }
            dishes[i].index = dishes[i].clamp(newValue)
            dishes[i].visited = true
        }
    }

    // MARK: ticking ingredients off

    /// Has this ingredient gone in? Reads the dish on screen, like `index`.
    func isTicked(_ key: String) -> Bool { activeDish?.ticked.contains(key) ?? false }

    /// Tick an ingredient off, or put it back.
    mutating func toggleTick(_ key: String) {
        guard let i = activeSlot else { return }
        if dishes[i].ticked.remove(key) == nil { dishes[i].ticked.insert(key) }
    }

    /// How many of the dish's OWN listed ingredients are ticked. A tick on something a
    /// step named but the list never held doesn't count towards the list.
    var tickedCount: Int { ingredients.filter { isTicked($0.id) }.count }

    /// A step names its ingredients as free text ("4 cloves garlic"); the recipe's list
    /// holds them as rows with ids. Tie the two together by the longest ingredient name
    /// the text actually contains — the same longest-name-wins rule the recipe editor
    /// uses when it parses a pasted recipe. Text matching no row ("a pinch of salt")
    /// keys off itself, so it can still be ticked, just not tied to a row.
    /// Mirrors `ingredientKey` in the web app's CookMode.tsx — keep the two in step.
    static func ingredientKey(_ chip: String, in ingredients: [WaffledAPI.RecipeIngredientDTO]) -> String {
        let text = chip.trimmingCharacters(in: .whitespaces).lowercased()
        let match = ingredients
            .map { (ing: $0, name: $0.name.trimmingCharacters(in: .whitespaces).lowercased()) }
            .filter { !$0.name.isEmpty && namesWordIn(text, $0.name) }
            .max { $0.name.count < $1.name.count }
        return match?.ing.id ?? "text:\(text)"
    }

    /// Does `name` appear in `text` starting where a word starts? Plain containment was
    /// too eager: it matched a name buried inside a longer word — "oil" inside "boiling",
    /// "ice" inside "rice" — so a chip struck an ingredient the step never named. The END
    /// is deliberately left unchecked, which is what keeps a plural matching its singular
    /// ("onion" in "2 onions"). Both sides are already lowercased.
    /// Mirrored by `nameStartsAWord` in the web app's CookMode.tsx.
    static func namesWordIn(_ text: String, _ name: String) -> Bool {
        var from = text.startIndex
        while let r = text.range(of: name, range: from..<text.endIndex) {
            if r.lowerBound == text.startIndex { return true }
            let prev = text[text.index(before: r.lowerBound)]
            if !prev.isLetter && !prev.isNumber { return true }
            from = text.index(after: r.lowerBound)
        }
        return false
    }

    /// "3 tbsp", or "" when the row has no parsed amount.
    static func amountText(_ ing: WaffledAPI.RecipeIngredientDTO) -> String {
        guard let amt = ing.amount else { return "" }
        return RecipeAmount.format(amt) + (ing.unit.map { " \($0)" } ?? "")
    }

    /// The editor writes a picked ingredient with no per-step amount as its bare NAME, so a
    /// chip that IS a row's name borrows that row's measurement. Anything else is the
    /// author's own words and stays as written. Mirrors `chipLabel` in the web CookMode.tsx.
    static func chipLabel(_ chip: String, in ingredients: [WaffledAPI.RecipeIngredientDTO]) -> String {
        let text = chip.trimmingCharacters(in: .whitespaces)
        let lc = text.lowercased()
        guard let row = ingredients.first(where: { $0.name.trimmingCharacters(in: .whitespaces).lowercased() == lc }) else {
            return chip
        }
        let amt = amountText(row)
        return amt.isEmpty ? chip : "\(amt) \(text)"
    }

    /// The overview list's name column. With no parsed amount, an imported line keeps its
    /// quantity only in `display`.
    static func listName(_ ing: WaffledAPI.RecipeIngredientDTO) -> String {
        if let sub = ing.sub { return sub }
        if ing.amount == nil, let display = ing.display, !display.isEmpty { return display }
        return ing.name
    }

    func contains(_ dishId: String) -> Bool { dishes.contains { $0.id == dishId } }

    /// Bring another dish on screen; its own step is restored untouched. False ⇒ that
    /// dish isn't part of this session.
    @discardableResult
    mutating func activate(_ dishId: String) -> Bool {
        guard let i = dishes.firstIndex(where: { $0.id == dishId }) else { return false }
        activeDishId = dishId
        dishes[i].visited = true
        return true
    }

    /// Go to a dish AND a step inside it — what a fired timer, or a tap in the dock,
    /// does. Deliberately one call: setting `index` first would move the *outgoing*
    /// dish's pointer instead.
    @discardableResult
    mutating func jump(toDish dishId: String, step: Int) -> Bool {
        guard let i = dishes.firstIndex(where: { $0.id == dishId }) else { return false }
        let wasDish = activeDishId
        let wasStep = index
        let clamped = dishes[i].clamp(step)
        // A jump that lands where you already stand is not a journey — offering a way
        // "back" to the step you're reading would be noise.
        let moved = wasDish != dishId || wasStep != clamped
        dishes[i].index = clamped
        dishes[i].visited = true
        activeDishId = dishId
        if moved { returnMark = Mark(dishId: wasDish, step: wasStep) }
        return true
    }

    /// Take the offer: return to the dish and step the last jump pulled you off.
    @discardableResult
    mutating func goBack() -> Bool {
        guard let mark = returnMark, let i = dishes.firstIndex(where: { $0.id == mark.dishId })
        else { return false }
        dishes[i].index = dishes[i].clamp(mark.step)
        activeDishId = mark.dishId
        returnMark = nil
        return true
    }

    /// The × on the pill — forget the offer, stay put.
    mutating func dismissReturn() { returnMark = nil }

    /// The offer to show, or nil. Deliberately hidden once you're standing on it: you
    /// may well have walked back yourself, and a button pointing at your own feet is
    /// worse than no button. Otherwise it stays until used or dismissed.
    var pendingReturn: Mark? {
        guard let mark = returnMark else { return nil }
        if mark.dishId == activeDishId && mark.step == index { return nil }
        return mark
    }

    /// The dish a pending offer points at, for the pill's label.
    var pendingReturnTitle: String? {
        guard let mark = pendingReturn else { return nil }
        return dishes.first { $0.id == mark.dishId }?.title
    }

    /// The timers belonging to one dish. Timers live in ONE flat list across the whole
    /// plate (they all keep running whichever dish you're looking at) — this is how the
    /// dish tabs and the dock slice it.
    static func timers(_ all: [CookTimer], for dishId: String) -> [CookTimer] {
        all.filter { $0.dishId == dishId }
    }

    /// Build a session for a whole plate. Dishes come out in `sortOrder` (never trust
    /// arrival order), and a dish whose method failed to load is skipped rather than
    /// sinking the plate — one unreachable side shouldn't stop you cooking dinner.
    /// nil ⇒ nothing loaded, so there is nothing to cook.
    static func plate(_ meal: WaffledAPI.MealDTO, methods: [String: CookMethod],
                      entryId: String? = nil) -> CookSession? {
        // Sort is not stable, so tie-break on arrival order to keep equal sortOrders put.
        let ordered = meal.recipes.enumerated()
            .sorted { ($0.element.sortOrder, $0.offset) < ($1.element.sortOrder, $1.offset) }
            .map(\.element)
        let dishes = ordered.compactMap { d -> CookDish? in
            guard let m = methods[d.recipeId] else { return nil }
            return CookDish(id: d.recipeId, title: d.title ?? m.title, role: d.role,
                            steps: m.steps, ingredients: m.ingredients)
        }
        return CookSession(plateId: meal.id, title: meal.name, dishes: dishes, entryId: entryId)
    }
}

/// Why Cook Mode can't open on a dish.
enum CookStart {
    static let mealNotLoaded = "Couldn’t load this meal’s recipes. Check your connection and try again."

    /// `steps` is nil when the recipe couldn't be fetched. nil means it can start.
    static func problem(steps: [WaffledAPI.RecipeStepDTO]?) -> String? {
        guard let steps else { return "Couldn’t load that recipe. Check your connection and try again." }
        return steps.isEmpty ? "That recipe has no method steps to cook yet." : nil
    }
}

/// "Note from last time" in Cook mode: the newest cook that left a note.
struct LastCookNote: Equatable, Sendable {
    let text: String
    let cookedOn: String
    let dateLabel: String
}

enum CookNotes {
    /// `cooks` arrive newest first.
    static func latest(_ cooks: [WaffledAPI.RecipeCookDTO]) -> LastCookNote? {
        for c in cooks {
            let t = (c.note ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if !t.isEmpty { return LastCookNote(text: t, cookedOn: c.cookedOn, dateLabel: c.dateLabel) }
        }
        return nil
    }
}

extension WaffledAPI.MealDTO {
    /// The plate to cook: the fixed dishes plus each pool slot's current picks, in slot
    /// order, one dish per recipe (Cook Mode keys dishes and timers by recipe id). A pick
    /// that is also a fixed dish keeps the fixed dish's fuller row.
    var withPoolPicks: WaffledAPI.MealDTO {
        let pools = (slots ?? []).filter { $0.kind == "pool" && !($0.picks ?? []).isEmpty }
        guard !pools.isEmpty else { return self }
        let fixed = Dictionary(recipes.map { ($0.recipeId, $0) }, uniquingKeysWith: { a, _ in a })
        var entries: [(order: Int, sub: Int, dish: WaffledAPI.MealDishDTO)] = recipes.map { ($0.sortOrder, -1, $0) }
        for slot in pools {
            for (i, p) in (slot.picks ?? []).enumerated() {
                let dish = fixed[p.recipeId] ?? WaffledAPI.MealDishDTO(
                    recipeId: p.recipeId, title: p.title, emoji: p.emoji, category: nil,
                    role: slot.role ?? "side", sortOrder: 0, prepTimeMinutes: nil, cookTimeMinutes: nil,
                    servings: nil, imageUrl: nil, cook: nil, onHand: nil, toBuy: 0, toBuyNames: [])
                entries.append((slot.sortOrder ?? .max, p.index ?? i, dish))
            }
        }
        var seen = Set<String>()
        let merged = entries.enumerated()
            .sorted { ($0.element.order, $0.element.sub, $0.offset) < ($1.element.order, $1.element.sub, $1.offset) }
            .map(\.element.dish)
            .filter { seen.insert($0.recipeId).inserted }
            .enumerated()
            .map { i, d in
                WaffledAPI.MealDishDTO(
                    recipeId: d.recipeId, title: d.title, emoji: d.emoji, category: d.category, role: d.role,
                    sortOrder: i, prepTimeMinutes: d.prepTimeMinutes, cookTimeMinutes: d.cookTimeMinutes,
                    servings: d.servings, imageUrl: d.imageUrl, cook: d.cook, onHand: d.onHand,
                    toBuy: d.toBuy, toBuyNames: d.toBuyNames)
            }
        return WaffledAPI.MealDTO(
            id: id, name: name, servings: servings, isSaved: isSaved, createdBy: createdBy,
            createdAt: createdAt, recipeCount: merged.count, emojis: merged.compactMap(\.emoji),
            totalMinutes: totalMinutes, onHand: onHand, toBuy: toBuy, toBuyNames: toBuyNames,
            recipes: merged, slots: slots)
    }
}

/// The link payload a fired cook-timer notification carries, so tapping it re-opens Cook
/// Mode on the DISH that beeped — at the right step, and with the rest of its plate (and
/// their running timers) intact. Kept out of any view so the notification delegate (in
/// `NotificationManager`) can set it without importing view types.
struct CookTimerLink: Equatable {
    /// The recipe whose timer fired: one dish of a plate, or the lone recipe.
    let dishId: String
    let stepIndex: Int
    /// The plate that dish belongs to, when it has one, so re-opening restores the whole
    /// plate rather than just that one recipe.
    let plateId: String?
    /// The planned night being cooked, so finishing after a relaunch still marks it cooked.
    var entryId: String? = nil

    private static let dishKey = "cookDishId"
    /// The pre-plates key, still WRITTEN with the dish id: a notification queued by an
    /// older build (or sitting in the OS queue across an app update) must keep
    /// deep-linking rather than becoming an inert tap.
    private static let recipeKey = "cookRecipeId"
    private static let stepKey = "cookStepIndex"
    private static let plateKey = "cookPlateId"
    private static let entryKey = "cookEntryId"
    private static let timerKey = "cookTimerId"

    /// The `userInfo` a scheduled timer notification carries.
    func userInfo(timerId: String) -> [String: Any] {
        var info: [String: Any] = [Self.dishKey: dishId, Self.recipeKey: dishId,
                                   Self.stepKey: stepIndex, Self.timerKey: timerId]
        if let plateId { info[Self.plateKey] = plateId }
        if let entryId { info[Self.entryKey] = entryId }
        return info
    }

    /// Read one back off a tapped notification; nil ⇒ not one of ours (an event reminder,
    /// say), so the caller falls through to its other handlers.
    static func from(userInfo: [AnyHashable: Any]) -> CookTimerLink? {
        guard let dish = (userInfo[dishKey] as? String) ?? (userInfo[recipeKey] as? String)
        else { return nil }
        return CookTimerLink(dishId: dish, stepIndex: userInfo[stepKey] as? Int ?? 0,
                             plateId: userInfo[plateKey] as? String,
                             entryId: userInfo[entryKey] as? String)
    }
}
