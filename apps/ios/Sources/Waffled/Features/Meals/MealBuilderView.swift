import SwiftUI

/// **Meal Builder** — the meal template editor: one ordered list of slots, each a fixed
/// recipe or a shuffle pool, in a native `List`. The plate is created **lazily**
/// (`MealBuilderModel`): opening this screen posts nothing.
///
/// `onUse` is a RENDER CONTRACT as much as a callback: supplying it (the builder was opened
/// from inside a picker) takes Schedule and Add-to-list off the bar, so the plate cannot be
/// scheduled here and again by the slot.
struct MealBuilderView: View {
    let start: MealBuilderStart
    let recipes: RecipesModel
    let onUse: ((WaffledAPI.MealDTO) -> Void)?
    @Environment(\.dismiss) private var dismiss
    @Environment(SyncManager.self) private var sync
    @Environment(CookSessionStore.self) private var cook
    @Environment(\.horizontalSizeClass) private var sizeClass
    @State private var model: MealBuilderModel
    @State private var adding: PlateRole?
    @State private var scheduling = false
    @State private var seeded = false
    /// A fixed slot whose recipe is being swapped for another.
    @State private var changing: TemplateSlot?
    /// The pool editor: a new shuffle slot of a role, or an existing slot's pool.
    @State private var poolTarget: PoolTarget?
    /// Shuffle → Fixed asks which recipe to keep.
    @State private var fixing: TemplateSlot?
    @State private var fixingPicker: TemplateSlot?
    @State private var opening: WaffledAPI.RecipeSummary?
    @State private var collections: [WaffledAPI.CollectionDTO] = []
    @FocusState private var nameFocused: Bool

    struct PoolTarget: Identifiable {
        let role: SlotRole
        var slot: TemplateSlot? = nil
        var id: String { slot?.id ?? "new:\(role.rawValue)" }
    }

    init(start: MealBuilderStart, recipes: RecipesModel,
         onUse: ((WaffledAPI.MealDTO) -> Void)? = nil) {
        self.start = start
        self.recipes = recipes
        self.onUse = onUse
        _model = State(initialValue: MealBuilderModel(existing: start.existingPlate))
    }

    /// iPad (regular width) puts Suggested + Past instances in a right column; iPhone runs
    /// them under the slots.
    private var wide: Bool { sizeClass == .regular }

    var body: some View {
        HStack(alignment: .top, spacing: 0) {
            slotList
            if wide && hasSidePanels {
                ScrollView {
                    VStack(alignment: .leading, spacing: 16) { sidePanels }
                        .padding(16)
                }
                .frame(width: 340)
                .background(WF.canvas)
            }
        }
        .background(WF.canvas)
        .navigationTitle("Build a meal")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { ToolbarItem(placement: .topBarTrailing) { Button("Done") { dismiss() } } }
        .safeAreaInset(edge: .bottom) { plateBar }
        .overlay(alignment: .top) { toast }
        .task { await seedIfNeeded() }
        .task { collections = (try? await WaffledAPI().collections()) ?? [] }
        .task(id: "\(model.mealId ?? "")|\(model.mainRecipeId ?? "")") { await model.loadExtras() }
        .sheet(item: $adding) { role in
            AddDishSheet(role: role, recipes: recipes, excludeMealId: model.mealId) { picked in
                adding = nil
                Task {
                    switch picked {
                    case .recipe(let r): await model.addRecipe(r.id, role: role)
                    case .meal(let m): await model.addSavedMeal(m.id)
                    }
                }
            }
        }
        .sheet(item: $changing) { slot in
            RecipePickerSheet(model: recipes, onPick: { r in
                Task { await model.changeRecipe(slot, to: r.id) }
            }, title: "Change the \(slot.role.label.lowercased())")
        }
        .sheet(item: $fixingPicker) { slot in
            RecipePickerSheet(model: recipes, onPick: { r in
                Task { await model.toFixed(slot, recipeId: r.id) }
            }, title: "Keep which \(slot.role.label.lowercased())?")
        }
        .sheet(item: $poolTarget) { t in
            PoolEditorSheet(role: t.role, initial: t.slot?.pool, recipes: recipes, collections: collections) { pool in
                Task {
                    if let slot = t.slot { await model.updatePool(slot, PoolSlotPatch(pool: pool)) }
                    else { await model.addPoolSlot(role: t.role, pool: pool) }
                }
            }
        }
        .confirmationDialog("Keep which recipe?",
                            isPresented: Binding(get: { fixing != nil }, set: { if !$0 { fixing = nil } }),
                            titleVisibility: .visible, presenting: fixing) { slot in
            ForEach(slot.poolRecipes.prefix(6), id: \.id) { r in
                Button(r.title ?? "Recipe") { Task { await model.toFixed(slot, recipeId: r.id) } }
            }
            Button("Choose another…") { fixingPicker = slot }
            Button("Cancel", role: .cancel) {}
        } message: { _ in
            Text("This slot will always be the same recipe.")
        }
        .navigationDestination(item: $opening) { r in RecipeDetailView(summary: r, model: recipes) }
        .sheet(isPresented: $scheduling) {
            RecipeScheduleSheet(title: model.displayName, recipeId: model.mealId ?? "",
                                eyebrow: "Schedule this meal",
                                perform: { date, mealType in
                                    guard await model.schedule(date: date, mealType: mealType) else {
                                        throw MealScheduleError.failed
                                    }
                                }) { label in
                model.message = "Scheduled for \(label)."
            }
            .presentationDetents([.medium, .large])
        }
    }

