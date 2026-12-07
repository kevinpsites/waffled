import SwiftUI

/// The Plan week (handoff mocks `ipad-plan-week` / `iphone-plan-week`). iPad draws a
/// meal-type × day grid whose empty breakfast / lunch / snack rows shrink to a strip;
/// iPhone draws day cards with a Dinner / All meals switch. Reads `GET /api/meals/week`
/// (with the week's grocery count); slot writes go through `SyncManager.setMealPlan` /
/// `clearMealPlan`, which bump `mealsRev`. Dragging a meal onto another slot swaps them
/// optimistically via `MealPlanSwap`.
struct WeekPlannerView: View {
    let recipes: RecipesModel
    @Binding var path: [MealsRoute]
    @Binding var planMode: MealsView.PlanMode
    /// The Grocery list button's target, shared with the iPad page header.
    @Binding var grocery: PlanGroceryLink?
    @Environment(SyncManager.self) private var sync
    @Environment(CookSessionStore.self) private var cook

    @State private var entries: [WaffledAPI.WeekEntryDTO] = []
    @State private var weekOffset = 0
    @State private var loading = true
    @State private var loadedOnce = false
    @State private var picking: PlanTarget?
    @State private var planningWeek = false
    /// A write the server rejected (a drop, a reroll, Mark cooked) — the dismissible banner.
    @State private var message: String?
    /// One in-flight discipline for the optimistic drops: every reload path (`mealsRev`
    /// bumps, week paging, pull-to-refresh, a reroll) asks the gate first, so a
    /// half-committed swap can never be fetched over the optimistic/rolled-back entries,
    /// and the last drop to settle replays exactly one reload.
    @State private var gate = MealPlanSwap.Gate()
    /// The day card (iPhone) or "date|mealType" cell (iPad) under a drag.
    @State private var dropTargetDay: String?
    @State private var dropTargetSlot: String?
    @State private var showAllMeals = DeviceExperience.current == .kiosk
    /// "entryId|pickId" while that pick rerolls or (un)locks.
    @State private var busyPick: String?
    @State private var rerollingAll = false
    @State private var markingCooked: WaffledAPI.WeekEntryDTO?
    @State private var swappingPick: PlanPickSwap?

    private let api = WaffledAPI()

    private var isKiosk: Bool { DeviceExperience.current == .kiosk }

    var body: some View {
        // Derived once per render and handed down, so no cell recomputes it.
        let layout = WeekLayout(entries: entries, days: days, today: ymd(Date()), tz: sync.householdTz)
        Group {
            if isKiosk { kioskWeek(layout) } else { phoneWeek(layout) }
        }
        .background(WF.canvas)
        .task { await load(); autoPlanOnceIfNeeded() }
        .onChange(of: weekOffset) { _, _ in reloadIfAllowed() }
        .onChange(of: sync.mealsRev) { _, _ in reloadIfAllowed() }
        .onChange(of: cook.loggedRev) { _, _ in reloadIfAllowed() }
        .sheet(item: $swappingPick) { s in
            RecipePickerSheet(model: recipes, onPick: { recipe in swapPick(s, recipe.id) },
                              title: "Swap for this night only")
        }
        .sheet(item: $picking) { target in
            PlanPickerSheet(title: PlanSlotPick.title(mealType: target.mealType, date: target.date, change: target.change),
                            mealType: target.mealType, recipes: recipes) { plan($0, target) }
        }
        .sheet(item: $markingCooked) { e in
            PlanMarkCookedSheet(entry: e, tz: sync.householdTz) { replace($0) }
        }
        .sheet(isPresented: $planningWeek) {
            PlanWeekSheet(start: ymd(weekStart), weekLabel: layout.range,
                          weekDays: days, familySize: max(1, sync.members.count),
                          recipes: recipes) {
                Task { await load() }
            }
        }
    }

    // MARK: iPhone — day cards

