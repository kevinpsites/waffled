import Foundation
import Testing
@testable import Waffled

// The Cookbook home + browse grid (docs/product/cookbook-redesign-plan.md, PR B). The
// payloads below mirror apps/api/src/modules/cookbook/{cards,cookbook.service}.ts.

private func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
    try WaffledAPI.decoder.decode(T.self, from: Data(json.utf8))
}

private let recipeCardJSON = """
{"type":"recipe","id":"r1","title":"Miso glazed salmon","emoji":"🐟","imageUrl":null,
 "course":"main","cuisine":"japanese","tags":["Seafood","Main"],"totalMinutes":30,
 "cookedCount":1,"lastCookedAt":"2026-11-20T00:00:00.000Z","toTry":true,"isFavorite":false,
 "ratings":{"taste":4,"filling":null,"cost":null},"badge":"keep","plannedOn":null}
"""

private let mealCardJSON = """
{"type":"meal","id":"m1","title":"Honey Walnut Shrimp night",
 "dishes":[{"recipeId":"r2","title":"Honey walnut shrimp","emoji":"🍤","imageUrl":null,"role":"main"},
           {"recipeId":"r3","title":"White rice","emoji":"🍚","imageUrl":"/media/rice.jpg","role":"side"}],
 "pools":[{"role":"side","label":"Green veg"}],"tags":["Seafood"],"cuisines":["chinese"],
 "totalMinutes":45,"cookedCount":3,"lastCookedOn":"2026-11-02"}
"""

@Suite struct CookbookDecodingTests {
    @Test func decodesARecipeCard() throws {
        let card = try decode(WaffledAPI.CookbookCard.self, recipeCardJSON)
        guard case .recipe(let r) = card else { Issue.record("expected a recipe card"); return }
        #expect(r.title == "Miso glazed salmon")
        #expect(r.course == "main")
        #expect(r.tags == ["Seafood", "Main"])
        #expect(r.ratings?.taste == 4)
        #expect(r.toTry)
        #expect(r.badgeText == "Keep it?")
        #expect(card.id == "recipe:r1")
    }

    @Test func decodesAMealCardWithItsPools() throws {
        let card = try decode(WaffledAPI.CookbookCard.self, mealCardJSON)
        guard case .meal(let m) = card else { Issue.record("expected a meal card"); return }
        #expect(m.dishes.count == 2)
        #expect(m.pools.first?.label == "Green veg")
        #expect(m.lastCookedOn == "2026-11-02")
        #expect(card.id == "meal:m1")
    }

    /// Every nullable field the server can send as null or leave out decodes, so one
    /// sparse recipe can't blank the whole home ("couldn't reach server").
    @Test func aSparseRecipeCardStillDecodes() throws {
        let card = try decode(WaffledAPI.CookbookCard.self, """
        {"type":"recipe","id":"r9","title":"Toast","cookedCount":0,"toTry":false,"isFavorite":false}
        """)
        guard case .recipe(let r) = card else { Issue.record("expected a recipe card"); return }
        #expect(r.tags.isEmpty)
        #expect(r.emoji == nil)
        #expect(r.totalMinutes == nil)
        #expect(r.badgeText == nil)
    }

    @Test func plannedBadgeNamesTheWeekday() throws {
        // 2026-12-04 is a Friday, whatever the device's time zone.
        let r = try decode(WaffledAPI.CookbookRecipeCard.self, """
        {"type":"recipe","id":"r4","title":"Birria tacos","cookedCount":0,"toTry":true,
         "isFavorite":false,"badge":"planned","plannedOn":"2026-12-04"}
        """)
        #expect(r.badgeText == "Planned Fri")
    }

    /// A card type this build doesn't know is dropped; the rest of the row survives.
    @Test func anUnknownCardTypeDropsOnlyThatItem() throws {
        let row = try decode(WaffledAPI.CookbookRow.self, """
        {"key":"to_try","kind":"shelf","title":"To try","rule":"Captured recipes","collectionId":null,
         "count":3,"items":[\(recipeCardJSON),{"type":"video","id":"v1"},\(mealCardJSON)]}
        """)
        #expect(row.items.map(\.id) == ["recipe:r1", "meal:m1"])
        #expect(row.count == 3)
    }

    @Test func decodesTheHomeWithTonightsHero() throws {
        let home = try decode(WaffledAPI.CookbookHome.self, """
        {"today":"2026-12-02",
         "hero":{"kind":"tonight","entry":{"id":"e1","date":"2026-12-02","mealType":"dinner",
           "title":null,"kind":"meal","detail":null,"status":"planned","recipeId":null,"mealId":"m7",
           "meal":{"id":"m7","name":"Honey Walnut Shrimp night","servings":4,"templateId":"m1","recipes":[]},
           "dishes":[{"recipeId":"r2","title":"Honey walnut shrimp","emoji":"🍤","imageUrl":null,"course":"main",
                      "role":"main","source":"fixed","slotId":null,"pickIndex":null,"locked":false},
                     {"recipeId":"r5","title":"Bok choy with garlic","emoji":"🥬","imageUrl":null,"course":"side",
                      "role":"side","source":"pick","slotId":"s1","pickIndex":0,"locked":false}],
           "cook":null,"recipe":null}},
         "rows":[{"key":"recently_viewed","kind":"shelf","title":"Recently viewed","rule":"Recipes you opened most recently",
                  "collectionId":null,"count":1,"items":[\(recipeCardJSON)]}],
         "rowOptions":[{"key":"recently_viewed","title":"Recently viewed","kind":"shelf","hidden":false},
                       {"key":"never_cooked","title":"Never cooked","kind":"shelf","hidden":true}]}
        """)
        guard case .tonight(let entry) = home.hero else { Issue.record("expected tonight"); return }
        #expect(entry.kind == "meal")
        #expect(entry.dishes?.count == 2)
        #expect(entry.dishes?.last?.source == "pick")
        #expect(home.rows.first?.rule == "Recipes you opened most recently")
        #expect(home.rowOptions.last?.hidden == true)
    }

