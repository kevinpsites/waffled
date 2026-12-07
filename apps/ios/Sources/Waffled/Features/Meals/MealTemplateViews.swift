import SwiftUI

// The meal template editor's pieces, drawn inside `MealBuilderView`. Rules live in
// `MealTemplate` (MealTemplate.swift); these views only lay them out.

/// One slot: its role eyebrow (a menu), the Fixed / Shuffle switch, then either the
/// recipe or the pool's controls.
struct TemplateSlotRow: View {
    let slot: TemplateSlot
    /// The fixed slot's dish, for the shared `PlateDishRow`.
    let dish: WaffledAPI.MealDishDTO?
    let members: [SyncedMember]
    let collectionName: String?
    let onRole: (SlotRole) -> Void
    let onShuffle: (Bool) -> Void
    let onAssignCook: (String?) -> Void
    let onOpen: () -> Void
    let onChange: () -> Void
    let onRemove: () -> Void
    let onPool: (PoolSlotPatch) -> Void
    let onEditPool: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack(spacing: 8) {
                Menu {
                    ForEach(SlotRole.allCases) { role in
                        Button { onRole(role) } label: {
                            if role == slot.role { Label(role.label, systemImage: "checkmark") } else { Text(role.label) }
                        }
                    }
                } label: {
                    HStack(spacing: 4) {
                        SectionLabel(text: slot.role.label)
                        Image(systemName: "chevron.down").font(.system(size: 9, weight: .bold)).foregroundStyle(WF.ink3)
                    }
                    .frame(minHeight: 32).contentShape(Rectangle())
                }
                .accessibilityLabel("Role: \(slot.role.label)")
                Spacer(minLength: 4)
                WaffledPillSwitch(options: [(false, "Fixed"), (true, "Shuffle")],
                                  selection: Binding(get: { slot.isPool }, set: { if $0 != slot.isPool { onShuffle($0) } }))
                    .fixedSize()
                Menu {
                    if !slot.isPool {
                        Button(action: onOpen) { Label("Open recipe", systemImage: "book") }
                        Button(action: onChange) { Label("Change recipe", systemImage: "arrow.left.arrow.right") }
                    } else {
                        Button(action: onEditPool) { Label("Edit pool", systemImage: "slider.horizontal.3") }
                    }
                    Button(role: .destructive, action: onRemove) { Label("Remove slot", systemImage: "trash") }
                } label: {
                    Image(systemName: "ellipsis.circle").font(.system(size: 18)).foregroundStyle(WF.ink3)
                        .frame(width: 36, height: 36).contentShape(Rectangle())
                }
                .accessibilityLabel("More for this slot")
            }
            if slot.isPool { poolBody } else { fixedBody }
        }
        .padding(.vertical, 4)
    }

    @ViewBuilder private var fixedBody: some View {
        if let dish {
            Button(action: onOpen) {
                PlateDishRow(dish: dish, members: members, onAssignCook: onAssignCook)
            }
            .buttonStyle(.plain)
        } else {
            Text(slot.title ?? "Recipe").font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink)
        }
    }

    private var poolBody: some View {
        VStack(alignment: .leading, spacing: 10) {
            Button(action: onEditPool) {
                VStack(alignment: .leading, spacing: 3) {
                    Text(MealTemplate.poolSummary(slot, collectionName: collectionName))
                        .font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink)
                    Text(MealTemplate.poolPreview(slot))
                        .font(.system(size: 13)).foregroundStyle(WF.ink2).lineLimit(2)
                        .multilineTextAlignment(.leading)
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            ServingsStepper(label: "Pick", value: slot.pickCount, range: 1...10) {
                onPool(PoolSlotPatch(pickCount: MealTemplate.clampPickCount($0)))
            }
            Toggle(isOn: Binding(get: { slot.avoidLastPick }, set: { onPool(PoolSlotPatch(avoidLastPick: $0)) })) {
                VStack(alignment: .leading, spacing: 1) {
                    Text("Avoid last pick").font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
                    Text("Don't draw what this slot drew last time.").font(.system(size: 12)).foregroundStyle(WF.ink3)
                }
            }
            .tint(WF.primary)
        }
    }
}

