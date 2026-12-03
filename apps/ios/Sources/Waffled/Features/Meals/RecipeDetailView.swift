import SwiftUI

/// Full-screen recipe detail (Cookbook redesign, PR C): a full-width photo header, a
/// full-bleed title band with Mark cooked / Add to collection / Start cooking, then the
/// ingredients (servings + US/Metric), method, your notes + cook log, "Pairs well with"
/// and "Meals that include this". Two columns from ~900pt wide (`RecipeDetailLayout`).
/// Hosted by four navigation stacks (Meals, Family hub, Kiosk cover, plan previews), so
/// it pushes with destination links, never `MealsRoute` values.
struct RecipeDetailView: View {
    let model: RecipesModel
    @Environment(\.dismiss) private var dismiss
    @Environment(\.horizontalSizeClass) private var hSize
    /// Cook Mode is presented from the app root off this store (so it survives
    /// backgrounding); the Cook button just hands it the loaded recipe.
    @Environment(CookSessionStore.self) private var cook
    /// The US / Metric choice, per device; empty until someone flips it.
    @AppStorage(RecipeUnits.storageKey) private var storedUnits = ""

    @State private var recipe: WaffledAPI.RecipeSummary
    @State private var ingredients: [WaffledAPI.RecipeIngredientDTO] = []
    /// The system most ingredients are written in, worked out once per load.
    @State private var writtenSystem: MeasureSystem = .us
    /// Real pantry-matched on-hand from the server — nil when the pantry module is off
    /// (make no claim at all) or before the detail has loaded.
    @State private var onHand: WaffledAPI.OnHandCount?
    /// The ingredients that will actually land on the grocery list. With the pantry ON
    /// this is the *unmatched* subset, which cannot be derived from `ingredients`.
    @State private var toBuyNames: [String] = []
    /// nil means the server never sent counts at all (it predates them) — distinct from
    /// "sent zero", so the banner can fall back instead of claiming nothing is needed.
    @State private var toBuy: Int?
    @State private var steps: [WaffledAPI.RecipeStepDTO] = []
    /// nil until loaded, and stays nil on a server without the cook log / pairings, which
    /// hides those sections rather than showing an error.
    @State private var cooks: [WaffledAPI.RecipeCookDTO]?
    @State private var pairings: WaffledAPI.RecipePairingsDTO?
    @State private var loading = true
    @State private var error = false
    @State private var servings: Int?
    @State private var cookedMessage: String?
    @State private var confirmingDelete = false
    @State private var confirmingDiscard = false
    @State private var tagsExpanded = false
    @State private var groceryBusy = false
    /// Presents the "add all / pick specific ingredients" sheet.
    @State private var pickingGrocery = false
    /// Local check-off (like the web) — tick ingredients as you shop/cook; not persisted.
    @State private var checkedIngredients: Set<String> = []
    @State private var scheduling = false
    @State private var userNotesDraft = ""
    @State private var editing = false
    @State private var stepNoteEdit: StepNoteEdit?
    @State private var subEdit: SubEdit?
    @State private var cookSheet: CookSheet?
    /// Pantry matches found while the rate-and-note sheet was up; shown once it closes,
    /// since a second sheet can't present over the first.
    @State private var pendingPantry: [WaffledAPI.RecipeMatch]?
    @State private var cookMatches: [WaffledAPI.RecipeMatch] = []
    @State private var showCookSheet = false
    @State private var addingToCollection = false
    @State private var editingPairings = false
    /// Compiled-on-tap markdown share (written to a temp `.md` file so the share sheet
    /// offers Messages / Mail / Save to Files with a real attachment). Fetched lazily.
    @State private var shareItem: RecipeSharePayload?
    @State private var sharePreparing = false
    /// Non-nil ⇒ the Meal Builder is up, seeded with this recipe.
    @State private var buildingMeal: MealBuilderStart?
    @State private var width: CGFloat = 0
    @State private var titleInBar = false

    private let api = WaffledAPI()

    /// When true, jump straight into Cook Mode once the steps load (the iPad Today
    /// card's "Cook Mode" button uses this). Default false — normal callers unaffected.
    let autoCook: Bool
    /// The planned night Cook mode was started for, so Mark cooked logs that night.
    let cookEntryId: String?

    init(summary: WaffledAPI.RecipeSummary, model: RecipesModel, autoCook: Bool = false, cookEntryId: String? = nil) {
        self.model = model
        self.autoCook = autoCook
        self.cookEntryId = cookEntryId
        _recipe = State(initialValue: summary)
        _userNotesDraft = State(initialValue: summary.userNotes ?? "")
    }

    private var r: WaffledAPI.RecipeSummary { recipe }
    private var baseServings: Int { max(1, r.servings ?? 4) }
    private var currentServings: Int { servings ?? baseServings }
    private var ratio: Double { Double(currentServings) / Double(baseServings) }
    private var units: MeasureSystem { MeasureSystem(rawValue: storedUnits) ?? writtenSystem }