    @Test func decodesASuggestionHeroAndANullHero() throws {
        let suggested = try decode(WaffledAPI.CookbookHome.self, """
        {"today":"2026-12-02","hero":{"kind":"suggestion","recipe":\(recipeCardJSON)},"rows":[],"rowOptions":[]}
        """)
        if case .suggestion(let r) = suggested.hero { #expect(r.id == "r1") } else { Issue.record("expected suggestion") }

        let none = try decode(WaffledAPI.CookbookHome.self, """
        {"today":"2026-12-02","hero":null,"rows":[],"rowOptions":[]}
        """)
        #expect(none.hero == nil)
        #expect(none.week.isEmpty)
    }

    @Test func decodesTheWeeksDinners() throws {
        let home = try decode(WaffledAPI.CookbookHome.self, """
        {"today":"2026-12-02","hero":null,"rows":[],"rowOptions":[],
         "week":[{"id":"e1","date":"2026-12-01","mealType":"dinner","title":"Tacos","recipeId":"r1",
                  "mealId":null,"meal":null,"recipe":null,"cook":null,"kind":"recipe","status":"cooked"},
                 {"id":"e2","date":"2026-12-03","mealType":"dinner","title":null,"recipeId":null,
                  "mealId":"m7","meal":null,"recipe":null,"cook":null}]}
        """)
        #expect(home.week.map(\.id) == ["e1", "e2"])
        #expect(home.week.first?.status == "cooked")
    }

    @Test func decodesABrowseResult() throws {
        let b = try decode(WaffledAPI.CookbookBrowseResult.self, """
        {"set":"shelf:not_lately","label":"Smart shelf","title":"Haven't made lately",
         "rule":"Cooked before, but not in the last 60 days","collectionId":null,"count":1,"items":[\(recipeCardJSON)]}
        """)
        #expect(b.label == "Smart shelf")
        #expect(b.set == .shelf("not_lately"))
        #expect(b.items.count == 1)
    }

    @Test func decodesTheServersFilterOptionsOnHomeAndBrowse() throws {
        let options = #"{"courses":["main","side"],"cuisines":["Italian","japanese"],"tags":["Rice","Seafood"]}"#
        let home = try decode(WaffledAPI.CookbookHome.self, """
        {"today":"2026-12-02","hero":null,"rows":[],"rowOptions":[],"filterOptions":\(options)}
        """)
        #expect(home.filterOptions?.courses == ["main", "side"])
        #expect(home.filterOptions?.cuisines == ["Italian", "japanese"])
        #expect(home.filterOptions?.tags == ["Rice", "Seafood"])

        let browse = try decode(WaffledAPI.CookbookBrowseResult.self, """
        {"set":"recipes","label":"Browse","title":"All recipes","count":0,"items":[],"filterOptions":\(options)}
        """)
        #expect(browse.filterOptions?.tags == ["Rice", "Seafood"])
    }

    /// An older server sends no filterOptions; a malformed one is no options, not a failed home.
    @Test func homeAndBrowseWithoutFilterOptionsStillDecode() throws {
        let home = try decode(WaffledAPI.CookbookHome.self, """
        {"today":"2026-12-02","hero":null,"rows":[],"rowOptions":[]}
        """)
        #expect(home.filterOptions == nil)
        let odd = try decode(WaffledAPI.CookbookHome.self, """
        {"today":"2026-12-02","hero":null,"rows":[],"rowOptions":[],"filterOptions":"nope"}
        """)
        #expect(odd.filterOptions == nil)
        let browse = try decode(WaffledAPI.CookbookBrowseResult.self, """
        {"set":"recipes","label":"Browse","title":"All recipes","count":0,"items":[]}
        """)
        #expect(browse.filterOptions == nil)
    }

    /// A week entry from a server predating the redesign (no kind/dishes) still decodes.
    @Test func aWeekEntryWithoutTheNewFieldsStillDecodes() throws {
        let e = try decode(WaffledAPI.WeekEntryDTO.self, """
        {"id":"e2","date":"2026-12-02","mealType":"dinner","title":"Tacos","recipeId":"r1","recipe":null,"cook":null}
        """)
        #expect(e.kind == nil)
        #expect(e.dishes == nil)
    }
}

@Suite struct CookbookRequestTests {
    @Test func homeWithoutFiltersHasNoQuery() {
        #expect(CookbookRequest.homePath(filters: CookbookFilters()) == "/api/cookbook/home")
    }

    @Test func homeCarriesEveryFilter() {
        var f = CookbookFilters()
        f.type = .recipes
        f.course = "side"
        f.cuisine = "mexican"
        f.tag = "Green veg"
        f.minTaste = 4
        #expect(CookbookRequest.homePath(filters: f)
                == "/api/cookbook/home?type=recipes&course=side&cuisine=mexican&tag=Green%20veg&minTaste=4")
    }

    /// `.urlQueryAllowed` leaves `&` and `+` alone, which would split or mangle a tag.
    @Test func aTagWithAnAmpersandOrPlusIsEncoded() {
        var f = CookbookFilters()
        f.tag = "mac & cheese+"
        #expect(CookbookRequest.homePath(filters: f) == "/api/cookbook/home?tag=mac%20%26%20cheese%2B")
    }

    @Test func browseCarriesSetSearchSortAndFilters() {
        var f = CookbookFilters()
        f.type = .meals
        let path = CookbookRequest.browsePath(set: .collection("c1"), query: "rice", sort: .cooked, filters: f)
        #expect(path == "/api/cookbook/browse?set=collection%3Ac1&q=rice&sort=cooked&type=meals")
    }

    /// No sort until the user picks one: a shelf keeps its server order (Recently viewed).
    @Test func browseOmitsAnUnchosenSortAndABlankSearch() {
        let path = CookbookRequest.browsePath(set: .shelf("recently_viewed"), query: "  ", sort: nil, filters: CookbookFilters())
        #expect(path == "/api/cookbook/browse?set=shelf%3Arecently_viewed")
    }

    @Test func filtersReportWhetherAnyIsActive() {
        var f = CookbookFilters()
        #expect(!f.isActive)
        f.minTaste = 3
        #expect(f.isActive)
    }
}