    private func phoneWeek(_ layout: WeekLayout) -> some View {
        ScrollView {
            VStack(spacing: 12) {
                phoneHeader(layout)
                HStack(spacing: 8) {
                    WaffledPillSwitch(options: [(MealsView.PlanMode.week, "Week"), (.month, "Month")], selection: $planMode)
                    Spacer(minLength: 0)
                    WaffledPillSwitch(options: [(false, "Dinner"), (true, "All meals")], selection: $showAllMeals.animation())
                }
                groceryRow
                messageBanner
                aiRow(layout, fullWidth: true)
                if !loadedOnce && loading {
                    WaffledLoading()
                } else {
                    ForEach(layout.dates, id: \.self) { ds in dayCard(ds, layout) }
                }
                hint
            }
            .padding(.horizontal, 16).padding(.top, 6).padding(.bottom, WF.tabBarClearance)
        }
        .refreshable { if gate.shouldReloadNow() { await load() } }
        // simultaneousGesture (not gesture) so vertical scrolling and dragging a meal still
        // work; HorizontalSwipe returns nil for small or mostly-vertical drags.
        .simultaneousGesture(DragGesture(minimumDistance: 24).onEnded(handleWeekSwipe))
    }

    private func handleWeekSwipe(_ value: DragGesture.Value) {
        guard let dir = HorizontalSwipe.step(value) else { return }
        withAnimation { weekOffset += dir }
    }

    private func phoneHeader(_ layout: WeekLayout) -> some View {
        HStack {
            chevron("chevron.left", label: "Previous week") { weekOffset -= 1 }
            Spacer(minLength: 4)
            VStack(spacing: 2) {
                Text(layout.range).font(WF.serif(22)).foregroundStyle(WF.ink)
                Text(layout.summary).font(.system(size: 13, weight: .medium)).foregroundStyle(WF.ink2)
                if weekOffset != 0 {
                    Button("This week") { withAnimation { weekOffset = 0 } }
                        .font(.system(size: 13, weight: .semibold)).tint(WF.primary)
                }
            }
            .multilineTextAlignment(.center)
            Spacer(minLength: 4)
            chevron("chevron.right", label: "Next week") { weekOffset += 1 }
        }
        .padding(.top, 4)
    }

