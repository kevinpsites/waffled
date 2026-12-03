import SwiftUI
import Observation

/// Grocery board view modes.
enum GroceryViewMode: Hashable { case aisle, store, meal }

/// A run of items under one meal in "By meal" mode. `unscheduled` set = a recipe
/// on the list but not on this week's plan; both nil = the trailing
/// "Staples & extras" group.
struct MealGroup: Identifiable {
    let meal: WaffledAPI.GroceryBoardDTO.Meal?
    let items: [WaffledAPI.ListItemDTO]
    var unscheduled: WaffledAPI.GroceryBoardDTO.UnscheduledRecipe? = nil
    /// A Meal Builder plate whose shopping is on the list but which isn't planned
    /// this week ("Add plate to list").
    var unscheduledMeal: WaffledAPI.GroceryBoardDTO.UnscheduledMeal? = nil
    var id: String {
        meal?.id
            ?? unscheduled.map { "unscheduled|\($0.recipeId)" }
            ?? unscheduledMeal.map { "unscheduledMeal|\($0.mealId)" }
            ?? "__extras__"
    }
    /// A plate that earned a heading but has no rows of its own — everything it wants
    /// was already claimed by an earlier meal. It says so rather than duplicating the
    /// rows (one item, one checkbox).
    var isFullyCovered: Bool { items.isEmpty && (meal?.mealId != nil || unscheduledMeal != nil) }
}

/// One list's items — works for any list (Grocery included). Tapping the circle
/// toggles done; tapping the row edits it inline (name + a quantity field on the
/// right). Swipe to delete. Items group by section (aisle for grocery). A checked
/// item lingers in place for a moment, then drops into a collapsed "Completed"
/// section. Online-only (lists aren't a synced table).
@MainActor
@Observable
final class ListDetailModel {
    /// Mutable so converting to/from a template flips the detail into template mode
    /// in place (the returned row carries the new listType).
    private(set) var list: WaffledAPI.ListSummary
    private(set) var items: [WaffledAPI.ListItemDTO] = [] {
        didSet {
            shareText = ShareList.format(rows: items)
            shareMarkdown = ShareList.formatMarkdown(rows: items)
            checkedCount = items.filter(\.checked).count
            provenance = Self.provenance(items, pickRoles: pickRoles)
        }
    }
    /// Grocery only: each row's "where it comes from" line, by item id, built per load.
    private(set) var provenance: [String: GroceryProvenance.Line] = [:]
    private(set) var checkedCount = 0
    /// Each night's shuffled pick's role, for "Shrimp night · shuffled side".
    private var pickRoles: [String: String] = [:]

    private static func provenance(_ items: [WaffledAPI.ListItemDTO], pickRoles: [String: String]) -> [String: GroceryProvenance.Line] {
        var out: [String: GroceryProvenance.Line] = [:]
        for i in items { if let line = GroceryProvenance.line(i.sources, pickRoles: pickRoles) { out[i.id] = line } }
        return out
    }

    /// The list as shareable plain text, rebuilt whenever the items change.
    ///
    /// Derived once per data change rather than in a computed property: the grocery
    /// board's Share control lives in the toolbar, which re-renders on every keystroke
    /// in the search field — and formatting is an O(n) group-and-sort over the whole
    /// list. (Same rule as the pantry's precomputed expiry days.)
    ///
    /// Built from `items`, deliberately NOT `activeItems`: that one also applies the
    /// search filter, and sharing "the list" should hand over the whole list rather
    /// than whatever the sharer happened to have typed in the search box. `items` is
    /// already scoped to the week being viewed (the board is fetched per week), and
    /// the formatter drops checked rows itself.
    private(set) var shareText: String = ""
    /// The same list as a Markdown checklist, for pasting into a notes app that
    /// renders `- [ ]` as a real tick box. Precomputed alongside `shareText` for the
    /// same reason, and holds exactly the same items (unchecked only).
    private(set) var shareMarkdown: String = ""
    /// Checked items still shown in place (before they settle into Completed).
    private(set) var settling: Set<String> = []
    private(set) var loading = true
    private(set) var error = false

    /// This week's meals (grocery board only) — drive the meal grouping + dots.
    private(set) var meals: [WaffledAPI.GroceryBoardDTO.Meal] = [] {
        didSet {
            pickRoles = GroceryProvenance.pickRoles(meals)
            provenance = Self.provenance(items, pickRoles: pickRoles)
        }
    }
    /// Recipes on the list but not on this week's plan (added straight from a
    /// recipe page) — get their own by-meal sections + dot colors.
    private(set) var unscheduled: [WaffledAPI.GroceryBoardDTO.UnscheduledRecipe] = []
    /// Meal Builder plates whose shopping is on the list but which aren't planned this
    /// week ("Add plate to list") — their own by-meal sections + dot colors.
    private(set) var unscheduledMeals: [WaffledAPI.GroceryBoardDTO.UnscheduledMeal] = []
    /// Pantry staples (assumed in-house, left off the list) — tap to add anyway.
    private(set) var staples: [WaffledAPI.GroceryBoardDTO.Staple] = []
    /// Previously-used store names (durable quick-select), loaded for grocery lists.
    private(set) var knownStores: [String] = []
    /// The week the board covers (YYYY-MM-DD) — passed to rebuild.
    private(set) var weekStart = ""
    /// Which week to request (YYYY-MM-DD); nil = the current week (server default). The
    /// view sets this from its week switcher so you can shop a future week without
    /// touching this week's list.
    var requestedWeekStart: String?
    /// True while a rebuild-from-meals is in flight (drives the Refresh spinner).
    private(set) var rebuilding = false

    private let api = WaffledAPI()
    /// Grocery gets the richer board (aisle/meal toggle + meal dots).
    var isGrocery: Bool { list.listType.lowercased() == "grocery" }
    /// A template — edited through this same view, but with its own header actions
    /// (Use / Move to Lists), a badge, and check-off disabled.
    var isTemplate: Bool { list.listType.lowercased() == "template" }

    init(list: WaffledAPI.ListSummary, requestedWeekStart: String? = nil) {
        self.list = list
        self.requestedWeekStart = requestedWeekStart
    }

    /// Canonical grocery aisles in shopping order (mirrors the server's aisles.ts).
    static let groceryAisles = ["Produce", "Pantry", "Dairy & Chilled", "Meat & Seafood", "Bakery", "Frozen", "Other"]

    /// Free-text filter applied to both active and completed items. Empty = show all.
    var searchQuery = ""

    /// True if the item matches the current search (name / section / quantity).
    private func matches(_ item: WaffledAPI.ListItemDTO) -> Bool {
        let q = searchQuery.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !q.isEmpty else { return true }
        if item.name.lowercased().contains(q) { return true }
        if let s = item.section, s.lowercased().contains(q) { return true }
        if let qt = item.quantity, qt.lowercased().contains(q) { return true }
        return false
    }

    /// Active items: unchecked, plus just-checked ones that haven't settled yet.
    private var activeItems: [WaffledAPI.ListItemDTO] {
        items.filter { (!$0.checked || settling.contains($0.id)) && matches($0) }
    }

    /// "By aisle" grouping (also used for non-grocery lists).
    var activeSections: [ListSectionGroup] {
        ListGrouping.sections(activeItems, preferredOrder: isGrocery ? Self.groceryAisles : [])
    }

    /// "By meal" grouping: each active item under its first matching dinner (by
    /// date), with a trailing "Staples & extras" group for anything meal-less.
    func mealSections() -> [MealGroup] {
        MealGrouping.sections(items: activeItems, meals: meals, unscheduled: unscheduled,
                              unscheduledMeals: unscheduledMeals)
    }

    /// "By store" grouping: each active item under its assigned store (alphabetical),
    /// with unassigned items in a trailing "No store" group. Read-only (no drag).
    func storeSections() -> [ListSectionGroup] { StoreGrouping.sections(items: activeItems) }

    /// One meal-color dot per source that wants this item — see `MealDots.colors`.
    func dotColors(for item: WaffledAPI.ListItemDTO) -> [String] {
        MealDots.colors(for: item, meals: meals, unscheduledMeals: unscheduledMeals, unscheduled: unscheduled)
    }

    /// Settled, checked items — shown in the collapsed Completed section.
    var completed: [WaffledAPI.ListItemDTO] { items.filter { $0.checked && !settling.contains($0.id) && matches($0) } }

    /// Counts local edits. A silent poll records this before it goes out and drops its
    /// answer if anything changed while it was in the air — the server composed that
    /// answer before our edit reached it, so applying it would undo what's on screen
    /// (a deleted row reappearing, a checked row going back to unchecked) until the
    /// next poll. An explicit reload isn't guarded: the user asked for server truth.
    private var edits = 0
    func noteLocalEdit() { edits += 1 }

    /// `silent` keeps the current items on screen (no spinner) — used by the
    /// foreground refresh + background poll so another device's edits fold in without
    /// a visible reload flash.
    func load(silent: Bool = false) async {
        if !silent { loading = true; settling = [] }
        let startedAt = edits
        do {
            if isGrocery {
                let board = try await api.groceryBoard(weekStart: requestedWeekStart)
                let rows = board.items.map { var i = $0; if i.section == nil { i.section = i.aisle }; return i }
                let stores = (try? await api.listStores()) ?? knownStores
                if !silent || edits == startedAt {
                    meals = board.meals
                    unscheduled = board.unscheduled ?? []
                    unscheduledMeals = board.unscheduledMeals ?? []
                    staples = board.staples
                    weekStart = board.weekStart
                    items = rows
                    knownStores = stores
                }
            } else {
                let rows = try await api.listItems(listId: list.id)
                if !silent || edits == startedAt { items = rows }
            }
            error = false
        } catch {
            self.error = true
        }
        if !silent { loading = false }
    }

