import SwiftUI

/// A destination within the Meals tab's shared navigation stack.
enum MealsRoute: Hashable {
    case recipes                      // the full Recipes library (pushed)
    case recipesNew                   // the library pre-filtered to never-cooked ("🆕 New")
    case recipe(WaffledAPI.RecipeSummary) // one recipe's detail
    /// A recipe opened straight into Cook Mode (the Cookbook hero's Start cooking).
    case recipeCook(WaffledAPI.RecipeSummary, entryId: String? = nil)
    /// The Cookbook's To try shelf, from its row's See all.
    case toTry
    /// One saved **plate**'s detail — a named, multi-recipe meal. Saved plates sit in
    /// the same library as the recipes (decision 11), so a card there pushes this.
    case meal(WaffledAPI.MealDTO)
    /// The Cookbook's Browse all / See all grid, opened on one set.
    case browse(CookbookSet, query: String = "")
    /// The Plan's Grocery list button: the grocery board on the planned week.
    case grocery(PlanGroceryLink)
}

/// Meals tab: two destinations, **Plan** (the week / month planner) and **Cookbook**
/// (the browsing home), switched by a segmented control at the top. One NavigationStack
/// hosts both so either can open a recipe, and the planner's picker reuses the library.
struct MealsView: View {
    enum Destination: Hashable { case plan, cookbook }
    enum PlanMode: Hashable { case week, month }

    @Binding var path: [MealsRoute]
    @State private var model = RecipesModel()
    @State private var cookbook = CookbookModel()
    @State private var section = MealsView.initialSection
    @State private var planMode = MealsView.initialPlanMode
    @State private var grocery: PlanGroceryLink?

    private static var initialSection: Destination {
        switch DemoHooks.mealsSection { case "recipes", "cookbook": return .cookbook; default: return .plan }
    }
    private static var initialPlanMode: PlanMode { DemoHooks.mealsSection == "month" ? .month : .week }

    /// Fire the headless deep-link at most once per process.
    private static var didDeepLink = false

    private var isKiosk: Bool { DeviceExperience.current == .kiosk }

    var body: some View {
        NavigationStack(path: $path) {
            Group {
                if isKiosk {
                    // iPad: Plan | Cookbook centered in the page header, the Grocery list
                    // button trailing while planning. Week | Month lives in the planner. The
                    // Plan has no title (the switch says where you are), but keeps the
                    // header's height and centered switch so flipping sections never moves it.
                    VStack(spacing: 0) {
                        Group {
                            if section == .plan {
                                HStack {
                                    Spacer(minLength: 12)
                                    if let g = grocery {
                                        Button { path.append(.grocery(g)) } label: {
                                            WaffledFilterPill(text: PlanText.groceryButton(g.toBuy), systemImage: "cart", chevron: false)
                                        }
                                        .buttonStyle(.plain)
                                    }
                                }
                                .frame(minHeight: 44)
                            } else {
                                KioskPageHeader("Cookbook", "Find something to cook")
                            }
                        }
                        .overlay { sectionPicker.frame(width: 240) }
                        .padding(.horizontal, 24).padding(.top, 20).padding(.bottom, 12)
                        sectionView
                    }
                } else {
                    sectionView
                }
            }
            .background(WF.canvas)
            // Inline title (no large-title gap); the segmented control is the only
            // nav-bar item, so it stays centered. On iPad it lives in the page header.
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                if !isKiosk {
                    ToolbarItem(placement: .principal) {
                        sectionPicker.frame(width: 240)
                    }
                }
            }
            .toolbar(isKiosk ? .hidden : .visible, for: .navigationBar)
            .navigationDestination(for: MealsRoute.self) { route in
                switch route {
                case .recipes: RecipesLibraryView(model: model)
                case .recipesNew: RecipesLibraryView(model: model, initialNewOnly: true)
                case .recipe(let r): RecipeDetailView(summary: r, model: model)
                case .recipeCook(let r, let entryId):
                    RecipeDetailView(summary: r, model: model, autoCook: true, cookEntryId: entryId)
                case .toTry: ToTryView(recipes: model, path: $path)
                case .meal(let m): MealDetailView(summary: m, recipes: model)
                case .browse(let set, let query): CookbookBrowseView(set: set, home: cookbook, recipes: model, query: query)
                case .grocery(let g):
                    ListDetailView(list: .grocery(itemCount: g.toBuy), weekStart: g.weekStart, weekOffset: g.weekOffset,
                                   openRecipe: { path.append(.recipe($0)) },
                                   openMeal: { path.append(.meal($0)) })
                }
            }
        }
        .task { await model.load(); deepLinkIfNeeded() }
    }

    private var sectionPicker: some View {
        Picker("", selection: $section) {
            Text("Plan").tag(Destination.plan)
            Text("Cookbook").tag(Destination.cookbook)
        }
        .pickerStyle(.segmented)
    }

    @ViewBuilder private var sectionView: some View {
        switch section {
        case .plan:
            if planMode == .week {
                WeekPlannerView(recipes: model, path: $path, planMode: $planMode, grocery: $grocery)
            } else {
                MonthPlannerView(recipes: model, path: $path, planMode: $planMode, grocery: $grocery)
            }
        case .cookbook:
            CookbookHomeView(model: cookbook, recipes: model, path: $path)
        }
    }

    /// Headless verification: WAFFLED_OPEN_RECIPE=<title substring> pushes that recipe;
    /// "@totry" opens To try and "@meal:<name substring>" a saved meal.
    private func deepLinkIfNeeded() {
        guard !Self.didDeepLink, let want = DemoHooks.openRecipe?.lowercased() else { return }
        if want == "@totry" {
            Self.didDeepLink = true
            section = .cookbook
            path = [.toTry]
            return
        }
        if want.hasPrefix("@meal:") {
            let name = String(want.dropFirst(6))
            if let meal = model.meals.first(where: { $0.name.lowercased().contains(name) }) {
                Self.didDeepLink = true
                section = .cookbook
                path = [.meal(meal)]
            }
            return
        }
        if let match = model.recipes.first(where: { $0.title.lowercased().contains(want) }) {
            Self.didDeepLink = true
            section = .cookbook
            path = [.recipe(match)]
        }
    }
}
