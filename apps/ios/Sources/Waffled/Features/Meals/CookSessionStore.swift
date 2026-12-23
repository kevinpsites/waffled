import SwiftUI

/// The active Cook Mode session, hoisted OUT of the transient `RecipeDetailView`/
/// `CookModeView` `@State` into a durable, app-level `@Observable` injected via
/// `.environment`. Cook Mode is presented from the app root (`RootView`) off this
/// store, so it survives whatever the inner navigation does when the app backgrounds
/// and returns (on the iPad the kiosk shell otherwise resets to Today, tearing the
/// old in-view cover down). It also owns the running `timers` + `alarm`, so a timer
/// keeps counting across backgrounding, and it's the target a tapped timer
/// notification deep-links into.
///
/// A session is **one or more dishes** (`CookSession`): a plate is cooked as several
/// recipes at once, each holding its own step position, with timers running across all
/// of them. A recipe cooked on its own is simply a one-dish, plate-less session — which
/// is why `start(id:title:steps:ingredients:)` still means exactly what it always did.
@MainActor
@Observable
final class CookSessionStore {
    /// A recipe's cook that needs a "Used from your pantry" confirm. Set by `finish()`
    /// when the server finds on-hand pantry matches; `RootView` presents the shared
    /// `CookConfirmSheet` off it (the back half of the pantry↔meal loop). Identifiable
    /// by recipeId so `.sheet(item:)` drives it.
    struct PantryReconcile: Identifiable, Equatable {
        let id: String            // recipeId
        let title: String
        let matches: [WaffledAPI.RecipeMatch]
    }

    /// What's being cooked — one recipe or a whole plate. Non-nil ⇒ Cook Mode is up.
    private(set) var session: CookSession?
    /// Non-nil ⇒ show the pantry-reconcile sheet after finishing a cook.
    var pendingPantryReconcile: PantryReconcile?
    /// Every running/paused/ringing timer in the session, ACROSS all its dishes — one
    /// flat list, each entry naming the dish it belongs to. Flat (rather than per dish)
    /// because the dock shows the whole plate at once and the ticker reads it every
    /// second; `dishTimers(_:)` slices it when a single dish is what's wanted.
    var timers: [CookTimer] = []
    /// The in-app chime + local-notification scheduler. One instance for the session.
    let alarm = TimerAlarm()
    /// "Note from last time", by dish: the newest cook note, loaded when a session starts.
    private(set) var lastNotes: [String: LastCookNote] = [:]
    /// Bumped after Mark cooked logs, so the Plan and Cookbook reload instead of still
    /// offering Start cooking on a night that's now cooked.
    private(set) var loggedRev = 0
    /// Set between a successful log and the rate sheet closing; see `completeAfterLog`.
    private var logged = false
    /// Recipes already logged for this session — a retry after a partial failure skips them.
    private var loggedDishIds: Set<String> = []
    private var pantryCandidate: (id: String, title: String)?

    private let api = WaffledAPI()
    private let fetchRecipe: @Sendable (_ id: String) async throws -> WaffledAPI.RecipeDetailDTO
    private let fetchMeal: @Sendable (_ id: String) async throws -> WaffledAPI.MealDTO

    init(fetchRecipe: @escaping @Sendable (_ id: String) async throws -> WaffledAPI.RecipeDetailDTO
            = { try await WaffledAPI().recipeDetail(id: $0) },
         fetchMeal: @escaping @Sendable (_ id: String) async throws -> WaffledAPI.MealDTO
            = { try await WaffledAPI().meal(id: $0) }) {
        self.fetchRecipe = fetchRecipe
        self.fetchMeal = fetchMeal
    }

    /// A live session ⇒ present Cook Mode. Bound to the root `.fullScreenCover`.
    var isActive: Bool { session != nil }
    /// The plate's name, or the lone recipe's title — Cook Mode's top bar.
    var title: String { session?.title ?? "" }
    var dishes: [CookDish] { session?.dishes ?? [] }
    var activeDishId: String? { session?.activeDishId }
    var activeDish: CookDish? { session?.activeDish }
    /// True while cooking a plate — the dish tabs show, and timers name their dish.
    var isPlate: Bool { session?.isPlate ?? false }
    var steps: [WaffledAPI.RecipeStepDTO] { session?.steps ?? [] }
    var ingredients: [WaffledAPI.RecipeIngredientDTO] { session?.ingredients ?? [] }

