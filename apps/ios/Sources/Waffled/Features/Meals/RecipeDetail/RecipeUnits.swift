import Foundation

// US ⇄ metric for the recipe page's unit switch. Only volume and weight convert; counts
// ("2 cloves") and anything unrecognised pass through as written, and a unit already in
// the target system is left exactly as the author wrote it. Mirrors apps/web/src/lib/units.ts
// (same factors, rounding and fraction snapping) so both platforms show the same amount.

enum MeasureSystem: String, CaseIterable, Identifiable, Sendable {
    case us, metric
    var id: String { rawValue }
    var label: String { self == .us ? "US" : "Metric" }
}

enum RecipeUnits {
    struct Quantity: Equatable {
        var amount: Double
        var unit: String?
    }

    /// The per-device choice (`@AppStorage`); empty until someone flips the switch.
    static let storageKey = "waffled.recipeUnits"

    private enum Kind { case volume, weight }
    private struct Def {
        let system: MeasureSystem
        let kind: Kind
        let base: Double   // ml or g
    }

    private static let tsp = 4.92892, tbsp = 14.7868, cup = 236.588
    private static let ozG = 28.3495, lbG = 453.592

    private static let aliases: [String: Def] = {
        var out: [String: Def] = [:]
        func def(_ names: [String], _ d: Def) { for n in names { out[n] = d } }
        def(["tsp", "tsps", "teaspoon", "teaspoons"], Def(system: .us, kind: .volume, base: tsp))
        def(["tbsp", "tbsps", "tbs", "tbl", "tablespoon", "tablespoons"], Def(system: .us, kind: .volume, base: tbsp))
        def(["floz", "fluidounce", "fluidounces"], Def(system: .us, kind: .volume, base: 29.5735))
        def(["c", "cup", "cups"], Def(system: .us, kind: .volume, base: cup))
        def(["pt", "pint", "pints"], Def(system: .us, kind: .volume, base: 473.176))
        def(["qt", "quart", "quarts"], Def(system: .us, kind: .volume, base: 946.353))
        def(["gal", "gallon", "gallons"], Def(system: .us, kind: .volume, base: 3785.41))
        def(["oz", "ounce", "ounces"], Def(system: .us, kind: .weight, base: ozG))
        def(["lb", "lbs", "pound", "pounds"], Def(system: .us, kind: .weight, base: lbG))
        def(["ml", "milliliter", "milliliters", "millilitre", "millilitres"], Def(system: .metric, kind: .volume, base: 1))
        def(["l", "liter", "liters", "litre", "litres"], Def(system: .metric, kind: .volume, base: 1000))
        def(["g", "gr", "gram", "grams"], Def(system: .metric, kind: .weight, base: 1))
        def(["kg", "kilogram", "kilograms"], Def(system: .metric, kind: .weight, base: 1000))
        return out
    }()

    private static func lookup(_ unit: String?) -> Def? {
        guard let raw = unit?.trimmingCharacters(in: .whitespaces), !raw.isEmpty else { return nil }
        // Recipe shorthand: capital T is a tablespoon, small t a teaspoon. Checked before lowercasing.
        if raw == "T" { return aliases["tbsp"] }
        if raw == "t" { return aliases["tsp"] }
        let key = raw.lowercased().filter { $0 != "." && !$0.isWhitespace }
        return aliases[key]
    }

    static func system(of unit: String?) -> MeasureSystem? { lookup(unit)?.system }

    // The fractions a US recipe is written in: eighths plus thirds.
    private static let nice: [Double] = [0, 1.0 / 8, 1.0 / 4, 1.0 / 3, 3.0 / 8, 1.0 / 2, 5.0 / 8, 2.0 / 3, 3.0 / 4, 7.0 / 8, 1]

    private static func snap(_ n: Double) -> Double {
        let whole = n.rounded(.down)
        let frac = n - whole
        let best = nice.min { abs($0 - frac) < abs($1 - frac) } ?? 0
        let out = whole + best
        return out > 0 ? out : 1.0 / 8
    }

    private static func twoDp(_ n: Double) -> Double { (n * 100).rounded() / 100 }

    private static func toMetric(_ base: Double, _ kind: Kind) -> Quantity {
        let (small, big) = kind == .volume ? ("ml", "l") : ("g", "kg")
        if base >= 1000 { return Quantity(amount: twoDp(base / 1000), unit: big) }
        return Quantity(amount: base < 50 ? base.rounded() : (base / 5).rounded() * 5, unit: small)
    }

    private static func toUS(_ base: Double, _ kind: Kind) -> Quantity {
        if kind == .weight {
            if base >= lbG { return Quantity(amount: snap(base / lbG), unit: "lb") }
            return Quantity(amount: snap(base / ozG), unit: "oz")
        }
        if base < 15 { return Quantity(amount: snap(base / tsp), unit: "tsp") }
        if base < 60 { return Quantity(amount: snap(base / tbsp), unit: "tbsp") }
        let cups = snap(base / cup)
        return Quantity(amount: cups, unit: cups > 1 ? "cups" : "cup")
    }

    static func convert(_ amount: Double, unit: String?, to target: MeasureSystem) -> Quantity {
        guard let d = lookup(unit), d.system != target else { return Quantity(amount: amount, unit: unit) }
        let base = amount * d.base
        return target == .metric ? toMetric(base, d.kind) : toUS(base, d.kind)
    }