@Suite struct CookbookSetTests {
    /// Row keys are not browse sets: shelves are bare on the home but `shelf:`-prefixed in browse.
    @Test func mapsEachRowKindToItsBrowseSet() {
        #expect(CookbookSet.forRow(key: "recently_viewed", kind: "shelf") == .shelf("recently_viewed"))
        #expect(CookbookSet.forRow(key: "meals", kind: "meals") == .meals)
        #expect(CookbookSet.forRow(key: "collection:c1", kind: "collection") == .collection("c1"))
        #expect(CookbookSet.forRow(key: "mystery", kind: "other") == nil)
    }

    @Test func roundTripsTheQueryValue() {
        for s in [CookbookSet.recipes, .meals, .all, .shelf("to_try"), .collection("c9")] {
            #expect(CookbookSet(queryValue: s.queryValue) == s)
        }
        #expect(CookbookSet(queryValue: "nonsense") == nil)
    }

    /// Browse all opens what the home shows: recipes and meals together, or just one.
    @Test func browseAllFollowsTheTypeFilter() {
        var f = CookbookFilters()
        #expect(CookbookSet.all.queryValue == "all")
        #expect(f.browseAllSet == .all)
        f.type = .recipes
        #expect(f.browseAllSet == .recipes)
        f.type = .meals
        #expect(f.browseAllSet == .meals)
    }

    @Test func defaultSortFollowsTheSet() {
        #expect(CookbookSet.recipes.defaultSortLabel == "A to Z")
        #expect(CookbookSet.all.defaultSortLabel == "A to Z")
        #expect(CookbookSet.shelf("not_lately").defaultSortLabel == "Shelf order")
    }
}

@Suite struct CookbookBrowseMenuTests {
    private let options: [WaffledAPI.CookbookRowOption] = [
        .init(key: "recently_viewed", title: "Recently viewed", kind: "shelf", hidden: false),
        .init(key: "meals", title: "Your meals", kind: "meals", hidden: false),
        .init(key: "to_try", title: "To try", kind: "shelf", hidden: false),
        .init(key: "collection:c1", title: "Rice dishes", kind: "collection", hidden: true),
        .init(key: "not_lately", title: "Haven't made lately", kind: "shelf", hidden: false),
    ]

    @Test func listsAllRecipesMealsEveryShelfAndEveryCollection() {
        let sections = CookbookBrowseMenu.sections(rowOptions: options, counts: [:])
        #expect(sections.map(\.title) == [nil, "Smart shelves", "Your collections"])
        #expect(sections[0].items.map(\.set) == [.all, .recipes, .meals])
        #expect(sections[0].items.first?.title == "Recipes and meals")
        #expect(sections[1].items.map(\.title) == ["Recently viewed", "To try", "Haven't made lately"])
        // A hidden row is hidden on the home only; the menu still reaches it.
        #expect(sections[2].items.map(\.set) == [.collection("c1")])
    }

    @Test func dropsAnEmptyCollectionsSection() {
        let sections = CookbookBrowseMenu.sections(rowOptions: Array(options.prefix(3)), counts: [:])
        #expect(sections.map(\.title) == [nil, "Smart shelves"])
    }

    @Test func carriesKnownCounts() {
        let sections = CookbookBrowseMenu.sections(rowOptions: options, counts: ["to_try": 6])
        #expect(sections[1].items.first { $0.title == "To try" }?.count == 6)
        #expect(sections[1].items.first { $0.title == "Recently viewed" }?.count == nil)
    }
}

@Suite struct CookbookRowEditorTests {
    private var editor: CookbookRowEditor {
        CookbookRowEditor(options: [
            .init(key: "recently_viewed", title: "Recently viewed", kind: "shelf", hidden: false),
            .init(key: "meals", title: "Your meals", kind: "meals", hidden: false),
            .init(key: "never_cooked", title: "Never cooked", kind: "shelf", hidden: true),
        ])
    }

    @Test func savesEveryRowInOrderWithItsHiddenFlag() {
        #expect(editor.body == ["rows": .array([
            .object(["key": .string("recently_viewed"), "hidden": .bool(false)]),
            .object(["key": .string("meals"), "hidden": .bool(false)]),
            .object(["key": .string("never_cooked"), "hidden": .bool(true)]),
        ])])
    }

    @Test func movingAndHidingChangeTheBody() {
        var e = editor
        e.move(from: IndexSet(integer: 2), to: 0)
        e.toggleHidden("meals")
        #expect(e.rows.map(\.key) == ["never_cooked", "recently_viewed", "meals"])
        #expect(e.rows.map(\.hidden) == [true, false, true])
    }
}

@Suite struct CookbookHeroTests {
    private func entry(kind: String?, dishes: [WaffledAPI.WeekEntryDTO.NightDish]?, mealId: String? = "m7",
                       recipeId: String? = nil, detail: String? = nil) -> WaffledAPI.WeekEntryDTO {
        var e = WaffledAPI.WeekEntryDTO(
            id: "e1", date: "2026-12-02", mealType: "dinner", title: kind == "leftovers" ? "Leftovers" : nil,
            recipeId: recipeId, mealId: mealId,
            meal: mealId.map { .init(id: $0, name: "Honey Walnut Shrimp night", servings: 4, recipes: []) },
            recipe: nil, cook: nil)
        e.kind = kind
        e.detail = detail
        e.dishes = dishes
        return e
    }

    private func dish(_ id: String, _ title: String, source: String, role: String = "side") -> WaffledAPI.WeekEntryDTO.NightDish {
        .init(recipeId: id, title: title, emoji: nil, imageUrl: nil, course: nil, role: role,
              source: source, slotId: source == "pick" ? "s1" : nil, pickIndex: source == "pick" ? 0 : nil, locked: false)
    }

    @Test func aMealNightWithPicksCanCookAndReroll() {
        let hero = CookbookHeroContent(.tonight(entry(kind: "meal", dishes: [
            dish("r2", "Honey walnut shrimp", source: "fixed", role: "main"),
            dish("r5", "Bok choy with garlic", source: "pick"),
        ])))
        #expect(hero.eyebrow == "Tonight · from your plan")
        #expect(hero.title == "Honey Walnut Shrimp night")
        #expect(hero.dishLine == "Honey walnut shrimp · Bok choy with garlic")
        #expect(hero.canCook)
        #expect(hero.canReroll)
        #expect(hero.open == .meal(id: "m7"))
    }

