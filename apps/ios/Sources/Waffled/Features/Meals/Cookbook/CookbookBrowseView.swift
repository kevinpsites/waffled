import SwiftUI

/// Browse all / See all: one set as a grid. The title is a menu that switches set in
/// place (All recipes, All meals, every shelf, every collection, New collection). In the
/// Plan's picker (`onPick`) cards pick instead of opening, and nothing is created or added.
struct CookbookBrowseView: View {
    let home: CookbookModel
    let recipes: RecipesModel
    let onPick: ((WaffledAPI.CookbookCard) -> Void)?

    @Environment(SyncManager.self) private var sync

    @State private var set: CookbookSet
    @State private var query = ""
    @State private var sort: CookbookSort?
    @State private var filters: CookbookFilters
    @State private var result: WaffledAPI.CookbookBrowseResult?
    /// From this grid's own response once it has one; the home's until then.
    @State private var facets: CookbookFacets?
    @State private var loading = true
    @State private var failed = false
    @State private var width: CGFloat = 390
    @State private var namingCollection = false
    @State private var newCollectionName = ""
    @State private var addingTo: String?
    @State private var message: String?
    @FocusState private var searchFocused: Bool

    init(set: CookbookSet, home: CookbookModel, recipes: RecipesModel,
         onPick: ((WaffledAPI.CookbookCard) -> Void)? = nil) {
        self.home = home
        self.recipes = recipes
        self.onPick = onPick
        _set = State(initialValue: set)
        _filters = State(initialValue: home.filters)
    }