    private var isWide: Bool { width >= RecipeDetailLayout.twoColumnMinWidth }
    private var compactActions: Bool { hSize == .compact }
    private var edge: CGFloat { CookbookLayout.edge(for: width) }
    private var photoHeight: CGFloat { width < CookbookLayout.compactLimit ? 250 : 320 }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 0) {
                photoHeader
                titleBand
                sections.padding(.horizontal, edge).padding(.top, 20)
            }
            .padding(.bottom, WF.tabBarClearance)
        }
        // The photo runs under the (transparent at rest) navigation bar, which keeps the
        // system back button, swipe-back and the Kiosk cover's own close button.
        .ignoresSafeArea(edges: .top)
        .background(WF.canvas)
        .onGeometryChange(for: CGFloat.self) { $0.size.width } action: { width = $0 }
        .onScrollGeometryChange(for: Bool.self) { $0.contentOffset.y > photoHeight } action: { _, past in
            titleInBar = past
        }
        .navigationTitle(r.title)
        .navigationBarTitleDisplayMode(.inline)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Text(r.title).font(.system(size: 16, weight: .semibold)).foregroundStyle(WF.ink)
                    .lineLimit(1).opacity(titleInBar ? 1 : 0)
            }
            ToolbarItemGroup(placement: .topBarTrailing) { topActions }
        }
        .task {
            await loadDetail()
            // Feeds the library's "Recently viewed" rail. Genuinely fire-and-forget:
            // detached, so an unreachable API can't hold Cook Mode below behind a
            // URLSession timeout on a request whose result nobody waits for. Once per
            // visit — `.task` is keyed to this view's lifetime, so an edit that
            // reloads the detail doesn't count as looking at it again.
            Task { await api.recordRecipeView(id: recipe.id) }
            if autoCook, !steps.isEmpty { startCookMode() }
        }
        // Separate so the cook log and pairings never hold up autoCook.
        .task { await loadCookbookExtras() }
        .fullScreenCover(item: $buildingMeal, onDismiss: { Task { await loadDetail() } }) { start in
            NavigationStack { MealBuilderView(start: start, recipes: model) }
        }
        .fullScreenCover(isPresented: $editing) {
            RecipeEditorView(mode: .edit(WaffledAPI.RecipeDetailDTO(recipe: recipe, ingredients: ingredients, steps: steps))) { updated in
                apply(updated)
                Task { await loadDetail() }
            }
        }
        .confirmationDialog("Delete this recipe?", isPresented: $confirmingDelete, titleVisibility: .visible) {
            Button("Delete recipe", role: .destructive) { deleteRecipe() }
            Button("Cancel", role: .cancel) {}
        } message: {
            Text("This removes “\(r.title)” from your recipe library. This can’t be undone.")
        }
        .confirmationDialog("Discard this recipe?", isPresented: $confirmingDiscard, titleVisibility: .visible) {
            Button("Discard", role: .destructive) { deleteRecipe() }
            Button("Keep it", role: .cancel) {}
        } message: {
            Text("“\(r.title)” leaves your To try shelf and your cookbook.")
        }
        .sheet(item: $stepNoteEdit) { edit in
            StepNoteSheet(stepNumber: edit.step, note: noteFor(edit.step)) { text in
                saveStepNote(step: edit.step, note: text)
            }
        }
        .sheet(item: $subEdit) { edit in
            IngredientSubSheet(ingredientName: edit.name, sub: edit.current) { text in
                saveSub(name: edit.name, value: text)
            }
        }
        .sheet(item: $cookSheet, onDismiss: showPendingPantry) { sheet in
            switch sheet {
            case .log:
                RateAndNoteSheet(recipeTitle: r.title, mode: .log, draft: CookDraft(date: Date())) { await logCook($0) }
            case .edit(let c):
                RateAndNoteSheet(recipeTitle: r.title, mode: .edit, draft: CookDraft(cook: c),
                                 onSave: { await editCook(c.id, $0) }, onDelete: { await deleteCook(c.id) })
            }
        }
        .sheet(isPresented: $showCookSheet) {
            CookConfirmSheet(title: recipe.title, matches: cookMatches) { n in
                if n > 0 { withAnimation { cookedMessage = "Marked as cooked — pantry updated." } }
            }
        }
        .sheet(isPresented: $addingToCollection) {
            AddToCollectionSheet(recipeId: recipe.id, recipeTitle: r.title, selected: r.collectionIds ?? []) { ids in
                recipe.collectionIds = ids
            }
        }
        .sheet(isPresented: $editingPairings) {
            if let pairings {
                EditPairingsSheet(recipeId: recipe.id, recipeTitle: r.title, pairings: pairings) { saved in
                    self.pairings = saved
                }
            }
        }
        .sheet(item: $shareItem) { payload in
            RecipeShareSheet(items: [payload.url])
        }
        .sheet(isPresented: $scheduling) {
            RecipeScheduleSheet(title: r.title, recipeId: recipe.id, onScheduled: { label in
                withAnimation { cookedMessage = "Scheduled for \(label)." }
            })
            .presentationDetents([.medium, .large])
        }
        .sheet(isPresented: $pickingGrocery) {
            RecipeGrocerySheet(title: r.title, ingredients: ingredients, ratio: ratio) { ids in
                addRecipeToGrocery(ingredientIds: ids)
            }
            // Full height only: it's a scrolling ingredient list with a pinned Add
            // button, and the half detent showed ~3 rows before you had to drag it up.
            .presentationDetents([.large])
        }
    }

    // MARK: top actions

    /// iPad: five icon buttons. iPhone: favorite + a "more" menu holding the rest.
    @ViewBuilder private var topActions: some View {
        ForEach(RecipeDetailLayout.topActions(compact: compactActions), id: \.self) { action in
            switch action {
            case .favorite:
                Button { toggleFavorite() } label: {
                    Image(systemName: r.isFavorite ? "heart.fill" : "heart")
                        .foregroundStyle(r.isFavorite ? WF.primary : WF.ink)
                }
                .accessibilityLabel(r.isFavorite ? "Unfavorite" : "Favorite")
            case .grocery:
                // Disabled until the ingredients land: the sheet builds its whole state
                // from `ingredients` at init. See `RecipeGroceryPick.canAdd`.
                Button { pickingGrocery = true } label: { Image(systemName: "cart.badge.plus").foregroundStyle(WF.ink) }
                    .disabled(!RecipeGroceryPick.canAdd(ingredients))
                    .accessibilityLabel("Add to grocery list")
            case .edit:
                Button { editing = true } label: { Image(systemName: "pencil").foregroundStyle(WF.ink) }
                    .accessibilityLabel("Edit recipe")
            case .schedule:
                Button { scheduling = true } label: { Image(systemName: "calendar").foregroundStyle(WF.ink) }
                    .accessibilityLabel("Schedule")
            case .share:
                Button { prepareShare() } label: { Image(systemName: "square.and.arrow.up").foregroundStyle(WF.ink) }
                    .disabled(sharePreparing)
                    .accessibilityLabel("Share recipe")
            case .more:
                Menu {
                    Button { pickingGrocery = true } label: { Label("Add to grocery list", systemImage: "cart.badge.plus") }
                        .disabled(!RecipeGroceryPick.canAdd(ingredients))
                    Button { editing = true } label: { Label("Edit recipe", systemImage: "pencil") }
                    Button { scheduling = true } label: { Label("Schedule…", systemImage: "calendar") }
                    Button { prepareShare() } label: {
                        Label(sharePreparing ? "Preparing…" : "Share recipe", systemImage: "square.and.arrow.up")
                    }
                    .disabled(sharePreparing)
                    Button(role: .destructive) { confirmingDelete = true } label: {
                        Label("Delete recipe", systemImage: "trash")
                    }
                } label: { Image(systemName: "ellipsis").foregroundStyle(WF.ink) }
                .accessibilityLabel("More")
            }
        }
    }

    // MARK: header + title band

    private var photoHeader: some View {
        // CachedImage resolves the (often server-relative) image URL via MediaURL — a raw
        // URL(string:) can't load an uploaded "/media/…" path. Placeholder = the gradient
        // + emoji, shown until/unless a real photo loads.
        CachedImage(r.imageUrl, contentMode: .fill) {
            ZStack {
                RecipeGradient.forCategory(r.category)
                Text(r.emoji ?? RecipeGradient.emoji(r.category)).font(.system(size: 84))
            }
        }
        .frame(height: photoHeight).frame(maxWidth: .infinity).clipped()
    }

    private var titleBand: some View {
        FullBleedBand(horizontalPadding: edge) {
            VStack(alignment: .leading, spacing: 16) {
                if let band = RecipeDetailCopy.toTry(toTry: r.toTry, cookedCount: r.cookedCount) {
                    toTryBand(band)
                }
                if isWide {
                    HStack(alignment: .bottom, spacing: 20) {
                        titleBlock
                        Spacer(minLength: 12)
                        HStack(spacing: 10) {
                            markCookedButton
                            collectionButton
                            if !steps.isEmpty { startCookingButton(fullWidth: false) }
                        }
                    }
                } else {
                    titleBlock
                    VStack(spacing: 10) {
                        if !steps.isEmpty { startCookingButton(fullWidth: true) }
                        HStack(spacing: 10) {
                            markCookedButton
                            collectionButton
                        }
                    }
                }
                if let msg = cookedMessage {
                    Text(msg).font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.primaryD)
                }
            }
        }
    }

    private var titleBlock: some View {
        VStack(alignment: .leading, spacing: 8) {
            tagsSection
            Text(r.title).font(WF.serif(isWide ? 34 : 28, .bold)).foregroundStyle(WF.ink)
                .fixedSize(horizontal: false, vertical: true)
            ChipFlow(spacing: 12, lineSpacing: 4) {
                ForEach(RecipeTitleMeta.parts(servings: baseServings, minutes: r.totalTimeMinutes,
                                              cookedCount: r.cookedCount,
                                              // The log's newest day, so a backdated cook reads the same in both places.
                                              lastCooked: cooks?.first?.dateLabel ?? CookLogFormat.lastCooked(r.lastCookedAt),
                                              ratings: r.ratings), id: \.self) { part in
                    HStack(spacing: 3) {
                        if part.hasPrefix("Taste") {
                            Image(systemName: "star.fill").font(.system(size: 11)).foregroundStyle(WF.gold)
                        }
                        Text(part)
                    }
                    .font(.system(size: 14)).foregroundStyle(WF.ink2)
                }
            }
        }
    }

    private var markCookedButton: some View {
        WaffledActionPill(label: "Mark cooked", systemImage: "checkmark", fullWidth: !isWide) { cookSheet = .log }
    }

    private var collectionButton: some View {
        WaffledActionPill(label: "Add to collection", fullWidth: !isWide) { addingToCollection = true }
    }

    /// The page's one coral action.
    private func startCookingButton(fullWidth: Bool) -> some View {
        WaffledActionPill(label: "Start cooking", systemImage: "play.fill", prominent: true, fullWidth: fullWidth) {
            startCookMode()
        }
    }

    private func toTryBand(_ band: RecipeDetailCopy.Band) -> some View {
        HStack(alignment: .center, spacing: 12) {
            Image(systemName: "tray.and.arrow.down").font(.system(size: 18, weight: .semibold)).foregroundStyle(WF.warn)
            VStack(alignment: .leading, spacing: 2) {
                Text(band.title).font(.system(size: 15, weight: .bold)).foregroundStyle(WF.ink)
                Text(band.body).font(.system(size: 13)).foregroundStyle(WF.ink2).fixedSize(horizontal: false, vertical: true)
            }
            Spacer(minLength: 8)
            WaffledPillButton(label: "Keep", tint: WF.success, filled: true) { keepToTry() }
            WaffledPillButton(label: "Discard", tint: WF.danger) { confirmingDiscard = true }
        }
        .padding(12)
        .background(WF.warnT).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
    }

    /// Progressive disclosure: show 3 tags + a "+N more" toggle, with #hashtags on a
    /// quiet muted line beneath — so the tags stop shouting over the recipe.
    @ViewBuilder private var tagsSection: some View {
        let all = chipTags
        let shown = tagsExpanded ? all : Array(all.prefix(4))
        let overflow = all.count - shown.count
        if !all.isEmpty || !hashtags.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                if !all.isEmpty {
                    ChipFlow(spacing: 7, lineSpacing: 7) {
                        ForEach(shown) { TagChip(chip: $0) }
                        if overflow > 0 || tagsExpanded {
                            Button { withAnimation(.easeInOut(duration: 0.2)) { tagsExpanded.toggle() } } label: {
                                Text(tagsExpanded ? "Show less" : "+\(overflow) more")
                                    .font(.system(size: 12.5, weight: .semibold)).foregroundStyle(WF.ink3)
                                    .padding(.horizontal, 11).padding(.vertical, 6)
                                    .overlay(Capsule().strokeBorder(style: StrokeStyle(lineWidth: 1.5, dash: [3, 3]))
                                        .foregroundStyle(WF.hair))
                            }.buttonStyle(.plain)
                        }
                    }
                }
                if !hashtags.isEmpty {
                    Text(hashtags.map { "#\($0)" }.joined(separator: " · "))
                        .font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ink3)
                        .fixedSize(horizontal: false, vertical: true)
                }
            }
        }
    }

    // MARK: sections

    @ViewBuilder private var sections: some View {
        if loading && ingredients.isEmpty && steps.isEmpty {
            WaffledLoading(top: 30).frame(maxWidth: .infinity)
        } else if error {
            Text("Couldn’t load this recipe.").font(.system(size: 14)).foregroundStyle(WF.ink3)
                .frame(maxWidth: .infinity).padding(.vertical, 20)
        } else {
            let plan = RecipeDetailLayout.plan(width: width)
            VStack(alignment: .leading, spacing: 28) {
                if plan.columns.count > 1 {
                    HStack(alignment: .top, spacing: 20) {
                        ForEach(plan.columns.indices, id: \.self) { i in
                            VStack(alignment: .leading, spacing: 20) {
                                ForEach(plan.columns[i], id: \.self) { section($0) }
                            }
                            // The ingredients column is the narrower one, as in the mock.
                            .frame(width: i == 0 ? max(0, (width - edge * 2 - 20) * 0.38) : nil, alignment: .top)
                            .frame(maxWidth: i == 0 ? nil : .infinity, alignment: .top)
                        }
                    }
                } else {
                    VStack(alignment: .leading, spacing: 20) {
                        ForEach(plan.columns.first ?? [], id: \.self) { section($0) }
                    }
                }
                ForEach(plan.below, id: \.self) { section($0) }
                if !compactActions {
                    // The five icons leave Delete out; on iPhone it stays in the "more" menu.
                    Button(role: .destructive) { confirmingDelete = true } label: {
                        Text("Delete recipe").font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.danger)
                            .frame(minHeight: 44)
                    }
                    .buttonStyle(.plain).frame(maxWidth: .infinity)
                }
            }
        }
    }

    @ViewBuilder private func section(_ s: RecipeDetailLayout.Section) -> some View {
        switch s {
        case .ingredients:
            if !ingredients.isEmpty {
                ingredientsCard
                onHandBanner
            }
        case .method: if !steps.isEmpty { methodCard }
        case .notes: notesCard
        case .pairings: pairingsSection
        case .meals: mealsSection
        }
    }

    private var ingredientsCard: some View {
        WaffledCard(padding: 20) {
            VStack(alignment: .leading, spacing: 12) {
                HStack {
                    Text("Ingredients").font(.system(size: 20, weight: .bold)).foregroundStyle(WF.ink)
                    Spacer(minLength: 8)
                    ServingsStepper(value: currentServings) { servings = $0 }
                }
                ForEach(ingredients) { ing in
                    ingredientRow(ing)
                    if ing.id != ingredients.last?.id { Divider().background(WF.hair) }
                }
                HStack {
                    Text("Amounts follow servings").font(.system(size: 13)).foregroundStyle(WF.ink2)
                    Spacer(minLength: 8)
                    WaffledPillSwitch(options: MeasureSystem.allCases.map { ($0, $0.label) },
                                      selection: Binding(get: { units }, set: { storedUnits = $0.rawValue }))
                }
                .padding(.top, 6)
            }
        }
    }

    private func ingredientRow(_ ing: WaffledAPI.RecipeIngredientDTO) -> some View {
        let sub = subFor(ing)
        let checked = checkedIngredients.contains(ing.id)
        return HStack(alignment: .top, spacing: 11) {
            Button { toggleChecked(ing.id) } label: {
                Image(systemName: checked ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 20)).foregroundStyle(checked ? WF.primary : WF.ink3.opacity(0.55))
            }
            .buttonStyle(.plain)
            // Tapping the amount/name also toggles — bigger target, like the web row.
            Button { toggleChecked(ing.id) } label: {
                HStack(alignment: .top, spacing: 12) {
                    Text(RecipeUnits.format(ing.amount, unit: ing.unit, ratio: ratio, system: units))
                        .font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink)
                        .frame(width: 70, alignment: .leading)
                    VStack(alignment: .leading, spacing: 3) {
                        nameText(ing).font(.system(size: 15))
                            .strikethrough(checked, color: WF.ink3)
                            .fixedSize(horizontal: false, vertical: true)
                        if let sub {
                            Text("Swap: \(sub)").font(.system(size: 13, weight: .medium)).foregroundStyle(WF.ink2)
                        }
                    }
                    Spacer(minLength: 0)
                }
                .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            Button { subEdit = SubEdit(name: ing.name, current: sub) } label: {
                Image(systemName: "arrow.left.arrow.right")
                    .font(.system(size: 12, weight: .bold))
                    .foregroundStyle(sub != nil ? WF.ai : WF.ink3)
                    .frame(width: 30, height: 30)
                    .background(sub != nil ? WF.ai.opacity(0.12) : WF.panel)
                    .clipShape(Circle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel("Swap \(ing.name)")
        }
        .opacity(checked ? 0.6 : 1)
    }

    private func toggleChecked(_ id: String) {
        if checkedIngredients.contains(id) { checkedIngredients.remove(id) }
        else { checkedIngredients.insert(id) }
    }

    private func nameText(_ ing: WaffledAPI.RecipeIngredientDTO) -> Text {
        guard let note = ing.prepNote, !note.isEmpty else { return Text(ing.name).foregroundStyle(WF.ink) }
        return Text("\(Text(ing.name).foregroundStyle(WF.ink))\(Text(", \(note)").foregroundStyle(WF.ink2))")
    }

    /// One quiet line in card tone: how many are on hand + what's missing, with a single
    /// "Add to grocery" action for the rest — instead of a loud two-line block.
    private var onHandBanner: some View {
        // See `OnHandBanner` for why the count must come from the server rather than
        // from `isStaple` (the rule is tested there).
        let copy = OnHandBanner.copy(onHand: onHand, toBuy: toBuy, toBuyNames: toBuyNames,
                                     nonStapleNames: ingredients.filter { !$0.isStaple }.map(\.name))
        return HStack(spacing: 11) {
            ZStack {
                Circle().fill(WF.ai)
                Image(systemName: "sparkles").font(.system(size: 13, weight: .bold)).foregroundStyle(.white)
            }
            .frame(width: 28, height: 28)
            (Text(copy.lead ?? "").font(.system(size: 13, weight: .heavy)).foregroundStyle(WF.ai)
                + Text(copy.tail).font(.system(size: 13, weight: .medium)).foregroundStyle(WF.ink2))
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 8)
            if copy.showsAddButton {
                Button { pickingGrocery = true } label: {
                    Text("Add to grocery")
                        .font(.system(size: 12.5, weight: .heavy)).foregroundStyle(WF.primaryD)
                }
                .buttonStyle(.plain)
            }
        }
        .padding(13)
        .background(WF.card2).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous).strokeBorder(WF.hair, lineWidth: 1))
    }

    private var methodCard: some View {
        WaffledCard(padding: 20) {
            VStack(alignment: .leading, spacing: 0) {
                Text("Method").font(.system(size: 20, weight: .bold)).foregroundStyle(WF.ink).padding(.bottom, 6)
                ForEach(steps) { step in
                    HStack(alignment: .top, spacing: 14) {
                        Text("\(step.stepNumber)").font(.system(size: 15, weight: .bold)).foregroundStyle(WF.ink)
                            .frame(width: 32, height: 32).background(WF.panel).clipShape(Circle())
                        VStack(alignment: .leading, spacing: 9) {
                            Text(step.instruction).font(.system(size: 16)).foregroundStyle(WF.ink)
                                .fixedSize(horizontal: false, vertical: true)
                            if !step.ingredients.isEmpty || (step.timerSeconds ?? 0) > 0 {
                                // The ingredient tags are the old "Uses:" line, with amounts
                                // that follow the servings stepper and the unit switch.
                                ChipFlow(spacing: 6, lineSpacing: 6) {
                                    ForEach(step.ingredients.indices, id: \.self) { i in
                                        Pill(text: StepChipText.label(step.ingredients[i], ingredients: ingredients,
                                                                      ratio: ratio, system: units))
                                    }
                                    if let secs = step.timerSeconds, secs > 0 {
                                        TimerPill(text: RecipeDetailCopy.timerLabel(secs))
                                    }
                                }
                            }
                            if let note = noteFor(step.stepNumber) {
                                Text("📝 \(note)").font(.system(size: 13)).foregroundStyle(WF.ink2)
                            }
                            Button { stepNoteEdit = StepNoteEdit(step: step.stepNumber) } label: {
                                Text(noteFor(step.stepNumber) == nil ? "＋ Add note" : "Edit note")
                                    .font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ai)
                            }
                            .buttonStyle(.plain)
                        }
                    }
                    .padding(.vertical, 14)
                    if step.id != steps.last?.id { Divider().background(WF.hair) }
                }
            }
        }
    }

    private var notesCard: some View {
        WaffledCard(padding: 20) {
            VStack(alignment: .leading, spacing: 10) {
                VStack(alignment: .leading, spacing: 2) {
                    Text("Your notes").font(.system(size: 20, weight: .bold)).foregroundStyle(WF.ink)
                    Text("Kept with this recipe").font(.system(size: 13)).foregroundStyle(WF.ink2)
                }
                ZStack(alignment: .topLeading) {
                    if userNotesDraft.isEmpty {
                        Text("e.g. doubles well · use less salt · the kids love this one…")
                            .font(.system(size: 15)).foregroundStyle(WF.ink3)
                            .padding(.horizontal, 5).padding(.vertical, 8)
                    }
                    TextEditor(text: $userNotesDraft).font(.system(size: 15)).foregroundStyle(WF.ink)
                        .frame(minHeight: 70).scrollContentBackground(.hidden)
                }
                .padding(.horizontal, 9).padding(.vertical, 3)
                .wfField(fill: WF.card2)

                if userNotesDraft != (r.userNotes ?? "") {
                    // Not coral: Start cooking is the page's one primary action.
                    WaffledPillButton(label: "Save notes", tint: WF.ink) { saveNotes() }
                }

                if let recipeNotes = r.notes, !recipeNotes.isEmpty {
                    DisclosureGroup {
                        Text(recipeNotes).font(.system(size: 13)).foregroundStyle(WF.ink2)
                            .frame(maxWidth: .infinity, alignment: .leading).padding(.top, 4)
                    } label: {
                        Text("Recipe notes (from the source)").font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink2)
                    }
                    .tint(WF.ink2)
                }

                if let cooks {
                    SectionLabel(text: "Cook log").padding(.top, 8)
                    if cooks.isEmpty {
                        Text("Nothing logged yet. Mark cooked adds a line here.")
                            .font(.system(size: 13)).foregroundStyle(WF.ink3)
                    }
                    ForEach(cooks) { c in cookRow(c) }
                }
            }
        }
    }

    private func cookRow(_ c: WaffledAPI.RecipeCookDTO) -> some View {
        Button { cookSheet = .edit(c) } label: {
            HStack(alignment: .top, spacing: 8) {
                VStack(alignment: .leading, spacing: 2) {
                    Text([c.dateLabel, c.note].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "))
                        .font(.system(size: 14)).foregroundStyle(WF.ink2)
                        .multilineTextAlignment(.leading).fixedSize(horizontal: false, vertical: true)
                    if let line = c.ratingsLine {
                        Text(line).font(.system(size: 12.5, weight: .medium)).foregroundStyle(WF.ink3)
                    }
                }
                Spacer(minLength: 8)
                Image(systemName: "pencil").font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ink3)
            }
            .frame(minHeight: 44).contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityHint("Edit or delete this cook")
    }

    // MARK: pairings + meals

    private var cardWidth: CGFloat { CookbookLayout.recipeCardWidth(width: width) }
    private var mealCardWidth: CGFloat { CookbookLayout.mealCardWidth(width: width) }

    @ViewBuilder private var pairingsSection: some View {
        if let pairings {
            VStack(alignment: .leading, spacing: 12) {
                ShelfRowHeader(title: "Pairs well with", linkLabel: compactActions ? "Edit" : "Edit pairings") {
                    editingPairings = true
                }
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(alignment: .top, spacing: CookbookLayout.gap) {
                        ForEach(pairings.pairings) { p in
                            if let card = p.recipe {
                                NavigationLink {
                                    RecipeDetailView(summary: card.summary, model: model)
                                } label: {
                                    CookbookRecipeTile(card: card, imageHeight: 120).frame(width: cardWidth)
                                }
                                .buttonStyle(.plain)
                            } else if let tag = p.tag {
                                tagTile(tag).frame(width: cardWidth)
                            }
                        }
                        if pairings.pairings.isEmpty {
                            DashedAddTile(label: "Add what goes with it") { editingPairings = true }
                                .frame(width: cardWidth, height: 150)
                        }
                    }
                    .fixedSize(horizontal: false, vertical: true)
                    .padding(.vertical, 4)
                }
                .scrollClipDisabled()
            }
        }
    }

    private func tagTile(_ tag: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            ZStack {
                WF.panel
                Image(systemName: "tag").font(.system(size: 30, weight: .semibold)).foregroundStyle(WF.ink3)
            }
            .frame(height: 120)
            VStack(alignment: .leading, spacing: 5) {
                Text(tag).font(WF.serif(17)).foregroundStyle(WF.ink)
                    .lineLimit(2).frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading)
                Text("Any recipe with this tag").font(.system(size: 12.5)).foregroundStyle(WF.ink2).lineLimit(1)
                CookbookTagLine(tags: ["Tag"])
            }
            .padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 12)
        }
        .frame(maxHeight: .infinity, alignment: .top)
        .background(WF.card)
        .clipShape(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous))
        .wfShadow1()
    }

    private var mealsSection: some View {
        VStack(alignment: .leading, spacing: 12) {
            ShelfRowHeader(title: "Meals that include this")
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(alignment: .top, spacing: CookbookLayout.gap) {
                    ForEach(r.includedMeals) { m in
                        NavigationLink {
                            MealDetailView(summary: m.placeholder, recipes: model)
                        } label: {
                            CookbookMealTile(card: m, imageHeight: 120).frame(width: mealCardWidth)
                        }
                        .buttonStyle(.plain)
                    }
                    // The only way to build a meal from a recipe.
                    DashedAddTile(label: RecipeDetailCopy.mealTileLabel(course: r.course)) { buildingMeal = .around(recipe) }
                        .frame(width: r.includedMeals.isEmpty ? mealCardWidth : cardWidth)
                        .frame(minHeight: 150, maxHeight: .infinity)
                }
                .fixedSize(horizontal: false, vertical: true)
                .padding(.vertical, 4)
            }
            .scrollClipDisabled()
        }
    }

    // MARK: tag chips

    /// The displayable chips (course + New lead, then metadata + veg + dietary), most
    /// meaningful first so the ones shown before "+N more" are the useful ones. Free-text
    /// #hashtags are split out to `hashtags` and shown as a quiet line instead.
    private var chipTags: [TagChip.Chip] {
        var out: [TagChip.Chip] = []
        if let c = r.course { out.append(.init(text: c.capitalized, style: .plain)) }
        // Favorite stays the heart in the toolbar (no redundant tag); New leads the row.
        if r.cookedCount == 0 { out.append(.init(text: "🆕 New", style: .new)) }
        if let c = r.cuisine { out.append(.init(text: c, style: .plain)) }
        if let e = r.effort { out.append(.init(text: "⏱️ \(e)", style: .plain)) }
        for v in r.vegetables ?? [] { out.append(.init(text: "🥬 \(v)", style: .veg)) }
        if let c = r.collection { out.append(.init(text: "📁 \(c)", style: .collection)) }
        if let m = r.mealType { out.append(.init(text: m.replacingOccurrences(of: "-", with: " "), style: .plain)) }
        if let p = r.protein { out.append(.init(text: "🥩 \(p)", style: .plain)) }
        if let b = r.base { out.append(.init(text: "🍚 \(b)", style: .plain)) }
        if let cm = r.cookMethod { out.append(.init(text: "🍳 \(cm)", style: .plain)) }
        for d in r.dietary ?? [] { out.append(.init(text: d, style: .dietary)) }
        return out
    }

    private var hashtags: [String] { r.tags ?? [] }

    // MARK: data + actions

    private func noteFor(_ step: Int) -> String? {
        if let n = recipe.overrides?.stepNotes?[String(step)], !n.isEmpty { return n }
        return steps.first { $0.stepNumber == step }?.note
    }

    /// The current substitution for an ingredient, read from the authoritative
    /// overrides blob (keyed by the same lowercased name the server uses) so it
    /// reflects an edit immediately — and a *cleared* sub correctly shows nothing.
    private func subFor(_ ing: WaffledAPI.RecipeIngredientDTO) -> String? {
        let key = ing.name.trimmingCharacters(in: .whitespaces).lowercased()
        if let s = recipe.overrides?.subs?[key], !s.isEmpty { return s }
        return nil
    }

    private func loadDetail() async {
        loading = true
        do {
            let d = try await api.recipeDetail(id: recipe.id)
            recipe = d.recipe
            ingredients = d.ingredients
            writtenSystem = RecipeUnits.recipeSystem(d.ingredients.map(\.unit))
            steps = d.steps
            onHand = d.onHand
            toBuy = d.toBuy
            toBuyNames = d.toBuyNames ?? []
            if userNotesDraft.isEmpty { userNotesDraft = d.recipe.userNotes ?? "" }
            self.error = false
        } catch { self.error = true }
        loading = false
    }

    private func loadCookbookExtras() async {
        let api = self.api
        let id = recipe.id
        async let fetchedCooks = try? await api.recipeCooks(recipeId: id)
        async let fetchedPairings = try? await api.recipePairings(recipeId: id)
        let (c, p) = await (fetchedCooks, fetchedPairings)
        cooks = c
        pairings = p
    }

    private func toggleFavorite() {
        let next = !recipe.isFavorite
        recipe = recipe.withFavorite(next)
        Task {
            do { let updated = try await api.setRecipeFavorite(id: recipe.id, isFavorite: next); apply(updated) }
            catch { recipe = recipe.withFavorite(!next) }
        }
    }

    /// Hand the loaded recipe to the app-level cook session, which presents Cook Mode
    /// from the root (durable across backgrounding).
    private func startCookMode() {
        guard !steps.isEmpty else { return }
        cook.start(id: recipe.id, title: r.title, steps: steps, ingredients: ingredients,
                   entryId: autoCook ? cookEntryId : nil)
    }

    /// Mark cooked: log the cook, then (once the sheet is gone) offer the pantry update.
    private func logCook(_ draft: CookDraft) async -> Bool {
        do {
            let res = try await api.logCook(recipeId: recipe.id, body: draft.createBody(today: Date()))
            apply(res.recipe)
            withAnimation { cookedMessage = "Logged — nice work." }
            if let fresh = try? await api.recipeCooks(recipeId: recipe.id) { cooks = fresh }
            if draft.offersPantryUpdate(today: Date()),
               let m = try? await api.pantryForRecipe(recipeId: recipe.id), !m.isEmpty { pendingPantry = m }
            return true
        } catch {
            return false
        }
    }

    private func showPendingPantry() {
        guard let m = pendingPantry else { return }
        pendingPantry = nil
        cookMatches = m
        showCookSheet = true
    }

    private func editCook(_ cookId: String, _ draft: CookDraft) async -> Bool {
        guard let updated = try? await api.updateCook(recipeId: recipe.id, cookId: cookId, body: draft.editBody()) else {
            return false
        }
        if let fresh = try? await api.recipeCooks(recipeId: recipe.id) { cooks = fresh }
        else { cooks = cooks?.map { $0.id == cookId ? updated : $0 } }
        await loadDetail()   // the shown ratings and last-cooked date may have moved
        return true
    }

    private func deleteCook(_ cookId: String) async -> Bool {
        guard (try? await api.deleteCook(recipeId: recipe.id, cookId: cookId)) != nil else { return false }
        cooks = cooks?.filter { $0.id != cookId }
        await loadDetail()
        return true
    }

    private func keepToTry() {
        Task {
            if let updated = try? await api.setRecipeToTry(id: recipe.id, toTry: false) { apply(updated) }
        }
    }

    private func saveNotes() {
        let text = userNotesDraft
        Task {
            if let updated = try? await api.updateRecipe(id: recipe.id, userNotes: text) { apply(updated) }
        }
    }

    private func saveStepNote(step: Int, note: String) {
        var ov = recipe.overrides ?? .init()
        var notes = ov.stepNotes ?? [:]
        let trimmed = note.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { notes[String(step)] = nil } else { notes[String(step)] = trimmed }
        ov.stepNotes = notes.isEmpty ? nil : notes
        patchOverrides(ov)
    }

    private func saveSub(name: String, value: String) {
        var ov = recipe.overrides ?? .init()
        var subs = ov.subs ?? [:]
        let key = name.trimmingCharacters(in: .whitespaces).lowercased()
        let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { subs[key] = nil } else { subs[key] = trimmed }
        ov.subs = subs.isEmpty ? nil : subs
        patchOverrides(ov)
    }

    private func patchOverrides(_ ov: WaffledAPI.RecipeOverrides) {
        Task {
            if let updated = try? await api.updateRecipe(id: recipe.id, overrides: ov) { apply(updated) }
        }
    }

    /// Adopt a freshly-patched summary into local state + the library list. A PATCH
    /// response has no cookbook extras, so the loaded ones are carried over.
    private func apply(_ updated: WaffledAPI.RecipeSummary) {
        recipe = updated.keepingExtras(from: recipe)
        model.apply(recipe)
    }

    /// Adds the picked subset of ingredients — the server merges quantities into rows
    /// already on the list and links items back to this recipe, so they group under it
    /// in the grocery board's by-meal view (no meal-plan entry needed). The controls keep
    /// reading "Add to grocery" afterwards: the picker is repeatable by design.
    private func addRecipeToGrocery(ingredientIds: [String]) {
        guard !groceryBusy, !ingredientIds.isEmpty else { return }
        groceryBusy = true
        Task {
            defer { groceryBusy = false }
            do {
                let added = try await api.groceryFromRecipe(recipeId: r.id, ingredientIds: ingredientIds)
                withAnimation {
                    cookedMessage = added > 0
                        ? "Added \(added) to your grocery list."
                        : "Everything’s already on the list or on hand."
                }
            } catch {
                withAnimation { cookedMessage = "Couldn’t reach the grocery list — try again." }
            }
        }
    }

    /// Compile the recipe to Markdown (server-side, so it matches the web export), write
    /// it to a temp `.md` file, and hand that to the native share sheet.
    private func prepareShare() {
        guard !sharePreparing else { return }
        sharePreparing = true
        Task {
            defer { sharePreparing = false }
            do {
                let md = try await api.recipeMarkdown(id: r.id)
                let url = FileManager.default.temporaryDirectory.appendingPathComponent(md.filename)
                try md.markdown.data(using: .utf8)?.write(to: url, options: .atomic)
                shareItem = RecipeSharePayload(url: url)
            } catch {
                withAnimation { cookedMessage = "Couldn’t prepare the recipe to share — try again." }
            }
        }
    }

    /// Delete the recipe (also To try's Discard), drop it from the library, and pop back.
    private func deleteRecipe() {
        Task {
            do {
                try await api.deleteRecipe(id: r.id)
                model.remove(id: r.id)
                dismiss()
            } catch {
                withAnimation { cookedMessage = "Couldn’t delete the recipe. Try again." }
            }
        }
    }

    private enum CookSheet: Identifiable {
        case log
        case edit(WaffledAPI.RecipeCookDTO)
        var id: String {
            switch self {
            case .log: return "log"
            case .edit(let c): return "edit:\(c.id)"
            }
        }
    }

    private struct StepNoteEdit: Identifiable { let step: Int; var id: Int { step } }
    private struct SubEdit: Identifiable { let name: String; let current: String?; var id: String { name } }
}