    @Test func aMealNightCooksItsNightPlate() {
        let hero = CookbookHeroContent(.tonight(entry(kind: "meal", dishes: [
            dish("r2", "Honey walnut shrimp", source: "fixed", role: "main"),
            dish("r5", "Bok choy with garlic", source: "pick"),
        ])))
        guard case .plate(let plate)? = hero.cookTarget else { Issue.record("expected a plate"); return }
        #expect(plate.recipes.map(\.recipeId) == ["r2", "r5"])
    }

    /// An older server omits `dishes`: a meal night still cooks, by the meal's id.
    @Test func anOlderServersMealNightCooksByMealId() {
        let hero = CookbookHeroContent(.tonight(entry(kind: nil, dishes: nil)))
        #expect(hero.cookTarget == .meal(id: "m7"))
        #expect(hero.canCook)
    }

    @Test func anOlderServersRecipeNightCooksTheRecipe() {
        let hero = CookbookHeroContent(.tonight(entry(kind: nil, dishes: nil, mealId: nil, recipeId: "r1")))
        #expect(hero.cookTarget == .recipe(id: "r1"))
    }

    @Test func anOlderServersFreeTextNightCannotCook() {
        let hero = CookbookHeroContent(.tonight(entry(kind: nil, dishes: nil, mealId: nil)))
        #expect(hero.cookTarget == nil)
        #expect(!hero.canCook)
    }

    @Test func aNightWithoutPicksHasNoReroll() {
        let hero = CookbookHeroContent(.tonight(entry(kind: "meal", dishes: [dish("r2", "Shrimp", source: "fixed")])))
        #expect(hero.canCook)
        #expect(!hero.canReroll)
    }

    /// Leftovers / eating out carry no dishes: nothing to cook, nothing to open.
    @Test func aLeftoversNightCannotCook() {
        let hero = CookbookHeroContent(.tonight(entry(kind: "leftovers", dishes: [], mealId: nil, detail: "From Mon dinner")))
        #expect(hero.title == "Leftovers")
        #expect(hero.dishLine == "From Mon dinner")
        #expect(!hero.canCook)
        #expect(hero.cookTarget == nil)
        #expect(!hero.canReroll)
        #expect(hero.open == nil)
    }

    @Test func aRecipeNightOpensTheRecipe() {
        let hero = CookbookHeroContent(.tonight(entry(kind: "recipe", dishes: [dish("r1", "Tacos", source: "recipe")],
                                                      mealId: nil, recipeId: "r1")))
        #expect(hero.open == .recipe(id: "r1"))
        #expect(hero.canCook)
        #expect(hero.cookTarget == .recipe(id: "r1"))
    }

    @Test func aSuggestionOffersTheRecipe() throws {
        let r = try decode(WaffledAPI.CookbookRecipeCard.self, recipeCardJSON)
        let hero = CookbookHeroContent(.suggestion(r))
        #expect(hero.eyebrow == "Nothing planned tonight · how about")
        #expect(hero.title == "Miso glazed salmon")
        #expect(hero.canCook)
        #expect(!hero.canReroll)
        #expect(hero.open == .recipe(id: "r1"))
    }

    /// Cook Mode for a meal night cooks the NIGHT's dishes (fixed + picks).
    @Test func cookingAMealNightTakesItsPicksToo() throws {
        let e = entry(kind: "meal", dishes: [
            dish("r2", "Honey walnut shrimp", source: "fixed", role: "main"),
            dish("r5", "Bok choy with garlic", source: "pick"),
        ])
        let plate = try #require(CookbookHeroContent.nightPlate(e))
        #expect(plate.id == "m7")
        #expect(plate.recipes.map(\.recipeId) == ["r2", "r5"])
        #expect(plate.recipes.map(\.role) == ["main", "side"])
    }

    // The week carousel. Today, 2026-12-02, is a Wednesday.
    private func night(_ id: String, _ date: String, status: String = "planned", picks: Bool = true) -> WaffledAPI.WeekEntryDTO {
        var e = WaffledAPI.WeekEntryDTO(id: id, date: date, mealType: "dinner", title: nil, recipeId: nil, mealId: "m7",
                                        meal: .init(id: "m7", name: "Shrimp night", servings: 4, recipes: []),
                                        recipe: nil, cook: nil)
        e.kind = "meal"
        e.status = status
        e.dishes = [dish("r2", "Shrimp", source: "fixed", role: "main")] + (picks ? [dish("r5", "Bok choy", source: "pick")] : [])
        return e
    }

    private let today = "2026-12-02"

    @Test func eachNightIsNamedByItsDay() {
        #expect(CookbookHeroContent(night: night("a", "2026-11-30", status: "cooked"), today: today).eyebrow == "Mon · cooked ✓")
        #expect(CookbookHeroContent(night: night("b", "2026-12-01"), today: today).eyebrow == "Tue · not cooked")
        #expect(CookbookHeroContent(night: night("c", today), today: today).eyebrow == "Tonight · from your plan")
        #expect(CookbookHeroContent(night: night("d", "2026-12-03"), today: today).eyebrow == "Tomorrow")
        #expect(CookbookHeroContent(night: night("e", "2026-12-04"), today: today).eyebrow == "Fri · from your plan")
        #expect(CookbookHeroContent(night: night("d", "2026-12-03"), today: today).dayLabel == "Tomorrow")
    }

    @Test func onlyTonightCooks() {
        #expect(CookbookHeroContent(night: night("c", today), today: today).canCook)
        let tomorrow = CookbookHeroContent(night: night("d", "2026-12-03"), today: today)
        #expect(!tomorrow.canCook)
        #expect(tomorrow.open == .meal(id: "m7"))
        #expect(tomorrow.entry?.id == "d")
    }

    @Test func upcomingNightsRerollButPastOnesDoNot() {
        #expect(CookbookHeroContent(night: night("d", "2026-12-03"), today: today).canReroll)
        #expect(!CookbookHeroContent(night: night("b", "2026-12-01"), today: today).canReroll)
    }

