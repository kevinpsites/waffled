import Foundation

// The meal template editor's derivation + request logic, kept out of the views so it is
// tested directly (Tests/MealTemplateTests.swift). A meal is ONE ordered list of slots:
// fixed dishes and "pick N from a pool" slots. See docs/product/cookbook-redesign-plan.md.

/// A slot's role. Course stays main/side/dessert/snack; "extra" (sauce, bread) is a role
/// only, and "base" is a tag, never a role.
enum SlotRole: String, CaseIterable, Identifiable, Hashable, Sendable {
    case main, side, extra, dessert

    var id: String { rawValue }
    var label: String {
        switch self {
        case .main: return "Main"
        case .side: return "Side"
        case .extra: return "Extra"
        case .dessert: return "Dessert"
        }
    }
    /// "a side", "an extra".
    var withArticle: String { (self == .extra ? "an " : "a ") + label.lowercased() }
    var hint: String? { self == .extra ? "sauce, dressing, bread" : nil }

    static func of(_ raw: String?) -> SlotRole { raw.flatMap(SlotRole.init(rawValue:)) ?? .side }

    /// A suggestion's slot from the paired recipe's course: side / dessert keep theirs,
    /// anything else beside a main is a side.
    static func forSuggestion(course: String?) -> SlotRole { course == "dessert" ? .dessert : .side }

    /// The existing add-a-dish sheet speaks `PlateRole`.
    var plateRole: PlateRole { PlateRole(key: rawValue, label: label, addLabel: "Add \(withArticle)") }
}

/// Where a shuffle slot draws from.
enum MealPool: Hashable, Sendable, Decodable {
    case tag(String)
    case collection(String)
    case recipes([String])

    private enum CodingKeys: String, CodingKey { case kind, tag, collectionId, recipeIds }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        switch try c.decode(String.self, forKey: .kind) {
        case "tag": self = .tag(try c.decodeIfPresent(String.self, forKey: .tag) ?? "")
        case "collection": self = .collection(try c.decode(String.self, forKey: .collectionId))
        default: self = .recipes(try c.decodeIfPresent([String].self, forKey: .recipeIds) ?? [])
        }
    }

    var body: JSONValue {
        switch self {
        case .tag(let t): return .object(["kind": .string("tag"), "tag": .string(t)])
        case .collection(let id): return .object(["kind": .string("collection"), "collectionId": .string(id)])
        case .recipes(let ids): return .object(["kind": .string("recipes"), "recipeIds": .array(ids.map(JSONValue.string))])
        }
    }
}

/// One row of the template editor.
struct TemplateSlot: Identifiable, Equatable {
    let id: String
    let isPool: Bool
    var role: SlotRole
    var sortOrder: Int
    var recipeId: String? = nil
    var title: String? = nil
    var emoji: String? = nil
    var pickCount: Int = 1
    var pool: MealPool? = nil
    var avoidLastPick: Bool = true
    var poolRecipes: [WaffledAPI.MealSlotDTO.PoolRecipe] = []
    var picks: [WaffledAPI.MealSlotDTO.Pick] = []

    static func pool(id: String, role: SlotRole, pool: MealPool, names: [String]) -> TemplateSlot {
        TemplateSlot(id: id, isPool: true, role: role, sortOrder: 0, pool: pool,
                     poolRecipes: names.enumerated().map { .init(id: "n\($0.offset)", title: $0.element, emoji: nil) })
    }
}

/// What a past or upcoming night planned from a template drew, and how it went.
struct MealInstanceDTO: Decodable, Identifiable, Hashable, Sendable {
    struct Pick: Decodable, Hashable, Sendable {
        let recipeId: String
        let title: String?
    }
    let entryId: String
    let date: String
    let mealType: String?
    let status: String?
    let note: String?
    let taste: Int?
    let picks: [Pick]
    var id: String { entryId }

    private enum CodingKeys: String, CodingKey { case entryId, date, mealType, status, note, taste, picks }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        entryId = try c.decode(String.self, forKey: .entryId)
        date = try c.decode(String.self, forKey: .date)
        mealType = try c.decodeIfPresent(String.self, forKey: .mealType)
        status = try c.decodeIfPresent(String.self, forKey: .status)
        note = try c.decodeIfPresent(String.self, forKey: .note)
        taste = try c.decodeIfPresent(Int.self, forKey: .taste)
        picks = try c.decodeIfPresent([Pick].self, forKey: .picks) ?? []
    }
}