    private var compact: Bool { width < CookbookLayout.compactLimit }
    private var edge: CGFloat { CookbookLayout.edge(for: width) }
    private var requestKey: String { CookbookRequest.browsePath(set: set, query: query, sort: sort, filters: filters) }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 14) {
                header
                if let message {
                    DismissibleErrorBanner(message: message) { self.message = nil }
                }
                searchField
                controls
                grid
            }
            .padding(.horizontal, edge).padding(.top, 6)
            .padding(.bottom, WF.bottomBarClearance + 24)
        }
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .background(WF.canvas)
        .navigationTitle("")
        .navigationBarTitleDisplayMode(.inline)
        // Keyed on the whole request: a stale response is cancelled with its task, and
        // typing waits a beat before asking.
        .task(id: requestKey) {
            if !query.isEmpty { try? await Task.sleep(for: .milliseconds(250)) }
            guard !Task.isCancelled else { return }
            await load()
        }
        .onChange(of: sync.mealsRev) { _, _ in Task { await load() } }
        .refreshable { await load() }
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
            Text("It opens here, empty, ready to add to.")
        }
    }

    private func load() async {
        let key = requestKey
        do {
            let r = try await WaffledAPI().cookbookBrowse(set: set, query: query, sort: sort, filters: filters)
            guard key == requestKey else { return }
            result = r
            if let o = r.filterOptions { facets = CookbookFacets(o) }
            failed = false
        } catch is CancellationError {
            return
        } catch {
            if key == requestKey { failed = true }
        }
        loading = false
    }

    // MARK: header

    private var eyebrow: String {
        if let r = result, r.set == set { return r.label }
        switch set {
        case .recipes, .meals: return "Browse"
        case .shelf: return "Smart shelf"
        case .collection: return "Your collection"
        }
    }

    private var title: String {
        if let r = result, r.set == set { return r.title }
        return home.browseSections.flatMap(\.items).first { $0.set == set }?.title ?? "Cookbook"
    }

    private var countLine: String? {
        guard let r = result, r.set == set else { return nil }
        let noun: String
        switch set {
        case .recipes: noun = r.count == 1 ? "recipe" : "recipes"
        case .meals: noun = r.count == 1 ? "meal" : "meals"
        default: noun = r.count == 1 ? "item" : "items"
        }
        return ["\(r.count) \(noun)", r.rule].compactMap { $0 }.joined(separator: " · ")
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: 4) {
            SectionLabel(text: eyebrow)
            Menu {
                ForEach(home.browseSections) { section in
                    Section(section.title ?? "") {
                        ForEach(section.items) { item in
                            Button { switchTo(item.set) } label: {
                                if item.set == set { Label(menuTitle(item), systemImage: "checkmark") }
                                else { Text(menuTitle(item)) }
                            }
                        }
                    }
                }
                if onPick == nil {
                    Section {
                        Button { namingCollection = true } label: { Label("New collection", systemImage: "plus") }
                    }
                }
            } label: {
                HStack(spacing: 8) {
                    Text(title).font(WF.serif(compact ? 30 : 40)).foregroundStyle(WF.ink)
                        .lineLimit(1).minimumScaleFactor(0.7)
                    Image(systemName: "chevron.down").font(.system(size: 15, weight: .bold)).foregroundStyle(WF.ink2)
                }
                .frame(minHeight: 44)
                .contentShape(Rectangle())
            }
            .accessibilityLabel("\(title). Switch shelf or collection")
            if let countLine {
                Text(countLine).font(.system(size: 14)).foregroundStyle(WF.ink2)
            }
        }
    }

    private func menuTitle(_ item: CookbookBrowseMenu.Item) -> String {
        item.count.map { "\(item.title)  \($0)" } ?? item.title
    }

    private func switchTo(_ s: CookbookSet) {
        guard s != set else { return }
        set = s
        sort = nil
        query = ""
        loading = true
    }

    // MARK: controls

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 14)).foregroundStyle(WF.ink3)
            TextField("Search \(title.lowercased())", text: $query)
                .font(.system(size: 15)).textInputAutocapitalization(.never).autocorrectionDisabled()
                .submitLabel(.search).focused($searchFocused)
            if !query.isEmpty {
                Button { query = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 15)).foregroundStyle(WF.ink3)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14).frame(minHeight: 44)
        .background(WF.panel).clipShape(Capsule())
        .overlay(Capsule().strokeBorder(WF.hair, lineWidth: 1))
        .frame(maxWidth: compact ? .infinity : 420)
    }

    private var controls: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                Menu {
                    Picker("Show", selection: $filters.type) {
                        ForEach(CookbookFilters.Kind.allCases) { k in Text(k.label).tag(k) }
                    }
                } label: {
                    WaffledFilterPill(text: filters.type.label, active: filters.type != .everything)
                }
                CookbookFilterMenus(filters: $filters, facets: facets ?? home.facets)
                Menu {
                    Picker("Sort", selection: $sort) {
                        Text(set.defaultSortLabel).tag(CookbookSort?.none)
                        ForEach(CookbookSort.allCases) { s in Text(s.label).tag(CookbookSort?.some(s)) }
                    }
                } label: {
                    WaffledFilterPill(text: sort?.label ?? set.defaultSortLabel, systemImage: "arrow.up.arrow.down")
                }
                if filters.isActive {
                    Button { filters = CookbookFilters() } label: {
                        WaffledFilterPill(text: "Clear", systemImage: "xmark", chevron: false)
                    }
                    .buttonStyle(.plain)
                }
            }
        }
        .scrollClipDisabled()
    }

    // MARK: grid

    @ViewBuilder private var grid: some View {
        let cols = Array(repeating: GridItem(.flexible(), spacing: CookbookLayout.gap),
                         count: CookbookLayout.gridColumns(width: width))
        let items = (result?.set == set ? result?.items : nil) ?? []
        if loading && items.isEmpty {
            WaffledLoading()
        } else if failed && items.isEmpty {
            WaffledEmptyState(emoji: "📡", title: "Couldn’t load this shelf", message: "Pull down to try again.")
        } else if items.isEmpty && set.collectionId == nil {
            WaffledEmptyState(emoji: query.isEmpty ? "🍽️" : "🔍",
                              title: query.isEmpty && !filters.isActive ? "Nothing here yet" : "Nothing matches",
                              message: query.isEmpty && !filters.isActive ? emptyMessage : "Try another search or clear the filters.")
        } else {
            if items.isEmpty {
                Text(query.isEmpty && !filters.isActive
                     ? "This collection is empty. Add recipes or meals to start it off."
                     : "Nothing in this collection matches.")
                    .font(.system(size: 14)).foregroundStyle(WF.ink3)
            }
            LazyVGrid(columns: cols, alignment: .leading, spacing: 16) {
                ForEach(items) { card in CookbookCardLink(card: card, imageHeight: compact ? 110 : 128, onPick: onPick) }
                if let id = set.collectionId, onPick == nil {
                    DashedAddTile(label: "Add to collection") { addingTo = id }
                        .frame(minHeight: compact ? 220 : 240)
                }
            }
        }
    }

    private var emptyMessage: String {
        switch set {
        case .shelf("to_try"): return "Captured recipes land here until you decide to keep them."
        case .shelf("never_cooked"): return "Everything you’ve kept has been cooked at least once."
        case .shelf("not_lately"): return "Nothing’s been waiting long. You’ve cooked it all recently."
        case .shelf("recently_viewed"): return "Recipes you open show up here."
        case .meals: return "Build a meal from the + on the Cookbook home."
        default: return "Add a recipe from the + on the Cookbook home."
        }
    }

    // MARK: actions

    private func createCollection() {
        let name = newCollectionName.trimmingCharacters(in: .whitespacesAndNewlines)
        newCollectionName = ""
        guard !name.isEmpty else { return }
        Task {
            do { switchTo(.collection(try await home.createCollection(name: name).id)) }
            catch { message = "Couldn’t create that collection. Is the name already taken?" }
        }
    }

    private func add(recipeId: String? = nil, mealId: String? = nil, to collectionId: String) {
        Task {
            do {
                try await home.add(recipeId: recipeId, mealId: mealId, to: collectionId)
                await load()
            } catch {
                message = "Couldn’t add that to the collection."
            }
        }
    }
}