    @Test func theCarouselStartsOnTonight() {
        let week = [night("b", "2026-12-01"), night("c", today), night("d", "2026-12-03")]
        let c = CookbookHeroContent.slides(hero: .tonight(week[1]), week: week, today: today)
        #expect(c.slides.map(\.id) == ["b", "c", "d"])
        #expect(c.start == 1)
    }

    @Test func theSuggestionTakesTonightsPlaceWhenNothingIsPlanned() throws {
        let r = try decode(WaffledAPI.CookbookRecipeCard.self, recipeCardJSON)
        let week = [night("b", "2026-12-01"), night("d", "2026-12-03")]
        let c = CookbookHeroContent.slides(hero: .suggestion(r), week: week, today: today)
        #expect(c.slides.map(\.id) == ["b", "suggestion", "d"])
        #expect(c.start == 1)
        #expect(c.slides[1].eyebrow == "Nothing planned tonight · how about")
    }

    @Test func anEmptyWeekIsTheSingleHero() {
        let c = CookbookHeroContent.slides(hero: .tonight(night("c", today)), week: [], today: today)
        #expect(c.slides.map(\.id) == ["c"])
        #expect(c.start == 0)
    }

    @Test func withNothingTonightItStartsOnTheNextNight() {
        let week = [night("b", "2026-12-01"), night("d", "2026-12-03")]
        let c = CookbookHeroContent.slides(hero: nil, week: week, today: today)
        #expect(c.start == 1)
    }
}

@Suite struct CookbookFormatTests {
    @Test func minutesReadLikeTheMock() {
        #expect(CookbookFormat.minutes(35) == "35 min")
        #expect(CookbookFormat.minutes(60) == "1 hr")
        #expect(CookbookFormat.minutes(70) == "1 hr 10")
        #expect(CookbookFormat.minutes(nil) == nil)
    }

    @Test func aCardNamesItsCourseOnce() throws {
        func pills(_ course: String, _ tags: String) throws -> [String] {
            try decode(WaffledAPI.CookbookRecipeCard.self, """
            {"id":"r1","title":"Rice","course":\(course),"tags":\(tags)}
            """).pills
        }
        #expect(try pills("\"side\"", "[\"side\",\"Quick\"]") == ["Side", "Quick"])
        #expect(try pills("\"main\"", "[\"Seafood\",\"Main\"]") == ["Main", "Seafood"])
        #expect(try pills("\"main\"", "[\"Main\"]") == ["Main"])
        #expect(try pills("null", "[\"Quick\",\"Kids\",\"Rice\"]") == ["Quick", "Kids"])
    }

    @Test func recipeMetaLine() {
        #expect(CookbookFormat.meta(minutes: 30, cookedCount: 0) == "30 min · Not cooked yet")
        #expect(CookbookFormat.meta(minutes: nil, cookedCount: 12) == "Cooked 12×")
    }

    @Test func mealSubtitleNamesDishesThenPools() {
        #expect(CookbookFormat.mealLine(dishes: ["Shrimp", "White rice"], pools: ["Green veg"])
                == "Shrimp · White rice · shuffled green veg")
        #expect(CookbookFormat.mealLine(dishes: [], pools: []) == "No dishes yet")
    }

    /// The filter values come from the server's whole library, uniqued without regard to
    /// case (its `distinct` is case-sensitive, and both spellings would render the same).
    @Test func facetsComeFromTheServerUniquedAndSorted() {
        let f = CookbookFacets(WaffledAPI.CookbookFilterOptions(
            courses: ["main", "dessert"], cuisines: ["mexican", "Italian", "italian", " "],
            tags: ["Rice", "Main", "rice", "Seafood"]))
        #expect(f.courses == ["main", "dessert"])
        #expect(f.cuisines == ["Italian", "mexican"])
        #expect(f.tags == ["Main", "Rice", "Seafood"])
    }

    /// No options from an older server: the fixed course list, and no cuisine or tag menus.
    @Test func withoutServerOptionsCoursesFallBackToTheFixedList() {
        let f = CookbookFacets(nil)
        #expect(f.courses == CookbookFilters.courses)
        #expect(f.cuisines.isEmpty)
        #expect(f.tags.isEmpty)
    }
}

@Suite struct CookbookLayoutTests {
    @Test func gridColumnsByWidth() {
        #expect(CookbookLayout.gridColumns(width: 1100) == 5)   // iPad landscape, beside the rail
        #expect(CookbookLayout.gridColumns(width: 740) == 4)    // iPad portrait
        #expect(CookbookLayout.gridColumns(width: 390) == 2)    // iPhone
    }

    /// iPhone rows show ~2.3 recipe cards so the cut-off one says "scroll".
    @Test func phoneRowsShowAboutTwoAndAThirdCards() {
        let w: CGFloat = 390
        let card = CookbookLayout.recipeCardWidth(width: w)
        let visible = (w - CookbookLayout.edge) / (card + CookbookLayout.gap)
        #expect(visible > 2.1 && visible < 2.5)
    }

    @Test func mealCardsAreWiderThanRecipeCards() {
        for w: CGFloat in [390, 1100] {
            #expect(CookbookLayout.mealCardWidth(width: w) > CookbookLayout.recipeCardWidth(width: w))
        }
    }
}

/// `GET /api/meals/:id` lists pool slots with that night's picks; cooking a meal by id
/// (a timer notification after the app was killed) must cook them along with the fixed dishes.
@Suite struct CookbookMealPicksTests {
    private struct MealResponse: Decodable { let meal: WaffledAPI.MealDTO }

    private func dishJSON(_ id: String, _ title: String, role: String, sortOrder: Int) -> String {
        """
        {"recipeId":"\(id)","title":"\(title)","emoji":null,"category":null,"role":"\(role)","sortOrder":\(sortOrder),
         "prepTimeMinutes":null,"cookTimeMinutes":null,"servings":null,"imageUrl":null,"cook":null,
         "onHand":null,"toBuy":0,"toBuyNames":[]}
        """
    }