    @discardableResult
    func add(name rawName: String, quantity rawQty: String, section rawSection: String? = nil) async -> WaffledAPI.ListItemDTO? {
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return nil }
        let qty = rawQty.trimmingCharacters(in: .whitespacesAndNewlines)
        let section = rawSection?.trimmingCharacters(in: .whitespacesAndNewlines)
        let sec = (section?.isEmpty == false) ? section : nil
        do {
            let created: WaffledAPI.ListItemDTO
            if isGrocery {
                created = try await api.addGroceryItem(name: name, quantity: qty.isEmpty ? nil : qty, section: sec)
            } else {
                created = try await api.addListItem(listId: list.id, name: name, quantity: qty.isEmpty ? nil : qty, section: sec)
            }
            await load()
            return created
        } catch {
            self.error = true
            return nil
        }
    }

    /// Optimistic toggle. Checking keeps the row in place briefly (settling), then
    /// it animates down into Completed; unchecking returns it to its section now.
    func toggle(_ id: String) async {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        let target = !items[idx].checked
        noteLocalEdit()
        withAnimation { items[idx].checked = target }
        if target {
            settling.insert(id)
            scheduleSettle(id)
        } else {
            settling.remove(id)
        }
        do {
            try await api.patchListItem(id: id, checked: target)
        } catch {
            if let i = items.firstIndex(where: { $0.id == id }) {
                withAnimation { items[i].checked = !target }
            }
            settling.remove(id)
        }
    }

    private func scheduleSettle(_ id: String) {
        Task { [weak self] in
            try? await Task.sleep(for: .seconds(2))
            guard let self else { return }
            // Only settle if it's still checked (the user may have toggled it back).
            if self.items.first(where: { $0.id == id })?.checked == true {
                withAnimation { _ = self.settling.remove(id) }
            }
        }
    }

    /// Optimistic inline edit; revert on failure.
    func edit(_ id: String, name rawName: String, quantity rawQty: String) async {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        let qty = rawQty.trimmingCharacters(in: .whitespacesAndNewlines)
        let prev = items[idx]
        guard name != prev.name || qty != prev.editableQuantity else { return }
        noteLocalEdit()
        items[idx].name = name
        items[idx].quantity = qty.isEmpty ? nil : qty
        // The typed text is the typable form, so it seeds the next edit too — otherwise
        // reopening the row before the next load would show the pre-edit quantity.
        items[idx].quantityInput = qty.isEmpty ? nil : qty
        do {
            try await api.patchListItem(id: id, name: name, quantity: qty)
        } catch {
            if let i = items.firstIndex(where: { $0.id == id }) { items[i] = prev }
        }
    }

    /// Optimistic full-detail edit (name / quantity / assignee / section); revert on
    /// failure. `member` is the chosen assignee (nil = unassigned).
    func editDetails(_ id: String, name rawName: String, quantity rawQty: String,
                     member: SyncedMember?, section rawSection: String, store rawStore: String, priority: Int) async {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        let name = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        let qty = rawQty.trimmingCharacters(in: .whitespacesAndNewlines)
        let section = rawSection.trimmingCharacters(in: .whitespacesAndNewlines)
        let store = rawStore.trimmingCharacters(in: .whitespacesAndNewlines)
        let prev = items[idx]
        noteLocalEdit()
        items[idx].name = name
        items[idx].quantity = qty.isEmpty ? nil : qty
        items[idx].quantityInput = qty.isEmpty ? nil : qty
        items[idx].section = section.isEmpty ? nil : section
        items[idx].store = store.isEmpty ? nil : store
        items[idx].priority = priority
        items[idx].assignee = member.map { .init(name: $0.name, avatarEmoji: $0.emoji, colorHex: $0.colorHex) }
        do {
            try await api.updateItemDetails(id: id, name: name, quantity: qty, assignedTo: member?.id, section: section, store: store, priority: priority)
        } catch {
            if let i = items.firstIndex(where: { $0.id == id }) { items[i] = prev }
        }
    }

    /// Move an item to a different section (drag-and-drop / "Move to section"),
    /// PATCHing just its category. Optimistic; reverts on failure.
    func setSection(_ id: String, to rawSection: String?) async {
        guard let idx = items.firstIndex(where: { $0.id == id }) else { return }
        let section = rawSection?.trimmingCharacters(in: .whitespacesAndNewlines)
        let target = (section?.isEmpty == false) ? section : nil
        guard items[idx].section != target else { return }
        let prev = items[idx]
        noteLocalEdit()
        withAnimation { items[idx].section = target }
        do {
            try await api.patchListItem(id: id, section: target ?? "")
        } catch {
            if let i = items.firstIndex(where: { $0.id == id }) { withAnimation { items[i] = prev } }
        }
    }

    /// Add a pantry staple to the list anyway (it's normally assumed in-house).
    /// Returns the aisle/section it landed in (for the confirmation toast), or nil.
    @discardableResult
    func addStaple(_ name: String) async -> String? {
        do {
            try await api.addGroceryItem(name: name, quantity: nil)
            await load()
            return items.first { $0.name.caseInsensitiveCompare(name) == .orderedSame }?.section
        } catch { self.error = true; return nil }
    }

    /// Reload just the staples master list (after editing them in the sheet).
    func reloadStaples() async {
        staples = (try? await api.pantryStaples()) ?? staples
    }

    /// Rebuild the auto items from this week's planned meals (keeps hand-added and
    /// checked items). Reuses the returned board so it's a single round-trip.
    func rebuild() async {
        guard !weekStart.isEmpty else { return }
        rebuilding = true
        defer { rebuilding = false }
        do {
            let board = try await api.rebuildGrocery(weekStart: weekStart)
            meals = board.meals
            unscheduled = board.unscheduled ?? []
            unscheduledMeals = board.unscheduledMeals ?? []
            staples = board.staples
            weekStart = board.weekStart
            settling = []
            withAnimation {
                items = board.items.map { var i = $0; if i.section == nil { i.section = i.aisle }; return i }
            }
        } catch { self.error = true }
    }

    /// "Start over": un-check everything on this week's list (Refresh keeps checks).
    func startOver() async {
        guard !weekStart.isEmpty else { return }
        do {
            let board = try await api.clearGroceryChecks(weekStart: weekStart)
            settling = []
            withAnimation {
                items = board.items.map { var i = $0; if i.section == nil { i.section = i.aisle }; return i }
            }
        } catch { self.error = true }
    }

    /// Optimistic removal; restore on failure.
    func remove(_ id: String) async {
        let snapshot = items
        noteLocalEdit()
        withAnimation { items.removeAll { $0.id == id } }
        do {
            try await api.deleteListItem(id: id)
        } catch {
            items = snapshot
        }
    }

    /// Clear the Completed section now — soft-deletes every checked item server-side.
    /// Optimistic; restores on failure. (Old checked items also auto-clear on load.)
    func clearCompleted() async {
        let snapshot = items
        noteLocalEdit()
        withAnimation { items.removeAll { $0.checked } }
        settling = []
        do {
            try await api.clearCompletedList(listId: list.id)
        } catch {
            items = snapshot
        }
    }

    /// Bulk-edit section / assignee / priority across `ids` in one call, then reload
    /// so grouping/badges reflect it. Double-optional args distinguish leave-unchanged
    /// (.none) from set-to-null (.some(nil)).
    func bulkPatch(ids: [String], section: String?? = .none, assignedTo: String?? = .none, priority: Int? = nil) async {
        guard !ids.isEmpty else { return }
        do {
            try await api.bulkPatchListItems(ids: ids, section: section, assignedTo: assignedTo, priority: priority)
            await load()
        } catch { self.error = true }
    }

    /// Take an off-plan recipe back off the grocery list (undo "add to grocery"),
    /// removing it from the by-meal "Unscheduled" group. Reloads (it can touch
    /// several rows and strip shared credits server-side).
    func removeRecipe(_ recipeId: String) async {
        do {
            try await api.removeRecipeFromGrocery(recipeId: recipeId, weekStart: weekStart.isEmpty ? nil : weekStart)
            await load()
        } catch { self.error = true }
    }

    /// Take a whole Meal Builder plate back off the grocery list (undo "Add plate to
    /// list"). A row only goes when the plate is its *sole* reason for existing —
    /// anything the week's own plan still needs survives with the plate's credit
    /// stripped, so this can't delete shopping someone else put there.
    func removeMeal(_ mealId: String) async {
        do {
            try await api.removeMealFromGrocery(id: mealId, weekStart: weekStart.isEmpty ? nil : weekStart)
            await load()
        } catch { self.error = true }
    }

    /// Turn this list into a reusable template — converts it in place (it leaves the
    /// rail and becomes the template) and unchecks its items. Flips this view into
    /// template mode. Returns true on success.
    func convertToTemplate() async -> Bool {
        do {
            list = try await api.saveListAsTemplate(listId: list.id)
            await load()   // items came back unchecked server-side
            return true
        } catch {
            self.error = true
            return false
        }
    }

    /// Use this template — spin up a fresh list from its current items (all unchecked).
    /// Returns the new list so the caller can surface / open it.
    func useTemplate() async -> WaffledAPI.ListSummary? {
        do { return try await api.applyListTemplate(templateId: list.id) }
        catch { self.error = true; return nil }
    }

    /// Move this template back into the active Lists rail (undo a convert). Flips the
    /// view back into normal-list mode. Returns true on success.
    func moveToLists() async -> Bool {
        do {
            list = try await api.unmarkTemplate(id: list.id)
            return true
        } catch {
            self.error = true
            return false
        }
    }

    /// Edit the list's name AND emoji (the ⋯ → Edit list sheet). Updates the header
    /// (`list.name`/`list.emoji` drive the nav title + rail). Returns true on success.
    func edit(name rawName: String, emoji rawEmoji: String) async -> Bool {
        let n = rawName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !n.isEmpty else { return false }
        let e = rawEmoji.trimmingCharacters(in: .whitespaces)
        do { list = try await api.updateList(id: list.id, name: n, emoji: e); return true }
        catch { self.error = true; return false }
    }

    /// Soft-delete the whole list. Returns true so the view can pop back + refresh.
    func deleteList() async -> Bool {
        do { try await api.deleteList(id: list.id); return true }
        catch { self.error = true; return false }
    }
}

struct ListDetailView: View {
    @Environment(SyncManager.self) private var sync
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    /// Drives the cross-device liveness poll while this list is on screen.
    private let pollTimer = Timer.publish(every: 20, on: .main, in: .common).autoconnect()
    @State private var model: ListDetailModel
    @State private var confirmingDelete = false
    @State private var draftName = ""
    @State private var draftQty = ""
    /// Target section for the next added item (nil = auto-classify / no section).
    @State private var draftSection: String?
    @State private var query = ""
    @State private var newSectionPrompt = false
    @State private var newSectionName = ""
    @State private var editingId: String?
    @State private var editName = ""
    @State private var editQty = ""
    @State private var showCompleted = false
    @State private var detailItem: WaffledAPI.ListItemDTO?
    @State private var showAddDetail = false
    @State private var addDetailName = ""
    @State private var didAutoDetails = false
    @State private var mode: GroceryViewMode = .aisle
    @State private var railMeal = "dinner"
    /// Which week the grocery board shows (0 = current). Lets you shop a future week
    /// without touching this week's list — meal items are per week, typed items global.
    @State private var weekOffset = 0
    /// Section ids (aisle title or meal-group id) the user has collapsed.
    @State private var collapsed: Set<String> = []
    /// Transient confirmation banner ("Added Butter to Pantry").
    @State private var toast: String?
    @State private var toastTask: Task<Void, Never>?
    @State private var editingStaples = false
    // Multi-select (bulk edit): whether we're selecting + which items are picked.
    @State private var selecting = false
    @State private var selectedIDs: Set<String> = []
    // Staged bulk edits — a menu choice no longer writes immediately; it commits on
    // Done (mirrors web). Tri-state: .none = leave, .some(nil) = clear, .some(x) = set.
    @State private var stagedSection: String?? = .none
    @State private var stagedAssignee: String?? = .none
    @State private var stagedPriority: Int? = nil
    @State private var bulkNewSectionPrompt = false
    @State private var bulkNewSectionName = ""
    @State private var editingList = false
    @FocusState private var focus: Field?

    /// Meal-type ordering for the summary filter (matches the web rail).
    private static let mealTypeOrder = ["breakfast", "lunch", "dinner", "snack"]
    private static let mealTypeLabel = ["breakfast": "Breakfast", "lunch": "Lunch", "dinner": "Dinner", "snack": "Snack"]
    private static let mealTypeEmoji = ["breakfast": "🍳", "lunch": "🥪", "dinner": "🍽️", "snack": "🍎"]

    private enum Field: Hashable { case add, addQty, editName, editQty, search }

    /// True once the search box has text (focus alone doesn't count — hiding chrome
    /// the instant the field is tapped is jarring). Used to hide non-item chrome
    /// (meals recap, pantry staples) so matching results stand out.
    private var searchActive: Bool { !query.trimmingCharacters(in: .whitespaces).isEmpty }

    /// Jump to the Meals tab and open a recipe — tapping a meal in the recap.
    var openRecipe: (WaffledAPI.RecipeSummary) -> Void = { _ in }
    /// The same, for a recap row backed by a Meal Builder plate. Defaulted to a no-op
    /// so a host that has nowhere to push a plate simply leaves those rows inert.
    var openMeal: (WaffledAPI.MealDTO) -> Void = { _ in }

    /// `weekStart` + `weekOffset` open the grocery board on a planned week (the Plan's
    /// Grocery list button); the offset only labels it, so both must be passed together.
    init(list: WaffledAPI.ListSummary,
         weekStart: String? = nil, weekOffset: Int = 0,
         openRecipe: @escaping (WaffledAPI.RecipeSummary) -> Void = { _ in },
         openMeal: @escaping (WaffledAPI.MealDTO) -> Void = { _ in }) {
        _model = State(initialValue: ListDetailModel(list: list, requestedWeekStart: weekStart))
        _weekOffset = State(initialValue: weekStart == nil ? 0 : weekOffset)
        self.openRecipe = openRecipe
        self.openMeal = openMeal
    }

    private var isKiosk: Bool { DeviceExperience.current == .kiosk }

    /// The kiosk column's global bottom edge (measured in `kioskBody`), used with the
    /// real keyboard position to compute how far the add bar must ride up to clear
    /// the keys — see the comment in `kioskBody`.
    @State private var columnBottom: CGFloat = 0
    private var addBarShift: CGFloat {
        KeyboardState.barShift(columnBottom: columnBottom,
                               keyboardTop: KeyboardState.shared.topInWindow)
    }