/// Schedule a recipe onto a day + meal slot (this/next week), mirroring the web
/// ScheduleModal — a meal-type picker + a week you can page through + a 7-day grid.
/// Tapping a day plans it via `/api/meals/plan` and dismisses.
struct RecipeScheduleSheet: View {
    let title: String
    let recipeId: String
    /// The small caps line above the title. The Meal Builder says "Schedule this meal".
    var eyebrow: String = "Schedule"
    /// Override what scheduling *means*. A Meal Builder plate goes to
    /// `POST /api/meals/:id/schedule` (which schedules every dish at once) rather than
    /// planning a single recipe; everything else about this sheet — the slot picker,
    /// the week paging, the day grid — is identical, so it is reused rather than
    /// duplicated. Throw to keep the sheet open on failure.
    var perform: ((_ date: String, _ mealType: String) async throws -> Void)? = nil
    var onScheduled: (String) -> Void = { _ in }

    @Environment(\.dismiss) private var dismiss
    @Environment(SyncManager.self) private var sync
    private let api = WaffledAPI()
    @State private var meal = "dinner"
    @State private var weekOffset = 0
    @State private var savingDay: String?

    private static let meals = ["breakfast", "lunch", "dinner", "snack"]
    private static let ymdFmt: DateFormatter = {
        let f = DateFormatter(); f.calendar = Calendar(identifier: .gregorian)
        f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd"; return f
    }()