    private func meal(slots: String?) throws -> WaffledAPI.MealDTO {
        let slotsField = slots.map { ",\"slots\":\($0)" } ?? ""
        return try decode(MealResponse.self, """
        {"meal":{"id":"m7","name":"Honey Walnut Shrimp night","servings":4,"isSaved":false,"createdBy":null,
         "createdAt":"2026-12-01T00:00:00.000Z","recipeCount":2,"emojis":[],"totalMinutes":null,
         "onHand":null,"toBuy":0,"toBuyNames":[],
         "recipes":[\(dishJSON("r2", "Honey walnut shrimp", role: "main", sortOrder: 0)),
                    \(dishJSON("r3", "White rice", role: "side", sortOrder: 2))]\(slotsField)}}
        """).meal
    }

    /// Fixed at 0 and 2, a two-pick veg pool at 1 that happens to re-pick the rice.
    private let slotsJSON = """
    [{"kind":"fixed","id":"r2","role":"main","sortOrder":0,"recipeId":"r2","title":"Honey walnut shrimp","emoji":null},
     {"kind":"pool","id":"s1","role":"side","sortOrder":1,"pickCount":2,"pool":{"kind":"tag","value":"veg"},
      "avoidLastPick":true,"poolRecipes":[{"id":"r5","title":"Bok choy","emoji":null}],
      "picks":[{"index":1,"recipeId":"r3","title":"White rice","emoji":null,"locked":false},
               {"index":0,"recipeId":"r5","title":"Bok choy","emoji":"🥬","locked":true}]},
     {"kind":"fixed","id":"r3","role":"side","sortOrder":2,"recipeId":"r3","title":"White rice","emoji":null}]
    """

    @Test func decodesPoolSlotsWithTheirPicks() throws {
        let m = try meal(slots: slotsJSON)
        let pool = try #require(m.slots?.first { $0.kind == "pool" })
        #expect(pool.picks?.map(\.recipeId) == ["r3", "r5"])
        #expect(pool.picks?.last?.locked == true)
    }

    @Test func thePlateToCookIncludesPicksInSlotOrderDeduped() throws {
        let plate = try meal(slots: slotsJSON).withPoolPicks
        #expect(plate.recipes.map(\.recipeId) == ["r2", "r5", "r3"])
        #expect(plate.recipes.map(\.sortOrder) == [0, 1, 2])
        #expect(plate.recipes.map(\.role) == ["main", "side", "side"])
        #expect(plate.recipes[1].title == "Bok choy")
        #expect(plate.recipeCount == 3)
    }

    @Test func cookModeForTheMealCooksThePick() throws {
        let plate = try meal(slots: slotsJSON).withPoolPicks
        let method = CookMethod(title: "x", steps: [], ingredients: [])
        let session = try #require(CookSession.plate(plate, methods: ["r2": method, "r3": method, "r5": method]))
        #expect(session.contains("r5"))
    }

    /// An older server sends no slots: the plate is the fixed dishes, unchanged.
    @Test func aMealWithoutSlotsIsUnchanged() throws {
        let m = try meal(slots: nil)
        #expect(m.slots == nil)
        #expect(m.withPoolPicks == m)
    }

    /// One slot this build can't read is dropped; the meal (library, detail, builder) still loads.
    @Test func anUnreadableSlotDoesNotFailTheMeal() throws {
        let m = try meal(slots: """
        [{"kind":"pool","id":"s1","role":null,"sortOrder":1,"picks":[{"index":0,"recipeId":"r5","title":null,"emoji":null,"locked":false}]},
         {"kind":7},
         {"kind":"pool","id":"s2","sortOrder":"late","picks":"nope"}]
        """)
        #expect(m.slots?.count == 1)
        #expect(m.withPoolPicks.recipes.map(\.recipeId) == ["r2", "r5", "r3"])
        #expect(m.withPoolPicks.recipes[1].role == "side")
    }
}

/// The Plan's day picker is the Cookbook home in pick mode; these are its rules.
@Suite struct PlanSlotPickTests {
    @Test func theTitleNamesTheSlotAndTheDay() {
        #expect(PlanSlotPick.title(mealType: "dinner", date: "2026-12-08", change: false) == "Add a dinner · Tue Dec 8")
        #expect(PlanSlotPick.title(mealType: "breakfast", date: "2026-12-12", change: true) == "Change breakfast · Sat Dec 12")
    }

    /// The Cookbook has no breakfast or lunch facet; a snack slot opens filtered to snacks.
    @Test func aSnackSlotOpensOnSnacks() {
        #expect(PlanSlotPick.initialFilters(mealType: "snack").course == "snack")
        #expect(PlanSlotPick.initialFilters(mealType: "dinner") == CookbookFilters())
    }

    @Test func aCardPicksItsRecipeOrItsMeal() throws {
        let recipe = try decode(WaffledAPI.CookbookCard.self, recipeCardJSON)
        let meal = try decode(WaffledAPI.CookbookCard.self, mealCardJSON)
        #expect(PlanSlotPick.Choice(recipe) == .recipe("r1"))
        #expect(PlanSlotPick.Choice(meal) == .meal("m1"))
    }