    /// The step Cook Mode is showing *for the dish on screen*. Lives in the session (and
    /// therefore per dish) so it survives a background→foreground teardown of the
    /// presenting view AND so switching dishes doesn't lose anyone's place.
    var index: Int {
        get { session?.index ?? 0 }
        set { session?.index = newValue }
    }

    /// Ingredients ticked off as they go in — per dish, like `index`, and for the same
    /// reason: switching dishes must not disturb the one you left.
    func isTicked(_ key: String) -> Bool { session?.isTicked(key) ?? false }
    func toggleTick(_ key: String) { session?.toggleTick(key) }
    var tickedCount: Int { session?.tickedCount ?? 0 }

    /// One dish's timers — the tab badges and any per-dish view.
    func dishTimers(_ dishId: String) -> [CookTimer] { CookSession.timers(timers, for: dishId) }

    // MARK: starting

    /// Begin cooking a recipe (the Cook Mode button / auto-cook). Unchanged signature —
    /// a lone recipe is just a one-dish, plate-less session.
    ///
    /// Re-tapping the recipe that's already cooking is a no-op so its running timers and
    /// step position are kept — and, since a plate's dishes are recipes too, tapping Cook
    /// on a recipe that's already ON the active plate brings that dish forward instead of
    /// tearing the plate (and the other dishes' timers) down.
    func start(id: String, title: String,
               steps: [WaffledAPI.RecipeStepDTO], ingredients: [WaffledAPI.RecipeIngredientDTO],
               entryId: String? = nil) {
        if session?.contains(id) == true {
            switchToDish(id)
            // A dish's own night is not its plate's: logging it would skip the other dishes.
            if !isPlate { adoptNight(entryId) }
            return
        }
        let dish = CookDish(id: id, title: title, role: nil, steps: steps, ingredients: ingredients)
        guard let s = CookSession(plateId: nil, title: title, dishes: [dish], entryId: entryId) else { return }
        start(s)
    }

    /// Begin a genuinely new session. The outgoing one's pending alerts are cancelled and
    /// its timers dropped — that food is off the counter. This and `end()` are the ONLY
    /// paths that clear timers: moving between a plate's dishes never does (it used to,
    /// which is exactly what made a multi-dish plate impossible to cook).
    func start(_ session: CookSession) {
        cancelTimers()
        self.session = session
        logged = false
        loggedDishIds = []
        pantryCandidate = nil
        loadNotes()
    }

    /// Naming no night keeps the one it has. Refused once some dishes are logged one by
    /// one: logging the night too would count them twice.
    private func adoptNight(_ entryId: String?) {
        guard loggedDishIds.isEmpty, let entryId, session?.entryId != entryId else { return }
        session?.adoptNight(entryId)
        // Alerts already queued carry the session as it was.
        for t in timers where t.running && !t.firing { schedule(t) }
    }

    private func loadNotes() {
        lastNotes = [:]
        let ids = session?.dishes.map(\.id) ?? []
        let api = self.api
        Task {
            for id in ids {
                guard let cooks = try? await api.recipeCooks(recipeId: id), let note = CookNotes.latest(cooks),
                      session?.contains(id) == true else { continue }
                lastNotes[id] = note
            }
        }
    }

    /// Cook a whole plate: every dish, each with its own steps and its own place in them.
    /// The methods are fetched concurrently up front so the dish tabs are ready the moment
    /// Cook Mode opens. Re-starting the plate already cooking is a no-op (timers + per-dish
    /// progress kept); a dish whose recipe won't load is skipped by `CookSession.plate`.
    /// `entryId` is the planned night, when started from the Plan. False when no dish loaded.
    @discardableResult
    func startPlate(_ meal: WaffledAPI.MealDTO, entryId: String? = nil) async -> Bool {
        if session?.plateId == meal.id { adoptNight(entryId); return true }
        let meal = meal.withPoolPicks
        guard let s = CookSession.plate(meal, methods: await methods(for: meal), entryId: entryId) else { return false }
        start(s)
        return true
    }

