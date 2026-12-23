import SwiftUI

// The recipe page's sheets: rate-and-note (Mark cooked, and editing a logged cook), Add to
// collection, and Edit pairings. Rate-and-note, Add to collection and the iPhone Edit
// pairings had no mock; they are listed in docs/product/cookbook-redesign-plan.md.

// MARK: - rate and note

struct RateAndNoteSheet: View {
    enum Mode { case log, edit }

    let recipeTitle: String
    let mode: Mode
    /// Returns false to keep the sheet open (the write failed).
    let onSave: (CookDraft) async -> Bool
    var onDelete: (() async -> Bool)? = nil

    @Environment(\.dismiss) private var dismiss
    @State private var draft: CookDraft
    @State private var busy = false
    @State private var failed = false
    @State private var confirmingDelete = false

    init(recipeTitle: String, mode: Mode, draft: CookDraft,
         onSave: @escaping (CookDraft) async -> Bool, onDelete: (() async -> Bool)? = nil) {
        self.recipeTitle = recipeTitle
        self.mode = mode
        self.onSave = onSave
        self.onDelete = onDelete
        _draft = State(initialValue: draft)
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 20) {
                    VStack(alignment: .leading, spacing: 4) {
                        SectionLabel(text: mode == .log ? "Mark cooked" : "Edit this cook")
                        Text(recipeTitle).font(WF.serif(24, .bold)).foregroundStyle(WF.ink).lineLimit(2)
                        if mode == .log {
                            Text("Ratings and a note are optional. They help next time.")
                                .font(.system(size: 14)).foregroundStyle(WF.ink2)
                        }
                    }

                    WaffledCard {
                        DatePicker("Cooked on", selection: $draft.date, in: ...Date(), displayedComponents: .date)
                            .font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink).tint(WF.primary)
                    }

                    WaffledCard {
                        VStack(alignment: .leading, spacing: 18) {
                            RatingRow(label: "Taste", ends: ("not again", "loved it"), value: $draft.taste)
                            RatingRow(label: "Filling", ends: ("light", "very filling"), value: $draft.filling)
                            RatingRow(label: "Cost", ends: ("cheap", "pricey"), value: $draft.cost)
                        }
                    }

                    VStack(alignment: .leading, spacing: 8) {
                        SectionLabel(text: "Note")
                        ZStack(alignment: .topLeading) {
                            if draft.note.isEmpty {
                                Text("e.g. Doubled the sauce, good call.")
                                    .font(.system(size: 15)).foregroundStyle(WF.ink3)
                                    .padding(.horizontal, 5).padding(.vertical, 8)
                            }
                            TextEditor(text: $draft.note).font(.system(size: 15)).foregroundStyle(WF.ink)
                                .frame(minHeight: 90).scrollContentBackground(.hidden)
                        }
                        .padding(.horizontal, 9).padding(.vertical, 3)
                        .wfField(fill: WF.card)
                    }

                    if failed {
                        Text("Couldn’t save that. Try again.").font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.danger)
                    }

                    WaffledActionPill(label: busy ? "Saving…" : (mode == .log ? "Log it" : "Save"),
                                      systemImage: mode == .log ? "checkmark" : nil, prominent: true, fullWidth: true) {
                        save()
                    }
                    .disabled(busy)

                    if mode == .edit, onDelete != nil {
                        Button(role: .destructive) { confirmingDelete = true } label: {
                            Text("Delete this cook").font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.danger)
                                .frame(maxWidth: .infinity, minHeight: 44)
                        }
                        .buttonStyle(.plain).disabled(busy)
                    }
                }
                .padding(20)
            }
            .background(WF.canvas)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
            .confirmationDialog("Delete this cook?", isPresented: $confirmingDelete, titleVisibility: .visible) {
                Button("Delete", role: .destructive) { delete() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text("It comes off the cook log and the cooked count.")
            }
        }
        .presentationDetents([.large])
    }

    private func save() {
        busy = true
        failed = false
        Task {
            let ok = await onSave(draft)
            busy = false
            if ok { dismiss() } else { failed = true }
        }
    }

    private func delete() {
        guard let onDelete else { return }
        busy = true
        Task {
            let ok = await onDelete()
            busy = false
            if ok { dismiss() } else { failed = true }
        }
    }
}