    /// "This week" has to name the same seven days the planner is showing, so the week
    /// is cut on the household's own first day rather than a fixed Sunday — otherwise,
    /// on a Sunday in a Monday household, the planner calls that day the LAST day of
    /// the week and this sheet calls it the FIRST, and scheduling from here lands the
    /// night in a different week than the one the planner was showing. Still the
    /// device's timezone, as before; only the cut day changes.
    private var weekStart: Date {
        let start = Cal.weekStart(Date(), TimeZone.current, sync.householdWeekStart ?? .sunday)
        return Cal.current.date(byAdding: .day, value: weekOffset * 7, to: start)!
    }
    private var days: [Date] { (0..<7).compactMap { Cal.current.date(byAdding: .day, value: $0, to: weekStart) } }
    private var weekLabel: String {
        if weekOffset == 0 { return "This week" }
        if weekOffset == 1 { return "Next week" }
        return weekStart.formatted(.dateTime.month(.abbreviated).day())
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 18) {
                VStack(alignment: .leading, spacing: 4) {
                    Text(eyebrow).font(.system(size: 13, weight: .heavy)).foregroundStyle(WF.ink3).tracking(0.4)
                    Text(title).font(WF.serif(22, .bold)).foregroundStyle(WF.ink).lineLimit(2)
                }

                VStack(alignment: .leading, spacing: 8) {
                    SectionLabel(text: "Meal")
                    Picker("", selection: $meal) {
                        ForEach(Self.meals, id: \.self) { Text($0.capitalized).tag($0) }
                    }
                    .pickerStyle(.segmented)
                }

                HStack {
                    Button { weekOffset = max(0, weekOffset - 1) } label: {
                        Image(systemName: "chevron.left").font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink2)
                            .frame(width: 34, height: 34).background(WF.panel).clipShape(Circle())
                    }.buttonStyle(.plain).disabled(weekOffset == 0).opacity(weekOffset == 0 ? 0.4 : 1)
                    Text(weekLabel).font(.system(size: 15, weight: .bold)).foregroundStyle(WF.ink)
                        .frame(maxWidth: .infinity)
                    Button { weekOffset += 1 } label: {
                        Image(systemName: "chevron.right").font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink2)
                            .frame(width: 34, height: 34).background(WF.panel).clipShape(Circle())
                    }.buttonStyle(.plain)
                }

                HStack(spacing: 6) {
                    ForEach(days, id: \.self) { day in dayButton(day) }
                }

                Spacer(minLength: 0)
            }
            .padding(20)
            .background(WF.canvas)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }

    private func dayButton(_ day: Date) -> some View {
        let key = Self.ymdFmt.string(from: day)
        let saving = savingDay == key
        return Button { schedule(day) } label: {
            VStack(spacing: 3) {
                Text(String(day.formatted(.dateTime.weekday(.abbreviated)).prefix(2)).uppercased())
                    .font(.system(size: 11, weight: .bold)).foregroundStyle(saving ? .white : WF.ink3)
                Text(day.formatted(.dateTime.day())).font(WF.serif(17, .bold)).foregroundStyle(saving ? .white : WF.ink)
            }
            .frame(maxWidth: .infinity).padding(.vertical, 10)
            .background(saving ? FamilyColor.person3.solid : WF.card2)
            .clipShape(RoundedRectangle(cornerRadius: 12, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 12, style: .continuous).strokeBorder(WF.hair, lineWidth: 1))
        }
        .buttonStyle(.plain).disabled(savingDay != nil)
    }

    private func schedule(_ day: Date) {
        guard savingDay == nil else { return }
        let key = Self.ymdFmt.string(from: day)
        savingDay = key
        Task {
            do {
                if let perform {
                    try await perform(key, meal)
                } else {
                    try await api.planMeal(date: key, mealType: meal, recipeId: recipeId, title: nil)
                }
                onScheduled("\(day.formatted(.dateTime.weekday(.wide))) \(meal)")
                dismiss()
            } catch {
                savingDay = nil
            }
        }
    }
}

