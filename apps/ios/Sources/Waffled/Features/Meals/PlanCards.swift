import SwiftUI

// The Plan week / month cards (handoff mocks ipad-plan-week, iphone-plan-week,
// ipad-plan-month). Stateless: the planner owns the entries and passes callbacks.
// Every saved card is a white photo card; violet stays on the AI review sheets.

/// What a night card can ask its planner to do.
struct PlanNightActions {
    var open: () -> Void
    var start: () -> Void
    var markCooked: () -> Void
    var reroll: (PlanPick) -> Void
    var toggleLock: (PlanPick) -> Void
    var change: () -> Void
    var remove: () -> Void
    /// "Swap once": another recipe in this pick, for this night only.
    var swap: ((PlanPick) -> Void)? = nil
}

/// The pick a "Swap once" picker is open for.
struct PlanPickSwap: Identifiable {
    let entry: WaffledAPI.WeekEntryDTO
    let pick: PlanPick
    var id: String { entry.id + "|" + pick.id }
}

/// The shuffled-slot box: "This week's side", the pick, then reroll + lock (or Locked).
struct PlanPickBox: View {
    let pick: PlanPick
    /// Buttons under the name (a narrow iPad column) rather than beside it.
    var stacked: Bool = false
    var busy: Bool = false
    /// False on a past or cooked night: the pick shows without reroll / lock.
    var editable: Bool = true
    let onReroll: () -> Void
    let onToggleLock: () -> Void
    var onSwap: (() -> Void)? = nil

    var body: some View {
        Group {
            if stacked {
                VStack(alignment: .leading, spacing: 6) { label; controls; stackedSwap }
            } else {
                HStack(spacing: 8) { label; Spacer(minLength: 4); controls }
            }
        }
        .padding(.horizontal, 12).padding(.vertical, stacked ? 10 : 6)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(WF.panel)
        .clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
        .overlay { if busy { ProgressView().controlSize(.small).tint(WF.ink3) } }
        .disabled(busy)
    }

    private var label: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(pick.eyebrow.uppercased()).font(.system(size: 11, weight: .heavy)).tracking(0.5).foregroundStyle(WF.ink3)
                .lineLimit(1).minimumScaleFactor(0.8)
            Text(pick.title).font(.system(size: 14.5, weight: .semibold)).foregroundStyle(WF.ink)
                .lineLimit(2).fixedSize(horizontal: false, vertical: true)
        }
        .opacity(busy ? 0.4 : 1)
    }

    @ViewBuilder private var controls: some View {
        if !editable {
            EmptyView()
        } else if pick.locked {
            Button(action: onToggleLock) {
                HStack(spacing: 5) {
                    Image(systemName: "lock.fill").font(.system(size: 12, weight: .bold))
                    Text("Locked").font(.system(size: 13.5, weight: .semibold))
                }
                .foregroundStyle(WF.ink2).frame(minHeight: 44).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Unlock \(pick.title)")
        } else {
            HStack(spacing: 0) {
                WaffledIconButton(systemImage: "arrow.triangle.2.circlepath", label: "Reroll \(pick.title)",
                                  size: stacked ? 32 : 36, action: onReroll)
                WaffledIconButton(systemImage: "lock", label: "Lock \(pick.title)",
                                  size: stacked ? 32 : 36, action: onToggleLock)
                if !stacked, let onSwap {
                    WaffledIconButton(systemImage: "arrow.left.arrow.right", label: "Swap \(pick.title) for this night",
                                      action: onSwap)
                }
            }
            .padding(.leading, stacked ? -6 : 0)
        }
    }

    /// A narrow iPad grid column has no room for a third round button, so Swap once is a
    /// text link under the box's controls there.
    @ViewBuilder private var stackedSwap: some View {
        if editable, let onSwap {
            Button(action: onSwap) {
                Text("Swap once").font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink2)
                    .frame(minHeight: 32).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Swap \(pick.title) for this night")
        }
    }
}

/// Start cooking (today), Mark cooked (a past night not logged) or the Cooked state.
struct PlanNightFooter: View {
    let night: PlanNight
    var compact: Bool = false
    let actions: PlanNightActions