    /// Same, given only the plate's id (a plate card, or a tapped timer notification).
    @discardableResult
    func startPlate(mealId: String, entryId: String? = nil) async -> Bool {
        if session?.plateId == mealId { adoptNight(entryId); return true }
        guard let meal = try? await fetchMeal(mealId) else { return false }
        return await startPlate(meal, entryId: entryId)
    }

    /// Fetch every dish's steps + ingredients at once. `MealDishDTO` carries the plate's
    /// framing (role, order, cook) but not the method, so each dish needs its own detail
    /// call; in parallel, because a four-dish plate serially would be four round-trips of
    /// staring at a spinner.
    private func methods(for meal: WaffledAPI.MealDTO) async -> [String: CookMethod] {
        let fetchRecipe = self.fetchRecipe
        let ids = meal.recipes.map(\.recipeId)
        return await withTaskGroup(of: (String, CookMethod?).self) { group in
            for id in ids {
                group.addTask {
                    guard let d = try? await fetchRecipe(id) else { return (id, nil) }
                    return (id, CookMethod(title: d.recipe.title, steps: d.steps,
                                           ingredients: d.ingredients))
                }
            }
            var out: [String: CookMethod] = [:]
            for await (id, m) in group { if let m { out[id] = m } }
            return out
        }
    }

    // MARK: moving around

    /// Bring another of the plate's dishes on screen. Its own step is restored, and every
    /// timer — including the one on the dish you just left — keeps running.
    func switchToDish(_ dishId: String) { session?.activate(dishId) }

    /// Go to the dish a timer belongs to, at that timer's step. One call on purpose: a tap
    /// on ANOTHER dish's timer in the dock must move that dish, never the current one.
    func jump(to timer: CookTimer) {
        session?.jump(toDish: timer.dishId, step: timer.stepIndex)
    }

    // MARK: getting back

    /// Where the last timer jump pulled you off, if you aren't already back there — the
    /// screen offers one tap to return. See `CookSession.pendingReturn`.
    var pendingReturn: CookSession.Mark? { session?.pendingReturn }
    /// The dish that offer points at, for the label.
    var pendingReturnTitle: String? { session?.pendingReturnTitle }
    /// Take the offer — restores the dish AND its step.
    func goBack() { session?.goBack() }
    /// The pill's × — forget the offer without moving.
    func dismissReturn() { session?.dismissReturn() }

    // MARK: timers

    /// Start a timer on the dish that's on screen. Timers are keyed by **(dish, step)** —
    /// step 3 of the main and step 3 of the side are different timers — and on a plate the
    /// name carries the dish, so the dock, the alarm and the lock screen all say which pan
    /// is beeping. nil ⇒ nothing is cooking.
    @discardableResult
    func startTimer(secs: Int, stepIndex: Int, stepNumber: Int) -> CookTimer? {
        guard let dish = session?.activeDish else { return nil }
        let t = CookTimer(notifId: "waffled.cook.\(UUID().uuidString)",
                          dishId: dish.id,
                          // Only a plate qualifies its timers; naming the one recipe you're
                          // cooking in every label would just be noise.
                          dishTitle: isPlate ? dish.title : nil,
                          stepIndex: stepIndex, stepNumber: stepNumber, total: secs,
                          fireAt: Date().addingTimeInterval(TimeInterval(secs)),
                          running: true, firing: false, pausedRemaining: secs)
        timers.append(t)
        schedule(t)
        return t
    }

    /// (Re)schedule a timer's out-of-app alert — on start, on resume, and on +1:00.
    /// Re-adding under the same notification id replaces, so those stay idempotent.
    func schedule(_ t: CookTimer) {
        alarm.scheduleNotification(id: t.notifId, fireAt: t.fireAt, name: t.displayName,
                                   link: link(for: t))
    }

