import SwiftUI

/// The To try shelf in full, from the Cookbook's To try row: quick capture, then recipes
/// cooked once waiting on a decision, then ones not cooked yet. Rules in `ToTryLogic`.
struct ToTryView: View {
    let recipes: RecipesModel
    @Binding var path: [MealsRoute]

    @Environment(SyncManager.self) private var sync
    @Environment(CookSessionStore.self) private var cook

    @State private var cards: [WaffledAPI.CookbookRecipeCard] = []
    @State private var loading = true
    @State private var failed = false
    @State private var message: String?
    @State private var ingest: WaffledAPI.RecipeIngestConfig?
    @State private var capture: Capture?
    @State private var editing: WaffledAPI.RecipeDetailDTO?
    @State private var discarding: WaffledAPI.CookbookRecipeCard?
    @State private var planning: WaffledAPI.CookbookRecipeCard?
    @State private var busy: String?

    private let api = WaffledAPI()

    struct Capture: Identifiable {
        let start: RecipeEditorView.ImportStart?
        var id: String { start.map { "\($0)" } ?? "type" }
    }

    var body: some View {
        let sections = ToTryLogic.sections(cards)
        ScrollView {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 4) {
                    SectionLabel(text: "Cookbook")
                    Text("To try").font(WF.serif(30)).foregroundStyle(WF.ink)
                }
                if let message {
                    DismissibleErrorBanner(message: message) { self.message = nil }
                }
                captureRow
                if loading && cards.isEmpty {
                    WaffledLoading()
                } else if failed && cards.isEmpty {
                    WaffledEmptyState(emoji: "⚠️", title: "Couldn't load To try", message: "Pull to try again.", top: 24)
                } else if cards.isEmpty {
                    WaffledEmptyState(emoji: "🧪", title: "Nothing to try yet",
                                      message: "Save a recipe you want to try and it waits here until you've cooked it and decided to keep it.",
                                      top: 24)
                } else {
                    if !sections.decide.isEmpty {
                        section("Cooked · decide") { ForEach(sections.decide) { decideRow($0) } }
                    }
                    if !sections.notCooked.isEmpty {
                        section("Not cooked yet · \(sections.notCooked.count)") { ForEach(sections.notCooked) { notCookedRow($0) } }
                    }
                }
            }
            .padding(.horizontal, 20).padding(.vertical, 16)
            .frame(maxWidth: 760, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(WF.canvas)
        .navigationBarTitleDisplayMode(.inline)
        .refreshable { await load() }
        .task { await load(); ingest = try? await api.recipeIngestConfig() }
        .onChange(of: sync.mealsRev) { _, _ in Task { await load() } }
        .onChange(of: cook.loggedRev) { _, _ in Task { await load() } }
        .fullScreenCover(item: $capture) { c in
            RecipeEditorView(mode: .create, startImport: c.start) { _ in Task { await recipes.load(); await load() } }
        }
        .fullScreenCover(item: Binding(get: { editing.map(EditTarget.init) }, set: { if $0 == nil { editing = nil } })) { t in
            RecipeEditorView(mode: .edit(t.detail), keepOnSave: true) { _ in Task { await recipes.load(); await load() } }
        }
        .sheet(item: $planning) { card in
            RecipeScheduleSheet(title: card.title, recipeId: card.id) { _ in Task { await load() } }
        }
        .confirmationDialog("Discard \(discarding?.title ?? "this recipe")?",
                            isPresented: Binding(get: { discarding != nil }, set: { if !$0 { discarding = nil } }),
                            titleVisibility: .visible) {
            Button("Discard", role: .destructive) { if let c = discarding { discard(c) } }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("It's deleted from your cookbook.")
        }
    }

    private struct EditTarget: Identifiable {
        let detail: WaffledAPI.RecipeDetailDTO
        var id: String { detail.recipe.id }
    }

    // MARK: pieces

    /// Photo and Describe only when the server has the import model for them.
    private var captureRow: some View {
        VStack(alignment: .leading, spacing: 8) {
            SectionLabel(text: "Quick capture")
            HStack(spacing: 8) {
                if ingest?.vision == true {
                    WaffledActionPill(label: "Photo", systemImage: "camera") { capture = Capture(start: .photo) }
                }
                if ingest?.text == true {
                    WaffledActionPill(label: "Describe", systemImage: "text.bubble") { capture = Capture(start: .describe) }
                }
                WaffledActionPill(label: "Type it in", systemImage: "square.and.pencil") { capture = Capture(start: nil) }
            }
        }
    }