    var body: some View {
        if night.canStartCooking {
            WaffledActionPill(label: "Start cooking", systemImage: compact ? nil : "play.fill",
                              prominent: true, fullWidth: true, compact: compact, action: actions.start)
        } else if night.canMarkCooked {
            WaffledActionPill(label: "Mark cooked", systemImage: "checkmark", fullWidth: true,
                              compact: compact, action: actions.markCooked)
        } else if night.showsCooked {
            PlanCookedLabel()
        }
    }
}

struct PlanCookedLabel: View {
    var body: some View {
        Label("Cooked", systemImage: "checkmark").font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink2)
    }
}

/// A night's picture: the collage when it has more than one dish, else the one tile.
struct PlanThumb: View {
    let night: PlanNight
    var emojiSize: CGFloat = 28

    var body: some View {
        if night.kind.cooks {
            if night.tiles.count > 1 {
                MealCollage(tiles: night.tiles, spacing: 2, mainEmojiSize: emojiSize)
            } else {
                FoodTile(tile: night.tiles.first ?? CollageTile(emoji: "🍽️", course: "main"), emojiSize: emojiSize)
            }
        } else {
            WF.panel.overlay(Text(night.kind.emoji).font(.system(size: emojiSize * 0.9)))
        }
    }
}

/// The small × on a grid card.
struct PlanRemoveButton: View {
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(WF.ink2)
                .frame(width: 22, height: 22).background(WF.card).clipShape(Circle())
                .overlay(Circle().strokeBorder(WF.hair, lineWidth: 1))
                .frame(width: 34, height: 34).contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel("Remove")
    }
}

/// The floating chip shown while a meal is dragged.
struct PlanDragPreview: View {
    let night: PlanNight

    var body: some View {
        HStack(spacing: 5) {
            Text(night.tiles.first?.emoji ?? night.kind.emoji).font(.system(size: 14))
            Text(night.title).font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ink).lineLimit(1)
        }
        .padding(.horizontal, 10).padding(.vertical, 6)
        .background(WF.card).clipShape(Capsule()).overlay(Capsule().strokeBorder(WF.hair, lineWidth: 1))
    }
}

// MARK: - iPad week grid

/// A dinner on the iPad grid: collage, title, fixed dishes, the shuffled picks, and the
/// night's action. Today's is outlined in coral.
struct PlanGridNightCard: View {
    let night: PlanNight
    var busyPick: String?
    let actions: PlanNightActions

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            PlanThumb(night: night, emojiSize: 34).frame(height: 88).frame(maxWidth: .infinity).clipped()
            VStack(alignment: .leading, spacing: 8) {
                Text(night.title).font(WF.serif(16)).foregroundStyle(WF.ink)
                    .lineLimit(3).fixedSize(horizontal: false, vertical: true)
                if let line = night.fixedLine, !line.isEmpty {
                    Text(line).font(.system(size: 12.5)).foregroundStyle(WF.ink2).lineLimit(3)
                        .fixedSize(horizontal: false, vertical: true)
                }
                ForEach(night.picks) { pick in
                    PlanPickBox(pick: pick, stacked: true, busy: busyPick == pick.id, editable: night.picksEditable,
                                onReroll: { actions.reroll(pick) }, onToggleLock: { actions.toggleLock(pick) },
                                onSwap: actions.swap.map { s in { s(pick) } })
                }
                Spacer(minLength: 0)
                PlanNightFooter(night: night, compact: true, actions: actions)
            }
            .padding(10)
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .top)
        .background(WF.card)
        .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous)
            .strokeBorder(night.state == .today ? WF.primary : WF.hair, lineWidth: night.state == .today ? 2 : 1))
        .wfShadow1()
        .overlay(alignment: .topTrailing) { PlanRemoveButton(action: actions.remove) }
    }
}

/// Breakfast / lunch / snack on the iPad grid: a small tile and the name.
struct PlanGridCompactCard: View {
    let night: PlanNight
    let actions: PlanNightActions

