import SwiftUI

/// The Plan month: a calendar of dinners only. iPad follows the `ipad-plan-month` mock
/// (one thumbnail + name per day, Cooked / the night's pick under it). iPhone has no mock:
/// a compact calendar of dinner tiles with the chosen day's dinner drawn below as the
/// week's day card. Reads `GET /api/meals/week?days=42`; writes via
/// `SyncManager.setMealPlan/clearMealPlan` (which bump `mealsRev`).
struct MonthPlannerView: View {
    let recipes: RecipesModel
    @Binding var path: [MealsRoute]
    @Binding var planMode: MealsView.PlanMode
    @Binding var grocery: PlanGroceryLink?
    @Environment(SyncManager.self) private var sync
    @Environment(CookSessionStore.self) private var cook

    /// Any day inside the month being viewed (defaults to today).
    @State private var anchor = Date()
    @State private var entries: [WaffledAPI.WeekEntryDTO] = []
    @State private var loadedOnce = false
    @State private var message: String?
    @State private var picking: WeekPlannerView.PlanTarget?
    /// The day currently under a drag (highlighted as the drop target).
    @State private var dropTarget: String?
    /// Holds reloads back while a drop is being written (see `MealPlanSwap.Gate`).
    @State private var gate = MealPlanSwap.Gate()
    @State private var planningMonth = false
    /// iPad: the planned night whose action sheet (Open / Change / Remove) is showing.
    @State private var actionTarget: WaffledAPI.WeekEntryDTO?
    /// iPhone: the day whose dinner shows under the calendar.
    @State private var selected: String?
    @State private var busyPick: String?
    @State private var markingCooked: WaffledAPI.WeekEntryDTO?
    @State private var swappingPick: PlanPickSwap?

    private let api = WaffledAPI()
    private var isKiosk: Bool { DeviceExperience.current == .kiosk }

    var body: some View {
        let layout = MonthLayout(entries: entries, gridDays: gridDays, monthStart: monthStart,
                                 today: ymd(Date()), tz: sync.householdTz, cal: cal)
        Group {
            if isKiosk { kioskMonth(layout) } else { phoneMonth(layout) }
        }
        .background(WF.canvas)
        .task { await load(); await loadGrocery(); autoPlanOnceIfNeeded() }
        .onChange(of: anchor) { _, _ in selected = nil; Task { await load() } }
        .onChange(of: sync.mealsRev) { _, _ in Task { await load(); await loadGrocery() } }
        .onChange(of: cook.loggedRev) { _, _ in Task { await load() } }
        .sheet(item: $swappingPick) { s in
            CookbookRecipePickSheet(title: "Swap once · this night only", recipes: recipes) { recipeId in
                nightWrite(s.entry, s.pick, failure: "Couldn't swap that. Try again.") {
                    await PlanCommands.swap(s.entry, s.pick, recipeId: recipeId)
                }
            }
        }
        .sheet(item: $picking) { target in
            let current = target.change ? entries.first { $0.date == target.date && $0.mealType == target.mealType } : nil
            PlanPickerSheet(title: PlanSlotPick.title(mealType: target.mealType, date: target.date, change: target.change),
                            mealType: target.mealType, current: current.map(PlanSlotPick.Current.init), recipes: recipes,
                            onClear: current == nil ? nil : {
                                remove(target.date)
                            }) { plan($0, target.date, target.mealType) }
        }
        .sheet(item: $markingCooked) { e in
            PlanMarkCookedSheet(entry: e, tz: sync.householdTz) { replace($0) }
        }
        .sheet(isPresented: $planningMonth) {
            PlanMonthSheet(monthStart: ymd(monthStart), monthLabel: fmt(monthStart, "MMMM"),
                           familySize: max(1, sync.members.count), recipes: recipes, planned: entries) {
                Task { await load() }
            }
        }
        .confirmationDialog(actionTarget?.displayTitle ?? "Dinner",
                            isPresented: Binding(get: { actionTarget != nil }, set: { if !$0 { actionTarget = nil } }),
                            titleVisibility: .visible, presenting: actionTarget) { e in
            if e.isMealBacked {
                Button("Open meal") { PlanCommands.open(e, recipes: recipes, path: $path) }
            } else if e.recipeId != nil {
                Button("Open recipe") { PlanCommands.open(e, recipes: recipes, path: $path) }
            }
            if PlanNight(e, today: layout.today).canMarkCooked {
                Button("Mark cooked") { markingCooked = e }
            }
            Button("Change") { picking = .init(date: e.date, mealType: "dinner", change: true) }
            Button("Remove", role: .destructive) {
                remove(e.date)
            }
        }
    }