    private func section<C: View>(_ title: String, @ViewBuilder _ rows: () -> C) -> some View {
        VStack(alignment: .leading, spacing: 10) {
            SectionLabel(text: title)
            rows()
        }
    }

    private func row<A: View>(_ card: WaffledAPI.CookbookRecipeCard, line: String, @ViewBuilder actions: () -> A) -> some View {
        let actions = actions()
        return WaffledCard(padding: 12) {
            VStack(alignment: .leading, spacing: 10) {
                NavigationLink(value: MealsRoute.recipe(card.summary)) {
                    HStack(spacing: 12) {
                        FoodTile(tile: CollageTile(emoji: card.emoji, imageUrl: card.imageUrl, course: card.course))
                            .frame(width: 56, height: 56)
                            .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                        VStack(alignment: .leading, spacing: 3) {
                            Text(card.title).font(WF.serif(17)).foregroundStyle(WF.ink).lineLimit(2)
                                .multilineTextAlignment(.leading)
                            Text(line).font(.system(size: 12.5)).foregroundStyle(WF.ink2).lineLimit(1)
                        }
                        Spacer(minLength: 0)
                    }
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                // Stacks when a narrow phone can't fit the three pills on one line.
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 8) { actions }
                    VStack(alignment: .leading, spacing: 8) { actions }
                }
                    .disabled(busy == card.id)
                    .opacity(busy == card.id ? 0.5 : 1)
            }
        }
    }

    private func decideRow(_ card: WaffledAPI.CookbookRecipeCard) -> some View {
        row(card, line: ToTryLogic.cookedLine(card)) {
            WaffledActionPill(label: "Keep", systemImage: "checkmark", compact: true) { keep(card) }
            WaffledActionPill(label: "Edit, then keep", systemImage: "pencil", compact: true) { editThenKeep(card) }
            WaffledActionPill(label: "Discard", systemImage: "trash", compact: true) { discarding = card }
        }
    }

    private func notCookedRow(_ card: WaffledAPI.CookbookRecipeCard) -> some View {
        row(card, line: CookbookFormat.meta(minutes: card.totalMinutes, cookedCount: card.cookedCount)) {
            if let planned = ToTryLogic.plannedLabel(card) {
                Label(planned, systemImage: "calendar").font(.system(size: 13, weight: .semibold))
                    .foregroundStyle(WF.ink2)
            } else {
                WaffledActionPill(label: "Plan", systemImage: "calendar.badge.plus", compact: true) { planning = card }
            }
        }
    }

    // MARK: actions

    private func load() async {
        loading = true
        defer { loading = false }
        do {
            let r = try await api.cookbookBrowse(set: .shelf("to_try"), query: "", sort: nil, filters: CookbookFilters())
            cards = r.items.compactMap { if case .recipe(let c) = $0 { return c } else { return nil } }
            failed = false
        } catch {
            failed = true
        }
    }

    private func keep(_ card: WaffledAPI.CookbookRecipeCard) {
        busy = card.id
        Task {
            defer { busy = nil }
            guard (try? await api.setRecipeToTry(id: card.id, toTry: false)) != nil else {
                message = "Couldn't keep that. Try again."; return
            }
            withAnimation { cards.removeAll { $0.id == card.id } }
            await recipes.load()
        }
    }

    private func editThenKeep(_ card: WaffledAPI.CookbookRecipeCard) {
        busy = card.id
        Task {
            defer { busy = nil }
            if let detail = try? await api.recipeDetail(id: card.id) { editing = detail }
            else { message = "Couldn't open that recipe. Try again." }
        }
    }

    private func discard(_ card: WaffledAPI.CookbookRecipeCard) {
        busy = card.id
        Task {
            defer { busy = nil }
            do {
                try await api.deleteRecipe(id: card.id)
                withAnimation { cards.removeAll { $0.id == card.id } }
                await recipes.load()
            } catch {
                message = "Couldn't discard that. Try again."
            }
        }
    }
}