    var body: some View {
        HStack(alignment: .top, spacing: 8) {
            PlanThumb(night: night, emojiSize: 18).frame(width: 34, height: 34)
                .clipShape(RoundedRectangle(cornerRadius: 9, style: .continuous))
            VStack(alignment: .leading, spacing: 2) {
                Text(night.title).font(.system(size: 13.5, weight: .semibold)).foregroundStyle(WF.ink).lineLimit(2)
                Text(night.showsCooked ? "Cooked" : night.kind.label).font(.system(size: 12)).foregroundStyle(WF.ink3)
            }
            Spacer(minLength: 0)
        }
        .padding(9).padding(.trailing, 12)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(WF.card)
        .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous).strokeBorder(WF.hair, lineWidth: 1))
        .wfShadow1()
        .overlay(alignment: .topTrailing) { PlanRemoveButton(action: actions.remove).padding(-4) }
    }
}

/// Leftovers, eating out, a note: a plain `panel` cell so cooking nights stand out.
struct PlanGridPlainCell: View {
    let night: PlanNight
    let actions: PlanNightActions

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(night.kind.emoji).font(.system(size: 22))
            Text(night.title).font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink).lineLimit(2)
            if let line = night.fixedLine, !line.isEmpty {
                Text(line).font(.system(size: 12.5)).foregroundStyle(WF.ink2).lineLimit(3)
            }
        }
        .padding(10).padding(.trailing, 10)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        .background(WF.panel)
        .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
        .overlay(alignment: .topTrailing) { PlanRemoveButton(action: actions.remove).padding(-4) }
    }
}

// MARK: - iPhone day card rows