/// "Add all, or pick specific ingredients" — the shopper may already have some on hand.
///
/// Opens with every ingredient selected EXCEPT the ones the pantry actually matched
/// (`inPantry`). That exception is the whole point: guessing was the old problem, and
/// with the pantry module on this is no longer a guess but a real match against the
/// household's inventory. Staples are a different claim and stay CHECKED — see
/// `RecipeGroceryPick`, which owns the rule and the copy. Adds only the checked subset.
struct RecipeGrocerySheet: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    let ingredients: [WaffledAPI.RecipeIngredientDTO]
    /// The servings scaler from the recipe behind this sheet. It covers the scaled
    /// ingredient list, so formatting the raw amount showed two different numbers for
    /// the same ingredient — "2 cups flour" on the page, "1 cup flour" in the sheet.
    let ratio: Double
    let onAdd: ([String]) -> Void

    @State private var selected: Set<String>

    init(title: String, ingredients: [WaffledAPI.RecipeIngredientDTO], ratio: Double = 1,
         onAdd: @escaping ([String]) -> Void) {
        self.title = title
        self.ingredients = ingredients
        self.ratio = ratio
        self.onAdd = onAdd
        _selected = State(initialValue: RecipeGroceryPick.initialSelection(ingredients))
    }

    private var allOn: Bool { selected.count == ingredients.count }
    private var pantryCount: Int { RecipeGroceryPick.pantryCount(ingredients) }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 0) {
                VStack(alignment: .leading, spacing: 4) {
                    Text("Add to grocery list").font(.system(size: 13, weight: .heavy)).foregroundStyle(WF.ink3).tracking(0.4)
                    Text(title).font(WF.serif(22, .bold)).foregroundStyle(WF.ink).lineLimit(2)
                    // Says how many it unchecked — a pre-unchecked box the user never
                    // touched has to be accounted for, or the short list looks like a bug.
                    Text(RecipeGroceryPick.intro(pantryCount: pantryCount))
                        .font(.system(size: 13, weight: .medium))
                        .foregroundStyle(pantryCount > 0 ? WF.success : WF.ink2)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(.horizontal, 20).padding(.top, 20).padding(.bottom, 10)

                HStack {
                    Button { selected = allOn ? [] : Set(ingredients.map(\.id)) } label: {
                        Text(allOn ? "Select none" : "Select all")
                            .font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink)
                            .padding(.horizontal, 13).padding(.vertical, 7)
                            .background(WF.panel).clipShape(Capsule())
                    }
                    .buttonStyle(.plain)
                    Spacer()
                }
                .padding(.horizontal, 20).padding(.bottom, 6)

                List {
                    ForEach(ingredients) { ing in
                        Button { toggle(ing.id) } label: { row(ing) }
                            .buttonStyle(.plain)
                            .listRowBackground(WF.canvas)
                    }
                }
                .listStyle(.plain)
                .scrollContentBackground(.hidden)

                Button { onAdd(Array(selected)); dismiss() } label: {
                    Text(RecipeGroceryPick.addLabel(count: selected.count))
                        .font(.system(size: 16, weight: .heavy)).foregroundStyle(WF.onInk)
                        .frame(maxWidth: .infinity).padding(.vertical, 15)
                        .background(WF.ink).clipShape(Capsule())
                }
                .buttonStyle(.plain).disabled(selected.isEmpty).opacity(selected.isEmpty ? 0.5 : 1)
                .padding(.horizontal, 20).padding(.vertical, 14)
            }
            .background(WF.canvas)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } } }
        }
    }

    private func toggle(_ id: String) {
        if selected.contains(id) { selected.remove(id) } else { selected.insert(id) }
    }

    private func row(_ ing: WaffledAPI.RecipeIngredientDTO) -> some View {
        let on = selected.contains(ing.id)
        let amount: String = {
            guard let amt = ing.amount else { return "" }
            let n = RecipeAmount.format(amt * ratio)
            return n.isEmpty ? "" : n + (ing.unit.map { " \($0)" } ?? "")
        }()
        return HStack(alignment: .top, spacing: 11) {
            Image(systemName: on ? "checkmark.circle.fill" : "circle")
                .font(.system(size: 20)).foregroundStyle(on ? WF.primary : WF.ink3.opacity(0.55))
            if !amount.isEmpty {
                Text(amount).font(.system(size: 14, weight: .semibold, design: .rounded))
                    .foregroundStyle(WF.ink2).frame(width: 58, alignment: .trailing)
            }
            VStack(alignment: .leading, spacing: 2) {
                Text(ing.prepNote.map { "\(ing.name), \($0)" } ?? ing.name)
                    .font(.system(size: 15)).foregroundStyle(WF.ink)
                    .fixedSize(horizontal: false, vertical: true)
                // One hint slot, and the real match wins it — see RecipeGroceryPick.hint.
                switch RecipeGroceryPick.hint(for: ing) {
                case .inPantry:
                    Text("🥫 in your pantry").font(.system(size: 12, weight: .semibold))
                        .foregroundStyle(WF.success)
                case .staple:
                    Text("pantry staple — likely on hand").font(.system(size: 12)).foregroundStyle(WF.ink3)
                case nil:
                    EmptyView()
                }
            }
            Spacer(minLength: 0)
        }
        .contentShape(Rectangle())
        .opacity(on ? 1 : 0.6)
    }
}