    /// "2 cup", "475 ml", or "" with no amount. Scales first so a conversion rounds once.
    static func format(_ amount: Double?, unit: String?, ratio: Double = 1, system: MeasureSystem?) -> String {
        guard let amount else { return "" }
        let scaled = amount * ratio
        let out = system.map { convert(scaled, unit: unit, to: $0) } ?? Quantity(amount: scaled, unit: unit)
        let n = Self.system(of: out.unit) == .metric ? decimal(out.amount) : RecipeAmount.format(out.amount)
        guard !n.isEmpty else { return "" }
        return out.unit.map { $0.isEmpty ? n : "\(n) \(inflect($0, amount: out.amount))" } ?? n
    }

    // Mirrors web `inflectUnit`: written-out units and lb/lbs follow the amount.
    private static let singularPlural: [(String, String)] = [
        ("cup", "cups"), ("pint", "pints"), ("quart", "quarts"), ("gallon", "gallons"),
        ("teaspoon", "teaspoons"), ("tablespoon", "tablespoons"), ("ounce", "ounces"),
        ("pound", "pounds"), ("lb", "lbs"), ("gram", "grams"), ("kilogram", "kilograms"),
        ("milliliter", "milliliters"), ("millilitre", "millilitres"), ("liter", "liters"), ("litre", "litres"),
    ]
    private static let inflections: [String: (String, String)] = {
        var out: [String: (String, String)] = [:]
        for pair in singularPlural { out[pair.0] = pair; out[pair.1] = pair }
        return out
    }()

    static func inflect(_ unit: String, amount: Double) -> String {
        guard let pair = inflections[unit] else { return unit }
        return (amount * 1000).rounded() / 1000 > 1 ? pair.1 : pair.0
    }

    private static func decimal(_ n: Double) -> String {
        let v = twoDp(n)
        return v == v.rounded() ? String(Int(v)) : String(format: "%g", v)
    }

    /// The system most of a recipe's measured ingredients are written in (US on a tie or none).
    static func recipeSystem(_ units: [String?]) -> MeasureSystem {
        var us = 0, metric = 0
        for u in units {
            switch system(of: u) {
            case .us: us += 1
            case .metric: metric += 1
            case nil: break
            }
        }
        return metric > us ? .metric : .us
    }

    /// What the switch shows: the stored choice, else the recipe as written.
    static func displayed(stored: String, units: [String?]) -> MeasureSystem {
        MeasureSystem(rawValue: stored) ?? recipeSystem(units)
    }
}

/// A method step's ingredient tags. A step names ingredients as free text; the amounts in
/// that text follow the servings stepper and the US/Metric switch like the list does.
enum StepChipText {
    private static let quantity = try! NSRegularExpression(
        pattern: #"^\s*(\d+\s+\d+\s*/\s*\d+|\d+\s*/\s*\d+|\d*\s*[¼½¾⅓⅔⅛⅜⅝⅞]|\d+(?:\.\d+)?)\s+(.+)$"#)

    private static let glyphs: [Character: Double] = [
        "¼": 0.25, "½": 0.5, "¾": 0.75, "⅓": 1.0 / 3, "⅔": 2.0 / 3, "⅛": 0.125, "⅜": 0.375, "⅝": 0.625, "⅞": 0.875,
    ]

    static func label(_ chip: String, ingredients: [WaffledAPI.RecipeIngredientDTO], ratio: Double, system: MeasureSystem?) -> String {
        let text = chip.trimmingCharacters(in: .whitespaces)
        // A bare name (how the editor writes a pick with no per-step amount) borrows its row's amount.
        if let row = ingredients.first(where: { $0.name.trimmingCharacters(in: .whitespaces).lowercased() == text.lowercased() }) {
            let amt = RecipeUnits.format(row.amount, unit: row.unit, ratio: ratio, system: system)
            return amt.isEmpty ? chip : "\(amt) \(text)"
        }
        let ns = text as NSString
        guard let m = quantity.firstMatch(in: text, range: NSRange(location: 0, length: ns.length)),
              let amount = parse(ns.substring(with: m.range(at: 1))) else { return chip }
        var rest = ns.substring(with: m.range(at: 2))
        var unit: String?
        let words = rest.split(separator: " ", maxSplits: 2, omittingEmptySubsequences: true).map(String.init)
        if words.count >= 3, RecipeUnits.system(of: words[0] + words[1]) != nil, words[0].lowercased().hasPrefix("fl") {
            unit = "\(words[0]) \(words[1])"
            rest = words[2]
        } else if words.count >= 2, RecipeUnits.system(of: words[0]) != nil {
            unit = words[0]
            rest = words.dropFirst().joined(separator: " ")
        }
        let amt = RecipeUnits.format(amount, unit: unit, ratio: ratio, system: system)
        return amt.isEmpty ? chip : "\(amt) \(rest)"
    }

    /// "1", "1.5", "1/2", "1 1/2", "½", "1½".
    static func parse(_ s: String) -> Double? {
        let t = s.trimmingCharacters(in: .whitespaces)
        if let last = t.last, let g = glyphs[last] {
            let whole = t.dropLast().trimmingCharacters(in: .whitespaces)
            if whole.isEmpty { return g }
            return Double(whole).map { $0 + g }
        }
        if t.contains("/") {
            let parts = t.split(separator: "/").map { $0.trimmingCharacters(in: .whitespaces) }
            guard parts.count == 2, let den = Double(parts[1]), den != 0 else { return nil }
            let left = parts[0].split(separator: " ")
            if left.count == 2, let w = Double(left[0]), let n = Double(left[1]) { return w + n / den }
            return Double(parts[0]).map { $0 / den }
        }
        return Double(t)
    }
}
