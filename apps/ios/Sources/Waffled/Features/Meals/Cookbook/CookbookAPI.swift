import Foundation

// The Cookbook's REST shapes and calls (`/api/cookbook/*`, `/api/collections/*`). Card
// JSON mirrors apps/api/src/modules/cookbook/cards.ts. Everything the server may send as
// null is optional here: a strict decode failure reads as "couldn't reach server".

extension WaffledAPI {
    struct CookbookRatings: Decodable, Hashable, Sendable {
        let taste: Int?
        let filling: Int?
        let cost: Int?
    }

    struct CookbookRecipeCard: Decodable, Identifiable, Hashable, Sendable {
        let id: String
        let title: String
        let emoji: String?
        let imageUrl: String?
        let course: String?
        let cuisine: String?
        let tags: [String]
        let totalMinutes: Int?
        let cookedCount: Int
        let lastCookedAt: String?
        let toTry: Bool
        let isFavorite: Bool
        let ratings: CookbookRatings?
        let badge: String?
        let plannedOn: String?
        /// "Keep it?" / "Planned Fri", worked out once at decode so no formatter runs per render.
        let badgeText: String?

        private enum CodingKeys: String, CodingKey {
            case id, title, emoji, imageUrl, course, cuisine, tags, totalMinutes, cookedCount
            case lastCookedAt, toTry, isFavorite, ratings, badge, plannedOn
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            title = try c.decode(String.self, forKey: .title)
            emoji = try c.decodeIfPresent(String.self, forKey: .emoji)
            imageUrl = try c.decodeIfPresent(String.self, forKey: .imageUrl)
            course = try c.decodeIfPresent(String.self, forKey: .course)
            cuisine = try c.decodeIfPresent(String.self, forKey: .cuisine)
            tags = try c.decodeIfPresent([String].self, forKey: .tags) ?? []
            totalMinutes = try c.decodeIfPresent(Int.self, forKey: .totalMinutes)
            cookedCount = try c.decodeIfPresent(Int.self, forKey: .cookedCount) ?? 0
            lastCookedAt = try c.decodeIfPresent(String.self, forKey: .lastCookedAt)
            toTry = try c.decodeIfPresent(Bool.self, forKey: .toTry) ?? false
            isFavorite = try c.decodeIfPresent(Bool.self, forKey: .isFavorite) ?? false
            ratings = try c.decodeIfPresent(CookbookRatings.self, forKey: .ratings)
            badge = try c.decodeIfPresent(String.self, forKey: .badge)
            plannedOn = try c.decodeIfPresent(String.self, forKey: .plannedOn)
            badgeText = CookbookFormat.badge(badge, plannedOn: plannedOn)
        }

        /// What the existing recipe detail needs to open; it reloads the rest by id.
        var summary: RecipeSummary {
            .placeholder(id: id, title: title, emoji: emoji, category: course, cookTimeMinutes: totalMinutes, servings: nil)
        }
    }

    struct CookbookMealCard: Decodable, Identifiable, Hashable, Sendable {
        struct Dish: Decodable, Hashable, Sendable {
            let recipeId: String
            let title: String?
            let emoji: String?
            let imageUrl: String?
            let role: String?
        }
        struct Pool: Decodable, Hashable, Sendable {
            let role: String?
            let label: String
        }
        let id: String
        let title: String
        let dishes: [Dish]
        let pools: [Pool]
        let tags: [String]
        let cuisines: [String]
        let totalMinutes: Int?
        let cookedCount: Int
        let lastCookedOn: String?

        private enum CodingKeys: String, CodingKey {
            case id, title, dishes, pools, tags, cuisines, totalMinutes, cookedCount, lastCookedOn
        }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            title = try c.decode(String.self, forKey: .title)
            dishes = try c.decodeIfPresent([Dish].self, forKey: .dishes) ?? []
            pools = try c.decodeIfPresent([Pool].self, forKey: .pools) ?? []
            tags = try c.decodeIfPresent([String].self, forKey: .tags) ?? []
            cuisines = try c.decodeIfPresent([String].self, forKey: .cuisines) ?? []
            totalMinutes = try c.decodeIfPresent(Int.self, forKey: .totalMinutes)
            cookedCount = try c.decodeIfPresent(Int.self, forKey: .cookedCount) ?? 0
            lastCookedOn = try c.decodeIfPresent(String.self, forKey: .lastCookedOn)
        }