    // MARK: slots

    private var slotList: some View {
        List {
            nameSection
            // ONE ordered run of fixed and shuffle slots — the meal's one order, which a
            // drag rewrites (`MealTemplate.reorder` picks the dishes or the slots endpoint).
            Section {
                let dishes = Dictionary(model.meal?.recipes.map { ($0.recipeId, $0) } ?? [], uniquingKeysWith: { a, _ in a })
                ForEach(model.slots) { slot in
                    slotRow(slot, dish: slot.recipeId.flatMap { dishes[$0] })
                }
                .onMove { from, to in Task { await model.moveSlots(from: from, to: to) } }
                addSlotRow.moveDisabled(true)
            } header: {
                if !model.slots.isEmpty { Text("Slots") }
            }
            if !wide && hasSidePanels {
                Section { sidePanels.listRowBackground(WF.card) }
            }
        }
        .listStyle(.insetGrouped)
        .scrollContentBackground(.hidden)
    }

    private func slotRow(_ slot: TemplateSlot, dish: WaffledAPI.MealDishDTO?) -> some View {
        let collectionName: String? = {
            if case .collection(let id)? = slot.pool { return collections.first { $0.id == id }?.name }
            return nil
        }()
        return TemplateSlotRow(
            slot: slot, dish: dish, members: sync.members, collectionName: collectionName,
            onRole: { role in Task { await model.setRole(slot, role) } },
            onShuffle: { on in
                if on {
                    let tags = recipes.recipes.first { $0.id == slot.recipeId }?.tags ?? []
                    Task { await model.toShuffle(slot, tags: tags) }
                } else if slot.poolRecipes.isEmpty {
                    fixingPicker = slot
                } else {
                    fixing = slot
                }
            },
            onAssignCook: { id in if let rid = slot.recipeId { Task { await model.assignCook(rid, personId: id) } } },
            onOpen: { open(slot) },
            onChange: { changing = slot },
            onRemove: { Task { await model.removeSlot(slot) } },
            onPool: { patch in Task { await model.updatePool(slot, patch) } },
            onEditPool: { poolTarget = PoolTarget(role: slot.role, slot: slot) })
            .listRowBackground(WF.card)
            .swipeActions(edge: .trailing) {
                Button(role: .destructive) { Task { await model.removeSlot(slot) } } label: { Label("Remove", systemImage: "trash") }
            }
    }