    var body: some View {
        Group {
            if isKiosk { kioskBody } else { phoneBody }
        }
        .background(WF.canvas)
        .navigationTitle(model.list.name)
        .navigationBarTitleDisplayMode(.inline)
        .safeAreaInset(edge: .top, spacing: 0) {
            if model.isTemplate { templateBanner }
        }
        // An explicit way to put the keyboard away — the add bar keeps focus after
        // every submit (rapid entry), so without this the keyboard has no Done/✕.
        // Dropping focus also commits an in-flight inline edit (see onChange(of: focus)).
        .wfKeyboardDoneToolbar { focus = nil }
        .toolbar {
            // Grocery is auto-built, so it has no template/delete menu — but it still
            // shares, so it gets the bare share icon instead. A template gets
            // Use / Move to Lists / Delete; a normal list gets Save as template / Delete.
            // iPad (kiosk) has no navigation bar — its ⋯ menu lives in the list header
            // (see `kioskListHeader`); iPhone keeps it here in the nav bar.
            if !isKiosk {
                ToolbarItem(placement: .primaryAction) {
                    if model.isGrocery { shareListIcon } else { listActionsMenu }
                }
            }
        }
        .task {
            await model.load()
            if DemoHooks.groceryMode == "meal" { mode = .meal }
            if DemoHooks.openDetails, !didAutoDetails, let first = model.items.first {
                didAutoDetails = true
                detailItem = first
            }
            if DemoHooks.focusAdd {
                try? await Task.sleep(for: .seconds(1))
                focus = .add
            }
        }
        .refreshable { await model.load() }
        .onChange(of: sync.groceryRev) { _, _ in if model.isGrocery { Task { await model.load() } } }
        .onChange(of: sync.listsRev) { _, _ in if !model.isGrocery { Task { await model.load() } } }
        // Cross-device liveness: another family member's check appears without a manual
        // pull-to-refresh. Refetch when the app returns to the foreground, and poll every
        // 20s while this list is on screen. Both are silent (no spinner) and skip while
        // editing / multi-selecting so they can't clobber an in-progress change. The
        // timer handler reads live view state each tick (an async .task loop would capture
        // stale scenePhase/editingId).
        .onChange(of: scenePhase) { _, phase in
            if phase == .active, editingId == nil, !selecting { Task { await model.load(silent: true) } }
        }
        .onReceive(pollTimer) { _ in
            if scenePhase == .active, editingId == nil, !selecting { Task { await model.load(silent: true) } }
        }
        .onChange(of: focus) { _, new in
            // Tapping away from an inline edit commits it.
            if editingId != nil, new != .editName, new != .editQty { commitEdit() }
        }
        .onChange(of: query) { _, q in model.searchQuery = q }
        .onDisappear {
            // Don't lose a typed-but-unsubmitted item when navigating away — commit it.
            if !draftName.trimmingCharacters(in: .whitespaces).isEmpty {
                let name = draftName, qty = draftQty, section = draftSection
                draftName = ""; draftQty = ""
                Task { await model.add(name: name, quantity: qty, section: section) }
            }
        }
        .sheet(item: $detailItem) { item in
            ItemDetailEditor(item: item, members: sync.members, suggestions: sectionSuggestions,
                             storeSuggestions: storeSuggestions, showStore: model.isGrocery) { name, qty, member, section, store, priority in
                Task { await model.editDetails(item.id, name: name, quantity: qty, member: member, section: section, store: store, priority: priority) }
            }
        }
        // The "Add item with details" sheet (from the add bar's sliders button): create the
        // item, then apply assignee/section/store/priority in one go.
        .sheet(isPresented: $showAddDetail) {
            ItemDetailEditor(newItemName: addDetailName, members: sync.members, suggestions: sectionSuggestions,
                             storeSuggestions: storeSuggestions, showStore: model.isGrocery) { name, qty, member, section, store, priority in
                Task {
                    if let created = await model.add(name: name, quantity: qty, section: section) {
                        await model.editDetails(created.id, name: name, quantity: qty, member: member, section: section, store: store, priority: priority)
                    }
                }
            }
        }
        .confirmationDialog("Delete “\(model.list.name)”?", isPresented: $confirmingDelete, titleVisibility: .visible) {
            Button("Delete list", role: .destructive) {
                Task { if await model.deleteList() { sync.bumpLists(); dismiss() } }
            }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This deletes the list and its items. This can’t be undone.")
        }
        .sheet(isPresented: $editingStaples) {
            PantryStaplesEditor(initial: model.staples) { Task { await model.reloadStaples() } }
        }
        .overlay(alignment: .bottom) { toastBanner }
        .alert("New section", isPresented: $newSectionPrompt) {
            TextField("Section name", text: $newSectionName)
            Button("Cancel", role: .cancel) { newSectionName = "" }
            Button("Use") {
                let s = newSectionName.trimmingCharacters(in: .whitespacesAndNewlines)
                if !s.isEmpty { draftSection = s }
                newSectionName = ""
            }
        } message: { Text("New items will be added to this section.") }
        .alert("New section", isPresented: $bulkNewSectionPrompt) {
            TextField("Section name", text: $bulkNewSectionName)
            Button("Cancel", role: .cancel) { bulkNewSectionName = "" }
            Button("Use") {
                let s = bulkNewSectionName.trimmingCharacters(in: .whitespacesAndNewlines)
                if !s.isEmpty { stagedSection = .some(s) }
                bulkNewSectionName = ""
            }
        } message: { Text("Move the selected items into this new section.") }
        .sheet(isPresented: $editingList) {
            // The same name + emoji editor used from the Lists index, so the list's icon
            // is editable in place (no more leaving the list to change its emoji).
            EditListSheet(list: model.list) { name, emoji in
                Task { if await model.edit(name: name, emoji: emoji) { sync.bumpLists() } }
            }
        }
    }

    /// iPhone: items with the meals recap + staples inline in the list.
    private var phoneBody: some View {
        List {
            if model.isGrocery && (!model.meals.isEmpty || !model.unscheduled.isEmpty || !model.unscheduledMeals.isEmpty) && !searchActive {
                summaryPanel
                    .listRowInsets(EdgeInsets(top: 6, leading: 16, bottom: 6, trailing: 16))
                    .listRowSeparator(.hidden).listRowBackground(Color.clear)
            }
            itemRows
            if model.isGrocery && !model.staples.isEmpty && !searchActive {
                staplesPanel
                    .listRowInsets(EdgeInsets(top: 10, leading: 16, bottom: 24, trailing: 16))
                    .listRowSeparator(.hidden).listRowBackground(Color.clear)
            }
        }
        .listStyle(.plain)
        .listSectionSpacing(0)   // no white gaps between sections — one tan surface
        .scrollContentBackground(.hidden)
        // Drag down through the items to tuck the keyboard away (the add bar's field
        // otherwise keeps it up with no way to dismiss on iPhone).
        .scrollDismissesKeyboard(.interactively)
        .safeAreaInset(edge: .top, spacing: 0) { topControls }
        .safeAreaInset(edge: .bottom, spacing: 0) { addBar }
    }

    /// iPad: items as the main column + a side panel with this-week's-meals + pantry
    /// staples (the web grocery layout). The side panel shows only for grocery.
    private var kioskBody: some View {
        HStack(spacing: 0) {
            // topControls and addBar are plain rows here, NOT `.safeAreaInset`s like on
            // iPhone: a List drags inset-pinned chrome down into the window's keyboard
            // safe-area region, which iPadOS under-reports in landscape (accessory +
            // predictive rows uncounted) — burying "Add item" under the keys. The bar
            // additionally rides up by `addBarShift`: the measured distance it would
            // still sit below the REAL keyboard top (`KeyboardState`). An `.offset` is a
            // pure render-time translation, so it can't re-enter the safe-area math that
            // caused the burial — and it self-corrects to 0 whenever the system's own
            // avoidance put the column in the right place.
            VStack(spacing: 0) {
                topControls
                List { itemRows }
                    .listStyle(.plain)
                    .listSectionSpacing(0)   // no white gaps between sections — one tan surface
                    .scrollContentBackground(.hidden)
                    .scrollDismissesKeyboard(.interactively)
                    // The lifted bar is drawn OVER the List's bottom (offset is
                    // render-only), so grow the scrollable range by the same amount —
                    // otherwise the last rows would rest behind the bar, unreachable.
                    .contentMargins(.bottom, addBarShift, for: .scrollContent)
                addBar.offset(y: -addBarShift)
            }
            .onGeometryChange(for: CGFloat.self) { $0.frame(in: .global).maxY } action: { columnBottom = $0 }
            .frame(maxWidth: .infinity)
            if model.isGrocery && !searchActive && (!model.meals.isEmpty || !model.unscheduled.isEmpty || !model.unscheduledMeals.isEmpty || !model.staples.isEmpty) {
                Rectangle().fill(WF.hair).frame(width: 1)
                ScrollView(showsIndicators: false) {
                    VStack(spacing: 16) {
                        // Match the phone gate: the summary card also carries the Unscheduled
                        // recap, so show it whenever there are planned OR unscheduled recipes
                        // (a week with only off-plan adds still needs the side panel).
                        if !model.meals.isEmpty || !model.unscheduled.isEmpty || !model.unscheduledMeals.isEmpty { summaryPanel }
                        if !model.staples.isEmpty { staplesPanel }
                    }
                    .padding(16)
                }
                .frame(width: 340)
                .background(WF.panel.opacity(0.3))
            }
        }
    }

    /// The list's item sections + completed group — shared by both layouts.
    @ViewBuilder private var itemRows: some View {
        if model.items.isEmpty && !model.loading {
            Text(model.error ? "Couldn’t load this list." : "Nothing here yet.")
                .font(.system(size: 14)).foregroundStyle(WF.ink3)
                .listRowSeparator(.hidden).listRowBackground(Color.clear)
        }
        if model.isGrocery && mode == .store {
            // Read-only store grouping (no cross-section drag — that writes `section`).
            ForEach(model.storeSections()) { group in
                Section {
                    if !collapsed.contains(group.id) {
                        ForEach(group.items) { item in itemRow(item) }
                    }
                } header: { storeHeader(group) }
            }
        } else if model.isGrocery && mode == .meal {
            ForEach(model.mealSections()) { group in
                Section {
                    if !collapsed.contains(group.id) {
                        ForEach(group.items) { item in itemRow(item) }
                        // A plate whose shopping is entirely covered by an earlier meal
                        // keeps its heading — otherwise adding it looks like nothing
                        // happened — but says where its items went rather than
                        // duplicating them (one item, one checkbox).
                        if group.isFullyCovered {
                            Text("Everything this plate needs is already on the list above.")
                                .font(.system(size: 12))
                                .foregroundStyle(WF.ink3)
                                .padding(.vertical, 4)
                        }
                    }
                } header: { mealHeader(group) }
            }
        } else {
            // One flat run (headers + items in a single ForEach) so `.onMove` can drag an
            // item ACROSS a header into another section. A sectioned List's `.onMove` only
            // reorders within one section, and its `.dropDestination` silently refuses the
            // drop entirely (verified on-device) — `.onMove` is the drag that actually
            // works next to `.swipeActions`. Headers can't be dragged or deleted; on drop
            // we read the item's new section from the header it landed under (`ListReorder`)
            // and PATCH just that section. Grouping stays visually intact because the rows
            // regroup from `activeSections` once `setSection` updates the item.
            // Build the flat rows ONCE per render (filter→group→sort) and reuse them for
            // both the ForEach and the drop handler, so a drag doesn't recompute the pipeline
            // a second time (per apps/ios/CLAUDE.md's precompute rule).
            let rows = flatDisplayRows
            ForEach(rows) { r in
                switch r {
                case .header(let group):
                    flatHeaderRow(group).moveDisabled(true).deleteDisabled(true)
                case .item(let item, _):
                    itemRow(item)
                }
            }
            .onMove { from, to in handleMove(rows: rows, from: from, to: to) }
        }
        completedSection
    }

    /// A flattened display row for the drag-enabled section view: a section header, or an
    /// item tagged with its section. Built from `activeSections` in render order, so the
    /// indices line up 1:1 with the `ListReorder.Row` array `handleMove` reasons over.
    private enum ListDisplayRow: Identifiable {
        case header(ListSectionGroup)
        case item(WaffledAPI.ListItemDTO, section: String?)
        var id: String {
            switch self {
            case .header(let g): return "h:\(g.id)"
            case .item(let i, _): return "i:\(i.id)"
            }
        }
    }

    /// Headers + visible items in one sequence. Collapsed sections keep their header (a
    /// drop target) but drop their items, matching what the List renders.
    private var flatDisplayRows: [ListDisplayRow] {
        var out: [ListDisplayRow] = []
        for group in model.activeSections {
            out.append(.header(group))
            if !collapsed.contains(group.id) {
                // Tag with the group's real category (sectionValue), NOT its display title —
                // the ungrouped "Items" header maps to a nil category.
                for item in group.items { out.append(.item(item, section: group.sectionValue)) }
            }
        }
        return out
    }

