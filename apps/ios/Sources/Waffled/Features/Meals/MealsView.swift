import SwiftUI

/// A destination within the Meals tab's shared navigation stack.
enum MealsRoute: Hashable {
    case recipes                      // the full Recipes library (pushed)
    case recipesNew                   // the library pre-filtered to never-cooked ("🆕 New")
    case recipe(WaffledAPI.RecipeSummary) // one recipe's detail
    /// A recipe opened straight into Cook Mode (the Cookbook hero's Start cooking).
    case recipeCook(WaffledAPI.RecipeSummary)
    /// One saved **plate**'s detail — a named, multi-recipe meal. Saved plates sit in
    /// the same library as the recipes (decision 11), so a card there pushes this.
    case meal(WaffledAPI.MealDTO)
    /// The Cookbook's Browse all / See all grid, opened on one set.
    case browse(CookbookSet)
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
                    // iPad: Plan | Cookbook centered in the page header; Week | Month sits in
                    // its trailing slot while planning.
                    VStack(spacing: 0) {
                        KioskPageHeader(section == .plan ? "Meal plan" : "Cookbook",
                                        section == .plan ? "Your week and month" : "Find something to cook") {
                            if section == .plan { planModePicker.frame(width: 180) }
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
                case .recipeCook(let r): RecipeDetailView(summary: r, model: model, autoCook: true)
                case .meal(let m): MealDetailView(summary: m, recipes: model)
                case .browse(let set): CookbookBrowseView(set: set, home: cookbook, recipes: model)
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

    private var planModePicker: some View {
        Picker("", selection: $planMode) {
            Text("Week").tag(PlanMode.week)
            Text("Month").tag(PlanMode.month)
        }
        .pickerStyle(.segmented)
    }

    @ViewBuilder private var sectionView: some View {
        switch section {
        case .plan:
            VStack(spacing: 0) {
                // iPhone: Week / Month stays inside Plan, under the Plan | Cookbook switch.
                if !isKiosk {
                    planModePicker.padding(.horizontal, 16).padding(.top, 6).padding(.bottom, 2)
                }
                if planMode == .week {
                    WeekPlannerView(recipes: model, path: $path)
                } else {
                    MonthPlannerView(recipes: model, path: $path)
                }
            }
        case .cookbook:
            CookbookHomeView(model: cookbook, recipes: model, path: $path)
        }
    }

    /// Headless verification: WAFFLED_OPEN_RECIPE=<title substring> pushes that recipe.
    private func deepLinkIfNeeded() {
        guard !Self.didDeepLink, let want = DemoHooks.openRecipe?.lowercased() else { return }
        if let match = model.recipes.first(where: { $0.title.lowercased().contains(want) }) {
            Self.didDeepLink = true
            section = .cookbook
            path = [.recipe(match)]
        }
    }
}