/// Where a pool draws from: a tag, a collection, or recipes picked by hand (added one at a
/// time with the shared `RecipePickerSheet`). Tags and collections are long lists, so both
/// are searchable (`SearchPick`).
struct PoolEditorSheet: View {
    enum Source: Hashable { case tag, collection, recipes }

    let role: SlotRole
    let recipes: RecipesModel
    let collections: [WaffledAPI.CollectionDTO]
    let onSave: (MealPool) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var source: Source
    @State private var tag: String?
    @State private var collectionId: String?
    @State private var picked: [String]
    @State private var pickingRecipe = false
    @State private var query = ""
    /// nil while the server's tags load.
    @State private var allTags: [String]?
    /// What the pool drew from when the sheet opened, listed first. Pinned to the opening
    /// value so tapping another row doesn't jump it to the top under your finger.
    private let pinned: MealPool?
    private var pinnedTag: String? { if case .tag(let t)? = pinned { t.lowercased() } else { nil } }
    private var pinnedCollection: String? { if case .collection(let id)? = pinned { id } else { nil } }

    init(role: SlotRole, initial: MealPool?, recipes: RecipesModel,
         collections: [WaffledAPI.CollectionDTO], onSave: @escaping (MealPool) -> Void) {
        self.role = role
        self.recipes = recipes
        self.collections = collections
        self.onSave = onSave
        pinned = initial
        switch initial {
        case .tag(let t)?: _source = State(initialValue: .tag); _tag = State(initialValue: t); _collectionId = State(initialValue: nil); _picked = State(initialValue: [])
        case .collection(let id)?: _source = State(initialValue: .collection); _tag = State(initialValue: nil); _collectionId = State(initialValue: id); _picked = State(initialValue: [])
        case .recipes(let ids)?: _source = State(initialValue: .recipes); _tag = State(initialValue: nil); _collectionId = State(initialValue: nil); _picked = State(initialValue: ids)
        case nil: _source = State(initialValue: .tag); _tag = State(initialValue: nil); _collectionId = State(initialValue: nil); _picked = State(initialValue: [])
        }
    }

    /// The household's whole-library tags (this device may not have every recipe loaded),
    /// plus the pool's own tag so it stays offered after the last recipe with it loses it.
    static func tagChoices(_ options: WaffledAPI.CookbookFilterOptions?, current: String?) -> [String] {
        let all = (options?.tags ?? []) + [current].compactMap { $0 }
        return CookbookFacets(WaffledAPI.CookbookFilterOptions(courses: [], cuisines: [], tags: all)).tags
    }

    private func loadTags() async {
        let server = try? await WaffledAPI().cookbookBrowse(set: .recipes, query: "", sort: nil, filters: CookbookFilters())
        // Offline or an older server: the tags of the recipes this device has, rather than none.
        let options = server?.filterOptions ?? WaffledAPI.CookbookFilterOptions(
            courses: [], cuisines: [], tags: recipes.recipes.flatMap { $0.tags ?? [] })
        allTags = Self.tagChoices(options, current: tag)
    }