    @Test func eachChoiceWritesItsSlot() {
        #expect(PlanSlotPick.Choice.recipe("r1").write(date: "2026-12-08", mealType: "dinner")
                == .set(date: "2026-12-08", mealType: "dinner", recipeId: "r1", title: nil))
        #expect(PlanSlotPick.Choice.meal("m1").write(date: "2026-12-08", mealType: "lunch")
                == .schedulePlate(mealId: "m1", date: "2026-12-08", mealType: "lunch"))
        #expect(PlanSlotPick.Choice.placeholder(.eatingOut, detail: "Monk’s Café").write(date: "2026-12-08", mealType: "dinner")
                == .placeholder(date: "2026-12-08", mealType: "dinner", kind: "eating_out", title: "Eating out", detail: "Monk’s Café"))
        #expect(PlanSlotPick.Choice.placeholder(.leftovers, detail: nil).write(date: "2026-12-08", mealType: "lunch")
                == .placeholder(date: "2026-12-08", mealType: "lunch", kind: "leftovers", title: "Leftovers", detail: nil))
    }

    /// A blank answer plans the night without a line rather than with an empty one.
    @Test func aBlankDetailIsNoDetail() {
        #expect(PlanSlotPick.Choice.placeholder(.tryNew, detail: "   ").write(date: "2026-12-08", mealType: "dinner")
                == .placeholder(date: "2026-12-08", mealType: "dinner", kind: "try_new", title: "Try something new", detail: nil))
    }

    @Test func theNoRecipeNightsAreTheWebPickersThree() {
        #expect(PlanSlotPick.placeholders.map(\.label) == ["Eating out", "Leftovers", "Try something new"])
    }

    /// Each no-recipe night asks for its optional line, as on the web.
    @Test func eachPlaceholderAsksForALine() {
        #expect(PlanSlotPick.ask(.eatingOut).label == "Where are you eating?")
        #expect(PlanSlotPick.ask(.leftovers).label == "What’s left over?")
        #expect(PlanSlotPick.ask(.tryNew).label == "What do you want to try?")
    }

    /// What was typed in the search plans a note night with that title, trimmed.
    @Test func typedTextPlansANoteNight() {
        #expect(PlanSlotPick.Choice.typed("  Tacos at Mom’s ").write(date: "2026-12-08", mealType: "dinner")
                == .placeholder(date: "2026-12-08", mealType: "dinner", kind: "note", title: "Tacos at Mom’s", detail: nil))
    }

    /// Changing a night of the same kind starts from the line it already has.
    @Test func changingANightStartsFromItsLine() throws {
        let out = try decode(WaffledAPI.WeekEntryDTO.self, """
        {"id":"e1","date":"2026-12-08","mealType":"dinner","title":"Eating out","recipeId":null,"mealId":null,
         "kind":"eating_out","detail":"Monk’s Café"}
        """)
        #expect(PlanSlotPick.startingDetail(.eatingOut, current: .init(out)) == "Monk’s Café")
        #expect(PlanSlotPick.startingDetail(.tryNew, current: .init(out)) == "")
        #expect(PlanSlotPick.startingDetail(.eatingOut, current: nil) == "")
    }
}

// The Cookbook as a picker held to recipes (Swap once, a Meal Builder dish) and as the way
// to fill a collection (each tap adds; what is in is marked).
@Suite struct CookbookPickScopeTests {
    private let options: [WaffledAPI.CookbookRowOption] = [
        .init(key: "to_try", title: "To try", kind: "shelf", hidden: false),
        .init(key: "collection:c1", title: "Rice dishes", kind: "collection", hidden: false),
        .init(key: "collection:c2", title: "Noodles", kind: "collection", hidden: false),
    ]

    @Test func aRecipesOnlyMenuOffersNoMealSets() {
        let sections = CookbookBrowseMenu.sections(rowOptions: options, counts: [:], recipesOnly: true)
        #expect(sections[0].items.map(\.set) == [.recipes])
    }

    @Test func theCollectionBeingFilledIsNotASetToPullFrom() {
        let sections = CookbookBrowseMenu.sections(rowOptions: options, counts: [:], hiding: "c1")
        #expect(sections.last?.items.map(\.set) == [.collection("c2")])
    }

    @Test func aRecipesOnlyPickerNeverOpensAMealSet() {
        #expect(CookbookSet.meals.limited(recipesOnly: true) == .recipes)
        #expect(CookbookSet.all.limited(recipesOnly: true) == .recipes)
        #expect(CookbookSet.shelf("to_try").limited(recipesOnly: true) == .shelf("to_try"))
        #expect(CookbookSet.meals.limited(recipesOnly: false) == .meals)
    }

    private func row(_ key: String, _ kind: String, collection: String? = nil) throws -> WaffledAPI.CookbookRow {
        try decode(WaffledAPI.CookbookRow.self, """
        {"key":"\(key)","kind":"\(kind)","title":"\(key)","collectionId":\(collection.map { "\"\($0)\"" } ?? "null"),"count":0,"items":[]}
        """)
    }

    /// A picker that leaves out every row it was sent says so instead of drawing nothing.
    @Test func aPickerWithNoRowsLeftIsNeverBlank() throws {
        let meals = try row("meals", "meals"), filling = try row("collection:c1", "collection", collection: "c1")
        #expect(CookbookHomeContent.of([meals], recipesOnly: true, narrowed: false, librarySize: 3) == .noShelves)
        #expect(CookbookHomeContent.of([meals], recipesOnly: true, narrowed: true, librarySize: 3) == .nothingMatches)
        #expect(CookbookHomeContent.of([filling], hiding: "c1", narrowed: false, librarySize: 0) == .emptyLibrary)
    }

    /// Recipes that are all kept and cooked lately sit on no shelf; that isn't an empty cookbook.
    @Test func aLibraryOnNoShelfIsNotCalledEmpty() throws {
        #expect(CookbookHomeContent.of([], recipesOnly: true, narrowed: false, librarySize: 3) == .noShelves)
        #expect(CookbookHomeContent.of([], narrowed: false, librarySize: 0) == .emptyLibrary)
    }

    @Test func aPickerDrawsTheRowsItOffers() throws {
        let meals = try row("meals", "meals"), toTry = try row("to_try", "shelf")
        #expect(CookbookHomeContent.of([meals, toTry], recipesOnly: true, narrowed: false, librarySize: 3) == .rows([toTry]))
        #expect(CookbookHomeContent.of([meals, toTry], narrowed: false, librarySize: 3) == .rows([meals, toTry]))
    }

    /// An empty shelf in a recipes-only picker is empty, not "Nothing matches".
    @Test func theRecipesOnlyLockDoesNotNarrowTheGrid() {
        var f = CookbookFilters()
        f.type = .recipes
        #expect(!f.narrowsGrid(query: "", locked: .recipes))
        #expect(f.narrowsGrid(query: "", locked: nil))
        #expect(f.narrowsGrid(query: "rice", locked: .recipes))
        f.tag = "quick"
        #expect(f.narrowsGrid(query: "", locked: .recipes))
    }

    /// Clear keeps the lock, and the lock alone is not a filter to clear.
    @Test func clearKeepsARecipesOnlyLock() {
        var f = CookbookFilters()
        f.type = .recipes
        #expect(!f.isNarrowed(locked: .recipes))
        #expect(f.isNarrowed(locked: nil))
        f.course = "side"
        #expect(f.isNarrowed(locked: .recipes))
        let cleared = f.cleared(locked: .recipes)
        #expect(cleared.type == .recipes)
        #expect(cleared.course == nil)
        #expect(f.cleared(locked: nil) == CookbookFilters())
    }
}