    /// The header inside the flat ForEach. A titled group reuses the normal section header;
    /// the untitled ("no section") group keeps its old look — no visible header — via a
    /// zero-height anchor row that still holds a slot for index alignment + a drop target.
    @ViewBuilder private func flatHeaderRow(_ group: ListSectionGroup) -> some View {
        if group.title != nil {
            sectionHeader(group)
        } else {
            Color.clear.frame(height: 0)
                .listRowInsets(EdgeInsets()).listRowSeparator(.hidden).listRowBackground(Color.clear)
        }
    }

    /// SwiftUI `.onMove` handler: resolve the item's new section from where it landed and
    /// PATCH it. A within-section reorder resolves to nil and is a no-op (we persist section,
    /// not fine order — matching the web drag).
    private func handleMove(rows displayRows: [ListDisplayRow], from: IndexSet, to: Int) {
        let rows: [ListReorder.Row] = displayRows.map { r in
            switch r {
            case .header(let g): return .header(g.sectionValue)
            case .item(let i, let s): return .item(id: i.id, section: s)
            }
        }
        guard let result = ListReorder.targetSection(rows: rows, from: from, to: to) else { return }
        Task { await model.setSection(result.id, to: result.section) }
    }

    /// Whether to show the search field — only worth the space once a list is long.
    private var showSearch: Bool { model.items.count > 6 }

    /// Pinned controls below the nav bar: a search field (long lists) above the
    /// grocery aisle/meal toggle.
    /// The list's ⋯ actions, shared by the iPhone nav bar and the iPad header.
    private var listActionsMenu: some View {
        Menu { listActionButtons } label: {
            Image(systemName: "ellipsis.circle").font(.system(size: 20, weight: .regular))
        }
    }

    /// Unchecked items only, grouped by aisle/section — empty once everything is
    /// ticked off, which is when there's nothing worth handing over. Precomputed in
    /// the model (see `ListDetailModel.shareText`).
    private var shareText: String { model.shareText }

    /// Hand the list to whoever's doing the run. The system share sheet IS the
    /// handoff here (Messages, Mail, Notes, AirDrop): the web offers a QR code
    /// because it needs to get the list *onto* a phone, and on iOS we already are one.
    @ViewBuilder private var shareListButton: some View {
        let text = shareText
        if !text.isEmpty {
            ShareLink(item: text, subject: Text(model.list.name)) {
                Label("Share list", systemImage: "square.and.arrow.up")
            }
        }
    }

    /// The handoff actions behind the share icon, for grocery — which has no ⋯ menu
    /// (it's auto-built, so it has no rename/template/delete actions to put in one).
    ///
    /// A menu rather than a bare ShareLink because there are now two ways to hand the
    /// list over — the share sheet and the Markdown copy — and grocery is the list
    /// people actually share, so it can't be the one that's missing an option.
    @ViewBuilder private var shareListIcon: some View {
        if !shareText.isEmpty {
            Menu {
                shareListButton
                copyMarkdownButton
            } label: {
                Image(systemName: "square.and.arrow.up").font(.system(size: 18, weight: .regular))
            }
        }
    }

    /// Copy the list as a Markdown checklist. Sits beside Share rather than replacing
    /// it: the share sheet hands the list to a person, this hands it to a document.
    @ViewBuilder private var copyMarkdownButton: some View {
        if !model.shareMarkdown.isEmpty {
            Button {
                UIPasteboard.general.string = model.shareMarkdown
                showToast("Copied as Markdown")
            } label: {
                Label("Copy as Markdown", systemImage: "checklist")
            }
        }
    }

    /// Menu contents — same options on iPhone and iPad: Share, Copy as Markdown,
    /// Select, Edit list, template actions, Delete.
    @ViewBuilder private var listActionButtons: some View {
        shareListButton
        copyMarkdownButton
        // Enter multi-select to bulk-edit section / assignee / priority.
        Button { withAnimation { selecting = true; selectedIDs = []; resetBulkStaging() } } label: {
            Label("Select items to edit", systemImage: "checklist")
        }
        Button { editingList = true } label: {
            // Matches the sheet it opens, which is titled "Edit list".
            Label("Edit list", systemImage: "pencil")
        }
        if model.isTemplate {
            Button {
                Task {
                    if let created = await model.useTemplate() {
                        sync.bumpLists()
                        showToast("Made “\(created.name)” from this template")
                    }
                }
            } label: { Label("Use template", systemImage: "plus.square.on.square") }
            Button {
                Task {
                    if await model.moveToLists() {
                        sync.bumpLists()
                        showToast("Moved “\(model.list.name)” back to Lists")
                    }
                }
            } label: { Label("Move to Lists", systemImage: "arrow.uturn.left") }
            Button(role: .destructive) { confirmingDelete = true } label: {
                Label("Delete template", systemImage: "trash")
            }
        } else {
            Button {
                Task {
                    if await model.convertToTemplate() {
                        sync.bumpLists()
                        showToast("Turned “\(model.list.name)” into a template")
                    }
                }
            } label: { Label("Save as template", systemImage: "doc.on.doc") }
            Button(role: .destructive) { confirmingDelete = true } label: {
                Label("Delete list", systemImage: "trash")
            }
        }
    }

