import Foundation

// The recipe page's cookbook calls: the cook log, pairings and collection membership.
// Shapes mirror apps/api/src/modules/cookbook/{cook-log,pairings,collections}.ts. Recipes
// are REST-only, so nothing here touches the sync layer.

/// An array where an element this build can't read is dropped instead of failing the
/// whole response (which the user would see as "couldn't reach server").
struct LossyList<Element: Decodable & Hashable & Sendable>: Decodable, Hashable, Sendable {
    var items: [Element]

    init(_ items: [Element]) { self.items = items }

    private struct Attempt: Decodable {
        let value: Element?
        init(from decoder: Decoder) throws { value = try? Element(from: decoder) }
    }

    init(from decoder: Decoder) throws {
        items = try [Attempt](from: decoder).compactMap(\.value)
    }
}

extension WaffledAPI {
    struct RecipeCookDTO: Decodable, Identifiable, Hashable, Sendable {
        let id: String
        let cookedOn: String
        let note: String?
        let taste: Int?
        let filling: Int?
        let cost: Int?
        /// "Nov 18", worked out once at decode so no formatter runs per render.
        let dateLabel: String

        private enum CodingKeys: String, CodingKey { case id, cookedOn, note, taste, filling, cost }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            id = try c.decode(String.self, forKey: .id)
            cookedOn = try c.decode(String.self, forKey: .cookedOn)
            note = try c.decodeIfPresent(String.self, forKey: .note)
            taste = try c.decodeIfPresent(Int.self, forKey: .taste)
            filling = try c.decodeIfPresent(Int.self, forKey: .filling)
            cost = try c.decodeIfPresent(Int.self, forKey: .cost)
            dateLabel = CookLogFormat.dateLabel(cookedOn, now: Date())
        }

        var ratingsLine: String? { CookLogFormat.ratings(taste: taste, filling: filling, cost: cost) }
    }

    struct RecipeCooksResponse: Decodable, Sendable {
        let cooks: [RecipeCookDTO]

        private enum CodingKeys: String, CodingKey { case cooks }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            cooks = (try c.decodeIfPresent(LossyList<RecipeCookDTO>.self, forKey: .cooks))?.items ?? []
        }
    }

    /// `POST /api/recipes/:id/cooked`: the recipe (with fresh ratings) and the logged cook.
    struct CookLogged: Decodable, Sendable {
        let recipe: RecipeSummary
        /// Nil from a server that predates the cook log (it still counted the cook).
        let cook: RecipeCookDTO?
    }

    struct RecipePairingDTO: Decodable, Identifiable, Hashable, Sendable {
        let id: String
        let recipe: CookbookRecipeCard?
        let tag: String?
    }

    struct RecipePairingsDTO: Decodable, Sendable {
        let pairings: [RecipePairingDTO]
        let suggestions: [CookbookRecipeCard]

        private enum CodingKeys: String, CodingKey { case pairings, suggestions }

        init(from decoder: Decoder) throws {
            let c = try decoder.container(keyedBy: CodingKeys.self)
            pairings = ((try c.decodeIfPresent(LossyList<RecipePairingDTO>.self, forKey: .pairings))?.items ?? [])
                .filter { $0.recipe != nil || !($0.tag ?? "").isEmpty }
            suggestions = (try c.decodeIfPresent(LossyList<CookbookRecipeCard>.self, forKey: .suggestions))?.items ?? []
        }
    }

    struct CollectionsResponse: Decodable, Sendable {
        let collections: [CollectionDTO]
    }

    // MARK: calls

    func logCook(recipeId: String, body: [String: JSONValue]) async throws -> CookLogged {
        try await sendReturning("POST", "/api/recipes/\(recipeId)/cooked", body: body, as: CookLogged.self)
    }

    func recipeCooks(recipeId: String) async throws -> [RecipeCookDTO] {
        try await getJSON("/api/recipes/\(recipeId)/cooks", as: RecipeCooksResponse.self).cooks
    }

    func updateCook(recipeId: String, cookId: String, body: [String: JSONValue]) async throws -> RecipeCookDTO {
        struct Resp: Decodable { let cook: RecipeCookDTO }
        return try await sendReturning("PATCH", "/api/recipes/\(recipeId)/cooks/\(cookId)", body: body, as: Resp.self).cook
    }

    func deleteCook(recipeId: String, cookId: String) async throws {
        try await delete("/api/recipes/\(recipeId)/cooks/\(cookId)")
    }

    func recipePairings(recipeId: String) async throws -> RecipePairingsDTO {
        try await getJSON("/api/recipes/\(recipeId)/pairings", as: RecipePairingsDTO.self)
    }

    func savePairings(recipeId: String, body: [String: JSONValue]) async throws -> RecipePairingsDTO {
        try await sendReturning("PUT", "/api/recipes/\(recipeId)/pairings", body: body, as: RecipePairingsDTO.self)
    }

    func collections() async throws -> [CollectionDTO] {
        try await getJSON("/api/collections", as: CollectionsResponse.self).collections
    }

    /// DELETE with a body, which `delete(_:)` can't send.
    func removeFromCollection(id: String, body: [String: JSONValue]) async throws {
        try await send("DELETE", "/api/collections/\(id)/items", body: body)
    }

    @discardableResult
    func setRecipeToTry(id: String, toTry: Bool) async throws -> RecipeSummary {
        struct Resp: Decodable { let recipe: RecipeSummary }
        return try await sendReturning("PATCH", "/api/recipes/\(id)", body: ["toTry": .bool(toTry)], as: Resp.self).recipe
    }
}