// MARK: - add to collection

/// With a `recipeId` every toggle saves at once (the recipe page). Without one (the recipe
/// editor) toggles only report the choice through `onChange`, saved with the recipe; New
/// collection still creates the collection straight away.
struct AddToCollectionSheet: View {
    let recipeId: String?
    let recipeTitle: String

    @Environment(\.dismiss) private var dismiss
    @State private var picks: CollectionPicks
    @State private var collections: [WaffledAPI.CollectionDTO] = []
    @State private var loading = true
    @State private var loadFailed = false
    @State private var naming = false
    @State private var newName = ""

    private let api = WaffledAPI()

    init(recipeId: String?, recipeTitle: String, selected: [String], onChange: @escaping ([String]) -> Void,
         onFailure: @escaping () -> Void = {}) {
        self.recipeId = recipeId
        self.recipeTitle = recipeTitle
        _picks = State(initialValue: CollectionPicks(selected: selected, onChange: onChange, onFailure: onFailure))
    }

    var body: some View {
        NavigationStack {
            List {
                Section {
                    if loading {
                        WaffledLoading(top: 12).listRowBackground(WF.card)
                    } else if loadFailed {
                        Text("Couldn’t load your collections. Close this and try again.")
                            .font(.system(size: 14)).foregroundStyle(WF.danger)
                    } else if collections.isEmpty {
                        Text("No collections yet. Start one below.").font(.system(size: 14)).foregroundStyle(WF.ink2)
                    }
                    ForEach(collections) { c in
                        let on = picks.selected.contains(c.id)
                        Button { toggle(c.id) } label: {
                            HStack(spacing: 12) {
                                Text(c.emoji ?? "📁").font(.system(size: 20))
                                    .frame(width: 36, height: 36).background(WF.panel).clipShape(Circle())
                                Text(c.name).font(.system(size: 16)).foregroundStyle(WF.ink)
                                Spacer()
                                Image(systemName: on ? "checkmark.circle.fill" : "circle")
                                    .font(.system(size: 22)).foregroundStyle(on ? WF.primary : WF.ink3)
                            }
                            .frame(minHeight: 44).contentShape(Rectangle())
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                } header: {
                    Text("Collections hold recipes you group yourself. A recipe can be in many.")
                        .textCase(nil).font(.system(size: 13)).foregroundStyle(WF.ink2)
                } footer: {
                    if picks.failed {
                        Text("Couldn’t update that collection. Try again.").foregroundStyle(WF.danger)
                    }
                }
                Section {
                    Button { newName = ""; naming = true } label: {
                        Label("New collection", systemImage: "plus").font(.system(size: 16, weight: .semibold))
                            .foregroundStyle(WF.ink)
                    }
                }
            }
            .scrollContentBackground(.hidden)
            .background(WF.canvas)
            .navigationTitle("Add to collection").navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() }.fontWeight(.semibold) } }
            .alert("New collection", isPresented: $naming) {
                TextField("Name", text: $newName)
                Button("Cancel", role: .cancel) {}
                Button("Create") { create() }
            } message: {
                Text("“\(recipeTitle)” goes in it.")
            }
            .task { await load() }
        }
        .presentationDetents([.medium, .large])
    }

    private func load() async {
        do { collections = try await api.collections() } catch { loadFailed = true }
        loading = false
    }

    private func toggle(_ id: String) {
        Task {
            guard let recipeId else { return await picks.toggle(id, send: nil) }
            await picks.toggle(id) { adding in
                if adding { try await api.addToCollection(id: id, recipeIds: [recipeId]) }
                else { try await api.removeFromCollection(id: id, body: CollectionMembership.body(recipeId: recipeId)) }
            }
        }
    }

    private func create() {
        let name = newName.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !name.isEmpty else { return }
        Task {
            do {
                let c = try await api.createCollection(name: name)
                collections.append(c)
                collections.sort { $0.name.localizedCaseInsensitiveCompare($1.name) == .orderedAscending }
                toggle(c.id)
            } catch {
                picks.failed = true
            }
        }
    }
}

// MARK: - edit pairings