    /// iPad-only header: the list name + the ⋯ menu (the kiosk layout has no nav bar,
    /// so the actions would otherwise be unreachable). Grocery has no menu, but still
    /// shares — it gets the share icon alone, right-aligned, so the board below keeps
    /// its full width and its own title treatment.
    @ViewBuilder private var kioskListHeader: some View {
        if model.isGrocery {
            // Only when there's something to share — otherwise the padding alone would
            // leave an empty strip that appears and vanishes as the last item is ticked.
            if !shareText.isEmpty {
                HStack(spacing: 10) {
                    Spacer(minLength: 0)
                    shareListIcon.foregroundStyle(WF.ink2)
                }
                .padding(.horizontal, 16).padding(.top, 8)
            }
        } else {
            HStack(spacing: 10) {
                Text(model.list.name)
                    .font(WF.serif(20, .semibold)).foregroundStyle(WF.ink)
                    .lineLimit(1)
                Spacer(minLength: 8)
                listActionsMenu.foregroundStyle(WF.ink2)
            }
            .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 2)
        }
    }

    @ViewBuilder private var topControls: some View {
        VStack(spacing: 0) {
            if isKiosk { kioskListHeader }
            if showSearch { searchField }
            // Bulk-edit action bar sits directly under the search field (not a bottom
            // overlay, which the tab bar hid) so the section/person/priority actions
            // are obvious the moment you enter select mode.
            if selecting { bulkBar }
            if model.isGrocery && !searchActive { groceryWeekSwitcher; groceryCountsLine }
            if model.isGrocery { modeToggle }
        }
        .background(WF.canvas)
    }

    // MARK: grocery week switcher

    /// `weekOffset` counts steps for the LABEL only. The week actually requested is
    /// derived from `model.weekStart` — the board's own echo of the week the server
    /// chose — because the server snaps every `?weekStart=` onto the household's
    /// boundary while `Cal.weekStart` follows the device region's. When a household
    /// starts its week on Monday and the phone's locale starts on Sunday, computing the
    /// date here sent "next week" to a value that snapped back to the week already
    /// shown, and "last week" two weeks back — leaving one week unreachable entirely.
    private var groceryWeekLabel: String {
        switch weekOffset {
        case 0: return "This week"
        case 1: return "Next week"
        case -1: return "Last week"
        default:
            // Label from the server's answer too, so the heading can't name a different
            // week from the one on screen.
            guard let d = DateFmt.date(model.weekStart, "yyyy-MM-dd", DateFmt.utc) else { return "Another week" }
            return "Week of " + DateFmt.string(d, "MMM d", DateFmt.utc)
        }
    }

    /// Move one week from the week currently shown, and reload.
    private func stepGroceryWeek(_ weeks: Int) {
        guard let next = GroceryWeeks.step(from: model.weekStart, weeks: weeks) else { return }
        weekOffset += weeks
        model.requestedWeekStart = next
        Task { await model.load() }
    }

    /// Prev/next week with a "This week" reset — always visible for grocery so an empty
    /// future week can still be navigated back. Changing the week reloads the board for
    /// that week; this week's list is never touched.
    @ViewBuilder private var groceryWeekSwitcher: some View {
        HStack(spacing: 10) {
            Button { withAnimation { stepGroceryWeek(-1) } } label: {
                Image(systemName: "chevron.left").font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink2)
                    .frame(width: 36, height: 30).background(WF.panel).clipShape(Capsule())
            }.buttonStyle(.plain)
            Text(groceryWeekLabel).font(.system(size: 14, weight: .bold)).foregroundStyle(WF.ink)
                .frame(maxWidth: .infinity)
            if weekOffset != 0 {
                // Back to the server's own current week — nil, not a computed date.
                Button("This week") {
                    withAnimation {
                        weekOffset = 0
                        model.requestedWeekStart = nil
                        Task { await model.load() }
                    }
                }
                .font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ai).buttonStyle(.plain)
            }
            Button { withAnimation { stepGroceryWeek(1) } } label: {
                Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink2)
                    .frame(width: 36, height: 30).background(WF.panel).clipShape(Capsule())
            }.buttonStyle(.plain)
        }
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 2)
    }

    /// "from 4 planned meals · 3 of 17 checked".
    @ViewBuilder private var groceryCountsLine: some View {
        if let line = GroceryProvenance.header(meals: model.meals.count, checked: model.checkedCount, total: model.items.count) {
            Text(line).font(.system(size: 12.5)).foregroundStyle(WF.ink3)
                .frame(maxWidth: .infinity).padding(.horizontal, 16).padding(.bottom, 2)
        }
    }

    /// Inline search box — filters items by name, section, or quantity.
    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink3)
            TextField("Search this list…", text: $query)
                .font(.system(size: 15, weight: .medium))
                .focused($focus, equals: .search)
                .textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.search)
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 15)).foregroundStyle(WF.ink3)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.horizontal, 13).padding(.vertical, 9)
        .background(WF.panel)
        .clipShape(Capsule())
        .overlay(Capsule().strokeBorder(WF.hair, lineWidth: 1))
        .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, model.isGrocery ? 2 : 8)
    }

    /// Section chips offered in the editor: the grocery aisle taxonomy (for grocery
    /// lists) plus any sections already in use on this list, deduped.
    private var sectionSuggestions: [String] {
        var result = model.list.listType.lowercased() == "grocery" ? ListDetailModel.groceryAisles : []
        for s in model.items.compactMap(\.section) where !s.isEmpty && !result.contains(s) {
            result.append(s)
        }
        return result
    }

    /// Store quick-select: the household's previously-used stores (durable, from the
    /// server) merged with any store already in use on this list, deduped.
    private var storeSuggestions: [String] {
        var result = model.knownStores
        for s in model.items.compactMap(\.store) where !s.isEmpty && !result.contains(s) {
            result.append(s)
        }
        return result
    }

    /// A row plus its swipe actions (Delete + Details). Native swipe stays because the
    /// list keeps using `List`; moving an item between sections is handled by the flat
    /// ForEach's `.onMove` (see `itemRows`), not a per-row gesture.
    @ViewBuilder private func itemRow(_ item: WaffledAPI.ListItemDTO) -> some View {
        if selecting {
            // Multi-select mode: the whole row toggles selection; swipe/edit are off.
            selectableRow(item)
                .listRowBackground(WF.canvas)
                .listRowSeparator(.hidden)
        } else {
            row(item)
                // A flat tan sheet: canvas row backgrounds (no white cells) and no hairline
                // separators — the list reads as one continuous surface, not ruled rows.
                .listRowBackground(WF.canvas)
                .listRowSeparator(.hidden)
                .swipeActions(edge: .trailing) {
                    Button(role: .destructive) {
                        Task { await model.remove(item.id) }
                    } label: { Label("Delete", systemImage: "trash") }
                    Button {
                        if editingId != nil { commitEdit() }
                        detailItem = item
                    } label: { Label("Details", systemImage: "slider.horizontal.3") }
                        .tint(WF.ai)
                }
        }
    }

    /// A tap-to-select row shown in multi-select mode (leading checkmark + name/qty/
    /// assignee). Kept simple — editing/checking-off are disabled while selecting.
    @ViewBuilder private func selectableRow(_ item: WaffledAPI.ListItemDTO) -> some View {
        let isSel = selectedIDs.contains(item.id)
        Button {
            if isSel { selectedIDs.remove(item.id) } else { selectedIDs.insert(item.id) }
        } label: {
            HStack(spacing: 12) {
                Image(systemName: isSel ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 21))
                    .foregroundStyle(isSel ? WF.primary : WF.ink3)
                    .frame(width: 32, height: 32)
                if !ListItemPriority.meta(item.priority).icon.isEmpty {
                    Text(ListItemPriority.meta(item.priority).icon).font(.system(size: 13))
                }
                Text(item.name)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(WF.ink)
                Spacer(minLength: 8)
                if let q = item.quantity, !q.isEmpty {
                    Text(q).font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink3)
                }
                if let a = item.assignee, a.avatarEmoji != nil || a.colorHex != nil {
                    Avatar(colorHex: a.colorHex, emoji: a.avatarEmoji ?? "🙂", size: 24)
                }
            }
            .padding(.vertical, 2)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    /// Action bar shown in multi-select mode (under the search field): stage a
    /// section / assignee / priority for the whole selection via native Menus, then
    /// Done commits — a menu tap no longer writes immediately (mirrors web).
    private var bulkBar: some View {
        // Two rows so the action chips get the full width and never squish their labels
        // into two-letters-per-line: top row is the count + Cancel/Done, bottom row the
        // Section / Assign / Priority chips spread evenly across the width.
        VStack(spacing: 10) {
            HStack {
                Text("\(selectedIDs.count) selected")
                    .font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink2)
                Spacer(minLength: 8)
                Button("Cancel") { withAnimation { selecting = false; selectedIDs = []; resetBulkStaging() } }
                    .font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink2)
                Button("Done") { commitBulk() }
                    .font(.system(size: 14, weight: .bold))
                    .foregroundStyle(selectedIDs.isEmpty ? WF.ink3 : WF.primary)
                    .disabled(selectedIDs.isEmpty)
            }
            HStack(spacing: 8) {
                Menu {
                    ForEach(sectionSuggestions, id: \.self) { s in
                        Button(s) { stagedSection = .some(s) }
                    }
                    Button("No section") { stagedSection = .some(nil) }
                    Divider()
                    Button { bulkNewSectionName = ""; bulkNewSectionPrompt = true } label: {
                        Label("New section…", systemImage: "plus")
                    }
                } label: { bulkChip(sectionChipLabel, "folder", active: stagedSection != nil) }
                    .disabled(selectedIDs.isEmpty)
                Menu {
                    ForEach(sync.members, id: \.id) { m in
                        Button { stagedAssignee = .some(m.id) } label: { Text("\(m.emoji ?? "🙂") \(m.name)") }
                    }
                    Button("Unassign") { stagedAssignee = .some(nil) }
                } label: { bulkChip(assignChipLabel, "person", active: stagedAssignee != nil) }
                    .disabled(selectedIDs.isEmpty)
                Menu {
                    ForEach([5, 4, 3, 2, 1], id: \.self) { p in
                        Button { stagedPriority = p } label: { Text(ListItemPriority.meta(p).label) }
                    }
                } label: { bulkChip(priorityChipLabel, "flag", active: stagedPriority != nil) }
                    .disabled(selectedIDs.isEmpty)
            }
        }
        .padding(.horizontal, 16).padding(.vertical, 10)
        .frame(maxWidth: .infinity)
        .background(WF.canvas)
        .overlay(WF.hair.frame(height: 1), alignment: .bottom)
    }

    private var sectionChipLabel: String {
        switch stagedSection {
        case .none: return "Section"
        case .some(.none): return "No section"
        case .some(.some(let s)): return s
        }
    }
    private var assignChipLabel: String {
        switch stagedAssignee {
        case .none: return "Assign"
        case .some(.none): return "Unassign"
        case .some(.some(let id)): return sync.members.first(where: { $0.id == id })?.name ?? "Assigned"
        }
    }
    private var priorityChipLabel: String {
        stagedPriority.map { ListItemPriority.meta($0).label } ?? "Priority"
    }

    private func bulkChip(_ label: String, _ icon: String, active: Bool = false) -> some View {
        HStack(spacing: 5) {
            Image(systemName: icon).font(.system(size: 12, weight: .semibold))
            Text(label)
                .font(.system(size: 13, weight: .semibold))
                .lineLimit(1).minimumScaleFactor(0.8)
        }
        .frame(maxWidth: .infinity)            // each chip takes an equal third of the row
        .padding(.vertical, 9)
        .background(active ? WF.primary.opacity(0.16) : WF.panel).clipShape(Capsule())
        .foregroundStyle(active ? WF.primary : WF.ink)
    }

    private func resetBulkStaging() {
        stagedSection = .none; stagedAssignee = .none; stagedPriority = nil
    }

    /// "Done": write only the fields the user staged, then leave select mode.
    private func commitBulk() {
        // Snapshot the selection + staged values into locals FIRST: resetBulkStaging()
        // below runs synchronously, before the async Task executes, so reading the
        // @State inside the Task would see the already-cleared values and patch nothing.
        let ids = Array(selectedIDs)
        let section = stagedSection
        let assignee = stagedAssignee
        let priority = stagedPriority
        let hasChange = section != nil || assignee != nil || priority != nil
        if !ids.isEmpty && hasChange {
            Task { await model.bulkPatch(ids: ids, section: section, assignedTo: assignee, priority: priority) }
        }
        withAnimation { selecting = false; selectedIDs = []; resetBulkStaging() }
    }

    @ViewBuilder private func sectionHeader(_ group: ListSectionGroup) -> some View {
        if let title = group.title {
            headerChrome {
                collapseButton(id: group.id) {
                    chevron(for: group.id)
                    Text(title.uppercased())
                        .font(.system(size: 11, weight: .heavy)).tracking(0.5)
                        .foregroundStyle(WF.ink3)
                    Spacer(minLength: 6)
                    Text("\(group.items.count)")
                        .font(.system(size: 11, weight: .bold)).foregroundStyle(WF.ink3)
                }
            }
        }
    }

    /// Shared section-header chrome: an opaque tan (canvas) strip spanning the full
    /// width so that, while the header is pinned during scroll, row text doesn't
    /// bleed through behind it.
    private func headerChrome<V: View>(@ViewBuilder _ content: () -> V) -> some View {
        content()
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, 16).padding(.top, 8).padding(.bottom, 4)
            .background(WF.canvas)
            .listRowInsets(EdgeInsets())
            .listRowBackground(WF.canvas)
            .listRowSeparator(.hidden)
    }

    /// A header laid out as a tap target that collapses/expands its section.
    private func collapseButton<V: View>(id: String, @ViewBuilder _ content: () -> V) -> some View {
        Button {
            withAnimation(.easeInOut(duration: 0.2)) {
                if collapsed.contains(id) { collapsed.remove(id) } else { collapsed.insert(id) }
            }
        } label: {
            HStack(spacing: 6) { content() }.contentShape(Rectangle())
        }
        .buttonStyle(.plain)
    }

    /// Disclosure chevron — points right when the section is collapsed, down when open.
    private func chevron(for id: String) -> some View {
        DisclosureChevron(isOpen: !collapsed.contains(id), size: 10)
    }

    /// Grocery-only By aisle / By meal segmented control, pinned below the nav bar.
    @ViewBuilder private var modeToggle: some View {
        if model.isGrocery {
            Picker("View", selection: $mode) {
                Text("By aisle").tag(GroceryViewMode.aisle)
                Text("By store").tag(GroceryViewMode.store)
                Text("By meal").tag(GroceryViewMode.meal)
            }
            .pickerStyle(.segmented)
            .padding(.horizontal, 16).padding(.top, 6).padding(.bottom, 8)
            .background(WF.canvas)
        }
    }

    /// "By meal" section header — a meal-type tag (tinted with the meal's color, so
    /// it doubles as the legend for the item dots) + the meal name + item count.
    @ViewBuilder private func mealHeader(_ group: MealGroup) -> some View {
        headerChrome {
          VStack(alignment: .leading, spacing: 3) {
            collapseButton(id: group.id) {
                chevron(for: group.id)
                if let meal = group.meal {
                    let color = Color(hexString: meal.color) ?? WF.ink3
                    if let type = meal.mealType, !type.isEmpty {
                        Text(type.uppercased())
                            .font(.system(size: 9.5, weight: .heavy)).tracking(0.4)
                            .foregroundStyle(color)
                            .padding(.horizontal, 7).padding(.vertical, 3)
                            .background(color.opacity(0.15))
                            .clipShape(Capsule())
                    }
                    Text((meal.title ?? "Meal").uppercased())
                        .font(.system(size: 11, weight: .heavy)).tracking(0.5)
                        .foregroundStyle(WF.ink3)
                        .lineLimit(1)
                    // A plate is several dishes under one heading — say how many, so
                    // the row reads as a meal rather than a mysteriously large recipe.
                    if let n = meal.recipes?.count, n > 0 {
                        Text("· \(n) \(n == 1 ? "dish" : "dishes")")
                            .font(.system(size: 10, weight: .semibold))
                            .foregroundStyle(WF.ink3.opacity(0.7))
                    }
                } else if let plate = group.unscheduledMeal {
                    let color = Color(hexString: plate.color) ?? WF.ink3
                    Text("PLATE")
                        .font(.system(size: 9.5, weight: .heavy)).tracking(0.4)
                        .foregroundStyle(color)
                        .padding(.horizontal, 7).padding(.vertical, 3)
                        .background(color.opacity(0.15))
                        .clipShape(Capsule())
                    Text(plate.name.uppercased())
                        .font(.system(size: 11, weight: .heavy)).tracking(0.5)
                        .foregroundStyle(WF.ink3)
                        .lineLimit(1)
                } else if let recipe = group.unscheduled {
                    let color = Color(hexString: recipe.color) ?? WF.ink3
                    Text("UNSCHEDULED")
                        .font(.system(size: 9.5, weight: .heavy)).tracking(0.4)
                        .foregroundStyle(color)
                        .padding(.horizontal, 7).padding(.vertical, 3)
                        .background(color.opacity(0.15))
                        .clipShape(Capsule())
                    Text(recipe.title.uppercased())
                        .font(.system(size: 11, weight: .heavy)).tracking(0.5)
                        .foregroundStyle(WF.ink3)
                        .lineLimit(1)
                } else {
                    Text("STAPLES & EXTRAS")
                        .font(.system(size: 11, weight: .heavy)).tracking(0.5)
                        .foregroundStyle(WF.ink3)
                }
                Spacer(minLength: 6)
                Text("\(group.items.count)")
                    .font(.system(size: 11, weight: .bold)).foregroundStyle(WF.ink3)
            }
            // The night's dishes, its shuffled picks marked as this week's.
            if let meal = group.meal, let line = GroceryProvenance.dishLine(meal) {
                Text(line).font(.system(size: 12)).foregroundStyle(WF.ink3).lineLimit(2)
                    .padding(.leading, 16)
            }
          }
        }
        // Long-press an Unscheduled recipe's or plate's header to take it back off the
        // list. Those rows are source='recipe', which the weekly rebuild deliberately
        // never wipes — so this is the ONLY way they come off.
        .contextMenu {
            if let recipe = group.unscheduled {
                Button(role: .destructive) {
                    Task { await model.removeRecipe(recipe.recipeId) }
                } label: { Label("Remove from list", systemImage: "trash") }
            }
            if let plate = group.unscheduledMeal {
                Button(role: .destructive) {
                    Task { await model.removeMeal(plate.mealId) }
                } label: { Label("Remove plate from list", systemImage: "trash") }
            }
        }
    }

    /// "By store" section header — a store tag + the store name + item count.
    @ViewBuilder private func storeHeader(_ group: ListSectionGroup) -> some View {
        headerChrome {
            collapseButton(id: group.id) {
                chevron(for: group.id)
                Text(group.sectionValue == nil ? "🛒" : "🏬").font(.system(size: 12))
                Text((group.title ?? "No store").uppercased())
                    .font(.system(size: 11, weight: .heavy)).tracking(0.5)
                    .foregroundStyle(WF.ink3)
                    .lineLimit(1)
                Spacer(minLength: 6)
                Text("\(group.items.count)")
                    .font(.system(size: 11, weight: .bold)).foregroundStyle(WF.ink3)
            }
        }
    }

    /// Colored dots showing which dinners need this item (grocery board).
    @ViewBuilder private func mealDots(for item: WaffledAPI.ListItemDTO) -> some View {
        let colors = model.dotColors(for: item)
        if !colors.isEmpty {
            HStack(spacing: 3) {
                ForEach(Array(colors.prefix(4).enumerated()), id: \.offset) { _, hex in
                    Circle().fill(Color(hexString: hex) ?? WF.ink3).frame(width: 7, height: 7)
                }
            }
        }
    }

    // MARK: This week's meals (summary + legend)

    /// Meal types actually planned this week, in breakfast→snack order.
    private var availableMealTypes: [String] {
        Self.mealTypeOrder.filter { t in model.meals.contains { $0.mealType == t } }
    }
    /// The selected meal type, falling back to the first available.
    private var effectiveRailMeal: String {
        availableMealTypes.contains(railMeal) ? railMeal : (availableMealTypes.first ?? "dinner")
    }
    /// This week's meals of the selected type, deduped by recipe, earliest first.
    private var railMeals: [WaffledAPI.GroceryBoardDTO.Meal] {
        var seen = Set<String>()
        return model.meals
            .filter { $0.mealType == effectiveRailMeal }
            .sorted { $0.date < $1.date }
            .filter { seen.insert($0.recipeId ?? $0.id).inserted }
    }

    /// "This week's meals" recap — a meal-type filter, the meals of that type (each a
    /// colored pill that doubles as the legend for the item dots), and a Refresh that
    /// rebuilds the auto items from the plan.
    @ViewBuilder private var summaryPanel: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack {
                Text(weekOffset == 0 ? "THIS WEEK’S MEALS" : weekOffset == 1 ? "NEXT WEEK’S MEALS" : "MEALS · \(groceryWeekLabel.uppercased())")
                    .font(.system(size: 11, weight: .heavy)).tracking(0.5).foregroundStyle(WF.ink3)
                Spacer()
                if model.items.contains(where: { $0.checked && $0.weekStart != nil }) {
                    Button { Task { await model.startOver() } } label: {
                        HStack(spacing: 4) {
                            Image(systemName: "arrow.counterclockwise").font(.system(size: 11, weight: .bold))
                            Text("Start over").font(.system(size: 12, weight: .semibold))
                        }
                        .foregroundStyle(WF.ink2)
                    }
                    .buttonStyle(.plain)
                }
                Button { Task { await model.rebuild() } } label: {
                    HStack(spacing: 5) {
                        if model.rebuilding {
                            ProgressView().controlSize(.mini)
                        } else {
                            Image(systemName: "arrow.triangle.2.circlepath").font(.system(size: 11, weight: .bold))
                        }
                        Text(model.rebuilding ? "Refreshing…" : "Refresh").font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(WF.ai)
                }
                .buttonStyle(.plain).disabled(model.rebuilding)
            }

            if availableMealTypes.count > 1 {
                Picker("Meal", selection: $railMeal) {
                    ForEach(availableMealTypes, id: \.self) { t in
                        Text(Self.mealTypeLabel[t] ?? t.capitalized).tag(t)
                    }
                }
                .pickerStyle(.segmented)
            }

            VStack(spacing: 8) {
                ForEach(railMeals) { meal in mealRecapRow(meal) }
            }

            // Off-plan recipes added from their pages — below a divider so the card
            // stays a complete legend for the item dot colors. Unaffected by the
            // meal-type segment (they belong to no slot).
            if !model.unscheduled.isEmpty || !model.unscheduledMeals.isEmpty {
                Rectangle().fill(WF.hair).frame(height: 1)
                Text("UNSCHEDULED")
                    .font(.system(size: 10, weight: .heavy)).tracking(0.5).foregroundStyle(WF.ink3)
                VStack(spacing: 8) {
                    // Whole plates put on the list without a night, alongside the
                    // off-plan recipes. This card is the legend for the item dot
                    // colours, so a plate missing from it leaves its dots unexplained.
                    ForEach(model.unscheduledMeals) { plate in unscheduledPlateRecapRow(plate) }
                    ForEach(model.unscheduled) { recipe in unscheduledRecapRow(recipe) }
                }
            }
        }
        .padding(14)
        .wfField()
    }

    /// A rail row for a whole plate put on the list without being scheduled. Same shape
    /// as the unscheduled-recipe row below, but it names the dish count (a plate is
    /// several recipes) and removing it takes the whole plate off.
    @ViewBuilder private func unscheduledPlateRecapRow(_ plate: WaffledAPI.GroceryBoardDTO.UnscheduledMeal) -> some View {
        let color = Color(hexString: plate.color) ?? WF.ink3
        HStack(spacing: 10) {
            Circle().fill(color).frame(width: 9, height: 9)
            Text(plate.name)
                .font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
                .lineLimit(1)
            if !plate.recipes.isEmpty {
                Text("\(plate.recipes.count) \(plate.recipes.count == 1 ? "dish" : "dishes")")
                    .font(.system(size: 12)).foregroundStyle(WF.ink3)
            }
            Spacer(minLength: 6)
            Button { Task { await model.removeMeal(plate.mealId) } } label: {
                Image(systemName: "xmark.circle.fill").font(.system(size: 15)).foregroundStyle(WF.ink3)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove \(plate.name) from list")
            Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(WF.ink3)
            Text("🍽️")
                .font(.system(size: 14))
                .frame(width: 28, height: 28)
                .background(color.opacity(0.12)).clipShape(Circle())
        }
        .contentShape(Rectangle())
        .onTapGesture {
            openMeal(.placeholder(id: plate.mealId, name: plate.name,
                                  dishes: plate.recipes.map { ($0.recipeId, $0.title, $0.emoji, $0.role) }))
        }
    }

    /// A rail row for an unscheduled recipe — same shape as the meal rows minus the
    /// day label; taps through to the recipe like they do.
    @ViewBuilder private func unscheduledRecapRow(_ recipe: WaffledAPI.GroceryBoardDTO.UnscheduledRecipe) -> some View {
        let color = Color(hexString: recipe.color) ?? WF.ink3
        // Not a Button: the row taps through to the recipe via `onTapGesture`, so the
        // trailing × can be its own Button and remove the recipe from the list (these
        // recap rows live in a VStack, not a List, so native swipe-to-delete isn't
        // available — a visible × mirrors the web's Unscheduled rail).
        HStack(spacing: 10) {
            Circle().fill(color).frame(width: 9, height: 9)
            Text(recipe.title)
                .font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
                .lineLimit(1)
            Spacer(minLength: 6)
            Button { Task { await model.removeRecipe(recipe.recipeId) } } label: {
                Image(systemName: "xmark.circle.fill").font(.system(size: 15)).foregroundStyle(WF.ink3)
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove \(recipe.title) from list")
            Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(WF.ink3)
            Text(recipe.emoji ?? "🍽️")
                .font(.system(size: 14))
                .frame(width: 28, height: 28)
                .background(color.opacity(0.12)).clipShape(Circle())
        }
        .contentShape(Rectangle())
        .onTapGesture {
            openRecipe(.placeholder(id: recipe.recipeId, title: recipe.title, emoji: recipe.emoji,
                                    category: nil, cookTimeMinutes: nil, servings: nil))
        }
    }

    @ViewBuilder private func mealRecapRow(_ meal: WaffledAPI.GroceryBoardDTO.Meal) -> some View {
        let color = Color(hexString: meal.color) ?? WF.ink3
        let row = HStack(spacing: 10) {
            Circle().fill(color).frame(width: 9, height: 9)
            Text(weekday(meal.date))
                .font(.system(size: 12, weight: .bold)).foregroundStyle(WF.ink3)
                .frame(width: 34, alignment: .leading)
            Text(meal.title ?? "—")
                .font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
                .lineLimit(1)
            Spacer(minLength: 6)
            // A chevron hints the row drills in (a recipe, or a whole plate).
            if meal.recipeId != nil || meal.mealId != nil {
                Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold)).foregroundStyle(WF.ink3)
            }
            Text(meal.emoji ?? Self.mealTypeEmoji[meal.mealType ?? ""] ?? "🍽️")
                .font(.system(size: 14))
                .frame(width: 28, height: 28)
                .background(color.opacity(0.12)).clipShape(Circle())
        }
        if let mealId = meal.mealId {
            // A plate-backed row has no recipeId — it opens the whole plate.
            Button {
                openMeal(.placeholder(id: mealId, name: meal.title ?? "Meal",
                                      dishes: (meal.recipes ?? []).map { ($0.recipeId, $0.title, $0.emoji, $0.role) }))
            } label: { row }
                .buttonStyle(.plain)
        } else if let rid = meal.recipeId {
            Button { openRecipe(recipeSummary(for: meal, recipeId: rid)) } label: { row }
                .buttonStyle(.plain)
        } else {
            row
        }
    }

    /// A lightweight summary the Meals detail screen can open (it reloads the full
    /// recipe on appear), built from the recap row's known fields.
    private func recipeSummary(for meal: WaffledAPI.GroceryBoardDTO.Meal, recipeId: String) -> WaffledAPI.RecipeSummary {
        .placeholder(id: recipeId, title: meal.title ?? "Recipe", emoji: meal.emoji,
                     category: meal.mealType, cookTimeMinutes: nil, servings: nil)
    }

    /// "Sun"/"Mon"… from a YYYY-MM-DD(THH…) date string.
    private func weekday(_ iso: String) -> String {
        guard let d = DateFmt.date(String(iso.prefix(10)), "yyyy-MM-dd", DateFmt.utc) else { return "" }
        return DateFmt.string(d, "EEE", DateFmt.utc)
    }

    // MARK: Pantry check (staples)

    /// "Pantry check" — staples assumed in-house (left off the list); tap a chip to
    /// add one anyway. Mirrors the web rail's staples card.
    @ViewBuilder private var staplesPanel: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack {
                Text("PANTRY CHECK")
                    .font(.system(size: 11, weight: .heavy)).tracking(0.5).foregroundStyle(WF.ink3)
                Spacer()
                Button { editingStaples = true } label: {
                    HStack(spacing: 4) {
                        Image(systemName: "gearshape").font(.system(size: 11, weight: .bold))
                        Text("Edit staples").font(.system(size: 12, weight: .semibold))
                    }
                    .foregroundStyle(WF.ai)
                }
                .buttonStyle(.plain)
            }
            Text("These staples are assumed in the house, so they’re left off the list. Tap one to add it anyway.")
                .font(.system(size: 12, weight: .medium)).foregroundStyle(WF.ink2)
                .fixedSize(horizontal: false, vertical: true)
            ChipFlow(spacing: 8, lineSpacing: 8) {
                ForEach(model.staples) { s in
                    Button {
                        Task {
                            let sec = await model.addStaple(s.name)
                            showToast("Added \(s.name)\(sec.map { " to \($0)" } ?? "")")
                        }
                    } label: {
                        HStack(spacing: 5) {
                            Image(systemName: "plus").font(.system(size: 10, weight: .heavy))
                            Text(s.name).font(.system(size: 13, weight: .semibold))
                        }
                        .foregroundStyle(WF.ink2)
                        .padding(.horizontal, 11).padding(.vertical, 7)
                        .background(WF.card2)
                        .overlay(Capsule().strokeBorder(WF.hair, lineWidth: 1))
                        .clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .padding(14)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WF.panel)
        .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous).strokeBorder(WF.hair, lineWidth: 1))
    }

    @ViewBuilder private var completedSection: some View {
        if !model.completed.isEmpty {
            Section {
                if showCompleted {
                    ForEach(model.completed) { item in itemRow(item) }
                }
            } header: {
                headerChrome {
                    HStack(spacing: 6) {
                        Button {
                            withAnimation { showCompleted.toggle() }
                        } label: {
                            HStack(spacing: 6) {
                                Image(systemName: showCompleted ? "chevron.down" : "chevron.right")
                                    .font(.system(size: 10, weight: .heavy))
                                Text("COMPLETED (\(model.completed.count))")
                                    .font(.system(size: 11, weight: .heavy)).tracking(0.5)
                                Spacer()
                            }
                            .foregroundStyle(WF.ink3)
                            .contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        // Clear the whole Completed section now — CUSTOM lists only. On
                        // grocery, `checked` means "in cart", and clear-completed is a
                        // server-side no-op there, so the button would optimistically wipe
                        // in-cart items that then reappear on the next sync. (Templates
                        // have no Completed either.)
                        if !model.isTemplate && !model.isGrocery {
                            Button { Task { await model.clearCompleted() } } label: {
                                Text("Clear").font(.system(size: 11, weight: .heavy)).tracking(0.5).foregroundStyle(WF.primary)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                }
            }
        }
    }

    @ViewBuilder private func row(_ item: WaffledAPI.ListItemDTO) -> some View {
        HStack(spacing: 12) {
            // Circle: tap to complete (separate hit target). Disabled on a template —
            // its items are the starting content, not a checklist to tick off.
            Button {
                if editingId != nil { commitEdit() }
                if !model.isTemplate { Task { await model.toggle(item.id) } }
            } label: {
                Image(systemName: item.checked ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 21))
                    .foregroundStyle(item.checked ? WF.primary : WF.ink3)
                    .frame(width: 32, height: 32)
                    .contentShape(Rectangle())
                    .opacity(model.isTemplate ? 0.4 : 1)
            }
            .buttonStyle(.plain)
            .disabled(model.isTemplate)

            if editingId == item.id {
                TextField("Name", text: $editName)
                    .font(.system(size: 16, weight: .semibold))
                    .focused($focus, equals: .editName)
                    .submitLabel(.next)
                    .onSubmit { focus = .editQty }
                TextField("Qty", text: $editQty)
                    .font(.system(size: 14, weight: .semibold))
                    .multilineTextAlignment(.trailing)
                    .frame(width: 56)
                    .focused($focus, equals: .editQty)
                    .submitLabel(.done)
                    .onSubmit { commitEdit() }
                // A discoverable route to the full editor (assignee + section) so
                // users don't have to find the swipe action.
                Button {
                    var updated = item
                    updated.name = editName
                    updated.quantity = editQty.isEmpty ? nil : editQty
                    editingId = nil
                    detailItem = updated
                } label: {
                    Image(systemName: "slider.horizontal.3")
                        .font(.system(size: 16, weight: .semibold))
                        .foregroundStyle(WF.ai)
                        .frame(width: 32, height: 32)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            } else {
                Button { startEdit(item) } label: {
                    HStack(spacing: 8) {
                        if !ListItemPriority.meta(item.priority).icon.isEmpty {
                            Text(ListItemPriority.meta(item.priority).icon)
                                .font(.system(size: 13))
                                .accessibilityLabel(ListItemPriority.meta(item.priority).label)
                        }
                        // The pantry badge sits UNDER the name, not among the trailing
                        // chips. The row is already carrying meal dots, a store tag, a
                        // quantity and an avatar; on a narrow iPhone a fifth chip
                        // competing for that width starved the name and wrapped it
                        // mid-word (the same bug the web version hit). On its own line
                        // it costs no horizontal room at all.
                        VStack(alignment: .leading, spacing: 3) {
                            Text(item.name)
                                .font(.system(size: 16, weight: .semibold))
                                .strikethrough(item.checked, color: WF.ink3)
                                .foregroundStyle(item.checked ? WF.ink3 : WF.ink)
                            if let from = model.provenance[item.id] {
                                VStack(alignment: .leading, spacing: 1) {
                                    Text(from.text)
                                    if let detail = from.detail { Text(detail).lineLimit(1) }
                                }
                                .font(.system(size: 12.5)).foregroundStyle(WF.ink3)
                            }
                            if let hit = item.pantry {
                                PantryBadgeChip(rowName: item.name, hit: hit, dimmed: item.checked)
                            }
                        }
                        Spacer(minLength: 8)
                        mealDots(for: item)
                        // Store tag (hidden in the By-store view, where the header already says it).
                        if mode != .store, let st = item.store, !st.isEmpty {
                            Text("🏬 \(st)")
                                .font(.system(size: 11, weight: .semibold)).foregroundStyle(WF.ink3)
                                .lineLimit(1)
                                .padding(.horizontal, 8).padding(.vertical, 3)
                                .background(WF.panel).clipShape(Capsule())
                        }
                        if let q = item.quantity, !q.isEmpty {
                            Text(q).font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink3)
                        }
                        if let a = item.assignee, a.avatarEmoji != nil || a.colorHex != nil {
                            Avatar(colorHex: a.colorHex, emoji: a.avatarEmoji ?? "🙂", size: 24)
                        }
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(.vertical, 2)
    }

    /// Whether the section picker is revealed (while typing, or once a section is set).
    private var showSectionPicker: Bool { focus == .add || focus == .addQty || draftSection != nil }

    /// A strip under the nav bar on a template — explains that edits here flow into
    /// every list made from it (mirrors the web's TEMPLATE badge + hint).
    private var templateBanner: some View {
        HStack(spacing: 8) {
            Text("TEMPLATE").font(.system(size: 10, weight: .heavy)).tracking(0.5).foregroundStyle(.white)
                .padding(.horizontal, 8).padding(.vertical, 3)
                .background(WF.primary).clipShape(Capsule())
            Text("Edit its items — every list you make from it uses the latest.")
                .font(.system(size: 12.5, weight: .medium)).foregroundStyle(WF.ink2)
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 16).padding(.vertical, 9)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WF.primary.opacity(0.08))
        .overlay(WF.hair.frame(height: 1), alignment: .bottom)
    }

    private var addBar: some View {
        VStack(spacing: 8) {
            if showSectionPicker {
                sectionPicker
            }
            HStack(spacing: 10) {
                Image(systemName: "plus.circle.fill").font(.system(size: 20)).foregroundStyle(WF.primary)
                TextField("Add item", text: $draftName)
                    .font(.system(size: 16, weight: .semibold))
                    .focused($focus, equals: .add)
                    .submitLabel(.next)
                    .onSubmit(submit)
                TextField("Qty", text: $draftQty)
                    .font(.system(size: 15, weight: .semibold))
                    .multilineTextAlignment(.trailing)
                    .frame(width: 64)
                    .focused($focus, equals: .addQty)
                    .submitLabel(.done)
                    .onSubmit(submit)
                // Tap for the full "Add item" sheet — assignee, section, priority — seeded
                // with whatever's already typed. (The old swipe-up gesture was unreliable
                // next to the text fields.)
                Button {
                    addDetailName = draftName
                    draftName = ""; draftQty = ""; focus = nil
                    showAddDetail = true
                } label: {
                    Image(systemName: "slider.horizontal.3").font(.system(size: 17, weight: .semibold))
                        .foregroundStyle(WF.ink3)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Add item with details")
            }
            .padding(.horizontal, 16).padding(.vertical, 12)
            .wfField()
            // The whole bar (icon + padding, not just the field glyphs) raises the
            // keyboard — the bare TextField hit target was a too-small tap.
            .contentShape(Rectangle())
            .onTapGesture { focus = .add }
        }
        .padding(.horizontal, 16)
        .padding(.top, 10)
        .padding(.bottom, isKiosk ? 14 : 78)   // iPhone clears the floating tab bar; iPad has none
        .background(WF.canvas)           // opaque strip so rows don't show through
        .animation(.easeInOut(duration: 0.18), value: showSectionPicker)
    }

    /// A horizontal strip of section chips for the add bar — "Auto" (let the server
    /// classify), each known section, and "+ New" to name a fresh one.
    private var sectionPicker: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                addSectionChip(label: "Auto", systemImage: "wand.and.stars", selected: draftSection == nil) {
                    draftSection = nil
                }
                ForEach(sectionSuggestions, id: \.self) { s in
                    addSectionChip(label: s, systemImage: nil,
                                   selected: draftSection?.caseInsensitiveCompare(s) == .orderedSame) {
                        draftSection = s
                    }
                }
                addSectionChip(label: "New", systemImage: "plus", selected: false) {
                    newSectionName = ""; newSectionPrompt = true
                }
            }
            .padding(.horizontal, 2).padding(.vertical, 1)
        }
    }

    private func addSectionChip(label: String, systemImage: String?, selected: Bool, _ tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: 5) {
                if let img = systemImage { Image(systemName: img).font(.system(size: 10, weight: .heavy)) }
                Text(label).font(.system(size: 13, weight: .semibold))
            }
            .foregroundStyle(selected ? WF.ink : WF.ink2)
            .padding(.horizontal, 12).padding(.vertical, 7)
            .wfChip(selected: selected)
        }
        .buttonStyle(.plain)
    }

    private func startEdit(_ item: WaffledAPI.ListItemDTO) {
        if editingId != nil, editingId != item.id { commitEdit() }
        editName = item.name
        // the typable form — a ½ in a text field can only be deleted, not amended
        editQty = item.editableQuantity
        editingId = item.id
        focus = .editName
    }

    private func commitEdit() {
        guard let id = editingId else { return }
        let n = editName, q = editQty
        editingId = nil
        Task { await model.edit(id, name: n, quantity: q) }
    }

    private func submit() {
        // Ignore a stray Return on an empty field, but keep the cursor there.
        guard !draftName.trimmingCharacters(in: .whitespaces).isEmpty else { refocusAdd(); return }
        let name = draftName, qty = draftQty, section = draftSection
        draftName = ""; draftQty = ""
        // Keep draftSection so several items in a row land in the same section.
        Task { await model.add(name: name, quantity: qty, section: section) }
        refocusAdd()
    }

    /// Put the cursor back in the "Add item" field after a submit, so you can hit Return
    /// and keep adding item after item. Deferred to the next runloop: SwiftUI clears focus
    /// as part of handling the submit, so a synchronous re-set here would just be undone.
    private func refocusAdd() {
        DispatchQueue.main.async { focus = .add }
    }

    /// Show a transient confirmation banner (auto-dismisses).
    private func showToast(_ message: String) {
        withAnimation(.spring(response: 0.3)) { toast = message }
        toastTask?.cancel()
        toastTask = Task {
            try? await Task.sleep(for: .seconds(2.2))
            if !Task.isCancelled { withAnimation { toast = nil } }
        }
    }

    /// A pill that floats above the add bar after tapping a pantry staple.
    @ViewBuilder private var toastBanner: some View {
        if let t = toast {
            HStack(spacing: 8) {
                Image(systemName: "checkmark.circle.fill").font(.system(size: 14, weight: .bold)).foregroundStyle(WF.primary)
                Text(t).font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
            }
            .padding(.horizontal, 16).padding(.vertical, 11)
            .background(WF.card)
            .clipShape(Capsule())
            .overlay(Capsule().strokeBorder(WF.hair, lineWidth: 1))
            .shadow(color: .black.opacity(0.12), radius: 10, y: 3)
            .padding(.bottom, 150)            // clear the add bar + tab bar
            .transition(.move(edge: .bottom).combined(with: .opacity))
        }
    }
}

/// List-item priority: a 1–5 urgency scale (1 not urgent, 3 normal, 5 urgent) shared
/// by the detail editor's chips and the row flag. Above-normal items (4–5) get the
/// flag. Mirrors the web `priority.tsx`.
enum ListItemPriority {
    struct Option { let value: Int; let label: String; let icon: String }
    static let normal = 3
    static let all: [Option] = [
        .init(value: 1, label: "Not urgent", icon: ""),
        .init(value: 2, label: "Low", icon: ""),
        .init(value: 3, label: "Normal", icon: ""),
        .init(value: 4, label: "High", icon: "⚑"),
        .init(value: 5, label: "Urgent", icon: "‼️"),
    ]
    static func meta(_ p: Int?) -> Option { all.first { $0.value == (p ?? normal) } ?? all[2] }
}

/// The fuller "Details" editor reached by swiping a row — name, quantity, assignee,
/// and section. The 90% case stays on the inline row editor; this is for the rest.
/// Styled to match the app (WF cards on canvas) rather than the stock iOS Form.
struct ItemDetailEditor: View {
    @Environment(\.dismiss) private var dismiss
    let originalName: String
    let isNew: Bool
    let members: [SyncedMember]
    let suggestions: [String]
    /// Previously-used stores for the store quick-select (empty on non-grocery lists,
    /// which hide the store field entirely).
    let storeSuggestions: [String]
    let showStore: Bool
    // (name, quantity, member, section, store, priority)
    let onSave: (String, String, SyncedMember?, String, String, Int) -> Void

    @State private var name: String
    @State private var quantity: String
    @State private var assigneeId: String?
    @State private var section: String
    @State private var store: String
    @State private var priority: Int
    @FocusState private var nameFocused: Bool

    init(item: WaffledAPI.ListItemDTO, members: [SyncedMember], suggestions: [String],
         storeSuggestions: [String] = [], showStore: Bool = false,
         onSave: @escaping (String, String, SyncedMember?, String, String, Int) -> Void) {
        self.originalName = item.name
        self.isNew = false
        self.members = members
        self.suggestions = suggestions
        self.storeSuggestions = storeSuggestions
        self.showStore = showStore
        self.onSave = onSave
        _name = State(initialValue: item.name)
        _quantity = State(initialValue: item.editableQuantity)
        _section = State(initialValue: item.section ?? "")
        _store = State(initialValue: item.store ?? "")
        _priority = State(initialValue: item.priority ?? ListItemPriority.normal)
        // The item's assignee carries no id, so resolve it to a member by name.
        let assigneeName = item.assignee?.name
        _assigneeId = State(initialValue: members.first { $0.name == assigneeName }?.id)
    }

    /// Add mode — a blank "Add item" sheet (optionally seeded with a name already typed in
    /// the add bar) so you can set assignee / section / store / priority up front, then add.
    init(newItemName: String, members: [SyncedMember], suggestions: [String],
         storeSuggestions: [String] = [], showStore: Bool = false,
         onSave: @escaping (String, String, SyncedMember?, String, String, Int) -> Void) {
        self.originalName = ""
        self.isNew = true
        self.members = members
        self.suggestions = suggestions
        self.storeSuggestions = storeSuggestions
        self.showStore = showStore
        self.onSave = onSave
        _name = State(initialValue: newItemName)
        _quantity = State(initialValue: "")
        _section = State(initialValue: "")
        _store = State(initialValue: "")
        _priority = State(initialValue: ListItemPriority.normal)
        _assigneeId = State(initialValue: nil)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    field("Name") { TextField("Item", text: $name).textInputAutocapitalization(.words).focused($nameFocused) }
                    field("Quantity") { TextField("e.g. 2 lb", text: $quantity) }

                    VStack(alignment: .leading, spacing: 9) {
                        SectionLabel(text: "Priority")
                        priorityRow
                    }

                    VStack(alignment: .leading, spacing: 9) {
                        SectionLabel(text: "Assigned to")
                        assigneeRow
                    }

                    VStack(alignment: .leading, spacing: 9) {
                        SectionLabel(text: "Section")
                        sectionChips
                        inputCard { TextField("e.g. Produce", text: $section) }
                        Text(sectionIsAuto
                             ? "Auto — filed by item name."
                             : "Filed under “\(section.trimmingCharacters(in: .whitespaces))”.")
                            .font(.system(size: 12)).foregroundStyle(WF.ink3)
                    }

                    if showStore {
                        VStack(alignment: .leading, spacing: 9) {
                            SectionLabel(text: "Store")
                            storeChips
                            inputCard { TextField("e.g. Costco", text: $store).textInputAutocapitalization(.words) }
                            Text(storeIsNone
                                 ? "No store — shows in the list as usual."
                                 : "Shop at “\(store.trimmingCharacters(in: .whitespaces))”.")
                                .font(.system(size: 12)).foregroundStyle(WF.ink3)
                        }
                    }
                }
                .padding(20)
            }
            .background(WF.canvas)
            .navigationTitle(isNew ? "Add item" : "Edit \(originalName)")
            .navigationBarTitleDisplayMode(.inline)
            .task { if isNew, name.isEmpty { nameFocused = true } }
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button(isNew ? "Add" : "Save") {
                        onSave(name, quantity, members.first { $0.id == assigneeId }, section, store, priority)
                        dismiss()
                    }
                    .fontWeight(.semibold)
                    .disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    // MARK: pieces

    private func field<Content: View>(_ label: String, @ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            SectionLabel(text: label)
            inputCard(content)
        }
    }

    private func inputCard<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        content()
            .font(.system(size: 16, weight: .semibold))
            .padding(.horizontal, 15).padding(.vertical, 13)
            .frame(maxWidth: .infinity, alignment: .leading)
            .wfField()
    }

    /// Normal / Important / Urgent chips — mirrors the web item editor's priority pills.
    private var priorityRow: some View {
        // Horizontal scroll (like the Assigned-to row) so the five 1–5 pills never wrap.
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(ListItemPriority.all, id: \.value) { p in
                    let selected = priority == p.value
                    Button { priority = p.value } label: {
                        HStack(spacing: 5) {
                            if !p.icon.isEmpty { Text(p.icon).font(.system(size: 12)) }
                            Text(p.label).font(.system(size: 13, weight: .semibold)).fixedSize()
                        }
                        .foregroundStyle(selected ? WF.ink : WF.ink2)
                        .padding(.horizontal, 12).padding(.vertical, 7)
                        .wfChip(selected: selected)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.vertical, 1)
        }
    }

    private var assigneeRow: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                assigneePill(member: nil, label: "Anyone", selected: assigneeId == nil) { assigneeId = nil }
                ForEach(members) { m in
                    assigneePill(member: m, label: m.name, selected: assigneeId == m.id) { assigneeId = m.id }
                }
            }
            .padding(.vertical, 1)
        }
    }

    private func assigneePill(member: SyncedMember?, label: String, selected: Bool, _ tap: @escaping () -> Void) -> some View {
        Button(action: tap) {
            HStack(spacing: 7) {
                if let m = member {
                    Avatar(colorHex: m.colorHex, emoji: m.emoji ?? "🙂", size: 24)
                } else {
                    Image(systemName: "person.2")
                        .font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(WF.ink3)
                        .frame(width: 24, height: 24)
                        .background(WF.panel).clipShape(Circle())
                }
                Text(label).font(.system(size: 14, weight: .semibold))
                    .foregroundStyle(selected ? WF.ink : WF.ink2)
            }
            .padding(.leading, 6).padding(.trailing, 12).padding(.vertical, 6)
            .wfChip(selected: selected)
        }
        .buttonStyle(.plain)
    }

    private var sectionIsAuto: Bool { section.trimmingCharacters(in: .whitespaces).isEmpty }

    /// "Auto" (clear the override → let the server classify by name) followed by each
    /// known section. Mirrors the web grocery editor's "Auto (by name)" option.
    private var sectionChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Button { section = "" } label: {
                    HStack(spacing: 5) {
                        Image(systemName: "wand.and.stars").font(.system(size: 10, weight: .heavy))
                        Text("Auto").font(.system(size: 13, weight: .semibold))
                    }
                    .foregroundStyle(sectionIsAuto ? WF.ink : WF.ink2)
                    .padding(.horizontal, 12).padding(.vertical, 7)
                    .wfChip(selected: sectionIsAuto)
                }
                .buttonStyle(.plain)
                ForEach(suggestions, id: \.self) { s in
                    let selected = section.caseInsensitiveCompare(s) == .orderedSame
                    Button { section = s } label: {
                        Text(s).font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(selected ? WF.ink : WF.ink2)
                            .padding(.horizontal, 12).padding(.vertical, 7)
                            .wfChip(selected: selected)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.vertical, 1)
        }
    }

    private var storeIsNone: Bool { store.trimmingCharacters(in: .whitespaces).isEmpty }

    /// "None" (clear the store) followed by each previously-used store. Free-text field
    /// below lets you type a brand-new one; typing it once makes it a future chip.
    private var storeChips: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Button { store = "" } label: {
                    Text("None").font(.system(size: 13, weight: .semibold))
                        .foregroundStyle(storeIsNone ? WF.ink : WF.ink2)
                        .padding(.horizontal, 12).padding(.vertical, 7)
                        .wfChip(selected: storeIsNone)
                }
                .buttonStyle(.plain)
                ForEach(storeSuggestions, id: \.self) { s in
                    let selected = store.caseInsensitiveCompare(s) == .orderedSame
                    Button { store = s } label: {
                        Text(s).font(.system(size: 13, weight: .semibold))
                            .foregroundStyle(selected ? WF.ink : WF.ink2)
                            .padding(.horizontal, 12).padding(.vertical, 7)
                            .wfChip(selected: selected)
                    }
                    .buttonStyle(.plain)
                }
            }
            .padding(.vertical, 1)
        }
    }
}