    func link(for t: CookTimer) -> CookTimerLink {
        CookTimerLink(dishId: t.dishId, stepIndex: t.stepIndex,
                      plateId: session?.plateId, entryId: session?.entryId)
    }

    /// Drop a timer and its pending alert (dock ✕ / alarm Dismiss).
    func removeTimer(_ t: CookTimer) {
        alarm.cancelNotification(t.notifId)
        timers.removeAll { $0.id == t.id }
    }

    private func cancelTimers() {
        for t in timers { alarm.cancelNotification(t.notifId) }
        timers = []
    }

    // MARK: notifications, ending

    /// A fired cook-timer notification was tapped: (re)present Cook Mode for the dish that
    /// beeped and jump to its step. If that dish is already in the live session we just
    /// move to it (keeping every other timer); otherwise we re-fetch — the whole plate when
    /// the timer named one, else the single recipe — and present that.
    @discardableResult
    func openFromNotification(_ link: CookTimerLink) -> Task<Void, Never>? {
        if session?.contains(link.dishId) == true {
            if session?.entryId == nil, session?.plateId == link.plateId { adoptNight(link.entryId) }
            session?.jump(toDish: link.dishId, step: link.stepIndex)
            return nil
        }
        return Task {
            if let plateId = link.plateId {
                await startPlate(mealId: plateId, entryId: link.entryId)
                if session?.contains(link.dishId) == true {
                    session?.jump(toDish: link.dishId, step: link.stepIndex)
                    return
                }
            }
            guard let d = try? await fetchRecipe(link.dishId) else { return }
            start(id: link.dishId, title: d.recipe.title, steps: d.steps, ingredients: d.ingredients,
                  entryId: link.entryId)
            session?.jump(toDish: link.dishId, step: link.stepIndex)
        }
    }

    /// Leave Cook Mode (the ✕). An explicit user action, so every dish's pending timer
    /// notifications are cancelled here (the background/teardown path never calls this).
    func end() {
        cancelTimers()
        alarm.stop()
        session = nil
        logged = false
        pantryCandidate = nil
    }

    // MARK: finishing

    var primaryAction: CookSession.PrimaryAction { session?.primaryAction ?? .markCooked }
    func status(of dishId: String) -> String { session?.status(of: dishId) ?? "" }

    /// "Next dish" from a dish's last step on a plate.
    func finishDish() { session?.finishDish() }

    /// Mark cooked, from the rate-and-note sheet: posts ONCE per cook (`CookSession.logTarget`)
    /// and leaves Cook mode up — the sheet's dismissal calls `completeAfterLog`, so the cover
    /// never tears down underneath the sheet. False keeps the sheet open to retry.
    func logCook(_ draft: CookDraft) async -> Bool {
        guard let s = session else { return false }
        let body = draft.createBody(today: Date())
        do {
            switch s.logTarget {
            case .night(let entryId):
                _ = try await api.markNightCooked(entryId: entryId, body: body)
            case .recipes(let ids):
                for id in ids where !loggedDishIds.contains(id) {
                    _ = try await api.logCook(recipeId: id, body: body)
                    loggedDishIds.insert(id)
                }
            }
        } catch {
            return false
        }
        // The pantry offer is per recipe, so a plate offers it for the dish finished last
        // (the one on screen); several dishes' matches could decrement one item twice.
        if draft.offersPantryUpdate(today: Date()), let dish = s.activeDish {
            pantryCandidate = (dish.id, dish.title)
        } else {
            pantryCandidate = nil
        }
        logged = true
        return true
    }

    /// The rate sheet closed. After a log, close Cook mode and offer the pantry update;
    /// after Cancel, stay on the last step with nothing logged.
    func completeAfterLog() {
        guard logged else { return }
        let candidate = pantryCandidate
        end()
        loggedRev += 1
        guard let candidate else { return }
        Task {
            if let matches = try? await api.pantryForRecipe(recipeId: candidate.id), !matches.isEmpty {
                pendingPantryReconcile = PantryReconcile(id: candidate.id, title: candidate.title, matches: matches)
            }
        }
    }
}