/// Whole-number + common-fraction amount formatting (½ ¼ ¾ ⅓ ⅔ and eighths), shared by
/// the detail screen and cook mode.
enum RecipeAmount {
    // Eighths come from the US/Metric switch's snapping; matched within a hair, like the web's fmtAmt.
    private static let eighths: [(Double, String)] = [(0.125, "⅛"), (0.375, "⅜"), (0.625, "⅝"), (0.875, "⅞")]

    static func format(_ n: Double) -> String {
        guard n > 0 else { return "" }
        let whole = Int(n.rounded(.down))
        if let g = eighths.first(where: { abs((n - Double(whole)) - $0.0) < 0.004 })?.1 {
            return whole > 0 ? "\(whole)\(g)" : g
        }
        let cents = Int(((n - Double(whole)) * 100).rounded())
        let glyph: String?
        switch cents {
        case 50: glyph = "½"
        case 25: glyph = "¼"
        case 75: glyph = "¾"
        case 33: glyph = "⅓"
        case 67: glyph = "⅔"
        default: glyph = nil
        }
        if let g = glyph { return whole > 0 ? "\(whole)\(g)" : g }
        if cents == 0 || cents == 100 { return "\(Int(n.rounded()))" }
        return String(format: "%g", (n * 100).rounded() / 100)
    }
}