/// Manage the pantry staples master list (assumed in-house, left off the grocery
/// list). Mirrors the web's "Pantry staples" modal — add via a field, remove via an
/// ✕ on each chip. The same list is also managed from the Meals settings tab.
struct PantryStaplesEditor: View {
    @Environment(\.dismiss) private var dismiss
    let onChange: () -> Void

    @State private var staples: [WaffledAPI.GroceryBoardDTO.Staple]
    @State private var draft = ""
    @State private var busy = false
    @FocusState private var fieldFocused: Bool
    private let api = WaffledAPI()

    init(initial: [WaffledAPI.GroceryBoardDTO.Staple], onChange: @escaping () -> Void) {
        _staples = State(initialValue: initial)
        self.onChange = onChange
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 16) {
                    Text("Assumed in the house — the grocery list leaves these off.")
                        .font(.system(size: 13, weight: .medium)).foregroundStyle(WF.ink2)
                        .fixedSize(horizontal: false, vertical: true)

                    HStack(spacing: 10) {
                        TextField("Add a staple… (e.g. Soy sauce)", text: $draft)
                            .font(.system(size: 16, weight: .semibold))
                            .textInputAutocapitalization(.words).submitLabel(.done)
                            .focused($fieldFocused)
                            .onSubmit { Task { await add() } }
                            .padding(.horizontal, 14).padding(.vertical, 12)
                            .wfField()
                        Button { Task { await add() } } label: {
                            Text("Add").font(.system(size: 15, weight: .bold)).foregroundStyle(.white)
                                .padding(.horizontal, 18).padding(.vertical, 12)
                                .background(canAdd ? WF.primary : WF.primary.opacity(0.4))
                                .clipShape(Capsule())
                        }
                        .buttonStyle(.plain).disabled(!canAdd || busy)
                    }

                    if staples.isEmpty {
                        Text("No staples yet.").font(.system(size: 14)).foregroundStyle(WF.ink3)
                    } else {
                        ChipFlow(spacing: 8, lineSpacing: 8) {
                            ForEach(staples) { s in
                                HStack(spacing: 7) {
                                    Text(s.name).font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink2)
                                    Button { Task { await remove(s) } } label: {
                                        Image(systemName: "xmark").font(.system(size: 10, weight: .heavy)).foregroundStyle(WF.ink3)
                                    }
                                    .buttonStyle(.plain)
                                }
                                .padding(.leading, 12).padding(.trailing, 9).padding(.vertical, 8)
                                .background(WF.card2)
                                .overlay(Capsule().strokeBorder(WF.hair, lineWidth: 1))
                                .clipShape(Capsule())
                            }
                        }
                    }
                }
                .padding(20)
            }
            .background(WF.canvas)
            .navigationTitle("Pantry staples")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private var canAdd: Bool {
        let n = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        return !n.isEmpty && !staples.contains { $0.name.caseInsensitiveCompare(n) == .orderedSame }
    }

    private func add() async {
        let n = draft.trimmingCharacters(in: .whitespacesAndNewlines)
        guard canAdd else { return }
        busy = true; defer { busy = false }
        do {
            let s = try await api.addPantryStaple(name: n)
            withAnimation { staples.append(s) }
            draft = ""
            onChange()
        } catch {}
    }

    private func remove(_ s: WaffledAPI.GroceryBoardDTO.Staple) async {
        let snapshot = staples
        withAnimation { staples.removeAll { $0.id == s.id } }
        do { try await api.removePantryStaple(id: s.id); onChange() }
        catch { staples = snapshot }
    }
}