    private var pool: MealPool? {
        switch source {
        case .tag: return tag.map(MealPool.tag)
        case .collection: return collectionId.map(MealPool.collection)
        case .recipes: return picked.isEmpty ? nil : .recipes(picked)
        }
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    WaffledPillSwitch(options: [(Source.tag, "Tag"), (.collection, "Collection"), (.recipes, "Hand-picked")],
                                      selection: $source)
                        .frame(maxWidth: .infinity)
                        .listRowBackground(Color.clear)
                }
                switch source {
                case .tag: tagSection
                case .collection: collectionSection
                case .recipes: recipesSection
                }
            }
            .listStyle(.insetGrouped)
            .searchable($query, enabled: source != .recipes,
                        prompt: source == .collection ? "Search collections" : "Search tags")
            .scrollContentBackground(.hidden)
            .background(WF.canvas)
            .navigationTitle("Shuffle a \(role.label.lowercased())")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { if let pool { onSave(pool); dismiss() } }.disabled(pool == nil)
                }
            }
            .sheet(isPresented: $pickingRecipe) {
                RecipePickerSheet(model: recipes, onPick: { r in
                    if !picked.contains(r.id) { picked.append(r.id) }
                }, title: "Add to the pool")
            }
        }
        .onChange(of: source) { _, _ in query = "" }
        .task { await loadTags() }
    }

    @ViewBuilder private var tagSection: some View {
        Section {
            if let allTags {
                let shown = SearchPick.ordered(allTags, query: query, label: { $0 },
                                               isChosen: { $0.lowercased() == pinnedTag })
                if allTags.isEmpty {
                    Text("No recipes have tags yet.").foregroundStyle(WF.ink3)
                } else if shown.isEmpty {
                    Text(SearchPick.emptyText(noun: "tags", query: query)).foregroundStyle(WF.ink3)
                }
                ForEach(shown, id: \.self) { t in
                    SearchPickRow(label: t, chosen: tag?.lowercased() == t.lowercased()) { tag = t }
                }
            } else {
                ProgressView().frame(maxWidth: .infinity)
            }
        } header: {
            if let tag { Text("Tag · \(tag)") }
        } footer: {
            Text("Each night draws from every recipe with this tag, including ones you add later.")
        }
    }

    @ViewBuilder private var collectionSection: some View {
        Section {
            let shown = SearchPick.ordered(collections, query: query, label: \.name, isChosen: { $0.id == pinnedCollection })
            if collections.isEmpty {
                Text("No collections yet. Make one from the Cookbook.").foregroundStyle(WF.ink3)
            } else if shown.isEmpty {
                Text(SearchPick.emptyText(noun: "collections", query: query)).foregroundStyle(WF.ink3)
            }
            ForEach(shown) { c in
                SearchPickRow(label: "\(c.emoji ?? "📁")  \(c.name)", chosen: collectionId == c.id) { collectionId = c.id }
            }
        } header: {
            if let name = collections.first(where: { $0.id == collectionId })?.name { Text("Collection · \(name)") }
        }
    }

    @ViewBuilder private var recipesSection: some View {
        Section {
            ForEach(picked, id: \.self) { id in
                Text(recipes.recipes.first { $0.id == id }?.title ?? "Recipe").foregroundStyle(WF.ink)
            }
            .onDelete { picked.remove(atOffsets: $0) }
            Button { pickingRecipe = true } label: {
                Label("Add a recipe", systemImage: "plus.circle.fill").foregroundStyle(WF.ink2)
            }
        } footer: {
            Text(picked.isEmpty ? "Add the recipes this slot can draw from." : "Swipe a recipe to take it out of the pool.")
        }
    }
}

/// "Suggested for new slots": the main's pairings not already on the meal.
struct TemplateSuggestionsPanel: View {
    let suggestions: [TemplateSuggestion]
    let onAddFixed: (TemplateSuggestion) -> Void
    let onAddShuffle: (TemplateSuggestion) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionLabel(text: "Suggested for new slots")
            ForEach(suggestions) { s in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(spacing: 8) {
                        if case .recipe(let r) = s.kind { Text(r.emoji ?? "🍽️") }
                        Text(s.title).font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink).lineLimit(1)
                        Spacer(minLength: 0)
                        Text(s.role.label).font(.system(size: 12)).foregroundStyle(WF.ink3)
                    }
                    HStack(spacing: 8) {
                        if case .recipe = s.kind {
                            WaffledActionPill(label: "Add fixed", systemImage: "plus", compact: true) { onAddFixed(s) }
                        }
                        WaffledActionPill(label: "Add as shuffle", systemImage: "shuffle", compact: true) { onAddShuffle(s) }
                    }
                }
                .padding(.vertical, 2)
            }
        }
    }
}

/// "Past instances": nights planned from this template, what they drew, how they went.
struct TemplateInstancesPanel: View {
    let instances: [MealInstanceDTO]
    private let now = Date()

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionLabel(text: "Past instances")
            ForEach(instances.prefix(8)) { i in
                VStack(alignment: .leading, spacing: 2) {
                    Text(MealTemplate.instanceTitle(i, now: now))
                        .font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink).lineLimit(2)
                    Text(MealTemplate.instanceStatus(i))
                        .font(.system(size: 12.5)).foregroundStyle(i.status == "cooked" ? WF.success : WF.ink3)
                    if let note = i.note, !note.isEmpty {
                        Text("“\(note)”").font(.system(size: 12.5)).foregroundStyle(WF.ink2).lineLimit(2)
                    }
                }
            }
        }
    }
}