    @ViewBuilder private var groceryRow: some View {
        if let g = grocery {
            Button { path.append(.grocery(g)) } label: {
                WaffledCard(padding: 14) {
                    HStack(spacing: 12) {
                        Image(systemName: "cart").font(.system(size: 17, weight: .semibold)).foregroundStyle(WF.ink)
                        VStack(alignment: .leading, spacing: 2) {
                            Text("Grocery list").font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink)
                            Text(PlanText.grocerySub(toBuy: g.toBuy, weekOffset: g.weekOffset))
                                .font(.system(size: 13)).foregroundStyle(WF.ink2)
                        }
                        Spacer(minLength: 0)
                        Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink3)
                    }
                }
            }
            .buttonStyle(.plain)
        }
    }

    private func dayCard(_ ds: String, _ layout: WeekLayout) -> some View {
        let state = PlanDayState.of(ds, today: layout.today)
        let rows = PlanRows.phone(dayEntries: layout.byDate[ds] ?? [], showAll: showAllMeals)
        return WaffledCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    Text(layout.dayTitle[ds] ?? "").font(WF.serif(20)).foregroundStyle(dropTargetDay == ds ? WF.primary : WF.ink)
                    if state == .today { todayBadge }
                    Spacer()
                    if !showAllMeals { SectionLabel(text: "Dinner") }
                }
                ForEach(rows.rows, id: \.self) { slot in
                    VStack(alignment: .leading, spacing: 8) {
                        if showAllMeals { SectionLabel(text: slot) }
                        if let n = layout.night(ds, slot) {
                            PlanPhoneNightRow(night: n, large: slot == "dinner", busyPick: busy(n),
                                              drag: MealSlotDrag(date: ds, mealType: slot), actions: actions(n))
                        } else {
                            DashedAddTile(label: "Add \(slot)") { picking = PlanTarget(date: ds, mealType: slot) }
                                .frame(height: 64)
                        }
                    }
                }
                if !rows.add.isEmpty {
                    PlanAddStrip(slots: rows.add) { picking = PlanTarget(date: ds, mealType: $0) }
                }
            }
        }
        .overlay(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous)
            .strokeBorder(dropTargetDay == ds ? WF.primary : .clear, lineWidth: 2))
        .dropDestination(for: MealSlotDrag.self) { items, _ in
            guard let p = items.first else { return false }
            return moveMeal(srcDate: p.date, srcSlot: p.mealType, dstDate: ds, dstSlot: p.mealType)
        } isTargeted: { over in
            dropTargetDay = over ? ds : (dropTargetDay == ds ? nil : dropTargetDay)
        }
    }

    // MARK: iPad — meal-type × day grid

    private let rowLabelWidth: CGFloat = 84

    private func kioskWeek(_ layout: WeekLayout) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                kioskHeader(layout)
                messageBanner
                if !loadedOnce && loading {
                    WaffledLoading()
                } else {
                    kioskGrid(layout)
                }
                hint
            }
            .padding(.horizontal, 24).padding(.top, 4).padding(.bottom, 28)
        }
        .refreshable { if gate.shouldReloadNow() { await load() } }
    }

    private func kioskHeader(_ layout: WeekLayout) -> some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(alignment: .center, spacing: 10) {
                chevron("chevron.left", label: "Previous week") { weekOffset -= 1 }
                Button { withAnimation { weekOffset = 0 } } label: {
                    WaffledFilterPill(text: "This week", active: weekOffset == 0, chevron: false)
                }
                .buttonStyle(.plain)
                chevron("chevron.right", label: "Next week") { weekOffset += 1 }
                VStack(alignment: .leading, spacing: 2) {
                    Text(layout.range).font(WF.serif(30)).foregroundStyle(WF.ink).lineLimit(1)
                    Text(layout.summary + (showAllMeals ? " · all meals shown" : " · dinners only"))
                        .font(.system(size: 14, weight: .medium)).foregroundStyle(WF.ink2).lineLimit(1)
                }
                .padding(.leading, 6)
                Spacer(minLength: 12)
                WaffledPillSwitch(options: [(MealsView.PlanMode.week, "Week"), (.month, "Month")], selection: $planMode)
            }
            HStack(spacing: 10) {
                aiRow(layout, fullWidth: false)
                Spacer(minLength: 12)
                WaffledPillSwitch(options: [(true, "All meals"), (false, "Dinners")], selection: $showAllMeals.animation())
            }
        }
    }

    private func kioskGrid(_ layout: WeekLayout) -> some View {
        VStack(spacing: 10) {
            HStack(spacing: 8) {
                Color.clear.frame(width: rowLabelWidth, height: 1)
                ForEach(layout.dates, id: \.self) { ds in kioskDayHeader(ds, layout).frame(maxWidth: .infinity, alignment: .leading) }
            }
            ForEach(showAllMeals ? PlanRows.all : ["dinner"], id: \.self) { slot in
                if layout.collapsed.contains(slot) {
                    collapsedStrip(slot, layout)
                } else {
                    HStack(alignment: .top, spacing: 8) {
                        rowLabel(slot).padding(.top, 10)
                        ForEach(layout.dates, id: \.self) { ds in kioskCell(ds, slot, layout) }
                    }
                    .frame(minHeight: slot == "dinner" ? 220 : 72)
                    // Equal-height cells: each row takes its tallest card.
                    .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    private func rowLabel(_ slot: String) -> some View {
        Text(slot.uppercased()).font(.system(size: 12, weight: .heavy)).tracking(0.6).foregroundStyle(WF.ink2)
            .lineLimit(1).minimumScaleFactor(0.8)
            .frame(width: rowLabelWidth, alignment: .leading)
    }

    private func kioskDayHeader(_ ds: String, _ layout: WeekLayout) -> some View {
        HStack(spacing: 6) {
            Text(layout.dayTitle[ds] ?? "").font(WF.serif(19)).foregroundStyle(WF.ink)
                .lineLimit(1).minimumScaleFactor(0.8)
            if ds == layout.today { todayBadge }
        }
    }

    private var todayBadge: some View {
        // White on coral reads in both themes.
        Text("Today").font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
            .padding(.horizontal, 8).padding(.vertical, 3).background(WF.primary).clipShape(Capsule())
    }

    /// An empty breakfast / lunch / snack row: one thin plus per day, still a drop target.
    private func collapsedStrip(_ slot: String, _ layout: WeekLayout) -> some View {
        HStack(alignment: .center, spacing: 8) {
            rowLabel(slot)
            ForEach(layout.dates, id: \.self) { ds in
                let cellId = "\(ds)|\(slot)"
                Button { picking = PlanTarget(date: ds, mealType: slot) } label: {
                    Image(systemName: "plus").font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink3)
                        .frame(maxWidth: .infinity, minHeight: 34)
                        .overlay(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous)
                            .strokeBorder(dropTargetSlot == cellId ? WF.primary : WF.line,
                                          style: StrokeStyle(lineWidth: dropTargetSlot == cellId ? 2 : 1.2, dash: [5, 4])))
                        .frame(minHeight: 44).contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Plan \(slot) on \(layout.dayTitle[ds] ?? ds)")
                .dropDestination(for: MealSlotDrag.self) { items, _ in drop(items, ds, slot) } isTargeted: { target(cellId, $0) }
            }
        }
    }

    private func kioskCell(_ ds: String, _ slot: String, _ layout: WeekLayout) -> some View {
        let cellId = "\(ds)|\(slot)"
        return Group {
            if let n = layout.night(ds, slot) {
                kioskCard(n, slot)
                    .contentShape(Rectangle())
                    .onTapGesture { open(n.entry) }
                    .draggable(MealSlotDrag(date: ds, mealType: slot)) { PlanDragPreview(night: n) }
            } else {
                DashedAddTile(label: "") { picking = PlanTarget(date: ds, mealType: slot) }
                    .accessibilityLabel("Plan \(slot) on \(layout.dayTitle[ds] ?? ds)")
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous)
            .strokeBorder(dropTargetSlot == cellId ? WF.primary : .clear, lineWidth: 2))
        .dropDestination(for: MealSlotDrag.self) { items, _ in drop(items, ds, slot) } isTargeted: { target(cellId, $0) }
    }

    @ViewBuilder private func kioskCard(_ n: PlanNight, _ slot: String) -> some View {
        if !n.kind.cooks {
            PlanGridPlainCell(night: n, actions: actions(n))
        } else if slot == "dinner" {
            PlanGridNightCard(night: n, busyPick: busy(n), actions: actions(n))
        } else {
            PlanGridCompactCard(night: n, actions: actions(n))
        }
    }

    private func drop(_ items: [MealSlotDrag], _ ds: String, _ slot: String) -> Bool {
        guard let p = items.first else { return false }
        return moveMeal(srcDate: p.date, srcSlot: p.mealType, dstDate: ds, dstSlot: slot)
    }

    private func target(_ cellId: String, _ over: Bool) {
        dropTargetSlot = over ? cellId : (dropTargetSlot == cellId ? nil : dropTargetSlot)
    }

    // MARK: shared header pieces

    private func chevron(_ symbol: String, label: String, _ step: @escaping () -> Void) -> some View {
        Button { withAnimation { step() } } label: {
            Image(systemName: symbol).font(.system(size: 15, weight: .bold)).foregroundStyle(WF.ink)
                .frame(width: 44, height: 44).background(WF.card).clipShape(Circle())
                .overlay(Circle().strokeBorder(WF.hair, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    /// Plan my week (AI, violet) fills empty nights; Reroll unlocked reshuffles the picks
    /// on nights already planned.
    @ViewBuilder private func aiRow(_ layout: WeekLayout, fullWidth: Bool) -> some View {
        if layout.hasEmptyNight || layout.canRerollAll {
            HStack(spacing: 10) {
                if layout.hasEmptyNight {
                    Button { planningWeek = true } label: {
                        HStack(spacing: 6) {
                            Text("✨").font(.system(size: 14))
                            Text("Plan my week").font(.system(size: 15, weight: .bold)).foregroundStyle(.white)
                        }
                        .padding(.horizontal, 16).frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 44)
                        .background(WF.ai).clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                }
                if layout.canRerollAll {
                    Button { rerollUnlocked(layout) } label: {
                        WaffledFilterPill(text: rerollingAll ? "Rerolling…" : "Reroll unlocked",
                                          systemImage: "arrow.triangle.2.circlepath", chevron: false)
                    }
                    .buttonStyle(.plain)
                    .disabled(rerollingAll)
                }
            }
        }
    }

    private var hint: some View {
        Text("Tap a meal to open it, + to plan a slot, or hold and drag a meal onto another slot to swap.")
            .font(.system(size: 12.5, weight: .medium)).foregroundStyle(WF.ink3)
            .frame(maxWidth: .infinity, alignment: isKiosk ? .leading : .center)
            .multilineTextAlignment(isKiosk ? .leading : .center)
    }

    @ViewBuilder private var messageBanner: some View {
        if let msg = message {
            DismissibleErrorBanner(message: msg) { withAnimation { message = nil } }
        }
    }

    // MARK: night actions

    private func busy(_ n: PlanNight) -> String? {
        guard let b = busyPick, b.hasPrefix(n.entry.id + "|") else { return nil }
        return String(b.dropFirst(n.entry.id.count + 1))
    }

    private func actions(_ n: PlanNight) -> PlanNightActions {
        let e = n.entry
        return PlanNightActions(
            open: { open(e) },
            start: { PlanCommands.startCooking(e, cook: cook, recipes: recipes, path: $path) },
            markCooked: { markingCooked = e },
            reroll: { pick in rerollPick(e, pick) },
            toggleLock: { pick in toggleLock(e, pick) },
            change: { picking = PlanTarget(date: e.date, mealType: e.mealType, change: true) },
            remove: { Task { _ = await sync.clearMealPlan(date: e.date, mealType: e.mealType); await load() } },
            swap: { pick in swappingPick = PlanPickSwap(entry: e, pick: pick) })
    }

    private func swapPick(_ s: PlanPickSwap, _ recipeId: String) {
        busyPick = "\(s.entry.id)|\(s.pick.id)"
        Task {
            let fresh = await PlanCommands.swap(s.entry, s.pick, recipeId: recipeId)
            busyPick = nil
            guard let fresh else { message = "Couldn't swap that. Try again."; return }
            replace(fresh)
            reloadIfAllowed()
        }
    }

    private func rerollPick(_ e: WaffledAPI.WeekEntryDTO, _ pick: PlanPick) {
        busyPick = "\(e.id)|\(pick.id)"
        Task {
            let fresh = await PlanCommands.reroll(e, pick)
            busyPick = nil
            guard let fresh else { message = "Couldn't reroll that. Try again."; return }
            replace(fresh)
            // The grocery list was rebuilt server-side; fetch its new count.
            reloadIfAllowed()
        }
    }

    private func toggleLock(_ e: WaffledAPI.WeekEntryDTO, _ pick: PlanPick) {
        busyPick = "\(e.id)|\(pick.id)"
        Task {
            let fresh = await PlanCommands.toggleLock(e, pick)
            busyPick = nil
            guard let fresh else { message = "Couldn't change that lock. Try again."; return }
            replace(fresh)
        }
    }

    private func rerollUnlocked(_ layout: WeekLayout) {
        guard let window = PlanReroll.window(dates: layout.dates, today: layout.today) else { return }
        rerollingAll = true
        Task {
            do { try await api.rerollPlan(start: window.start, days: window.days) } catch { message = "Couldn't reroll the week. Try again." }
            rerollingAll = false
            reloadIfAllowed()
        }
    }

    /// Put a night the server answered with in place — unless a drop is in flight, when
    /// the settle reload brings server truth instead.
    private func replace(_ fresh: WaffledAPI.WeekEntryDTO) {
        guard gate.inFlight == 0 else { gate.requestSettleReload(); return }
        if let i = entries.firstIndex(where: { $0.id == fresh.id }) { entries[i] = fresh }
    }

    private func reloadIfAllowed() {
        if gate.shouldReloadNow() { Task { await load() } }
    }

    // MARK: drag-to-swap

    /// Drop handler for both layouts (day card + iPad grid cell). Swaps the two slots in
    /// `entries` immediately — the meal lands the moment the finger lifts — then commits
    /// the writes in the background (meal plans are REST-only, no PowerSync local write
    /// to lean on), in `MealPlanSwap.writes`' loss-safe order: the dragged meal is
    /// upserted into the target slot FIRST (its own row untouched), and only then is the
    /// source slot rewritten — so a failure between the writes leaves the dragged meal
    /// planned twice (recoverable), never zero times. On any failure a compensating
    /// write best-effort-restores the target slot, the banner shows, and the entries
    /// either roll back locally (sole in-flight drop, server untouched) or are refetched
    /// from server truth by the settle reload the `gate` replays.
    private func moveMeal(srcDate: String, srcSlot: String, dstDate: String, dstSlot: String) -> Bool {
        guard let swapped = MealPlanSwap.apply(entries, srcDate: srcDate, srcSlot: srcSlot,
                                               dstDate: dstDate, dstSlot: dstSlot),
              let plan = MealPlanSwap.writes(entries, srcDate: srcDate, srcSlot: srcSlot,
                                             dstDate: dstDate, dstSlot: dstSlot) else { return false }
        let snapshot = entries
        let week = ymd(weekStart)
        withAnimation { entries = swapped; message = nil }
        gate.begin()
        Task {
            var failed = false
            // 1. Dragged meal → target slot. A failure here means the server never
            //    changed (this op doesn't touch the meal's own row).
            if await perform(plan.ordered[0]) {
                // 2. Rewrite the source slot (displaced meal back, or clear on a move).
                if !(await perform(plan.ordered[1])) {
                    failed = true
                    // The dragged meal now exists in both slots. Best-effort restore of
                    // the target slot returns the server to its exact pre-drag state;
                    // if even this fails, the duplicate is visible and fixable — the
                    // meal is never lost.
                    _ = await perform(plan.compensation)
                }
            } else {
                failed = true
            }

            if failed {
                message = "Couldn't move that meal. Check your connection and try again."
                if gate.mayApplyResult, ymd(weekStart) == week {
                    // Sole in-flight drop and no reload was deferred behind it: the
                    // server never changed, so the snapshot is a true rollback.
                    withAnimation { entries = snapshot }
                } else {
                    // Overlapping drops / a half-committed server: don't guess — let
                    // the settle reload fetch server truth.
                    gate.requestSettleReload()
                }
            }
            // Settle LAST (after rollback), so no reload can slip in between the
            // decrement and the entries write. The replayed load doubles as the
            // success-path reconcile — our own mealsRev bumps queued it.
            if gate.finish() { await load() }
        }
        return true
    }

    /// Execute one planned write against the server (upsert, or clear when empty).
    private func perform(_ op: MealPlanSwap.Op) async -> Bool {
        if let e = op.entry {
            // A slot is backed by a recipe, a plate, or neither (a free-text night like
            // "eating out"). Only that last case needs a title — sending one alongside a
            // plate would leave the plate's name frozen in the row, so a later rename of
            // the plate would stop showing here.
            let freeText = e.recipeId == nil && !e.isMealBacked
            return await sync.setMealPlan(date: op.date, mealType: op.mealType,
                                          recipeId: e.recipeId,
                                          title: freeText ? (e.title ?? e.displayTitle) : nil,
                                          cookPersonId: e.cook?.personId,
                                          mealId: e.mealId)
        }
        return await sync.clearMealPlan(date: op.date, mealType: op.mealType)
    }

    // MARK: open + load

    private func open(_ e: WaffledAPI.WeekEntryDTO) {
        PlanCommands.open(e, recipes: recipes, path: $path)
    }

    private func load() async {
        loading = true
        let start = ymd(weekStart)
        let offset = weekOffset
        // Keep what's shown on a failed fetch (offline right after a rolled-back drop, or
        // paging with no connection) instead of blanking the week; pull-to-refresh retries.
        do {
            let fresh = try await api.mealsWeekPlan(start: start, grocery: true)
            // A slower answer for a week paged away from is dropped.
            guard start == ymd(weekStart) else { return }
            entries = fresh.entries
            grocery = fresh.grocery.map { PlanGroceryLink(weekStart: $0.weekStart, toBuy: $0.toBuy, weekOffset: offset) }
            loadedOnce = true
        } catch {
            if !loadedOnce { message = "Couldn't load this week. Pull down to try again." }
        }
        loading = false
    }

    /// Verification-only: open the plan sheet once when WAFFLED_PLAN_WEEK=1. One-shot so
    /// it never re-opens on tab re-entry; no-op on a real device (env unset).
    private static var didAutoPlan = false
    private func autoPlanOnceIfNeeded() {
        guard DemoHooks.planWeek, !Self.didAutoPlan else { return }
        Self.didAutoPlan = true
        planningWeek = true
    }

    // MARK: date helpers

    private var cal: Calendar { Cal.gregorian(sync.householdTz) }
    private var weekStart: Date {
        // The HOUSEHOLD's first day, not the phone region's — the grocery list is keyed
        // by that boundary, so a week cut elsewhere straddles two of the household's.
        let base = Cal.weekStart(Date(), sync.householdTz, sync.householdWeekStart ?? .sunday)
        return cal.date(byAdding: .weekOfYear, value: weekOffset, to: base) ?? base
    }
    private var days: [Date] { (0..<7).compactMap { cal.date(byAdding: .day, value: $0, to: weekStart) } }

    private func fmt(_ d: Date, _ pattern: String) -> String { DateFmt.string(d, pattern, sync.householdTz) }
    private func ymd(_ d: Date) -> String { fmt(d, "yyyy-MM-dd") }

    struct PlanTarget: Identifiable {
        let date: String; let mealType: String
        /// Replacing a planned night (⋯ Change), which only changes the picker's title.
        var change = false
        var id: String { "\(date)|\(mealType)" }
    }

    private func plan(_ choice: PlanSlotPick.Choice, _ target: PlanTarget) {
        Task {
            await sync.perform(choice.write(date: target.date, mealType: target.mealType))
            await load()
        }
    }
}

/// Everything the week draws that is derived from the entries, built once per render.
private struct WeekLayout {
    let days: [Date]
    let dates: [String]
    let today: String
    let range: String
    let summary: String
    let dayTitle: [String: String]
    let byDate: [String: [WaffledAPI.WeekEntryDTO]]
    let collapsed: Set<String>
    let hasEmptyNight: Bool
    let canRerollAll: Bool
    private let nights: [String: PlanNight]

    init(entries: [WaffledAPI.WeekEntryDTO], days: [Date], today: String, tz: TimeZone) {
        func fmt(_ d: Date, _ pattern: String) -> String { DateFmt.string(d, pattern, tz) }
        self.days = days
        self.today = today
        dates = days.map { fmt($0, "yyyy-MM-dd") }
        let inWeek = Set(dates)
        let week = entries.filter { inWeek.contains($0.date) }
        if let first = days.first, let last = days.last { range = PlanText.weekRange(first, last, tz) } else { range = "" }
        summary = PlanWeekSummary.line(entries: week, dates: dates, today: today)
        dayTitle = Dictionary(zip(dates, days.map { fmt($0, "EEE d") }), uniquingKeysWith: { a, _ in a })
        byDate = Dictionary(grouping: week, by: \.date)
        collapsed = Set(PlanRows.all.filter { PlanRows.isCollapsed($0, entries: week, dates: inWeek) })
        let dinnerDates = Set(week.filter { $0.mealType == "dinner" }.map(\.date))
        hasEmptyNight = dates.contains { !dinnerDates.contains($0) }
        canRerollAll = PlanReroll.hasUnlockedPick(week, today: today)
        nights = Dictionary(week.map { ("\($0.date)|\($0.mealType)", PlanNight($0, today: today)) },
                            uniquingKeysWith: { a, _ in a })
    }

    func night(_ date: String, _ slot: String) -> PlanNight? { nights["\(date)|\(slot)"] }
}

/// The "Choose a recipe or meal" sheet for planning a slot. Reuses the full Recipes
/// library (search · sort · facet filters · card grid) in pick mode, so browsing
/// to plan feels identical to browsing to view. Saved plates appear beside the recipes
/// when the caller passes `onPickMeal` — every planner does; only a caller with nowhere to
/// put a plate leaves it out.
struct RecipePickerSheet: View {
    let model: RecipesModel
    let onPick: (WaffledAPI.RecipeSummary) -> Void
    var onPickMeal: ((WaffledAPI.MealDTO) -> Void)? = nil
    /// Overrides the default title (Swap once says it only changes that night).
    var title: String? = nil
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            RecipesLibraryView(
                model: model,
                onPick: { recipe in onPick(recipe); dismiss() },
                onPickMeal: onPickMeal.map { pick in { meal in pick(meal); dismiss() } })
            .navigationTitle(title ?? (onPickMeal == nil ? "Choose a recipe" : "Choose a recipe or meal"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}
