import SwiftUI

/// The Cookbook home: a filter row, tonight's hero, then one horizontal shelf per row in
/// the household's order. Cards open the existing recipe / meal detail, or, in the Plan's
/// picker (`pick`), choose themselves: no hero, no editing, plus the no-recipe nights.
struct CookbookHomeView: View {
    let model: CookbookModel
    let recipes: RecipesModel
    @Binding var path: [MealsRoute]
    var pick: CookbookPickMode? = nil

    @Environment(SyncManager.self) private var sync
    @Environment(CookSessionStore.self) private var cook

    @State private var width: CGFloat = 390
    @State private var editingRows: CookbookRowEditor?
    @State private var namingCollection = false
    @State private var newCollectionName = ""
    @State private var addingTo: String?
    @State private var starting = false
    /// The hero card being rerolled, by id.
    @State private var rerolling: String?
    /// The hero carousel's visible card, by id; nil until the home loads.
    @State private var heroPage: String?
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var creatingRecipe = false
    @State private var buildingMeal: MealBuilderStart?
    /// Made in the picker: handed back once its cover is gone (two dismissals in one frame drop the animation).
    @State private var createdRecipe: String?
    @State private var createdMeal: String?
    @State private var message: String?

    private var compact: Bool { width < CookbookLayout.compactLimit }
    private var edge: CGFloat { CookbookLayout.edge(for: width) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: compact ? 22 : 28) {
                if pick != nil { pickExtras }
                filterRow
                if let message {
                    DismissibleErrorBanner(message: message) { self.message = nil }.padding(.horizontal, edge)
                }
                if pick == nil, !model.heroes.isEmpty { heroCarousel }
                content
            }
            .padding(.top, compact ? 8 : 4)
            .padding(.bottom, WF.bottomBarClearance + 24)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .background(WF.canvas)
        .refreshable { await model.load() }
        .onAppear { Task { await model.load() } }
        .onChange(of: model.filters) { _, _ in Task { await model.load() } }
        .onChange(of: sync.mealsRev) { _, _ in Task { await model.load() } }
        .onChange(of: cook.loggedRev) { _, _ in Task { await model.load() } }
        .onChange(of: recipes.recipes, initial: true) { _, list in model.libraryLoaded(list) }
        .sheet(item: $editingRows) { draft in
            CookbookEditRowsSheet(draft: draft) { saved in try await model.saveRows(saved) }
        }
        .sheet(item: Binding(get: { addingTo.map(CollectionTarget.init) }, set: { addingTo = $0?.id })) { target in
            RecipePickerSheet(model: recipes,
                              onPick: { r in add(recipeId: r.id, to: target.id) },
                              onPickMeal: { m in add(mealId: m.id, to: target.id) })
        }
        .alert("New collection", isPresented: $namingCollection) {
            TextField("Rice dishes", text: $newCollectionName)
            Button("Cancel", role: .cancel) { newCollectionName = "" }
            Button("Create") { createCollection() }
        } message: {
            Text("Group recipes and meals your way. Add to it from any collection row.")
        }
        .fullScreenCover(isPresented: $creatingRecipe, onDismiss: {
            if let id = createdRecipe { createdRecipe = nil; pick?.onChoose(.recipe(id)) }
        }) {
            RecipeEditorView(mode: .create) { saved in
                Task { await recipes.load(); await model.load() }
                if pick != nil { createdRecipe = saved.id }
            }
        }
        .fullScreenCover(item: $buildingMeal, onDismiss: {
            if let id = createdMeal { createdMeal = nil; pick?.onChoose(.meal(id)) }
        }) { start in
            NavigationStack {
                MealBuilderView(start: start, recipes: recipes,
                                onUse: pick == nil ? nil : { createdMeal = $0.id })
            }
            .onDisappear { Task { await recipes.load(); await model.load() } }
        }
    }

    // MARK: filter row

    @ViewBuilder private var filterRow: some View {
        @Bindable var model = model
        if compact {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 10) {
                    CookbookTypePicker(type: $model.filters.type)
                    if pick == nil { newMenu }
                }
                .padding(.horizontal, edge)
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 8) {
                        browseAllButton
                        CookbookFilterMenus(filters: $model.filters, facets: model.facets)
                        clearButton
                        if pick == nil { editRowsButton }
                    }
                    .padding(.horizontal, edge)
                }
            }
        } else {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: 8) {
                    CookbookTypePicker(type: $model.filters.type).frame(width: 270)
                    CookbookFilterMenus(filters: $model.filters, facets: model.facets)
                    clearButton
                    Spacer(minLength: 16)
                    browseAllButton
                    if pick == nil {
                        editRowsButton
                        newMenu
                    }
                }
                .padding(.horizontal, edge)
                .frame(minWidth: width)
            }
        }
    }

    private var browseAllButton: some View {
        let set = model.filters.browseAllSet
        return Button { path.append(.browse(set)) } label: {
            WaffledFilterPill(text: model.counts[set.queryValue].map { "Browse all \($0)" } ?? "Browse all",
                              systemImage: "square.grid.2x2", chevron: false)
        }
        .buttonStyle(.plain)
    }

    @ViewBuilder private var clearButton: some View {
        if model.filters.isActive {
            Button { model.filters = CookbookFilters() } label: {
                WaffledFilterPill(text: "Clear", systemImage: "xmark", chevron: false)
            }
            .buttonStyle(.plain)
        }
    }

    private var editRowsButton: some View {
        Button { editingRows = CookbookRowEditor(options: model.rowOptions) } label: {
            WaffledFilterPill(text: "Edit rows", chevron: false)
        }
        .buttonStyle(.plain)
        .disabled(model.rowOptions.isEmpty)
    }

    /// Creating stays reachable now the library isn't the tab's browsing surface.
    private var newMenu: some View {
        Menu {
            Button { creatingRecipe = true } label: { Label("New recipe", systemImage: "book") }
            Button { buildingMeal = .fresh } label: { Label("New meal", systemImage: "square.stack.3d.up") }
            Button { namingCollection = true } label: { Label("New collection", systemImage: "folder.badge.plus") }
        } label: {
            Image(systemName: "plus").font(.system(size: 16, weight: .semibold)).foregroundStyle(WF.ink)
                .frame(width: 44, height: 44).background(WF.card).clipShape(Circle())
                .overlay(Circle().strokeBorder(WF.hair, lineWidth: 1))
        }
        .accessibilityLabel("New recipe, meal or collection")
    }

    // MARK: pick mode

    /// The nights that need no recipe, then New recipe / New meal for this night.
    private var pickExtras: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 10) {
                ForEach(PlanSlotPick.placeholders, id: \.self) { kind in
                    Button { pick?.onChoose(.placeholder(kind, detail: nil)) } label: {
                        HStack(spacing: 10) {
                            Text(kind.emoji).font(.system(size: 22))
                            Text(kind.label).font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink)
                        }
                        .padding(.horizontal, 16).frame(minHeight: 50)
                        .background(WF.panel)
                        .clipShape(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous))
                    }
                    .buttonStyle(.plain)
                }
                Button { pick?.onChoose(.typed("")) } label: {
                    WaffledFilterPill(text: "Name it yourself", systemImage: "pencil", chevron: false)
                }
                .buttonStyle(.plain)
                Button { creatingRecipe = true } label: {
                    WaffledFilterPill(text: "New recipe", systemImage: "plus", chevron: false)
                }
                .buttonStyle(.plain)
                Button { buildingMeal = .fresh } label: {
                    WaffledFilterPill(text: "New meal", systemImage: "plus", chevron: false)
                }
                .buttonStyle(.plain)
                if let onClear = pick?.onClear {
                    Button("Clear this night", role: .destructive, action: onClear)
                        .font(.system(size: 15, weight: .semibold))
                        .padding(.horizontal, 8)
                }
            }
            .padding(.horizontal, edge)
        }
    }

    // MARK: hero

    /// One card per planned dinner this week, paged, opening on tonight. A lone card has no
    /// pager. Keeps its card across reloads; a changed week falls back to the start card.
    @ViewBuilder private var heroCarousel: some View {
        let heroes = model.heroes
        if heroes.count == 1, let only = heroes.first {
            heroCard(only).padding(.horizontal, edge)
        } else {
            let startId = heroes.indices.contains(model.heroStart) ? heroes[model.heroStart].id : heroes.first?.id
            let current = heroes.firstIndex { $0.id == (heroPage ?? startId) } ?? model.heroStart
            VStack(spacing: 6) {
                ScrollView(.horizontal) {
                    HStack(alignment: .top, spacing: 0) {
                        ForEach(heroes) { hero in
                            heroCard(hero, fillsHeight: true)
                                .padding(.horizontal, edge)
                                .containerRelativeFrame(.horizontal)
                        }
                    }
                    .scrollTargetLayout()
                    .fixedSize(horizontal: false, vertical: true)
                }
                .scrollTargetBehavior(.paging)
                .scrollIndicators(.hidden)
                // Pages are full width, so only the card shadow escapes the frame.
                .scrollClipDisabled()
                .scrollPosition(id: $heroPage)
                // The position only scrolls when the stored value changes, so tonight is stored
                // once the pager is on screen rather than read through a fallback.
                .task(id: startId) { if heroPage == nil { heroPage = startId } }
                PageDots(labels: heroes.map(\.dayLabel), current: current,
                         accessibilityName: "This week’s dinners") { i in
                    withAnimation(reduceMotion ? nil : .snappy) { heroPage = heroes[i].id }
                }
            }
            .onChange(of: heroes.map(\.id)) { _, ids in
                if let page = heroPage, !ids.contains(page) {
                    heroPage = model.heroes.indices.contains(model.heroStart) ? model.heroes[model.heroStart].id : ids.first
                }
            }
        }
    }

    private func heroCard(_ hero: CookbookHeroContent, fillsHeight: Bool = false) -> some View {
        HeroCard(stacked: compact, mediaHeight: compact ? 190 : 300, fillsHeight: fillsHeight) {
            VStack(alignment: .leading, spacing: 10) {
                SectionLabel(text: hero.eyebrow)
                Text(hero.title).font(WF.serif(compact ? 24 : 32)).foregroundStyle(WF.ink)
                    .fixedSize(horizontal: false, vertical: true)
                if let line = hero.dishLine, !line.isEmpty {
                    Text(line).font(.system(size: 15)).foregroundStyle(WF.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                if let meta = hero.meta {
                    Text(meta).font(.system(size: 13)).foregroundStyle(WF.ink3)
                }
                heroActions(hero).padding(.top, 8)
            }
        } media: {
            // The collage also opens the night: on iPhone there is no room for a third button.
            Button { if let open = hero.open { openHero(open, hero) } } label: {
                MealCollage(tiles: hero.tiles.isEmpty ? [CollageTile(emoji: "🍽️", course: "main")] : hero.tiles,
                            mainEmojiSize: compact ? 64 : 84)
            }
            .buttonStyle(.plain)
            .allowsHitTesting(hero.open != nil)
            .accessibilityLabel(hero.open?.isMeal == true ? "Open meal" : "Open recipe")
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(hero.dayLabel)
    }

    private func heroActions(_ hero: CookbookHeroContent) -> some View {
        HStack(spacing: 10) {
            if hero.canCook {
                Button { startCooking(hero) } label: {
                    HStack(spacing: 7) {
                        if starting { ProgressView().controlSize(.small).tint(.white) }
                        else { Image(systemName: "play.fill").font(.system(size: 12)) }
                        Text("Start cooking")
                    }
                    .font(.system(size: 16, weight: .bold)).foregroundStyle(.white)
                    .padding(.horizontal, 20).frame(minHeight: 46)
                    .background(WF.primary).clipShape(Capsule())
                }
                .buttonStyle(.plain).disabled(starting)
            }
            if hero.canReroll, let entryId = hero.entry?.id {
                ghostButton(rerolling == entryId ? "Rerolling…" : "Reroll", systemImage: "shuffle") { reroll(hero, entryId: entryId) }
                    .disabled(rerolling != nil)
            }
            if let open = hero.open, !(compact && hero.canReroll && hero.canCook) {
                ghostButton(open.isMeal ? "Open meal" : "Open recipe") { openHero(open, hero) }
            }
        }
    }

    private func ghostButton(_ title: String, systemImage: String? = nil, action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 6) {
                if let systemImage { Image(systemName: systemImage).font(.system(size: 13, weight: .semibold)) }
                Text(title)
            }
            .font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink)
            .padding(.horizontal, 18).frame(minHeight: 46)
            .background(WF.panel).clipShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    // MARK: rows

    @ViewBuilder private var content: some View {
        if model.loading && model.home == nil {
            WaffledLoading()
        } else if model.error {
            WaffledEmptyState(emoji: "📡", title: "Couldn’t load your cookbook", message: "Pull down to try again.")
        } else if model.rows.isEmpty {
            emptyState
        } else {
            ForEach(model.rows) { row in shelf(row) }
            if pick == nil { footer.padding(.horizontal, edge) }
        }
    }

    @ViewBuilder private var emptyState: some View {
        if model.filters.isActive {
            VStack(spacing: 14) {
                WaffledEmptyState(emoji: "🔍", title: "Nothing matches", message: "No recipe or meal fits these filters.")
                WaffledPillButton(label: "Clear filters") { model.filters = CookbookFilters() }
            }
            .frame(maxWidth: .infinity)
        } else {
            VStack(spacing: 14) {
                WaffledEmptyState(emoji: "📖", title: "Your cookbook is empty",
                                  message: "Add a recipe and it shows up here, along with shelves like To try and Never cooked.")
                WaffledPillButton(label: "New recipe") { creatingRecipe = true }
            }
            .frame(maxWidth: .infinity)
        }
    }

    private func eyebrow(_ kind: String) -> String {
        switch kind {
        case "meals": return "Meal templates"
        case "collection": return "Your collection"
        default: return "Smart shelf"
        }
    }

    private func shelf(_ row: WaffledAPI.CookbookRow) -> some View {
        let recipeW = CookbookLayout.recipeCardWidth(width: width)
        let mealW = CookbookLayout.mealCardWidth(width: width)
        let imageH: CGFloat = compact ? 110 : 128
        return VStack(alignment: .leading, spacing: 10) {
            // The To try page plans and keeps; the picker only needs the shelf as a grid.
            ShelfRowHeader(eyebrow: eyebrow(row.kind), title: row.title, count: row.count,
                           onSeeAll: row.set.map { set in { path.append(row.key == "to_try" && pick == nil ? .toTry : .browse(set)) } })
                .padding(.horizontal, edge)
            ScrollView(.horizontal, showsIndicators: false) {
                LazyHStack(alignment: .top, spacing: CookbookLayout.gap) {
                    ForEach(row.items) { card in
                        CookbookCardLink(card: card, imageHeight: imageH,
                                         onPick: pick.map { p in { p.onChoose(PlanSlotPick.Choice($0)) } })
                            .frame(width: card.isMeal ? mealW : recipeW)
                    }
                    if let id = row.collectionId, pick == nil {
                        DashedAddTile(label: "Add to collection") { addingTo = id }
                            .frame(width: recipeW, height: imageH + 110)
                    }
                    if row.items.isEmpty && row.collectionId == nil {
                        Text("Nothing here yet.").font(.system(size: 13)).foregroundStyle(WF.ink3)
                    }
                }
                .padding(.horizontal, edge).padding(.vertical, 4)
            }
        }
    }

    private var footer: some View {
        HStack(alignment: .center, spacing: 12) {
            if !model.hiddenRowTitles.isEmpty {
                Text("Hidden rows: \(model.hiddenRowTitles.joined(separator: " · "))")
                    .font(.system(size: 13)).foregroundStyle(WF.ink3).lineLimit(2)
            }
            Spacer(minLength: 0)
            Button { namingCollection = true } label: {
                WaffledFilterPill(text: "New collection", systemImage: "plus", chevron: false)
            }
            .buttonStyle(.plain)
        }
    }

    // MARK: actions

    private func summary(for id: String, fallback: WaffledAPI.CookbookRecipeCard? = nil) -> WaffledAPI.RecipeSummary {
        if let r = recipes.recipes.first(where: { $0.id == id }) { return r }
        if let fallback { return fallback.summary }
        return .placeholder(id: id, title: "Recipe", emoji: nil, category: nil, cookTimeMinutes: nil, servings: nil)
    }

    private func startCooking(_ hero: CookbookHeroContent) {
        // A planned night's entry id makes Mark cooked log the night.
        let entryId = hero.entry?.id
        switch hero.cookTarget {
        case .plate(let plate)?:
            starting = true
            Task { await cook.startPlate(plate, entryId: entryId); starting = false }
        case .meal(let id)?:
            starting = true
            Task { await cook.startPlate(mealId: id, entryId: entryId); starting = false }
        case .recipe(let id)?:
            if let r = hero.suggestion { path.append(.recipeCook(summary(for: id, fallback: r))) }
            else { path.append(.recipeCook(summary(for: id), entryId: entryId)) }
        case nil:
            break
        }
    }

    private func openHero(_ open: CookbookHeroContent.Open, _ hero: CookbookHeroContent) {
        switch open {
        case .meal(let id):
            if let plate = hero.entry?.platePlaceholder {
                path.append(.meal(plate))
            } else {
                path.append(.meal(.placeholder(id: id, name: hero.title)))
            }
        case .recipe(let id):
            if let r = hero.suggestion { path.append(.recipe(summary(for: id, fallback: r))) }
            else { path.append(.recipe(summary(for: id))) }
        }
    }

    private func reroll(_ hero: CookbookHeroContent, entryId: String) {
        rerolling = entryId
        Task {
            if !(await model.reroll(entryId: entryId)) {
                message = hero.isTonight ? "Couldn’t reroll tonight’s picks." : "Couldn’t reroll these picks."
            }
            rerolling = nil
        }
    }

    private func createCollection() {
        let name = newCollectionName.trimmingCharacters(in: .whitespacesAndNewlines)
        newCollectionName = ""
        guard !name.isEmpty else { return }
        Task {
            do { _ = try await model.createCollection(name: name) }
            catch { message = "Couldn’t create that collection. Is the name already taken?" }
        }
    }

    private func add(recipeId: String? = nil, mealId: String? = nil, to collectionId: String) {
        Task {
            do { try await model.add(recipeId: recipeId, mealId: mealId, to: collectionId) }
            catch { message = "Couldn’t add that to the collection." }
        }
    }
}

/// What the Cookbook home hands back in the Plan's picker.
struct CookbookPickMode {
    let onChoose: (PlanSlotPick.Choice) -> Void
    /// Shown only when the night already has something.
    var onClear: (() -> Void)?
}

/// The Plan's day picker (a day's +, the month's tap, a night's ⋯ Change, and a Weekly
/// Planning night): the Cookbook home in pick mode in its own stack, so See all opens the
/// browse grid in pick mode too. Its own model keeps the Cookbook tab's filters untouched.
struct PlanPickerSheet: View {
    let title: String
    let recipes: RecipesModel
    /// The night being changed, if any: a no-recipe night of its kind starts from its line.
    let current: PlanSlotPick.Current?
    let onChoose: (PlanSlotPick.Choice) -> Void
    let onClear: (() -> Void)?

    @State private var model: CookbookModel
    @State private var path: [MealsRoute] = []
    @State private var asking: PlanEntryKind?
    @State private var naming = false
    @State private var answer = ""
    /// The sheet's own dismiss: one read inside the pushed grid would only pop the grid.
    @Environment(\.dismiss) private var dismiss

    init(title: String, mealType: String, current: PlanSlotPick.Current? = nil, recipes: RecipesModel,
         onClear: (() -> Void)? = nil, onChoose: @escaping (PlanSlotPick.Choice) -> Void) {
        self.title = title
        self.recipes = recipes
        self.current = current
        self.onClear = onClear
        self.onChoose = onChoose
        _model = State(initialValue: CookbookModel(filters: PlanSlotPick.initialFilters(mealType: mealType)))
    }

    var body: some View {
        NavigationStack(path: $path) {
            CookbookHomeView(model: model, recipes: recipes, path: $path, pick: CookbookPickMode(onChoose: choose, onClear: onClear.map { clear in { clear(); dismiss() } }))
                .navigationTitle(title)
                .navigationBarTitleDisplayMode(.inline)
                .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
                .navigationDestination(for: MealsRoute.self) { route in
                    if case .browse(let set) = route {
                        CookbookBrowseView(set: set, home: model, recipes: recipes) { choose(PlanSlotPick.Choice($0)) }
                    }
                }
        }
        .alert(asking.map(\.label) ?? "", isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } })) {
            TextField(asking.map(PlanSlotPick.ask)?.hint ?? "", text: $answer)
            Button("Cancel", role: .cancel) { asking = nil }
            Button("Add to plan") {
                if let kind = asking { onChoose(.placeholder(kind, detail: answer)); dismiss() }
                asking = nil
            }
        } message: {
            Text("Optional. It shows on the night’s card.")
        }
        .alert("What’s for \(mealWord)?", isPresented: $naming) {
            TextField("Tacos at Mom’s", text: $answer)
            Button("Cancel", role: .cancel) {}
            Button("Add to plan") {
                if !answer.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { onChoose(.typed(answer)); dismiss() }
            }
        } message: {
            Text("It shows on the plan as typed, with no recipe.")
        }
    }

    /// "dinner" from "Add a dinner · Tue Dec 8" / "Change dinner · …".
    private var mealWord: String {
        let head = title.components(separatedBy: " · ").first ?? ""
        return head.components(separatedBy: " ").last ?? "dinner"
    }

    /// A no-recipe night asks for its line first, and Name it yourself for the name;
    /// a card writes now.
    private func choose(_ choice: PlanSlotPick.Choice) {
        if case let .placeholder(kind, nil) = choice {
            answer = PlanSlotPick.startingDetail(kind, current: current)
            asking = kind
            return
        }
        if case let .typed(text) = choice, text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
            answer = ""
            naming = true
            return
        }
        onChoose(choice)
        dismiss()
    }
}

/// `sheet(item:)` needs an Identifiable; a collection id is all the picker needs.
struct CollectionTarget: Identifiable {
    let id: String
}

extension CookbookHeroContent.Open {
    var isMeal: Bool { if case .meal = self { return true } else { return false } }
}

extension WaffledAPI.CookbookCard {
    var isMeal: Bool { if case .meal = self { return true } else { return false } }
}

extension CookbookRowEditor: Identifiable {
    var id: String { "rows" }
}