    /// Add slot: pick the role, then Fixed (a recipe) or Shuffle (a pool).
    private var addSlotRow: some View {
        Menu {
            ForEach(SlotRole.allCases) { role in
                Menu(role.hint.map { "\(role.label) (\($0))" } ?? role.label) {
                    Button { adding = role.plateRole } label: { Label("Fixed: pick a recipe", systemImage: "fork.knife") }
                    Button { poolTarget = PoolTarget(role: role) } label: { Label("Shuffle: pick a pool", systemImage: "shuffle") }
                }
            }
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "plus.circle.fill").font(.system(size: 17)).foregroundStyle(WF.primary)
                Text("Add slot").font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink2)
                Spacer()
            }
            .contentShape(Rectangle())
        }
        .listRowBackground(WF.card2)
    }

    private var hasSidePanels: Bool { !model.suggestions.isEmpty || !model.instances.isEmpty }

    @ViewBuilder private var sidePanels: some View {
        if !model.suggestions.isEmpty {
            TemplateSuggestionsPanel(
                suggestions: model.suggestions,
                onAddFixed: { s in if case .recipe(let r) = s.kind { Task { await model.addFixed(r.id, role: s.role) } } },
                onAddShuffle: { s in
                    switch s.kind {
                    case .tag(let t): Task { await model.addPoolSlot(role: s.role, pool: .tag(t)) }
                    case .recipe(let r):
                        // A recipe pairing shuffles by its first tag, like Fixed → Shuffle does.
                        Task { await model.addPoolSlot(role: s.role, pool: MealTemplate.defaultPool(recipeId: r.id, tags: r.tags)) }
                    }
                })
        }
        if !model.instances.isEmpty {
            TemplateInstancesPanel(instances: model.instances)
        }
    }

    private func open(_ slot: TemplateSlot) {
        guard let id = slot.recipeId else { return }
        opening = recipes.recipes.first { $0.id == id }
            ?? .placeholder(id: id, title: slot.title ?? "Recipe", emoji: slot.emoji, category: nil, cookTimeMinutes: nil, servings: nil)
    }

    // MARK: name

    private var nameSection: some View {
        Section {
            VStack(alignment: .leading, spacing: 4) {
                TextField(MealBuilderModel.newName, text: $model.name)
                    .font(WF.serif(22, .bold)).foregroundStyle(WF.ink)
                    .focused($nameFocused)
                    .submitLabel(.done)
                    // Committed on submit / focus loss, never per keystroke: a debounce would
                    // race the lazy create.
                    .onSubmit { Task { await model.commitRename() } }
                    .onChange(of: nameFocused) { _, focused in
                        if !focused { Task { await model.commitRename() } }
                    }
                Text("Tap the name to rename this meal.")
                    .font(.system(size: 12)).foregroundStyle(WF.ink3)
                if let meal = model.meal, let line = MealTemplate.inheritsLine(meal, now: Date()) {
                    Text("Inherits from its recipes: \(line)")
                        .font(.system(size: 12.5)).foregroundStyle(WF.ink2).padding(.top, 4)
                }
            }
            .listRowBackground(WF.card)
        }
    }

    // MARK: the pinned plate bar

    /// The stats + actions bar. `WF.ink` is the repo's inverted-fill idiom and flips in both
    /// themes — which is why every label on it is `WF.onInk` and never a literal `.white`.
    private var plateBar: some View {
        VStack(spacing: 12) {
            HStack(spacing: 16) {
                servesStepper
                Spacer(minLength: 0)
                stat("Hands-on", "≈ \(MealBuilderModel.hoursMinutes(model.totalMinutes))")
                stat("Groceries", "\(model.toBuy) to buy")
            }
            HStack(spacing: 10) {
                // Disabled on a blank plate: flipping it there triggers the lazy create and
                // leaves a dishless "New meal" card in the library forever.
                Toggle("", isOn: Binding(get: { model.isSaved },
                                         set: { _ in Task { await model.toggleSaved() } }))
                    .labelsHidden().tint(WF.primary)
                    .disabled(model.isEmpty)
                    .opacity(model.isEmpty ? 0.5 : 1)
                VStack(alignment: .leading, spacing: 1) {
                    Text("Keep in library")
                        .font(.system(size: 13, weight: .bold)).foregroundStyle(WF.onInk)
                    Text(model.isSaved ? "Saved — it’s in your library" : "One-off — not saved")
                        .font(.system(size: 11)).foregroundStyle(WF.onInk.opacity(0.6))
                }
                Spacer(minLength: 0)
            }
            HStack(spacing: 10) {
                if let onUse {
                    barButton("Use this meal", filled: true) {
                        Task {
                            guard await model.saveForUse(), let plate = model.meal else { return }
                            onUse(plate)
                            dismiss()
                        }
                    }
                } else {
                    barButton("Add to list", filled: false) { Task { await model.addToGrocery() } }
                    barButton("Add to plan", filled: false) { scheduling = true }
                    barButton("Start cooking", filled: true) { startCooking() }
                        .disabled(model.meal?.recipes.isEmpty ?? true)
                }
            }
        }
        .padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 10)
        .background(WF.ink)
    }

    /// Cook mode is a cover on the app root, so this cover goes away first.
    private func startCooking() {
        guard let plate = model.meal else { return }
        dismiss()
        Task {
            try? await Task.sleep(for: .milliseconds(450))
            await cook.startPlate(plate)
        }
    }

    private func stat(_ label: String, _ value: String) -> some View {
        VStack(alignment: .trailing, spacing: 1) {
            Text(label.uppercased())
                .font(.system(size: 10, weight: .heavy)).tracking(0.4)
                .foregroundStyle(WF.onInk.opacity(0.55))
            Text(value).font(.system(size: 14, weight: .bold)).foregroundStyle(WF.onInk)
        }
    }

    private var servesStepper: some View {
        VStack(alignment: .leading, spacing: 1) {
            Text("SERVES")
                .font(.system(size: 10, weight: .heavy)).tracking(0.4)
                .foregroundStyle(WF.onInk.opacity(0.55))
            HStack(spacing: 10) {
                stepButton("minus") { Task { await model.changeServings(model.servings - 1) } }
                Text("\(model.servings)")
                    .font(.system(size: 16, weight: .bold)).foregroundStyle(WF.onInk)
                    .frame(minWidth: 20)
                stepButton("plus") { Task { await model.changeServings(model.servings + 1) } }
            }
        }
    }

    private func stepButton(_ icon: String, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 12, weight: .bold))
                .foregroundStyle(WF.onInk)
                .frame(width: 26, height: 26)
                .background(WF.onInk.opacity(0.14)).clipShape(Circle())
        }
        .buttonStyle(.plain)
    }

    private func barButton(_ label: String, filled: Bool, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(label).font(.system(size: 15, weight: .bold))
                .foregroundStyle(filled ? .white : WF.onInk)
                .frame(maxWidth: .infinity).padding(.vertical, 12)
                .background(filled ? WF.primary : WF.onInk.opacity(0.14))
                .clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
        }
        .buttonStyle(.plain)
        .disabled(model.isEmpty || model.busy)
        .opacity(model.isEmpty ? 0.5 : 1)
    }

    @ViewBuilder private var toast: some View {
        if let text = model.message {
            Text(text)
                .font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.onInk)
                .padding(.horizontal, 14).padding(.vertical, 10)
                .background(WF.ink).clipShape(Capsule())
                .padding(.top, 8)
                .transition(.move(edge: .top).combined(with: .opacity))
                .task(id: text) {
                    try? await Task.sleep(for: .seconds(4))
                    withAnimation { model.message = nil }
                }
        }
    }

    // MARK: seeding

    private func seedIfNeeded() async {
        guard !seeded else { return }
        seeded = true
        switch start {
        case .fresh, .editing: break
        case .around(let recipe): await model.addRecipe(recipe.id, role: PlateRoles.forCourse(recipe.course))
        }
        if start.existingPlate == nil { nameFocused = true }
    }
}