/// One planned slot inside an iPhone day card (and the iPhone month's chosen day).
/// Dinner is `large`: a bigger picture, the picks and the night's action.
struct PlanPhoneNightRow: View {
    let night: PlanNight
    var large: Bool = true
    var busyPick: String?
    /// The slot's drag payload; nil where the row isn't a drag source.
    var drag: MealSlotDrag?
    let actions: PlanNightActions

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 12) {
                header
                menu
            }
            if large {
                ForEach(night.picks) { pick in
                    PlanPickBox(pick: pick, busy: busyPick == pick.id, editable: night.picksEditable,
                                onReroll: { actions.reroll(pick) }, onToggleLock: { actions.toggleLock(pick) },
                                onSwap: actions.swap.map { s in { s(pick) } })
                }
                PlanNightFooter(night: night, actions: actions)
            } else if night.showsCooked {
                PlanCookedLabel()
            }
        }
    }

    @ViewBuilder private var header: some View {
        let side: CGFloat = large ? 64 : 44
        let row = HStack(spacing: 12) {
            PlanThumb(night: night, emojiSize: large ? 26 : 20).frame(width: side, height: side)
                .clipShape(RoundedRectangle(cornerRadius: large ? 12 : 10, style: .continuous))
            VStack(alignment: .leading, spacing: 3) {
                Text(night.title).font(WF.serif(large ? 18 : 15.5)).foregroundStyle(WF.ink)
                    .lineLimit(2).fixedSize(horizontal: false, vertical: true)
                if let line = night.fixedLine, !line.isEmpty {
                    Text(line).font(.system(size: 13)).foregroundStyle(WF.ink2).lineLimit(2)
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
        .onTapGesture { actions.open() }
        if let drag {
            // Plain (not a Button) so .draggable can claim the long-press; tap still opens.
            row.draggable(drag) { PlanDragPreview(night: night) }
        } else {
            row
        }
    }

    private var menu: some View {
        Menu {
            if night.entry.isOpenable {
                Button { actions.open() } label: { Label("Open", systemImage: "arrow.up.right") }
            }
            Button { actions.change() } label: { Label("Change", systemImage: "arrow.triangle.2.circlepath") }
            Button(role: .destructive) { actions.remove() } label: { Label("Remove", systemImage: "trash") }
        } label: {
            Image(systemName: "ellipsis").font(.system(size: 16, weight: .semibold)).foregroundStyle(WF.ink3)
                .frame(width: 44, height: 44).contentShape(Rectangle())
        }
        .accessibilityLabel("More for \(night.title)")
    }
}

// MARK: - commands shared by the week and month

@MainActor
enum PlanCommands {
    /// The same three-way start as the Cookbook hero: the night's own plate (fixed dishes
    /// + its picks), the meal by id on an older server, or a single recipe.
    static func startCooking(_ e: WaffledAPI.WeekEntryDTO, cook: CookSessionStore,
                             recipes: RecipesModel, path: Binding<[MealsRoute]>) {
        // The entry id goes along so Mark cooked logs the night, not its recipes.
        switch CookbookHeroContent.cookTarget(e) {
        case .plate(let plate)?: Task { await cook.startPlate(plate, entryId: e.id) }
        case .meal(let id)?: Task { await cook.startPlate(mealId: id, entryId: e.id) }
        case .recipe(let id)?: path.wrappedValue.append(.recipeCook(e.recipeSeed(id, in: recipes), entryId: e.id))
        case nil: break
        }
    }

    /// Open what the night holds: the meal, the recipe, or nothing for a free-text night.
    static func open(_ e: WaffledAPI.WeekEntryDTO, recipes: RecipesModel, path: Binding<[MealsRoute]>) {
        if let plate = e.platePlaceholder {
            path.wrappedValue.append(.meal(plate))
        } else if let rid = e.recipeId {
            path.wrappedValue.append(.recipe(e.recipeSeed(rid, in: recipes)))
        }
    }

    static func reroll(_ e: WaffledAPI.WeekEntryDTO, _ pick: PlanPick) async -> WaffledAPI.WeekEntryDTO? {
        try? await WaffledAPI().rerollNight(entryId: e.id, slotId: pick.slotId, index: pick.index)
    }

    static func toggleLock(_ e: WaffledAPI.WeekEntryDTO, _ pick: PlanPick) async -> WaffledAPI.WeekEntryDTO? {
        try? await WaffledAPI().lockPick(entryId: e.id, slotId: pick.slotId, index: pick.index, locked: !pick.locked)
    }

    static func swap(_ e: WaffledAPI.WeekEntryDTO, _ pick: PlanPick, recipeId: String) async -> WaffledAPI.WeekEntryDTO? {
        try? await WaffledAPI().swapPick(entryId: e.id, slotId: pick.slotId, index: pick.index, recipeId: recipeId)
    }

    static func markCooked(_ e: WaffledAPI.WeekEntryDTO, body: [String: JSONValue]) async -> WaffledAPI.WeekEntryDTO? {
        try? await WaffledAPI().markNightCooked(entryId: e.id, body: body)
    }
}

/// Mark cooked on a past night: PR C's rate-and-note sheet, dated the night itself in the
/// household's calendar.
struct PlanMarkCookedSheet: View {
    let entry: WaffledAPI.WeekEntryDTO
    let tz: TimeZone
    let onSaved: (WaffledAPI.WeekEntryDTO) -> Void

    var body: some View {
        let cal = Cal.gregorian(tz)
        RateAndNoteSheet(recipeTitle: entry.displayTitle, mode: .log,
                         draft: CookDraft(date: CookDraft.date(entry.date, calendar: cal) ?? Date())) { draft in
            guard let fresh = await PlanCommands.markCooked(entry, body: draft.createBody(today: Date(), calendar: cal))
            else { return false }
            onSaved(fresh)
            return true
        }
    }
}

extension WaffledAPI.WeekEntryDTO {
    /// The library's row for a recipe on this night, else a placeholder from the entry.
    @MainActor
    func recipeSeed(_ id: String, in recipes: RecipesModel) -> WaffledAPI.RecipeSummary {
        recipes.recipes.first { $0.id == id }
            ?? .placeholder(id: id, title: recipe?.title ?? displayTitle, emoji: recipe?.emoji,
                            category: recipe?.category, cookTimeMinutes: recipe?.cookTimeMinutes,
                            servings: recipe?.servings)
    }
}

// MARK: header pieces shared by the week and the month

/// The week or month title. On the current one it is plain text; off it, the title is a
/// button back, marked with a small return arrow.
struct PlanRangeTitle: View {
    let title: String
    let subtitle: String
    let offNow: Bool
    /// "this week" / "this month".
    let now: String
    var size: CGFloat = 30
    var alignment: HorizontalAlignment = .leading
    let back: () -> Void

    var body: some View {
        VStack(alignment: alignment, spacing: 2) {
            if offNow {
                Button { withAnimation { back() } } label: {
                    HStack(spacing: 6) {
                        titleText
                        Image(systemName: "arrow.uturn.backward.circle.fill")
                            .font(.system(size: size * 0.6)).foregroundStyle(WF.primary)
                    }
                }
                .buttonStyle(.plain)
                .accessibilityLabel("\(title) · Back to \(now)")
            } else {
                titleText.accessibilityAddTraits(.isHeader)
            }
            Text(subtitle).font(.system(size: size > 24 ? 14 : 13, weight: .medium)).foregroundStyle(WF.ink2).lineLimit(1)
        }
        .multilineTextAlignment(alignment == .center ? .center : .leading)
    }

    private var titleText: some View {
        Text(title).font(WF.serif(size)).foregroundStyle(WF.ink).lineLimit(1).minimumScaleFactor(0.8)
    }
}

/// Week / Month as one small menu beside the date.
struct PlanViewMenu: View {
    @Binding var planMode: MealsView.PlanMode

    var body: some View {
        Menu {
            Picker("View", selection: $planMode.animation()) {
                Text("Week").tag(MealsView.PlanMode.week)
                Text("Month").tag(MealsView.PlanMode.month)
            }
        } label: {
            WaffledFilterPill(text: planMode == .week ? "Week" : "Month")
        }
        .buttonStyle(.plain)
        .accessibilityLabel("View: \(planMode == .week ? "Week" : "Month")")
    }
}

/// Plan my week (AI, violet) with its menu fused on: the button runs the planner, the
/// chevron holds Reroll unlocked picks, off with the reason when nothing can change.
/// Reroll works a week at a time, so the month passes no `onReroll` and gets no chevron.
struct PlanAIButton: View {
    let label: String
    var fullWidth = false
    var rerolling = false
    var blocker: String? = nil
    var onReroll: (() -> Void)? = nil
    let onPlan: () -> Void

    var body: some View {
        HStack(spacing: 0) {
            Button(action: onPlan) {
                HStack(spacing: 6) {
                    Text("✨").font(.system(size: 14))
                    Text(label).font(.system(size: 15, weight: .bold)).foregroundStyle(.white).lineLimit(1)
                }
                .padding(.leading, 16).padding(.trailing, onReroll == nil ? 16 : 12)
                .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: 44)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            if let onReroll {
                Rectangle().fill(.white.opacity(0.35)).frame(width: 1, height: 24)
                Menu {
                    Button(action: onReroll) {
                        Label(rerolling ? "Rerolling…" : "Reroll unlocked picks", systemImage: "arrow.triangle.2.circlepath")
                        if let blocker { Text(blocker) }
                    }
                    .disabled(rerolling || blocker != nil)
                } label: {
                    Image(systemName: "chevron.down").font(.system(size: 13, weight: .bold)).foregroundStyle(.white)
                        .frame(width: 44, height: 44).contentShape(Rectangle())
                }
                .accessibilityLabel("More planning options")
            }
        }
        .background(WF.ai).clipShape(Capsule())
        .fixedSize(horizontal: !fullWidth, vertical: false)
    }
}

/// A day header's +: the breakfast, lunch or snack that day doesn't have yet. Those rows
/// only show once the week uses them, so this is how the first one gets added.
struct PlanDayAddMenu: View {
    let slots: [String]
    let dayLabel: String
    let add: (String) -> Void

    var body: some View {
        if !slots.isEmpty {
            Menu {
                ForEach(slots, id: \.self) { slot in
                    Button("Add \(slot)") { add(slot) }
                }
            } label: {
                Image(systemName: "plus").font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink3)
                    .frame(width: 36, height: 36).contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Add a meal on \(dayLabel)")
        }
    }
}