// Loads overlap (a filter tap, a reload on return), and their answers can land in any order.
@MainActor
@Suite struct CookbookModelLoadTests {
    /// Holds each load until the test answers it, in whatever order it likes.
    @MainActor private final class Server {
        var waiting: [CheckedContinuation<WaffledAPI.CookbookHome, Error>] = []
        func home(_: CookbookFilters) async throws -> WaffledAPI.CookbookHome {
            try await withCheckedThrowingContinuation { waiting.append($0) }
        }
        func waitFor(_ n: Int) async { while waiting.count < n { await Task.yield() } }
    }

    private struct Offline: Error {}

    private func home(_ title: String) throws -> WaffledAPI.CookbookHome {
        try decode(WaffledAPI.CookbookHome.self, """
        {"today":"2026-12-02","hero":null,"rowOptions":[],
         "rows":[{"key":"to_try","kind":"shelf","title":"\(title)","count":1,"items":[\(recipeCardJSON)]}]}
        """)
    }

    @Test func anAnswerForOldFiltersKeepsLoadingInsteadOfLookingEmpty() async throws {
        let server = Server()
        let model = CookbookModel(fetchHome: server.home)
        let first = Task { await model.load() }
        await server.waitFor(1)
        model.filters.course = "side"
        let second = Task { await model.load() }
        await server.waitFor(2)

        server.waiting[0].resume(returning: try home("Everything"))
        await first.value
        #expect(model.home == nil)
        #expect(model.loading)

        server.waiting[1].resume(returning: try home("Sides"))
        await second.value
        #expect(model.rows.map(\.title) == ["Sides"])
        #expect(!model.loading)
    }

    @Test func aFailureForOldFiltersIsNotAnError() async throws {
        let server = Server()
        let model = CookbookModel(fetchHome: server.home)
        let first = Task { await model.load() }
        await server.waitFor(1)
        model.filters.course = "side"
        let second = Task { await model.load() }
        await server.waitFor(2)

        server.waiting[0].resume(throwing: Offline())
        await first.value
        #expect(!model.error)
        #expect(model.loading)

        server.waiting[1].resume(throwing: Offline())
        await second.value
        #expect(model.error)
        #expect(!model.loading)
    }

    /// Clearing a filter that matched nothing: the old empty rows are not the new answer.
    @Test func newFiltersLoadAgainOverAnEmptyAnswer() async throws {
        let server = Server()
        let model = CookbookModel(fetchHome: server.home)
        model.filters.course = "snack"
        let first = Task { await model.load() }
        await server.waitFor(1)
        server.waiting[0].resume(returning: try decode(WaffledAPI.CookbookHome.self, #"{"rows":[],"rowOptions":[]}"#))
        await first.value
        #expect(!model.loading)

        model.filters.course = nil
        let second = Task { await model.load() }
        await server.waitFor(2)
        #expect(model.loading)
        server.waiting[1].resume(throwing: Offline())
        await second.value
        #expect(!model.loading)
        #expect(model.error)
    }

    @Test func anOlderAnswerNeverReplacesANewerOne() async throws {
        let server = Server()
        let model = CookbookModel(fetchHome: server.home)
        let first = Task { await model.load() }
        await server.waitFor(1)
        let second = Task { await model.load() }
        await server.waitFor(2)

        server.waiting[1].resume(returning: try home("New"))
        await second.value
        server.waiting[0].resume(returning: try home("Old"))
        await first.value
        #expect(model.rows.map(\.title) == ["New"])
    }
}

@MainActor
@Suite struct CookbookCollectStateTests {
    private func cards() throws -> (WaffledAPI.CookbookCard, WaffledAPI.CookbookCard) {
        (try decode(WaffledAPI.CookbookCard.self, recipeCardJSON), try decode(WaffledAPI.CookbookCard.self, mealCardJSON))
    }

    @Test func marksWhatIsAlreadyInTheCollection() throws {
        let (recipe, meal) = try cards()
        let state = CookbookCollectState(name: "Rice dishes")
        #expect(state.status == "Tap a recipe or meal to add it to Rice dishes.")
        state.loaded([recipe])
        #expect(state.mark(recipe) == "✓ Added")
        #expect(state.mark(meal) == nil)
    }

    @Test func aTapAddsAtOnceAndMarksTheCard() async throws {
        let (_, meal) = try cards()
        let state = CookbookCollectState(name: "Rice dishes")
        var sent: [String] = []
        await state.add(meal) { sent.append($0.id) }
        #expect(sent == ["meal:m1"])
        #expect(state.mark(meal) == "✓ Added")
        #expect(state.status == "Added Honey Walnut Shrimp night")
        #expect(!state.failed)
        // Already in: a second tap sends nothing.
        await state.add(meal) { sent.append($0.id) }
        #expect(sent == ["meal:m1"])
    }

    @Test func aRecipeMadeInThePickerGoesIntoTheCollection() async throws {
        let (card, _) = try cards()
        let state = CookbookCollectState(name: "Rice dishes")
        var sent: [String] = []
        let made = WaffledAPI.RecipeSummary.placeholder(id: "r1", title: "Miso glazed salmon", emoji: nil, category: nil,
                                                        cookTimeMinutes: nil, servings: nil)
        await state.add(created: made) { sent.append($0) }
        #expect(sent == ["r1"])
        #expect(state.mark(card) == "✓ Added")
        #expect(state.status == "Added Miso glazed salmon")
    }

    @Test func saysSoWhenAddingFailsAndLeavesTheCardToTryAgain() async throws {
        let (recipe, _) = try cards()
        let state = CookbookCollectState(name: "Rice dishes")
        struct Boom: Error {}
        await state.add(recipe) { _ in throw Boom() }
        #expect(state.mark(recipe) == nil)
        #expect(state.failed)
        #expect(state.status == "Couldn’t add Miso glazed salmon to Rice dishes.")
    }

    @Test func saysSoWhenItCantTellWhatIsIn() {
        let state = CookbookCollectState(name: "Rice dishes")
        state.lookupFailed()
        #expect(state.status == "Couldn’t check what’s already in Rice dishes, so nothing is shown as added.")
    }
}