enum MealScheduleError: Error { case failed }

enum MealBuilderStart: Hashable, Identifiable {
    case fresh
    case around(WaffledAPI.RecipeSummary)
    case editing(WaffledAPI.MealDTO)

    var id: String {
        switch self {
        case .fresh: return "fresh"
        case .around(let r): return "around:\(r.id)"
        case .editing(let m): return "editing:\(m.id)"
        }
    }

    var existingPlate: WaffledAPI.MealDTO? {
        if case .editing(let m) = self { return m }
        return nil
    }
}

// MARK: - one dish on the plate

struct PlateDishRow: View {
    let dish: WaffledAPI.MealDishDTO
    let members: [SyncedMember]
    var onAssignCook: ((String?) -> Void)? = nil
    var onMove: ((PlateRole) -> Void)? = nil
    var onCook: (() -> Void)? = nil

    var body: some View {
        HStack(spacing: 11) {
            // CachedImage, never AsyncImage: these rows are recycled on every scroll.
            CachedImage(dish.imageUrl, contentMode: .fill) {
                RecipeGradient.forCategory(dish.category)
                    .overlay(Text(dish.emoji ?? RecipeGradient.emoji(dish.category)).font(.system(size: 20)))
            }
            .frame(width: 46, height: 46).clipped()
            .clipShape(RoundedRectangle(cornerRadius: 11, style: .continuous))

            VStack(alignment: .leading, spacing: 3) {
                Text(dish.displayTitle)
                    .font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink).lineLimit(2)
                HStack(spacing: 8) {
                    if let t = dish.totalMinutes, t > 0 { PlanTag(text: "🕐 \(t)m") }
                    onHandTag
                }
                cookControl
            }
            Spacer(minLength: 0)
            if let onCook {
                Button(action: onCook) {
                    HStack(spacing: 4) {
                        Image(systemName: "flame.fill").font(.system(size: 11, weight: .bold))
                        Text("Cook").font(.system(size: 12, weight: .bold))
                    }
                    .foregroundStyle(.white)
                    .padding(.horizontal, 11).padding(.vertical, 7)
                    .background(WF.primary).clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
            if let onMove {
                Menu {
                    ForEach(PlateRoles.ordered) { role in
                        Button { onMove(role) } label: { Label("Move to \(role.label)", systemImage: "arrow.right") }
                    }
                } label: {
                    Image(systemName: "ellipsis.circle").font(.system(size: 16)).foregroundStyle(WF.ink3)
                }
            }
        }
        .padding(.vertical, 2)
    }

    /// `onHand == nil` means the pantry module is off — "we can't say". Render nothing
    /// at all rather than a "0 of N" badge, which claims something untrue.
    @ViewBuilder private var onHandTag: some View {
        switch OnHandClaim.of(onHand: dish.onHand, toBuy: dish.toBuy) {
        case .nothingToSay: EmptyView()
        case .allOnHand:
            Text("✓ all on hand")
                .font(.system(size: 11, weight: .bold)).foregroundStyle(WF.success)
        case .toBuy(let n):
            Text("\(n) to buy")
                .font(.system(size: 11, weight: .bold)).foregroundStyle(WF.ink2)
                .padding(.horizontal, 7).padding(.vertical, 2)
                .background(WF.panel).clipShape(Capsule())
        }
    }

    @ViewBuilder private var cookControl: some View {
        if let onAssignCook {
            Menu {
                ForEach(members) { m in
                    Button { onAssignCook(m.id) } label: { Text("\(m.emoji ?? "🙂")  \(m.name)") }
                }
                // "Nobody" must CLEAR the cook — the server tells an absent
                // cookPersonId (leave it alone) apart from an explicit null.
                Button(role: .destructive) { onAssignCook(nil) } label: { Text("Nobody") }
            } label: {
                cookChip
            }
        } else if dish.cook?.name != nil {
            cookChip
        }
    }

    private var cookChip: some View {
        HStack(spacing: 5) {
            if let cook = dish.cook, let name = cook.name {
                Avatar(colorHex: cook.colorHex, emoji: cook.avatarEmoji ?? "🙂", size: 18)
                Text(name).font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ink2)
            } else {
                Image(systemName: "person.badge.plus").font(.system(size: 11, weight: .bold))
                    .foregroundStyle(WF.ink3)
                Text("Add cook").font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ink3)
            }
        }
        .padding(.horizontal, 8).padding(.vertical, 4)
        .background(WF.panel).clipShape(Capsule())
    }
}

// MARK: - the add-a-dish picker

enum PickedDish {
    case recipe(WaffledAPI.RecipeSummary)
    case meal(WaffledAPI.MealDTO)
}

struct AddDishSheet: View {
    let role: PlateRole
    let recipes: RecipesModel
    var excludeMealId: String?
    let onPick: (PickedDish) -> Void

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            RecipesLibraryView(model: recipes,
                               onPick: { onPick(.recipe($0)); dismiss() },
                               onPickMeal: { onPick(.meal($0)); dismiss() },
                               excludeMealId: excludeMealId)
                .navigationTitle(role.addLabel)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }
}