struct MealInstancesResponse: Decodable, Sendable {
    let instances: [MealInstanceDTO]

    private enum CodingKeys: String, CodingKey { case instances }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        instances = (try c.decodeIfPresent(LossyList<MealInstanceDTO>.self, forKey: .instances))?.items ?? []
    }
}

/// A "Suggested for new slots" row: a paired recipe or tag not already on the meal.
struct TemplateSuggestion: Identifiable, Equatable {
    enum Kind: Equatable {
        case recipe(WaffledAPI.CookbookRecipeCard)
        case tag(String)
    }
    let kind: Kind
    let role: SlotRole

    var id: String {
        switch kind {
        case .recipe(let r): return "recipe:\(r.id)"
        case .tag(let t): return "tag:\(t)"
        }
    }
    var title: String {
        switch kind {
        case .recipe(let r): return r.title
        case .tag(let t): return "Tag: \(t)"
        }
    }
}

/// A partial pool-slot edit; nil fields are left alone server-side.
struct PoolSlotPatch: Equatable {
    var role: SlotRole? = nil
    var pickCount: Int? = nil
    var pool: MealPool? = nil
    var avoidLastPick: Bool? = nil
}

/// Which order write a reorder needs.
enum SlotOrderWrite: Equatable {
    /// `PUT /api/meals/:id/recipes/order`: only safe while every slot is fixed.
    case dishes([String])
    /// `PUT /api/meals/:id/slots/order`: one order across fixed and pool slots.
    case slots([String])
}

enum MealTemplate {
    /// The meal's slots in its one order. A server predating slots sends only `recipes`,
    /// which read as fixed slots.
    static func slots(of meal: WaffledAPI.MealDTO) -> [TemplateSlot] {
        guard let raw = meal.slots else {
            return meal.recipes.sorted { $0.sortOrder < $1.sortOrder }.map {
                TemplateSlot(id: $0.recipeId, isPool: false, role: SlotRole.of($0.role), sortOrder: $0.sortOrder,
                             recipeId: $0.recipeId, title: $0.title, emoji: $0.emoji)
            }
        }
        return raw.enumerated()
            .sorted { ($0.element.sortOrder ?? .max, $0.offset) < ($1.element.sortOrder ?? .max, $1.offset) }
            .compactMap { _, s in
                if s.kind == "pool" {
                    guard let id = s.id else { return nil }
                    return TemplateSlot(id: id, isPool: true, role: SlotRole.of(s.role), sortOrder: s.sortOrder ?? 0,
                                        pickCount: s.pickCount ?? 1, pool: s.pool, avoidLastPick: s.avoidLastPick ?? true,
                                        poolRecipes: s.poolRecipes ?? [], picks: s.picks ?? [])
                }
                guard let rid = s.recipeId ?? s.id else { return nil }
                return TemplateSlot(id: rid, isPool: false, role: SlotRole.of(s.role), sortOrder: s.sortOrder ?? 0,
                                    recipeId: rid, title: s.title, emoji: s.emoji)
            }
    }

    /// "Pool of 6 · tag Green veg", "Pool of 4 · Seafood", "6 hand-picked".
    static func poolSummary(_ slot: TemplateSlot, collectionName: String?) -> String {
        let n = slot.poolRecipes.count
        switch slot.pool {
        case .tag(let t)?: return "Pool of \(n) · tag \(t)"
        case .collection?: return "Pool of \(n) · \(collectionName ?? "a collection")"
        case .recipes?: return "\(n) hand-picked"
        case nil: return "Pool of \(n)"
        }
    }

    /// The first few pool names, then how many more.
    static func poolPreview(_ slot: TemplateSlot, limit: Int = 4) -> String {
        let names = slot.poolRecipes.map { $0.title ?? "Recipe" }
        guard !names.isEmpty else { return "Nothing in this pool yet" }
        let shown = names.prefix(limit).joined(separator: ", ")
        return names.count > limit ? "\(shown), +\(names.count - limit)" : shown
    }

    /// Fixed → Shuffle: the recipe's first tag, else a hand-picked pool holding just it.
    static func defaultPool(recipeId: String, tags: [String]) -> MealPool {
        if let tag = tags.map({ $0.trimmingCharacters(in: .whitespaces) }).first(where: { !$0.isEmpty }) { return .tag(tag) }
        return .recipes([recipeId])
    }