        var subtitle: String {
            CookbookFormat.mealLine(dishes: dishes.compactMap(\.title), pools: pools.map(\.label))
        }

        /// What the existing meal detail needs to open; it reloads the plate by id.
        var placeholder: MealDTO {
            .placeholder(id: id, name: title, dishes: dishes.map { ($0.recipeId, $0.title, $0.emoji, $0.role ?? "main") })
        }
    }

    enum CookbookCard: Decodable, Identifiable, Hashable, Sendable {
        case recipe(CookbookRecipeCard)
        case meal(CookbookMealCard)

        private enum TypeKey: String, CodingKey { case type }

        init(from decoder: Decoder) throws {
            let type = try decoder.container(keyedBy: TypeKey.self).decode(String.self, forKey: .type)
            switch type {
            case "recipe": self = .recipe(try CookbookRecipeCard(from: decoder))
            case "meal": self = .meal(try CookbookMealCard(from: decoder))
            default:
                throw DecodingError.dataCorrupted(.init(codingPath: decoder.codingPath,
                                                        debugDescription: "unknown card type \(type)"))
            }
        }

        var id: String {
            switch self {
            case .recipe(let r): return "recipe:\(r.id)"
            case .meal(let m): return "meal:\(m.id)"
            }
        }
    }

    /// One card that failed to decode is dropped, not the whole row.
    private struct LossyCard: Decodable {
        let card: CookbookCard?
        init(from decoder: Decoder) throws { card = try? CookbookCard(from: decoder) }
    }

    struct CookbookRow: Decodable, Identifiable, Hashable, Sendable {
        let key: String
        let kind: String
        let title: String
        let rule: String?
        let collectionId: String?
        let count: Int
        let items: [CookbookCard]
        var id: String { key }

        private enum CodingKeys: String, CodingKey { case key, kind, title, rule, collectionId, count, items }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            key = try c.decode(String.self, forKey: .key)
            kind = try c.decode(String.self, forKey: .kind)
            title = try c.decode(String.self, forKey: .title)
            rule = try c.decodeIfPresent(String.self, forKey: .rule)
            collectionId = try c.decodeIfPresent(String.self, forKey: .collectionId)
            count = try c.decodeIfPresent(Int.self, forKey: .count) ?? 0
            items = (try c.decodeIfPresent([LossyCard].self, forKey: .items) ?? []).compactMap(\.card)
        }

        var set: CookbookSet? { CookbookSet.forRow(key: key, kind: kind) }
    }

    struct CookbookRowOption: Decodable, Identifiable, Hashable, Sendable {
        let key: String
        let title: String
        let kind: String
        let hidden: Bool
        var id: String { key }
    }

    enum CookbookHero: Decodable, Hashable, Sendable {
        case tonight(WeekEntryDTO)
        case suggestion(CookbookRecipeCard)

        private enum CodingKeys: String, CodingKey { case kind, entry, recipe }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            switch try c.decode(String.self, forKey: .kind) {
            case "tonight": self = .tonight(try c.decode(WeekEntryDTO.self, forKey: .entry))
            case "suggestion": self = .suggestion(try c.decode(CookbookRecipeCard.self, forKey: .recipe))
            case let other:
                throw DecodingError.dataCorruptedError(forKey: .kind, in: c, debugDescription: "unknown hero \(other)")
            }
        }
    }

    /// Every course, cuisine and tag in the household's whole library, for the filter menus.
    struct CookbookFilterOptions: Decodable, Hashable, Sendable {
        let courses: [String]
        let cuisines: [String]
        let tags: [String]

        init(courses: [String], cuisines: [String], tags: [String]) {
            self.courses = courses
            self.cuisines = cuisines
            self.tags = tags
        }

        private enum CodingKeys: String, CodingKey { case courses, cuisines, tags }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            courses = try c.decodeIfPresent([String].self, forKey: .courses) ?? []
            cuisines = try c.decodeIfPresent([String].self, forKey: .cuisines) ?? []
            tags = try c.decodeIfPresent([String].self, forKey: .tags) ?? []
        }
    }

    struct CookbookHome: Decodable, Sendable {
        let today: String
        let hero: CookbookHero?
        /// This household week's planned dinners in date order, for the hero carousel.
        /// Empty from a server that predates it: the hero is then the single card.
        let week: [WeekEntryDTO]
        let rows: [CookbookRow]
        let rowOptions: [CookbookRowOption]
        /// Nil from a server that predates it, or one this build can't read.
        let filterOptions: CookbookFilterOptions?

        private enum CodingKeys: String, CodingKey { case today, hero, week, rows, rowOptions, filterOptions }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            today = try c.decodeIfPresent(String.self, forKey: .today) ?? ""
            // A hero this build can't read is no hero, not a failed home.
            hero = (try? c.decodeIfPresent(CookbookHero.self, forKey: .hero)) ?? nil
            week = (try? c.decodeIfPresent([WeekEntryDTO].self, forKey: .week)) ?? []
            rows = try c.decodeIfPresent([CookbookRow].self, forKey: .rows) ?? []
            rowOptions = try c.decodeIfPresent([CookbookRowOption].self, forKey: .rowOptions) ?? []
            filterOptions = (try? c.decodeIfPresent(CookbookFilterOptions.self, forKey: .filterOptions)) ?? nil
        }
    }

    struct CookbookBrowseResult: Decodable, Sendable {
        let set: CookbookSet?
        let label: String
        let title: String
        let rule: String?
        let collectionId: String?
        let count: Int
        let items: [CookbookCard]
        let filterOptions: CookbookFilterOptions?

        private enum CodingKeys: String, CodingKey { case set, label, title, rule, collectionId, count, items, filterOptions }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            set = (try c.decodeIfPresent(String.self, forKey: .set)).flatMap(CookbookSet.init(queryValue:))
            label = try c.decodeIfPresent(String.self, forKey: .label) ?? "Browse"
            title = try c.decode(String.self, forKey: .title)
            rule = try c.decodeIfPresent(String.self, forKey: .rule)
            collectionId = try c.decodeIfPresent(String.self, forKey: .collectionId)
            count = try c.decodeIfPresent(Int.self, forKey: .count) ?? 0
            items = (try c.decodeIfPresent([LossyCard].self, forKey: .items) ?? []).compactMap(\.card)
            filterOptions = (try? c.decodeIfPresent(CookbookFilterOptions.self, forKey: .filterOptions)) ?? nil
        }
    }

    struct CollectionDTO: Decodable, Identifiable, Hashable, Sendable {
        let id: String
        let name: String
        let emoji: String?
    }

    // MARK: calls

    func cookbookHome(filters: CookbookFilters) async throws -> CookbookHome {
        try await getJSON(CookbookRequest.homePath(filters: filters), as: CookbookHome.self)
    }

    func cookbookBrowse(set: CookbookSet, query: String, sort: CookbookSort?, filters: CookbookFilters) async throws -> CookbookBrowseResult {
        try await getJSON(CookbookRequest.browsePath(set: set, query: query, sort: sort, filters: filters),
                          as: CookbookBrowseResult.self)
    }

    func saveCookbookRows(_ editor: CookbookRowEditor) async throws {
        try await send("PUT", "/api/cookbook/rows", body: editor.body)
    }

    func createCollection(name: String) async throws -> CollectionDTO {
        struct Resp: Decodable { let collection: CollectionDTO }
        return try await sendReturning("POST", "/api/collections", body: ["name": .string(name)], as: Resp.self).collection
    }

    func addToCollection(id: String, recipeIds: [String] = [], mealIds: [String] = []) async throws {
        try await send("POST", "/api/collections/\(id)/items", body: [
            "recipeIds": .array(recipeIds.map(JSONValue.string)),
            "mealIds": .array(mealIds.map(JSONValue.string)),
        ])
    }

    /// Re-pick every unlocked pick on a planned night (or one pick, given its slot and
    /// index); answers with the night as it now is.
    func rerollNight(entryId: String, slotId: String? = nil, index: Int? = nil) async throws -> WeekEntryDTO? {
        struct Resp: Decodable { let entry: WeekEntryDTO? }
        return try await sendReturning("POST", "/api/meals/entries/\(entryId)/reroll",
                                       body: PlanRequest.reroll(slotId: slotId, index: index), as: Resp.self).entry
    }

    /// Lock or unlock one pick on a planned night, so Reroll leaves it alone.
    func lockPick(entryId: String, slotId: String, index: Int, locked: Bool) async throws -> WeekEntryDTO? {
        struct Resp: Decodable { let entry: WeekEntryDTO? }
        return try await sendReturning("PATCH", "/api/meals/entries/\(entryId)/picks",
                                       body: PlanRequest.lock(slotId: slotId, index: index, locked: locked), as: Resp.self).entry
    }

    /// Mark a planned night cooked: logs every dish on the night's own date, with the
    /// rate-and-note `body` (`CookDraft.createBody`). Not `POST /api/recipes/:id/cooked`,
    /// which leaves a back-dated plan alone.
    func markNightCooked(entryId: String, body: [String: JSONValue] = [:]) async throws -> WeekEntryDTO? {
        struct Resp: Decodable { let entry: WeekEntryDTO? }
        return try await sendReturning("POST", "/api/meals/entries/\(entryId)/cooked", body: body, as: Resp.self).entry
    }

    /// "Swap once": put another recipe in one pick for this night only; the template is
    /// untouched.
    func swapPick(entryId: String, slotId: String, index: Int, recipeId: String) async throws -> WeekEntryDTO? {
        struct Resp: Decodable { let entry: WeekEntryDTO? }
        return try await sendReturning("PATCH", "/api/meals/entries/\(entryId)/picks",
                                       body: PlanRequest.swap(slotId: slotId, index: index, recipeId: recipeId), as: Resp.self).entry
    }

    // MARK: meal template editor

    /// Fixed → Shuffle in place: the dish becomes a pool slot in the same role and position.
    func dishToPool(mealId: String, recipeId: String, pool: MealPool) async throws -> MealDTO {
        struct Resp: Decodable { let meal: MealDTO }
        return try await sendReturning("POST", "/api/meals/\(mealId)/recipes/\(recipeId)/to-pool",
                                       body: ["pool": pool.body], as: Resp.self).meal
    }

    /// Shuffle → Fixed in place, with the chosen recipe.
    func poolToFixed(mealId: String, slotId: String, recipeId: String) async throws -> MealDTO {
        struct Resp: Decodable { let meal: MealDTO }
        return try await sendReturning("POST", "/api/meals/\(mealId)/pool-slots/\(slotId)/to-fixed",
                                       body: ["recipeId": .string(recipeId)], as: Resp.self).meal
    }

    /// One order across fixed dishes (by recipe id) and pool slots (by slot id).
    func reorderSlots(mealId: String, slotIds: [String]) async throws -> MealDTO {
        struct Resp: Decodable { let meal: MealDTO }
        return try await sendReturning("PUT", "/api/meals/\(mealId)/slots/order",
                                       body: MealTemplateRequest.slotOrder(slotIds), as: Resp.self).meal
    }

    func addPoolSlot(mealId: String, body: [String: JSONValue]) async throws {
        try await send("POST", "/api/meals/\(mealId)/pool-slots", body: body)
    }

    func patchPoolSlot(mealId: String, slotId: String, body: [String: JSONValue]) async throws {
        try await send("PATCH", "/api/meals/\(mealId)/pool-slots/\(slotId)", body: body)
    }

    func deletePoolSlot(mealId: String, slotId: String) async throws {
        try await delete("/api/meals/\(mealId)/pool-slots/\(slotId)")
    }

    /// The nights planned from a template, newest first.
    func mealInstances(mealId: String) async throws -> [MealInstanceDTO] {
        try await getJSON("/api/meals/\(mealId)/instances", as: MealInstancesResponse.self).instances
    }

    /// "Reroll unlocked": every unlocked pick on the nights in `[start, start + days)`.
    func rerollPlan(start: String, days: Int) async throws {
        try await send("POST", "/api/meals/plan/reroll", body: PlanRequest.planReroll(start: start, days: days))
    }
}
