import SwiftUI

/// The AI "Plan my week ✨" flow: a short config → `POST /api/meals/plan-week` → a review of
/// per-night cards you curate as the web kiosk does. Nothing is saved until Add; then each
/// card goes through `SyncManager.setMealPlan`, or to a host's `onApply` endpoint.
struct PlanWeekSheet: View {
    let start: String
    let weekLabel: String
    let weekDays: [Date]
    let familySize: Int
    let recipes: RecipesModel
    var seedUseUp: [String] = []

    // MARK: …and the three a NARROWED host supplies
    //
    // A caller may reuse this planner for part of a week rather than growing a worse second
    // one (Weekly Planning's Meals step). All three default to today's behaviour.

    /// Which meals may be planned. One entry ⇒ no picker: one segment is a dead affordance.
    var mealTypes: [String] = ["breakfast", "lunch", "dinner"]
    /// The nights to arrive pre-selected, as `yyyy-MM-dd` in the HOUSEHOLD's zone; `nil` keeps
    /// Mon–Fri. These MUST agree with `weekDays` or no chip is selected and Plan sits disabled.
    var initialDays: [String]? = nil
    var note: String? = nil
    /// Where an approved week goes INSTEAD of the per-slot writes below.
    ///
    /// Supplying this REPLACES the apply path rather than running alongside it: a host that
    /// owns its own endpoint must not also have `setMealPlan` write every card behind its
    /// back. `@MainActor` on the closure TYPE, not just where it is written, because a host's
    /// hook lands in an `@Observable` model and inferred isolation could leave the main actor.
    var onApply: (@MainActor ([WaffledAPI.PlanCardDTO]) async -> Bool)? = nil
    let onApplied: () -> Void

    @Environment(SyncManager.self) private var sync
    @Environment(\.dismiss) private var dismiss

    private enum Phase { case config, loading, review, empty, failed }

    @State private var phase: Phase = .config
    @State private var mealType = "dinner"
    @State private var selectedDays: Set<String> = []   // ymd; seeded Mon–Fri on appear
    @State private var cookingFor = 0                    // 0 ⇒ whole family
    @State private var keepInMind = ""
    @State private var useUp: [String] = []
    @State private var useUpInput = ""
    @State private var trySomethingNew = false          // nudge the plan toward ≥1 brand-new dish
    @State private var wantToTry: [String] = []          // specific dishes to feature
    @State private var wantToTryInput = ""
    @State private var suggestions: [WaffledAPI.PlanCardDTO] = []
    @State private var locked: Set<String> = []          // dates the user won't reshuffle
    @State private var rejected: Set<String> = []         // dish titles shuffled away (kept out)
    @State private var draftingDates: Set<String> = []    // nights being (re)drafted
    @State private var redrafting = false                 // a reshuffle/swap is in flight
    @State private var pickTarget: PickTarget?            // manual-pick sheet
    @State private var previewRecipe: WaffledAPI.RecipeSummary?   // tapped-card recipe preview
    @State private var via: String?
    @State private var errorMessage: String?
    @State private var notice: String?                    // transient re-roll feedback
    @State private var applying = false
    /// Nights the last save didn't reach, said above the button that tries again.
    @State private var applyError: String?
    /// Grocery weeks that save left unbuilt; the next one builds them.
    @State private var owedWeeks: Set<String> = []
    @State private var dragOverDate: String?              // review card under a drag

    private let api = WaffledAPI()

    struct PickTarget: Identifiable { let date: String; var id: String { date } }

    private var isKiosk: Bool { DeviceExperience.current == .kiosk }