    /// Shuffle → Fixed: the first pool recipe, else whatever was drawn.
    static func defaultFixedRecipe(_ slot: TemplateSlot) -> String? {
        slot.poolRecipes.first?.id ?? slot.picks.first?.recipeId
    }

    static func clampPickCount(_ n: Int) -> Int { min(10, max(1, n)) }

    /// The write a `List.onMove` needs, or nil when nothing moved.
    static func reorder(_ slots: [TemplateSlot], from: IndexSet, to: Int) -> SlotOrderWrite? {
        var ids = slots.map(\.id)
        let before = ids
        let moving = from.sorted().map { ids[$0] }
        for i in from.sorted(by: >) { ids.remove(at: i) }
        let removedBefore = from.filter { $0 < to }.count
        ids.insert(contentsOf: moving, at: max(0, min(to - removedBefore, ids.count)))
        guard ids != before else { return nil }
        return slots.contains(where: \.isPool) ? .slots(ids) : .dishes(ids)
    }

    /// The main whose pairings feed the suggestions.
    static func mainRecipeId(_ slots: [TemplateSlot]) -> String? {
        slots.first { !$0.isPool && $0.role == .main }?.recipeId
    }

    /// The main's pairings that aren't on the meal yet, as a fixed recipe or a pool.
    static func suggestions(_ pairings: [WaffledAPI.RecipePairingDTO], slots: [TemplateSlot]) -> [TemplateSuggestion] {
        var onMeal = Set(slots.compactMap(\.recipeId))
        var tags = Set<String>()
        for s in slots {
            switch s.pool {
            case .recipes(let ids)?: onMeal.formUnion(ids)
            case .tag(let t)?: tags.insert(t.lowercased())
            default: break
            }
        }
        return pairings.compactMap { p in
            if let r = p.recipe {
                return onMeal.contains(r.id) ? nil : TemplateSuggestion(kind: .recipe(r), role: .forSuggestion(course: r.course))
            }
            guard let t = p.tag?.trimmingCharacters(in: .whitespaces), !t.isEmpty, !tags.contains(t.lowercased()) else { return nil }
            return TemplateSuggestion(kind: .tag(t), role: .side)
        }
    }

    /// "Nov 18 · with Garlic broccoli".
    static func instanceTitle(_ i: MealInstanceDTO, now: Date) -> String {
        let date = CookLogFormat.dateLabel(i.date, now: now)
        let picks = i.picks.compactMap(\.title)
        return picks.isEmpty ? date : "\(date) · with \(picks.joined(separator: ", "))"
    }

    /// "✓ Cooked · Taste 5" or "Planned".
    static func instanceStatus(_ i: MealInstanceDTO) -> String {
        guard i.status == "cooked" else { return "Planned" }
        return i.taste.map { "✓ Cooked · Taste \($0)" } ?? "✓ Cooked"
    }

    /// "Inherits from its recipes: Seafood · Fried · Cooked 8 times · last Nov 18".
    static func inheritsLine(_ meal: WaffledAPI.MealDTO, now: Date) -> String? {
        var parts = meal.tags ?? []
        if let n = meal.cookedCount, n > 0 {
            parts.append(n == 1 ? "Cooked once" : "Cooked \(n) times")
            if let last = meal.lastCookedOn { parts.append("last \(CookLogFormat.dateLabel(last, now: now))") }
        }
        return parts.isEmpty ? nil : parts.joined(separator: " · ")
    }
}

enum MealTemplateRequest {
    static func poolSlot(role: SlotRole, pool: MealPool, pickCount: Int?, avoidLastPick: Bool?) -> [String: JSONValue] {
        var out: [String: JSONValue] = ["role": .string(role.rawValue), "pool": pool.body]
        if let pickCount { out["pickCount"] = .int(pickCount) }
        if let avoidLastPick { out["avoidLastPick"] = .bool(avoidLastPick) }
        return out
    }

    static func poolPatch(_ p: PoolSlotPatch) -> [String: JSONValue] {
        var out: [String: JSONValue] = [:]
        if let role = p.role { out["role"] = .string(role.rawValue) }
        if let n = p.pickCount { out["pickCount"] = .int(n) }
        if let pool = p.pool { out["pool"] = pool.body }
        if let a = p.avoidLastPick { out["avoidLastPick"] = .bool(a) }
        return out
    }

    static func slotOrder(_ ids: [String]) -> [String: JSONValue] {
        ["slotIds": .array(ids.map(JSONValue.string))]
    }
}