    // MARK: iPad

    private func kioskMonth(_ layout: MonthLayout) -> some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(alignment: .center, spacing: 10) {
                chevron("chevron.left", label: "Previous month") { step(-1) }
                PlanRangeTitle(title: fmt(anchor, "MMMM yyyy"), subtitle: "Dinners only", offNow: !isCurrentMonth,
                               now: "this month") { anchor = Date() }
                    .padding(.horizontal, 4)
                chevron("chevron.right", label: "Next month") { step(1) }
                PlanViewMenu(planMode: $planMode).padding(.leading, 4)
                Spacer(minLength: 12)
                planMonthButton
            }
            messageBanner
            VStack(spacing: 1) {
                HStack(spacing: 1) {
                    ForEach(layout.weekdays, id: \.self) { w in
                        Text(w).font(.system(size: 12, weight: .heavy)).tracking(0.6).foregroundStyle(WF.ink3)
                            .padding(.horizontal, 12).padding(.vertical, 10)
                            .frame(maxWidth: .infinity, alignment: .leading).background(WF.card)
                    }
                }
                ForEach(layout.weeks, id: \.self) { week in
                    HStack(spacing: 1) {
                        ForEach(week, id: \.self) { ds in kioskCell(ds, layout) }
                    }
                    .frame(maxHeight: .infinity)
                }
            }
            .background(WF.hair)
            .clipShape(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous))
            .wfShadow1()
            .frame(maxHeight: .infinity)
        }
        .padding(.horizontal, 24).padding(.top, 4).padding(.bottom, 20)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
    }

    private func kioskCell(_ ds: String, _ layout: MonthLayout) -> some View {
        let inMonth = layout.inMonth.contains(ds)
        let entry = inMonth ? layout.dinner[ds] : nil
        let content = VStack(alignment: .leading, spacing: 6) {
            dayNumber(ds, layout, size: 14)
            if let e = entry, let c = layout.cells[ds] { kioskEntry(c, e) }
            Spacer(minLength: 0)
        }
        .padding(10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(dropTarget == ds ? WF.primaryT : (inMonth ? WF.card : WF.panel))
        .clipped()
        return interactive(content, ds: ds, entry: entry, inMonth: inMonth) {
            if let e = entry { actionTarget = e } else { picking = .init(date: ds, mealType: "dinner") }
        }
    }

    @ViewBuilder private func kioskEntry(_ c: PlanMonthCell, _ e: WaffledAPI.WeekEntryDTO) -> some View {
        if c.muted {
            HStack(alignment: .top, spacing: 6) {
                Text(c.emoji ?? "📝").font(.system(size: 15))
                Text(c.title).font(.system(size: 14, weight: .medium)).foregroundStyle(WF.ink2).lineLimit(2)
            }
        } else {
            HStack(alignment: .top, spacing: 8) {
                FoodTile(tile: c.tile ?? CollageTile(), emojiSize: 18).frame(width: 34, height: 34)
                    .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
                Text(c.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
                    .lineLimit(2).minimumScaleFactor(0.9)
            }
            monthLine(c.line)
        }
    }

    @ViewBuilder private func monthLine(_ line: PlanMonthCell.Line?) -> some View {
        switch line {
        case .cooked?:
            Label("Cooked", systemImage: "checkmark").font(.system(size: 12.5, weight: .medium)).foregroundStyle(WF.ink3)
        case .pick(let text, let locked)?:
            Label(text, systemImage: locked ? "lock" : "arrow.triangle.2.circlepath")
                .font(.system(size: 12.5, weight: .medium)).foregroundStyle(WF.ink2).lineLimit(1)
        case nil:
            EmptyView()
        }
    }

    // MARK: iPhone (no mock: compact calendar + the chosen day's dinner)

    private func phoneMonth(_ layout: MonthLayout) -> some View {
        let day = selected ?? layout.defaultSelection
        return ScrollView {
            VStack(spacing: 12) {
                PlanRangeTitle(title: fmt(anchor, "MMMM yyyy"), subtitle: "Dinners only", offNow: !isCurrentMonth,
                               now: "this month", size: 22, alignment: .center) { anchor = Date() }
                    .frame(maxWidth: .infinity)
                    .overlay(alignment: .leading) { chevron("chevron.left", label: "Previous month") { step(-1) } }
                    .overlay(alignment: .trailing) { chevron("chevron.right", label: "Next month") { step(1) } }
                    .padding(.top, 4)
                HStack(spacing: 8) {
                    PlanViewMenu(planMode: $planMode)
                    if let g = grocery {
                        Button { path.append(.grocery(g)) } label: {
                            WaffledFilterPill(text: "Grocery", systemImage: "cart", chevron: false)
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("Grocery list")
                    }
                    Spacer(minLength: 0)
                    planMonthButton
                }
                messageBanner
                WaffledCard(padding: 10) {
                    VStack(spacing: 4) {
                        HStack(spacing: 2) {
                            ForEach(layout.weekdayInitials.indices, id: \.self) { i in
                                Text(layout.weekdayInitials[i]).font(.system(size: 11, weight: .heavy)).foregroundStyle(WF.ink3)
                                    .frame(maxWidth: .infinity)
                            }
                        }
                        ForEach(layout.weeks, id: \.self) { week in
                            HStack(spacing: 2) {
                                ForEach(week, id: \.self) { ds in phoneCell(ds, layout, selected: ds == day) }
                            }
                        }
                    }
                }
                selectedDayCard(day, layout)
            }
            .padding(.horizontal, 16).padding(.top, 6).padding(.bottom, WF.tabBarClearance)
        }
        .refreshable { await load(); await loadGrocery() }
    }

    private func phoneCell(_ ds: String, _ layout: MonthLayout, selected isSelected: Bool) -> some View {
        let inMonth = layout.inMonth.contains(ds)
        let entry = inMonth ? layout.dinner[ds] : nil
        let cell = layout.cells[ds]
        let content = VStack(spacing: 4) {
            dayNumber(ds, layout, size: 13).frame(maxWidth: .infinity)
            Group {
                if let c = cell, entry != nil {
                    if c.muted {
                        Text(c.emoji ?? "📝").font(.system(size: 15)).opacity(0.75)
                    } else {
                        FoodTile(tile: c.tile ?? CollageTile(), emojiSize: 15)
                            .clipShape(RoundedRectangle(cornerRadius: 7, style: .continuous))
                            .overlay(alignment: .bottomTrailing) {
                                if c.line == .cooked {
                                    Image(systemName: "checkmark.circle.fill").font(.system(size: 11))
                                        .foregroundStyle(WF.success).background(Circle().fill(WF.card))
                                        .offset(x: 3, y: 3)
                                }
                            }
                    }
                } else {
                    Color.clear
                }
            }
            .frame(width: 26, height: 26)
        }
        .padding(.vertical, 6)
        .frame(maxWidth: .infinity, minHeight: 58)
        .background(dropTarget == ds ? WF.primaryT : (isSelected ? WF.panel : Color.clear))
        .clipShape(RoundedRectangle(cornerRadius: 10, style: .continuous))
        .opacity(inMonth ? 1 : 0.35)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel("\(layout.dayLabel[ds] ?? ds), \(cell?.title ?? "nothing planned")")
        .accessibilityAddTraits(isSelected ? .isSelected : [])
        return interactive(content, ds: ds, entry: entry, inMonth: inMonth) { selected = ds }
    }

    private func selectedDayCard(_ ds: String, _ layout: MonthLayout) -> some View {
        WaffledCard(padding: 16) {
            VStack(alignment: .leading, spacing: 12) {
                HStack(spacing: 8) {
                    Text(layout.dayLabel[ds] ?? ds).font(WF.serif(20)).foregroundStyle(WF.ink)
                    if ds == layout.today {
                        Text("Today").font(.system(size: 11, weight: .bold)).foregroundStyle(.white)
                            .padding(.horizontal, 8).padding(.vertical, 3).background(WF.primary).clipShape(Capsule())
                    }
                    Spacer()
                    SectionLabel(text: "Dinner")
                }
                if let e = layout.dinner[ds] {
                    let night = PlanNight(e, today: layout.today)
                    PlanPhoneNightRow(night: night, busyPick: busy(night), actions: actions(night))
                } else {
                    DashedAddTile(label: "Add dinner") { picking = .init(date: ds, mealType: "dinner") }
                        .frame(height: 64)
                }
            }
        }
    }

    // MARK: shared pieces

    private func dayNumber(_ ds: String, _ layout: MonthLayout, size: CGFloat) -> some View {
        let isToday = ds == layout.today
        return Text(layout.dayNumber[ds] ?? "")
            .font(.system(size: size, weight: isToday ? .bold : .semibold))
            .foregroundStyle(isToday ? .white : (layout.inMonth.contains(ds) ? WF.ink : WF.ink3))
            .frame(width: size * 2, height: size * 2)
            .background(isToday ? WF.primary : Color.clear).clipShape(Circle())
    }

    /// A plain tappable view (NOT a Button) so .draggable can own the long-press-drag.
    @ViewBuilder private func interactive<V: View>(_ view: V, ds: String, entry: WaffledAPI.WeekEntryDTO?,
                                                   inMonth: Bool, onTap: @escaping () -> Void) -> some View {
        if inMonth {
            let base = view
                .contentShape(Rectangle())
                .onTapGesture(perform: onTap)
                .dropDestination(for: String.self) { items, _ in drop(items, on: ds) } isTargeted: { over in
                    dropTarget = over ? ds : (dropTarget == ds ? nil : dropTarget)
                }
            if let e = entry {
                base.draggable(ds) { PlanDragPreview(night: PlanNight(e, today: "")) }
            } else {
                base
            }
        } else {
            view
        }
    }

    /// Reroll works a week at a time, so Plan my month has no menu.
    private var planMonthButton: some View {
        PlanAIButton(label: "Plan my month") { planningMonth = true }
    }

    private func chevron(_ symbol: String, label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: symbol).font(.system(size: 15, weight: .bold)).foregroundStyle(WF.ink)
                .frame(width: 44, height: 44).background(WF.card).clipShape(Circle())
                .overlay(Circle().strokeBorder(WF.hair, lineWidth: 1))
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }

    @ViewBuilder private var messageBanner: some View {
        if let msg = message {
            DismissibleErrorBanner(message: msg) { withAnimation { message = nil } }
        }
    }

    // MARK: actions

    private func busy(_ n: PlanNight) -> String? {
        guard let b = busyPick, b.hasPrefix(n.entry.id + "|") else { return nil }
        return String(b.dropFirst(n.entry.id.count + 1))
    }

    private func actions(_ n: PlanNight) -> PlanNightActions {
        let e = n.entry
        return PlanNightActions(
            open: { PlanCommands.open(e, recipes: recipes, path: $path) },
            start: { PlanCommands.startCooking(e, cook: cook, recipes: recipes, path: $path) },
            markCooked: { markingCooked = e },
            reroll: { pick in nightWrite(e, pick, failure: "Couldn't reroll that. Try again.") { await PlanCommands.reroll(e, pick) } },
            toggleLock: { pick in nightWrite(e, pick, failure: "Couldn't change that lock. Try again.") { await PlanCommands.toggleLock(e, pick) } },
            change: { picking = .init(date: e.date, mealType: "dinner", change: true) },
            remove: { remove(e.date) },
            swap: { pick in swappingPick = PlanPickSwap(entry: e, pick: pick) })
    }

    private func nightWrite(_ e: WaffledAPI.WeekEntryDTO, _ pick: PlanPick, failure: String,
                            _ write: @escaping () async -> WaffledAPI.WeekEntryDTO?) {
        busyPick = "\(e.id)|\(pick.id)"
        Task {
            let fresh = await write()
            busyPick = nil
            if let fresh { replace(fresh); await load() } else { message = failure }
        }
    }

    private func replace(_ fresh: WaffledAPI.WeekEntryDTO) {
        guard gate.inFlight == 0 else { gate.requestSettleReload(); return }
        if let i = entries.firstIndex(where: { $0.id == fresh.id }) { entries[i] = fresh }
    }

    /// Swap the dinners on two days (a move when the target is empty): shown at once, then
    /// written in `MealPlanSwap`'s loss-safe order. One drop at a time, because a second
    /// one's writes would be worked out from nights the first may still put back.
    private func drop(_ items: [String], on target: String) -> Bool {
        guard let src = items.first, src != target else { return false }
        guard gate.inFlight == 0 else {
            message = "Still saving the last move. Try again in a moment."
            return false
        }
        guard let swapped = MealPlanSwap.apply(entries, srcDate: src, srcSlot: "dinner", dstDate: target, dstSlot: "dinner"),
              let plan = MealPlanSwap.writes(entries, srcDate: src, srcSlot: "dinner", dstDate: target, dstSlot: "dinner")
        else { return false }
        let snapshot = entries
        withAnimation { entries = swapped; message = nil }
        gate.begin()
        Task {
            if !(await MealPlanSwap.commit(plan, perform: { await sync.perform($0) })) {
                message = "Couldn't move that dinner. Check your connection and try again."
                if gate.mayApplyResult {
                    withAnimation { entries = snapshot }
                } else {
                    gate.requestSettleReload()
                }
            }
            if gate.finish() { await load() }
        }
        return true
    }

    private func plan(_ choice: PlanSlotPick.Choice, _ date: String, _ mealType: String) {
        message = nil
        Task {
            if !(await sync.perform(choice.write(date: date, mealType: mealType))) {
                message = "Couldn't plan that dinner. Check your connection and try again."
            }
            await load()
        }
    }

    private func remove(_ date: String) {
        message = nil
        Task {
            if !(await sync.clearMealPlan(date: date, mealType: "dinner")) {
                message = "Couldn't remove that dinner. Check your connection and try again."
            }
            await load()
        }
    }

    /// Never over a drop still being written; `gate` replays the reload once it settles.
    private func load() async {
        guard gate.shouldReloadNow() else { return }
        let start = ymd(gridStart)
        do {
            let all = try await api.mealsWeek(start: start, days: 42)
            guard start == ymd(gridStart), gate.shouldReloadNow() else { return }
            entries = all.filter { $0.mealType == "dinner" }
            loadedOnce = true
        } catch {
            if !loadedOnce { message = "Couldn't load this month. Pull down to try again." }
        }
    }

    /// The Grocery list button follows THIS week, not the month on screen, so its count is
    /// fetched apart from the grid: on appear (back from the list, too), on refresh and after
    /// a plan change — never per month page.
    private func loadGrocery() async {
        let thisWeek = ymd(Cal.weekStart(Date(), sync.householdTz, firstDay))
        if let g = try? await api.mealsWeekPlan(start: thisWeek, days: 1, grocery: true) {
            grocery = g.grocery.map { PlanGroceryLink(weekStart: $0.weekStart, toBuy: $0.toBuy, weekOffset: 0) }
        }
    }

    /// Headless verification: WAFFLED_PLAN_MONTH=1 auto-opens the Plan-my-month sheet once.
    private static var didAutoPlan = false
    private func autoPlanOnceIfNeeded() {
        guard DemoHooks.planMonth, !Self.didAutoPlan else { return }
        Self.didAutoPlan = true
        planningMonth = true
    }

    // MARK: month math (household-start grid, household tz)

    private var firstDay: HouseholdWeekStart { sync.householdWeekStart ?? .sunday }
    private var cal: Calendar { Cal.gregorian(sync.householdTz) }
    private var monthStart: Date {
        cal.date(from: cal.dateComponents([.year, .month], from: anchor)) ?? anchor
    }
    /// The household's first day, on or before the 1st — top-left of the 6×7 grid.
    private var gridStart: Date { Cal.weekStart(monthStart, sync.householdTz, firstDay) }
    private var gridDays: [Date] { (0..<42).compactMap { cal.date(byAdding: .day, value: $0, to: gridStart) } }
    private var isCurrentMonth: Bool { cal.isDate(anchor, equalTo: Date(), toGranularity: .month) }

    private func step(_ months: Int) {
        if let next = cal.date(byAdding: .month, value: months, to: monthStart) {
            withAnimation { anchor = next }
        }
    }

    private func fmt(_ d: Date, _ pattern: String) -> String { DateFmt.string(d, pattern, sync.householdTz) }
    private func ymd(_ d: Date) -> String { fmt(d, "yyyy-MM-dd") }
}

/// Everything the month draws that is derived from the entries, built once per render.
private struct MonthLayout {
    let today: String
    /// Calendar rows of `yyyy-MM-dd`, dropping a trailing row that is all next month.
    let weeks: [[String]]
    let inMonth: Set<String>
    let weekdays: [String]
    let weekdayInitials: [String]
    let dayNumber: [String: String]
    let dayLabel: [String: String]
    let dinner: [String: WaffledAPI.WeekEntryDTO]
    let cells: [String: PlanMonthCell]
    /// Today when it's in this month, else the 1st.
    let defaultSelection: String

    init(entries: [WaffledAPI.WeekEntryDTO], gridDays: [Date], monthStart: Date, today: String,
         tz: TimeZone, cal: Calendar) {
        func fmt(_ d: Date, _ pattern: String) -> String { DateFmt.string(d, pattern, tz) }
        self.today = today
        let dates = gridDays.map { fmt($0, "yyyy-MM-dd") }
        let month = fmt(monthStart, "yyyy-MM")
        inMonth = Set(dates.filter { $0.hasPrefix(month) })
        let inMonth = self.inMonth
        weeks = stride(from: 0, to: dates.count, by: 7)
            .map { Array(dates[$0 ..< min($0 + 7, dates.count)]) }
            .filter { $0.contains { inMonth.contains($0) } }
        weekdays = gridDays.prefix(7).map { fmt($0, "EEE").uppercased() }
        weekdayInitials = gridDays.prefix(7).map { String(fmt($0, "EEEEE")) }
        dayNumber = Dictionary(zip(dates, gridDays.map { fmt($0, "d") }), uniquingKeysWith: { a, _ in a })
        dayLabel = Dictionary(zip(dates, gridDays.map { fmt($0, "EEE MMM d") }), uniquingKeysWith: { a, _ in a })
        dinner = Dictionary(entries.map { ($0.date, $0) }, uniquingKeysWith: { a, _ in a })
        cells = dinner.mapValues(PlanMonthCell.init)
        defaultSelection = inMonth.contains(today) ? today : fmt(monthStart, "yyyy-MM-dd")
    }
}