    var body: some View {
        NavigationStack {
            content
                .background(WF.canvas)
                .navigationTitle("Plan my week").navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                }
        }
        .modifier(KioskSheetPresentation(kiosk: isKiosk))
        .task { seedDaysIfNeeded() }
        .sheet(item: $pickTarget) { target in
            PlanPickerSheet(title: PlanSlotPick.title(mealType: mealType, date: target.date, change: true),
                            mealType: mealType,
                            current: suggestions.first { $0.date == target.date }.flatMap(PlanSlotPick.Current.init),
                            recipes: recipes) { choice in Task { await choose(date: target.date, choice) } }
                .task { await recipes.load() }
        }
        .sheet(item: $previewRecipe) { r in
            NavigationStack { RecipeDetailView(summary: r, model: recipes) }
        }
    }

    /// iPad: a wide two-column sheet. iPhone: the sequential config → result phases.
    @ViewBuilder private var content: some View {
        if isKiosk {
            HStack(spacing: 0) {
                configView.frame(width: 300)
                Divider()
                kioskResultPane.frame(maxWidth: .infinity, maxHeight: .infinity)
            }
        } else {
            phaseView
        }
    }

    @ViewBuilder private var phaseView: some View {
        switch phase {
        case .config: configView
        case .loading: loadingView
        case .review: reviewView
        case .empty: PlanMessageView(emoji: "🎉", title: "Every night this week is already planned.", subtitle: "Nothing to suggest — you’re all set.")
        case .failed: PlanMessageView(emoji: "😕", title: "Couldn’t plan the week", subtitle: errorMessage ?? "The AI provider didn’t respond. Try again.", onRetry: { phase = .config })
        }
    }

    @ViewBuilder private var kioskResultPane: some View {
        switch phase {
        case .config:
            VStack(spacing: 12) {
                Text("✨").font(.system(size: 40))
                Text("Draft your week").font(.system(size: 17, weight: .bold)).foregroundStyle(WF.ink)
                Text("Set the meal, days, and any notes on the left, then tap Plan my week.")
                    .font(.system(size: 13)).foregroundStyle(WF.ink3)
                    .multilineTextAlignment(.center).padding(.horizontal, 40)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
        case .loading: loadingView
        case .review: reviewView
        case .empty: PlanMessageView(emoji: "🎉", title: "Every night this week is already planned.", subtitle: "Nothing to suggest — you’re all set.")
        case .failed: PlanMessageView(emoji: "😕", title: "Couldn’t plan the week", subtitle: errorMessage ?? "The AI provider didn’t respond. Try again.", onRetry: { phase = .config })
        }
    }

    /// Default to weekdays (Mon–Fri) as the web kiosk does, unless the host named nights.
    private func seedDaysIfNeeded() {
        if useUp.isEmpty, !seedUseUp.isEmpty { useUp = Array(seedUseUp.prefix(12)) }
                // A host that narrowed the meals may have narrowed away the default: planning
                // "dinner" when only lunch is on offer would draft the wrong meal.
        if !mealTypes.contains(mealType), let only = mealTypes.first { mealType = only }
        guard selectedDays.isEmpty else { return }
        if let initialDays {
            selectedDays = Set(initialDays)
            return
        }
        for d in weekDays where (2...6).contains(cal.component(.weekday, from: d)) {
            selectedDays.insert(ymd(d))
        }
    }

    // MARK: config

    private var configView: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    // The host's narrowing, said out loud: which nights are in play is
                    // otherwise only implied by which chips exist.
                    if let note {
                        Text(note)
                            .font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.aiD)
                            .fixedSize(horizontal: false, vertical: true)
                            .padding(.horizontal, 12).padding(.vertical, 9)
                            .frame(maxWidth: .infinity, alignment: .leading)
                            .background(WF.ai.opacity(0.10))
                            .clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
                    }

                    Text("Tell Waffled the guardrails — it drafts the meals and the grocery list in one go.")
                        .font(.system(size: 14)).foregroundStyle(WF.ink3)
                        .fixedSize(horizontal: false, vertical: true)

                    // Only when there is a choice: one option is a claim, not a control.
                    if mealTypes.count > 1 {
                        WaffledFieldCard(title: "Plan which meal?") {
                            HStack(spacing: 0) {
                                ForEach(mealTypes, id: \.self) { m in
                                    Button { mealType = m } label: {
                                        Text(m.capitalized)
                                            .font(.system(size: 14, weight: mealType == m ? .bold : .medium))
                                            .foregroundStyle(mealType == m ? WF.ink : WF.ink3)
                                            .frame(maxWidth: .infinity).padding(.vertical, 9)
                                            .background(
                                                mealType == m
                                                    ? AnyView(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous).fill(WF.card)
                                                        .shadow(color: .black.opacity(0.06), radius: 3, y: 1))
                                                    : AnyView(Color.clear))
                                    }
                                    .buttonStyle(.plain)
                                }
                            }
                            .padding(3).background(WF.panel)
                            .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                        }
                    }

                    WaffledFieldCard(title: "Which days?") {
                        HStack(spacing: 6) {
                            ForEach(weekDays, id: \.self) { d in dayChip(d) }
                        }
                    }

                    WaffledCard(padding: 14) {
                        HStack {
                            Text("Cooking for").font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink)
                            Spacer()
                            Menu {
                                Button { cookingFor = 0 } label: { Text("\(familySize) · whole family") }
                                ForEach(1...8, id: \.self) { n in
                                    Button { cookingFor = n } label: { Text("\(n)") }
                                }
                            } label: {
                                WaffledMenuPill(text: cookingForLabel)
                            }
                        }
                    }

                    UseUpCard(items: $useUp, input: $useUpInput)

                    WaffledCard(padding: 14) {
                        Toggle(isOn: $trySomethingNew) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text("Try something new").font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink)
                                Text("Work at least one brand-new dish into the week.")
                                    .font(.system(size: 12)).foregroundStyle(WF.ink3)
                                    .fixedSize(horizontal: false, vertical: true)
                            }
                        }
                        .tint(WF.ai)
                    }
                    UseUpCard(items: $wantToTry, input: $wantToTryInput,
                              title: "Dishes to try", placeholder: "+ Dish to try")

                    WaffledFieldCard(title: "Keep in mind") {
                        TextField("e.g. Lottie skips spicy · Tue & Thu are busy — keep under 30 min",
                                  text: $keepInMind, axis: .vertical)
                            .font(.system(size: 14)).lineLimit(2...4)
                            .padding(.horizontal, 12).padding(.vertical, 10)
                            .background(WF.panel).clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
                    }
                }
                .padding(20)
            }
            suggestBar
        }
    }

    private var suggestBar: some View {
        VStack(spacing: 0) {
            Divider().background(WF.hair)
            Button { Task { await suggest() } } label: {
                Text("✨ Plan my week").font(.system(size: 16, weight: .bold)).foregroundStyle(.white)
                    .frame(maxWidth: .infinity).padding(.vertical, 14)
                    .background(selectedDays.isEmpty ? WF.ink3 : WF.ai)
                    .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
            }
            .buttonStyle(.plain).disabled(selectedDays.isEmpty)
            .padding(.horizontal, 16).padding(.vertical, 12)
        }
        .background(WF.canvas)
    }

    private func dayChip(_ d: Date) -> some View {
        let key = ymd(d)
        // 3-letter weekday (Sun/Mon/…) to match the Plan-my-month selector exactly.
        return WeekdayToggleChip(label: DateFmt.string(d, "EEE", sync.householdTz), isOn: selectedDays.contains(key)) {
            if selectedDays.contains(key) { selectedDays.remove(key) } else { selectedDays.insert(key) }
        }
    }

    /// Fold a half-typed use-up entry into the chips before drafting, mirroring `UseUpCard`.
    private func addUseUp() {
        let v = useUpInput.trimmingCharacters(in: .whitespaces)
        guard !v.isEmpty, !useUp.contains(v), useUp.count < 12 else { useUpInput = ""; return }
        useUp.append(v); useUpInput = ""
    }

    private func addWantToTry() {
        let v = wantToTryInput.trimmingCharacters(in: .whitespaces)
        guard !v.isEmpty, !wantToTry.contains(v), wantToTry.count < 12 else { wantToTryInput = ""; return }
        wantToTry.append(v); wantToTryInput = ""
    }

    private var cookingForLabel: String {
        cookingFor == 0 ? "\(familySize) · whole family" : "\(cookingFor)"
    }

    // MARK: loading

    private var loadingView: some View {
        PlanLoadingView(title: "Drafting your week…",
                        subtitle: "Asking the kitchen AI — this can take a moment on a local model.")
    }

    // MARK: review

    private var reviewView: some View {
        VStack(spacing: 0) {
            ScrollView {
                VStack(spacing: 10) {
                    HStack {
                        VStack(alignment: .leading, spacing: 1) {
                            Text("Here’s your week").font(WF.serif(17, .bold)).foregroundStyle(WF.ink)
                            if let via { Text("Drafted via \(MealPlanText.viaLabel(via))")
                                .font(.system(size: 11, weight: .semibold)).foregroundStyle(WF.ink3) }
                        }
                        Spacer()
                        PlanReshuffleButton(isBusy: redrafting && draftingDates.count > 1,
                                            isDisabled: redrafting || unlockedDates.isEmpty) {
                            Task { await reshuffle() }
                        }
                    }
                    if let notice {
                        HStack(spacing: 7) {
                            Image(systemName: "info.circle.fill").font(.system(size: 12))
                            Text(notice).font(.system(size: 12, weight: .medium))
                        }
                        .foregroundStyle(WF.primary)
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(.horizontal, 12).padding(.vertical, 9)
                        .background(WF.primary.opacity(0.10)).clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
                    }
                    if isKiosk {
                        LazyVGrid(columns: [GridItem(.adaptive(minimum: 300, maximum: 460), spacing: 12, alignment: .top)],
                                  alignment: .leading, spacing: 12) {
                            ForEach(suggestions) { card in suggestionCard(card) }
                        }
                    } else {
                        ForEach(suggestions) { card in suggestionCard(card) }
                    }
                    Text("Lock the nights you love, swap or pick the rest.")
                        .font(.system(size: 12)).foregroundStyle(WF.ink3)
                        .frame(maxWidth: .infinity, alignment: .center).padding(.top, 2)
                }
                .padding(16)
            }
            applyBar
        }
    }

    private var unlockedDates: [String] { suggestions.map(\.date).filter { !locked.contains($0) } }

    private func suggestionCard(_ card: WaffledAPI.PlanCardDTO) -> some View {
        let isLocked = locked.contains(card.date)
        var tags: [String] = []
        if let m = card.minutes { tags.append("🕐 \(m)m") }
        if let source = MealPlanApply.sourceTag(card) { tags.append(source) }
        // `cardNote`, not `note` — this sheet now has a `note` PROPERTY (the host's
        // narrowing line), and a local of the same name would shadow it silently.
        let cardNote = card.note.flatMap { $0.isEmpty ? nil : $0 }
        return MealPlanReviewCard(
            card: card,
            dayLabel: MealPlanText.weekday(card.date, sync.householdTz),
            isLocked: isLocked,
            isBusy: draftingDates.contains(card.date),
            isDragTarget: dragOverDate == card.date,
            metaTags: tags,
            belowTitleNote: cardNote,
            titleMultilineLeading: true,
            onOpen: { open(card) },
            onSwap: { Task { await swap(card) } },
            onPick: { pickTarget = PickTarget(date: card.date) },
            onToggleLock: { toggleLock(card.date) },
            onDrop: { s in swapCards(s, card.date); return true },
            onDragTargetChange: { over in
                dragOverDate = over ? card.date : (dragOverDate == card.date ? nil : dragOverDate)
            },
            actionsDisabled: redrafting || isLocked)
    }

    /// Preview a candidate recipe; a night picked with no recipe reopens the picker on its line.
    /// Free-text "✨ New dish" cards have no detail, so the tap is inert. Mirrors `WeekPlannerView.open`.
    private func open(_ card: WaffledAPI.PlanCardDTO) {
        if card.recipeId == nil, card.kind != nil { pickTarget = PickTarget(date: card.date); return }
        guard let rid = card.recipeId else { return }
        previewRecipe = recipes.recipes.first { $0.id == rid }
            ?? .placeholder(id: rid, title: card.title, emoji: card.emoji,
                            category: nil, cookTimeMinutes: card.minutes, servings: card.servings)
    }

    private func swapCards(_ srcDate: String, _ tgtDate: String) {
        guard srcDate != tgtDate,
              !locked.contains(srcDate), !locked.contains(tgtDate),   // locked nights don't move
              suggestions.contains(where: { $0.date == srcDate }),
              suggestions.contains(where: { $0.date == tgtDate }) else { return }
        suggestions = MealPlanApply.swapDishes(suggestions, srcDate, tgtDate)
    }

    private var applyBar: some View {
        VStack(spacing: 8) {
            if let applyError {
                DismissibleErrorBanner(message: applyError) { withAnimation { self.applyError = nil } }
                    .padding(.horizontal, 16)
            }
            PlanApplyBar(isBusy: applying,
                         isInactive: suggestions.isEmpty,
                         isDisabled: suggestions.isEmpty || applying || redrafting,
                         label: applying ? "Adding…" : "Add \(suggestions.count) & build list") {
                Task { await apply() }
            }
        }
    }

    // MARK: actions

    private func suggest() async {
        addUseUp()        // fold any half-typed entries into the chips
        addWantToTry()
        let dates = MealPlanApply.nightsToDraft(selectedDays, current: suggestions, locked: locked, mealType: mealType)
        guard !dates.isEmpty else {
            notice = "Those nights are all locked. Unlock one to plan it again."
            return
        }
        let lockedTitles = suggestions.filter { locked.contains($0.date) && !dates.contains($0.date) }.map(\.title)
        await draft(dates: dates, avoid: Array(rejected) + lockedTitles, full: true)
    }

    /// Draft (or re-draft) the given nights. `full` drives the whole-screen loading state;
    /// partial re-drafts keep the review up with a per-night spinner.
    ///
    /// Weak local models sometimes echo a dish that's IN the avoid list or skip a night, so
    /// any night without a fresh dish is filled from the library — a swap always moves.
    private func draft(dates: [String], avoid: [String], full: Bool) async {
        guard !dates.isEmpty else { return }
        notice = nil
        if full { phase = .loading } else { redrafting = true; draftingDates = Set(dates) }
        defer { redrafting = false; draftingDates = [] }
        do {
            let result = try await api.planWeek(
                start: start, mealType: mealType, dates: dates,
                cookingFor: cookingFor > 0 ? cookingFor : nil,
                keepInMind: keepInMind, useUp: Array(useUp.prefix(12)), avoidTitles: avoid,
                // Novelty steering applies to the initial plan; swaps/reshuffles steer by avoid.
                wantToTry: full ? Array(wantToTry.prefix(12)) : nil,
                trySomethingNew: full ? trySomethingNew : nil)
            via = result.via
            if let err = result.error, result.suggestions.isEmpty {
                errorMessage = MealPlanText.friendly(err); if full { phase = .failed }
                return
            }

            let prior = suggestions
            let avoidSet = Set(avoid.map(normTitle))
            var byDate: [String: WaffledAPI.PlanCardDTO] = [:]
            for c in result.suggestions where dates.contains(c.date) { byDate[c.date] = c }
            // Off-limits: dishes on nights we're keeping, plus everything avoided.
            var used = Set(suggestions.filter { !dates.contains($0.date) }.map { normTitle($0.title) })
                .union(avoidSet)

            var resolved: [WaffledAPI.PlanCardDTO] = []
            for date in dates.sorted() {
                let m = byDate[date]
                if let m, !used.contains(normTitle(m.title)) {
                    resolved.append(m); used.insert(normTitle(m.title))
                } else if let fb = libraryFallback(date: date, used: used) {
                    resolved.append(fb); used.insert(normTitle(fb.title))
                } else if let m {
                    resolved.append(m); used.insert(normTitle(m.title))   // nothing fresher available
                }
            }

            guard !resolved.isEmpty else { if full { phase = .empty }; return }
            let kept = suggestions.filter { !dates.contains($0.date) }
            suggestions = (kept + resolved).sorted { $0.date < $1.date }
            // A lock belongs to its card; one replaced for another meal starts unlocked.
            if full { locked.subtract(dates) }
            phase = .review

            if !full {
                let changed = resolved.contains { new in
                    prior.first { $0.date == new.date }.map { normTitle($0.title) != normTitle(new.title) } ?? true
                }
                if !changed { notice = "No fresh options left for that night — tap Pick to choose any recipe." }
            }
        } catch {
            errorMessage = "The AI provider didn’t respond. Check your connection and try again."
            if full { phase = .failed }
        }
    }

    /// Normalize a title for de-duping (mirrors the server's matcher).
    private func normTitle(_ s: String) -> String { s.lowercased().filter { $0.isLetter || $0.isNumber } }

    /// A library recipe whose title isn't already used/avoided this week, as a card.
    private func libraryFallback(date: String, used: Set<String>) -> WaffledAPI.PlanCardDTO? {
        guard let r = recipes.recipes.first(where: { !used.contains(normTitle($0.title)) }) else { return nil }
        return WaffledAPI.PlanCardDTO(
            date: date, mealType: mealType, title: r.title, recipeId: r.id, emoji: r.emoji,
            minutes: r.cookTimeMinutes, servings: cookingFor > 0 ? cookingFor : familySize,
            note: "From your library")
    }

    /// Re-roll every unlocked night, steering away from dishes already shown.
    private func reshuffle() async {
        let dates = unlockedDates.sorted()
        for c in suggestions where dates.contains(c.date) { rejected.insert(c.title) }
        let lockedTitles = suggestions.filter { locked.contains($0.date) }.map(\.title)
        await draft(dates: dates, avoid: Array(rejected) + lockedTitles, full: false)
    }

    private func swap(_ card: WaffledAPI.PlanCardDTO) async {
        rejected.insert(card.title)
        let others = suggestions.filter { $0.date != card.date }.map(\.title)
        await draft(dates: [card.date], avoid: Array(rejected) + others, full: false)
    }

    /// A recipe or meal made in the picker a moment ago is not loaded yet: load, then look again.
    private func choose(date: String, _ choice: PlanSlotPick.Choice) async {
        guard let old = suggestions.first(where: { $0.date == date }) else { return }
        var card = MealPlanApply.pickedCard(choice, onto: old, recipes: recipes.recipes, meals: recipes.meals)
        if card == nil {
            await recipes.load()
            card = MealPlanApply.pickedCard(choice, onto: old, recipes: recipes.recipes, meals: recipes.meals)
        }
        guard let card else { return }
        rejected.insert(old.title)
        suggestions = suggestions.map { $0.date == date ? card : $0 }.sorted { $0.date < $1.date }
        notice = nil
    }

    private func toggleLock(_ date: String) {
        if locked.contains(date) { locked.remove(date) } else { locked.insert(date) }
    }

    private func apply() async {
        applying = true
        applyError = nil
        if let onApply {
            // THE HOST OWNS THE WRITE, and the per-slot path below is deliberately NOT also
            // run: those writes are what a host endpoint exists to replace.
            _ = await onApply(suggestions)
            applying = false
            dismiss()
            return
        }
        // Decided and tested in MealPlanApply — including the case that bit us: the planner
        // grid is cut on the DEVICE's first day while groceries are keyed by the HOUSEHOLD's,
        // so a Sun–Sat grid can straddle two household weeks and both must be built.
        let ops = MealPlanApply.week(suggestions: suggestions, firstDay: sync.householdWeekStart)
        let result = await MealPlanApply.run(ops, owed: owedWeeks) { await sync.perform($0) }
        applying = false
        owedWeeks = result.unbuilt
        guard result.unsaved.isEmpty else {
            suggestions.removeAll { result.saved.contains($0.date) }
            applyError = MealPlanApply.unsavedNotice(result.unsaved.count)
            return
        }
        onApplied()
        dismiss()
    }

    // MARK: date helpers

    private var cal: Calendar {
        Cal.gregorian(sync.householdTz)
    }
    private func ymd(_ d: Date) -> String { DateFmt.string(d, "yyyy-MM-dd", sync.householdTz) }
}