/// A metadata pill on the recipe detail — plain, or tinted for dietary/veg/collection/tag.
struct TagChip: View {
    struct Chip: Identifiable, Hashable {
        let text: String
        let style: Style
        var id: String { "\(style)-\(text)" }
    }
    enum Style { case plain, collection, dietary, veg, soft, new }
    let chip: Chip

    var body: some View {
        Text(chip.text).font(.system(size: 12, weight: .bold))
            .foregroundStyle(fg)
            .padding(.horizontal, 11).padding(.vertical, 5)
            .background(bg)
            .overlay(chip.style == .soft ? Capsule().strokeBorder(WF.hair, lineWidth: 1) : nil)
            .clipShape(Capsule())
    }

    private var fg: Color {
        switch chip.style {
        case .plain: return WF.ink2
        case .collection: return WF.info
        case .dietary: return WF.ai
        case .veg: return WF.success
        case .soft: return WF.ink3
        case .new: return WF.primary
        }
    }
    private var bg: Color {
        switch chip.style {
        case .plain: return WF.panel
        case .collection: return WF.info.opacity(0.12)
        case .dietary: return WF.ai.opacity(0.12)
        case .veg: return WF.success.opacity(0.12)
        case .soft: return .clear
        case .new: return WF.primary.opacity(0.12)
        }
    }
}

