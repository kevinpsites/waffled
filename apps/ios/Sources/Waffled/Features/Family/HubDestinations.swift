import SwiftUI

/// The launcher tiles on the Family hub. Each pushes a destination in the Family tab's
/// NavigationStack; Lists is built out, the rest are live-summary placeholders.
enum HubRoute: Hashable {
    case chores, goals, rewards, lists, photos, settings, pantry, rhythms
    // Weekly Planning's session. There is no room for a fifth tab, so the phone reaches the
    // session by pushing this — from the Today card and from the Family hub.
    case weeklyPlanning
    case list(WaffledAPI.ListSummary)   // a specific list pushed from the Lists index
    case goal(WaffledAPI.Goal)          // a specific goal pushed from the Goals screen
    case person(String)              // a person spotlight pushed from the people row
    case waffledBites(personId: String, personName: String) // a kid's Waffled-Bite control panel
    case recipe(WaffledAPI.RecipeSummary) // a recipe opened from the grocery meal recap
    case recipeCook(WaffledAPI.RecipeSummary, entryId: String? = nil) // a recipe opened straight into Cook Mode (Today's tonight card)
    /// A Meal Builder **plate**, opened from tonight's card or the grocery meal recap. Those
    /// surfaces know only a summary, so they push `MealDTO.placeholder` and the detail reloads.
    case meal(WaffledAPI.MealDTO)
    case rewardShop(String)          // one person's reward shop (from the Rewards overview)
    case settingsAccount             // Settings → Accounts (sign-in & sign out)
    case settingsFamily              // Settings → Family & people
    case settingsModules             // Settings → Modules (optional features on/off)
    case settingsChoresRewards       // Settings → Chores & rewards (currencies + conversions)
    case settingsCalendars           // Settings → Calendars (Google)
    case settingsAI                  // Settings → AI & capture
    case settingsMeals               // Settings → Meals (calendar)
    case settingsPantry              // Settings → Pantry (thresholds + Today card)
    case settingsFamilyNight         // Settings → Family Night (agenda, day/time, calendar)
    case settingsWeeklyPlanning      // Settings → Weekly Planning (day/time, which steps run)
    case settingsDisplay             // Settings → Display & Kiosk (family-display screensaver)
    case settingsNotifications       // Settings → Notifications (local event reminders)
    case settingsAppearance          // Settings → Appearance (light / dark / match system, per-device)
    case settingsPermissions         // Settings → Permissions (device access: Apple Health, etc.)
    case settingsAbout               // Settings → About (version + server address)
    case reviewEvents                // Today → review calendar events that tie to goals
    case approvals                   // Today → pending reward purchases + chore check-offs
}

extension DemoHooks {
    /// `WAFFLED_HUB_PAGE` as a route, for the headless verification described on it.
    static var hubRoute: HubRoute? {
        switch hubPage {
        case "rhythms": return .rhythms
        case "pantry": return .pantry
        case "chores": return .chores
        case "goals": return .goals
        case "lists": return .lists
        case "rewards": return .rewards
        case "photos": return .photos
        default: return nil
        }
    }
}

/// Renders a `HubRoute` destination. Shared by the Family hub and the Today tab so drilling in
/// stays on whichever tab you started from. `hub` is optional: only the placeholder tiles use
/// its summary lines, so Today can omit it.
struct HubDestination: View {
    let route: HubRoute
    @Binding var path: [HubRoute]
    @Environment(SyncManager.self) private var sync
    let recipes: RecipesModel
    var hub: FamilyHubModel? = nil

    var body: some View {
        switch route {
        case .lists:            ListsIndexView(path: $path)
        case let .list(list):   ListDetailView(list: list,
                                              openRecipe: { path.append(.recipe($0)) },
                                              openMeal: { path.append(.meal($0)) })
        case let .recipe(r):    RecipeDetailView(summary: r, model: recipes)
        case let .recipeCook(r, entryId): RecipeDetailView(summary: r, model: recipes, autoCook: true, cookEntryId: entryId)
        case let .meal(m):      MealDetailView(summary: m, recipes: recipes)
        case .chores:           ChoresView()
        case .pantry:           PantryView()
        case .rhythms:          RhythmsView()
        case .weeklyPlanning:   PlanningShellView()
        case .goals:            GoalsView(path: $path)
        case let .goal(goal):   GoalDetailView(goal: goal, path: $path)
        case let .person(id):   PersonView(personId: id, path: $path)
        case let .waffledBites(id, name): WaffledBitesView(personId: id, personName: name)
        case .rewards:          RewardsView(path: $path)
        // canManage is load-bearing: RewardShopView only offers Redeem on a wallet you
        // may spend, so omitting it here would silently deny a parent the kid's shop.
        case let .rewardShop(id): RewardShopView(personId: id, canManage: sync.can("reward.manage"))
        case .photos:           PhotosView()
        case .settings:         SettingsView(path: $path)
        case .settingsAccount:  AccountSettingsView()
        case .settingsFamily:   FamilyPeopleSettingsView()
        case .settingsModules: ModulesSettingsView()
        case .settingsChoresRewards: ChoresRewardsSettingsView()
        case .settingsCalendars: CalendarsSettingsView()
        case .settingsAI: AISettingsView()
        case .settingsMeals: MealsSettingsView()
        case .settingsPantry: PantrySettingsView()
        case .settingsFamilyNight: FamilyNightSettingsView()
        case .settingsWeeklyPlanning: PlanningSettingsView()
        case .settingsDisplay: DisplayKioskSettingsView()
        case .settingsNotifications: NotificationsSettingsView()
        case .settingsAppearance: AppearanceSettingsView()
        case .settingsPermissions: PermissionsSettingsView()
        case .settingsAbout: AboutSettingsView()
        case .reviewEvents: ReviewEventsView(path: $path)
        case .approvals: ApprovalsView()
        }
    }
}

/// A "screen coming soon" destination that still surfaces the tile's real summary line.
struct HubPlaceholder: View {
    let emoji: String
    let title: String
    let summary: String

    var body: some View {
        ScrollView {
            VStack(spacing: 16) {
                Text(emoji)
                    .font(.system(size: 52))
                    .frame(width: 96, height: 96)
                    .background(WF.panel)
                    .clipShape(RoundedRectangle(cornerRadius: 24, style: .continuous))
                    .padding(.top, 28)
                Text(summary)
                    .font(.system(size: 16, weight: .semibold))
                    .foregroundStyle(WF.ink2)
                    .multilineTextAlignment(.center)
                Text("This screen is coming soon.")
                    .font(.system(size: 13))
                    .foregroundStyle(WF.ink3)
            }
            .frame(maxWidth: .infinity)
            .padding(.horizontal, 24)
            .padding(.bottom, WF.tabBarClearance)
        }
        .background(WF.canvas)
        .navigationTitle(title)
        .navigationBarTitleDisplayMode(.inline)
    }
}