/// A simple wrapping flow layout (left-to-right, top-to-bottom) for chip rows that
/// should show every item rather than scroll — used by the pantry-staples panel.
struct ChipFlow: Layout {
    var spacing: CGFloat = 8
    var lineSpacing: CGFloat = 8
    /// `.center` centers each wrapped row within the width; `.leading` (default) keeps
    /// the original left-packed behavior for existing callers.
    var alignment: HorizontalAlignment = .leading

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let maxWidth = proposal.width ?? .infinity
        var x: CGFloat = 0, y: CGFloat = 0, rowHeight: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > maxWidth { x = 0; y += rowHeight + lineSpacing; rowHeight = 0 }
            x += s.width + spacing
            rowHeight = max(rowHeight, s.height)
        }
        return CGSize(width: maxWidth == .infinity ? x : maxWidth, height: y + rowHeight)
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        // Group into wrapped rows first, so a centered row can be offset by its slack.
        var rows: [[(v: LayoutSubview, s: CGSize)]] = [[]]
        var x: CGFloat = 0
        for v in subviews {
            let s = v.sizeThatFits(.unspecified)
            if x > 0 && x + s.width > bounds.width { rows.append([]); x = 0 }
            rows[rows.count - 1].append((v, s))
            x += s.width + spacing
        }
        var y = bounds.minY
        for row in rows where !row.isEmpty {
            let rowWidth = row.reduce(0) { $0 + $1.s.width } + spacing * CGFloat(row.count - 1)
            var rx = bounds.minX + (alignment == .center ? max(0, (bounds.width - rowWidth) / 2) : 0)
            let rowHeight = row.map(\.s.height).max() ?? 0
            for item in row {
                item.v.place(at: CGPoint(x: rx, y: y), anchor: .topLeading, proposal: ProposedViewSize(item.s))
                rx += item.s.width + spacing
            }
            y += rowHeight + lineSpacing
        }
    }
}