/// A small editor for one method step's note.
struct StepNoteSheet: View {
    @Environment(\.dismiss) private var dismiss
    let stepNumber: Int
    @State private var text: String
    @FocusState private var focused: Bool
    let onSave: (String) -> Void

    init(stepNumber: Int, note: String?, onSave: @escaping (String) -> Void) {
        self.stepNumber = stepNumber
        self.onSave = onSave
        _text = State(initialValue: note ?? "")
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 10) {
                SectionLabel(text: "Note for step \(stepNumber)")
                TextEditor(text: $text).font(.system(size: 16)).foregroundStyle(WF.ink)
                    .focused($focused)
                    .frame(minHeight: 120).scrollContentBackground(.hidden)
                    .padding(10).background(WF.card2)
                    .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous).strokeBorder(WF.hair, lineWidth: 1))
                Spacer()
            }
            .onAppear { focused = true }
            .padding(20).background(WF.canvas)
            .navigationTitle("Step note").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { onSave(text); dismiss() }.fontWeight(.semibold)
                }
            }
        }
        .presentationDetents([.height(280), .medium])
    }
}

/// A small editor for one ingredient's substitution ("use X instead"). Writes the
/// recipe's `overrides.subs` blob — the same field the web kiosk edits, so it flows
/// straight into the substitution-aware grocery build. Empty = use the original.
struct IngredientSubSheet: View {
    @Environment(\.dismiss) private var dismiss
    let ingredientName: String
    @State private var text: String
    @FocusState private var focused: Bool
    let onSave: (String) -> Void

    init(ingredientName: String, sub: String?, onSave: @escaping (String) -> Void) {
        self.ingredientName = ingredientName
        self.onSave = onSave
        _text = State(initialValue: sub ?? "")
    }

    var body: some View {
        NavigationStack {
            VStack(alignment: .leading, spacing: 12) {
                SectionLabel(text: "Substitute for \(ingredientName)")
                TextField("e.g. olive oil", text: $text)
                    .font(.system(size: 16)).foregroundStyle(WF.ink)
                    .focused($focused)
                    .textInputAutocapitalization(.never)
                    .padding(14).background(WF.card2)
                    .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous).strokeBorder(WF.hair, lineWidth: 1))
                    .onSubmit { onSave(text); dismiss() }
                Text("Swaps this ingredient in the recipe and on the grocery list. Leave empty to use the original.")
                    .font(.system(size: 12)).foregroundStyle(WF.ink3)
                if !text.trimmingCharacters(in: .whitespaces).isEmpty {
                    Button { onSave(""); dismiss() } label: {
                        Text("↺ Use the original (\(ingredientName))")
                            .font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ai)
                    }
                    .buttonStyle(.plain)
                }
                Spacer()
            }
            .onAppear { focused = true }
            .padding(20).background(WF.canvas)
            .navigationTitle("Substitution").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { onSave(text); dismiss() }.fontWeight(.semibold)
                }
            }
        }
        .presentationDetents([.height(300), .medium])
    }
}

/// A lightweight tags + dietary editor — add/remove free tags, toggle common
/// dietary flags. Not a full metadata editor; just the bits worth doing on a phone.
struct TagsEditorSheet: View {
    @Environment(\.dismiss) private var dismiss
    @State private var tags: [String]
    @State private var dietary: Set<String>
    @State private var newTag = ""
    let onSave: ([String], [String]) -> Void

    private static let common = ["vegetarian", "vegan", "gluten-free", "dairy-free", "nut-free", "keto", "paleo", "low-carb"]

    init(tags: [String], dietary: [String], onSave: @escaping ([String], [String]) -> Void) {
        _tags = State(initialValue: tags)
        _dietary = State(initialValue: Set(dietary))
        self.onSave = onSave
    }

    private var dietaryOptions: [String] {
        Array(Set(Self.common).union(dietary)).sorted()
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 18) {
                    VStack(alignment: .leading, spacing: 9) {
                        SectionLabel(text: "Tags")
                        ChipFlow(spacing: 7, lineSpacing: 7) {
                            ForEach(tags, id: \.self) { t in
                                Button { tags.removeAll { $0 == t } } label: {
                                    HStack(spacing: 5) {
                                        Text("#\(t)").font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink)
                                        Image(systemName: "xmark").font(.system(size: 9, weight: .bold)).foregroundStyle(WF.ink3)
                                    }
                                    .padding(.horizontal, 11).padding(.vertical, 6)
                                    .background(WF.panel).clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                        HStack(spacing: 8) {
                            TextField("Add a tag…", text: $newTag)
                                .font(.system(size: 15)).textInputAutocapitalization(.never)
                                .padding(.horizontal, 12).padding(.vertical, 9)
                                .background(WF.card2).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                                .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous).strokeBorder(WF.hair, lineWidth: 1))
                                .onSubmit(addTag)
                            Button(action: addTag) {
                                Image(systemName: "plus").font(.system(size: 15, weight: .bold)).foregroundStyle(.white)
                                    .frame(width: 38, height: 38).background(WF.primary).clipShape(Circle())
                            }
                            .buttonStyle(.plain).disabled(newTag.trimmingCharacters(in: .whitespaces).isEmpty)
                        }
                    }

                    VStack(alignment: .leading, spacing: 9) {
                        SectionLabel(text: "Dietary")
                        ChipFlow(spacing: 7, lineSpacing: 7) {
                            ForEach(dietaryOptions, id: \.self) { d in
                                let on = dietary.contains(d)
                                Button { if on { dietary.remove(d) } else { dietary.insert(d) } } label: {
                                    Text(d).font(.system(size: 13, weight: .semibold))
                                        .foregroundStyle(on ? WF.ai : WF.ink2)
                                        .padding(.horizontal, 12).padding(.vertical, 7)
                                        .background(on ? WF.ai.opacity(0.12) : WF.card2)
                                        .overlay(Capsule().strokeBorder(on ? WF.ai.opacity(0.5) : WF.hair, lineWidth: 1))
                                        .clipShape(Capsule())
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }
                }
                .padding(20)
            }
            .background(WF.canvas)
            .navigationTitle("Tags & dietary").navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { onSave(tags, Array(dietary).sorted()); dismiss() }.fontWeight(.semibold)
                }
            }
        }
        .presentationDetents([.medium, .large])
    }

    private func addTag() {
        let t = newTag.trimmingCharacters(in: .whitespaces).lowercased()
        guard !t.isEmpty, !tags.contains(t) else { newTag = ""; return }
        tags.append(t); newTag = ""
    }
}