/// iPad shows the mock's centered sheet; iPhone (no mock) gets the same content as a
/// full-height sheet. Swipe-to-dismiss is off while there are unsaved changes; the close
/// button discards them, Done saves.
struct EditPairingsSheet: View {
    let recipeTitle: String
    let onSaved: (WaffledAPI.RecipePairingsDTO) -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var draft: PairingDraft
    private let suggestions: [WaffledAPI.CookbookRecipeCard]
    @State private var query = ""
    @State private var results: [WaffledAPI.CookbookRecipeCard] = []
    @State private var searching = false
    @State private var saving = false
    @State private var failed = false

    private let api = WaffledAPI()

    init(recipeId: String, recipeTitle: String, pairings: WaffledAPI.RecipePairingsDTO,
         onSaved: @escaping (WaffledAPI.RecipePairingsDTO) -> Void) {
        self.recipeTitle = recipeTitle
        self.onSaved = onSaved
        suggestions = pairings.suggestions
        _draft = State(initialValue: PairingDraft(recipeId: recipeId, pairings: pairings.pairings))
    }

    private var trimmedQuery: String { query.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 22) {
                    VStack(alignment: .leading, spacing: 6) {
                        Text("Pairs well with").font(WF.serif(26, .bold)).foregroundStyle(WF.ink)
                        Text("Shown as suggestions when you build a meal around \(recipeTitle). Nothing is added to a meal until you pick it.")
                            .font(.system(size: 14)).foregroundStyle(WF.ink2).fixedSize(horizontal: false, vertical: true)
                    }

                    VStack(alignment: .leading, spacing: 4) {
                        SectionLabel(text: "Your pairings")
                        if draft.items.isEmpty {
                            Text("Nothing paired yet. Search below for a recipe, or add a tag like “Green veg”.")
                                .font(.system(size: 14)).foregroundStyle(WF.ink3).padding(.vertical, 8)
                        }
                        ForEach(draft.items) { item in
                            pairingRow(item)
                            Divider().background(WF.hair)
                        }
                    }

                    searchField

                    if trimmedQuery.isEmpty {
                        suggestionsSection
                    } else {
                        resultsSection
                    }

                    if failed {
                        Text("Couldn’t save your pairings. Try again.").font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.danger)
                    }
                }
                .padding(24)
            }
            .scrollDismissesKeyboard(.interactively)
            .background(WF.card)
            .safeAreaInset(edge: .bottom) {
                HStack {
                    Spacer()
                    WaffledActionPill(label: saving ? "Saving…" : "Done", prominent: true) { done() }
                        .disabled(saving)
                }
                .padding(.horizontal, 24).padding(.vertical, 12)
                .background(WF.card)
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button { dismiss() } label: { Image(systemName: "xmark") }
                        .accessibilityLabel(draft.isDirty ? "Discard changes" : "Close")
                }
            }
            .task(id: trimmedQuery) { await search(trimmedQuery) }
        }
        .interactiveDismissDisabled(draft.isDirty)
        .presentationDetents([.large])
    }

    // MARK: rows

    private func pairingRow(_ item: PairingDraft.Item) -> some View {
        HStack(spacing: 14) {
            switch item {
            case .recipe(let r):
                thumb(r)
                rowText(r.title, subtitle: "Recipe · \((r.course ?? "main").capitalized)")
            case .tag(let t):
                Image(systemName: "tag").font(.system(size: 18, weight: .semibold)).foregroundStyle(WF.ink2)
                    .frame(width: 52, height: 52).background(WF.panel)
                    .clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
                rowText(t, subtitle: "Tag · any recipe tagged \(t.lowercased())")
            }
            Spacer(minLength: 8)
            Button { withAnimation { draft.remove(item.id) } } label: {
                Image(systemName: "xmark").font(.system(size: 14, weight: .bold)).foregroundStyle(WF.ink)
                    .frame(width: 44, height: 44).background(WF.card).clipShape(Circle())
                    .overlay(Circle().strokeBorder(WF.hair, lineWidth: 1))
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Remove")
        }
        .padding(.vertical, 8)
    }

    private func thumb(_ r: WaffledAPI.CookbookRecipeCard) -> some View {
        FoodTile(tile: CollageTile(emoji: r.emoji, imageUrl: r.imageUrl, course: r.course), emojiSize: 26)
            .frame(width: 52, height: 52)
            .clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
    }

    private func rowText(_ title: String, subtitle: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            Text(title).font(.system(size: 16, weight: .semibold)).foregroundStyle(WF.ink).lineLimit(1)
            Text(subtitle).font(.system(size: 13)).foregroundStyle(WF.ink2).lineLimit(2)
        }
    }

    private func addButton(_ action: @escaping () -> Void) -> some View {
        Button { withAnimation { action() } } label: {
            Label("Add", systemImage: "plus").font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
                .padding(.horizontal, 14).frame(minHeight: 44)
                .background(WF.card).clipShape(Capsule())
                .overlay(Capsule().strokeBorder(WF.hair, lineWidth: 1))
        }
        .buttonStyle(.plain)
    }

    private var searchField: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").foregroundStyle(WF.ink3)
            TextField("Add a recipe or a tag…", text: $query)
                .font(.system(size: 16)).autocorrectionDisabled().submitLabel(.done)
                .onSubmit { if results.isEmpty, let t = draft.tagOffer(for: query) { draft.addTag(t); query = "" } }
            if !query.isEmpty {
                Button { query = "" } label: { Image(systemName: "xmark.circle.fill").foregroundStyle(WF.ink3) }
                    .buttonStyle(.plain).accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 16).frame(minHeight: 50)
        .background(WF.card2).clipShape(Capsule())
        .overlay(Capsule().strokeBorder(WF.hair, lineWidth: 1))
    }

    @ViewBuilder private var suggestionsSection: some View {
        let list = draft.available(suggestions)
        if !list.isEmpty {
            VStack(alignment: .leading, spacing: 4) {
                SectionLabel(text: "Cooked with it before")
                ForEach(list) { s in
                    HStack(spacing: 14) {
                        thumb(s)
                        rowText(s.title, subtitle: ["On the same night before", draft.coveredBy(s).map { "already covered by \($0)" }]
                            .compactMap { $0 }.joined(separator: " · "))
                        Spacer(minLength: 8)
                        addButton { draft.addRecipe(s) }
                    }
                    .padding(.vertical, 8)
                    Divider().background(WF.hair)
                }
            }
        }
    }

    @ViewBuilder private var resultsSection: some View {
        VStack(alignment: .leading, spacing: 4) {
            if let tag = draft.tagOffer(for: query) {
                HStack(spacing: 14) {
                    Image(systemName: "tag").font(.system(size: 18, weight: .semibold)).foregroundStyle(WF.ink2)
                        .frame(width: 52, height: 52).background(WF.panel)
                        .clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
                    rowText("Add tag “\(tag)”", subtitle: "Any recipe tagged \(tag.lowercased()) goes with this")
                    Spacer(minLength: 8)
                    addButton { draft.addTag(tag); query = "" }
                }
                .padding(.vertical, 8)
                Divider().background(WF.hair)
            }
            let list = draft.available(results)
            if searching && list.isEmpty {
                ProgressView().frame(maxWidth: .infinity).padding(.vertical, 12)
            }
            ForEach(list.prefix(12)) { r in
                HStack(spacing: 14) {
                    thumb(r)
                    rowText(r.title, subtitle: CookbookFormat.meta(minutes: r.totalMinutes, cookedCount: r.cookedCount))
                    Spacer(minLength: 8)
                    addButton { draft.addRecipe(r); query = "" }
                }
                .padding(.vertical, 8)
                Divider().background(WF.hair)
            }
        }
    }

    // MARK: actions

    private func search(_ q: String) async {
        guard !q.isEmpty else { results = []; return }
        searching = true
        try? await Task.sleep(for: .milliseconds(250))
        guard !Task.isCancelled else { return }
        let found = try? await api.cookbookBrowse(set: .recipes, query: q, sort: nil, filters: CookbookFilters())
        guard !Task.isCancelled else { return }
        results = (found?.items ?? []).compactMap { if case .recipe(let r) = $0 { return r } else { return nil } }
        searching = false
    }

    private func done() {
        guard draft.isDirty else { dismiss(); return }
        saving = true
        failed = false
        Task {
            do {
                let saved = try await api.savePairings(recipeId: draft.recipeId, body: draft.body)
                onSaved(saved)
                dismiss()
            } catch {
                failed = true
            }
            saving = false
        }
    }
}
