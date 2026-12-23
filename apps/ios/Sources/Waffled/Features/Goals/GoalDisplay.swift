import Foundation

/// A goal's unit is one free-text plural ("hours"), so a count of one has to derive its singular.
enum GoalUnit {
    private static let endInIe: Set<String> = ["movies", "cookies", "calories", "smoothies", "selfies"]

    static func singular(_ unit: String) -> String {
        let u = unit.lowercased()
        if u.count < 2 || !u.hasSuffix("s") || u.hasSuffix("ss") || u == "series" { return unit }
        if u.count > 4, u.hasSuffix("ies"), !endInIe.contains(u) { return unit.dropLast(3) + "y" }
        if ["sses", "shes", "ches", "xes"].contains(where: u.hasSuffix) { return String(unit.dropLast(2)) }
        return String(unit.dropLast())
    }

    /// " hours" to follow a number, " hour" when that number is one, "" with no unit. In
    /// "2 of 10 hours", `n` is the 10.
    static func suffix(_ unit: String?, for n: Double?) -> String {
        guard let unit, !unit.isEmpty else { return "" }
        return " " + (n.map { abs($0) == 1 } == true ? singular(unit) : unit)
    }
}

enum GoalCopy {
    static func count(_ n: Int, _ noun: String) -> String { "\(n) \(noun)\(n == 1 ? "" : "s")" }

    /// The heading over a list's remaining goals. Lists are often named "Family goals" already.
    static func moreTitle(listName: String?) -> String {
        let name = (listName ?? "").trimmingCharacters(in: .whitespaces)
        if name.isEmpty { return "More goals · A–Z" }
        return name.lowercased().hasSuffix("goals") ? "More \(name) · A–Z" : "More \(name) goals · A–Z"
    }

    /// The new-goal preview's progress line. A habit counts against its cadence, not a target.
    static func previewProgress(goalType: String, target: String, unit: String,
                                habitPer: String, habitPeriod: String) -> String {
        let isHabit = goalType == "habit"
        let number = (isHabit ? habitPer : target).trimmingCharacters(in: .whitespaces)
        guard !number.isEmpty else { return "Just getting started" }
        let what = isHabit ? (habitPeriod == "day" ? " today" : " this \(habitPeriod)")
            : GoalUnit.suffix(unit.trimmingCharacters(in: .whitespaces), for: Double(number))
        return "0 of \(number)\(what) · just getting started"
    }
}

/// A goal that can be rendered — the fields every goal surface needs to pick its number.
/// Both the list `Goal` and the full `GoalDetail` conform, so one helper serves both.
protocol GoalDisplayable {
    var goalType: String { get }
    var target: Double? { get }
    var totalProgress: Double { get }
    var habitPeriod: String? { get }
    var habitTargetPerPeriod: Int? { get }
    /// Distinct days logged in the CURRENT habit period (household timezone), computed
    /// server-side. `nil` on an older or cached payload that predates the field.
    var periodDone: Double? { get }
    var stepTotal: Int? { get }
    var stepDone: Int? { get }
    /// Consecutive days logged — a habit's milestone axis, not just a badge.
    var streakDays: Int { get }
    /// family (a flat target) | per_person (the target is PER member, so the ring's is
    /// that number × the members).
    var targetBasis: String? { get }
    /// How many people are on the goal — the multiplier for a per_person target.
    var participantCount: Int { get }
    /// Who already logged TODAY — person ids plus the `__family__` sentinel.
    var loggedTodayBy: [String]? { get }
}

/// Which number a goal shows, and what it is measured against.
///
/// A goal is displayed on its TYPE's axis: a **habit** shows completions in the CURRENT
/// period against its cadence ("2 of 5 this week") and never a lifetime total; a
/// **checklist** shows steps done over steps total; everything else shows the cumulative
/// amount against its target. This is the Swift mirror of `apps/web/src/lib/api/goals.ts`
/// (`goalDisplayProgress` / `goalDisplayTarget` / `goalFraction`).
///
/// Keeping the rule in ONE place is the point: iOS previously inlined `totalProgress` in
/// six views, so a "5× a week" habit counted every log it had ever had — logging once
/// last week and once this week read "2 of 5" instead of resetting with the week.
enum GoalDisplay {

    /// The progress figure to show. Never falls back to the lifetime total for a habit:
    /// on an older payload with no `periodDone` that would be exactly the wrong number,
    /// and a 0 makes the staleness visible instead.
    static func progress(_ g: GoalDisplayable) -> Double {
        switch g.goalType {
        case "habit": return g.periodDone ?? 0
        case "checklist": return Double(g.stepDone ?? 0)
        default: return g.totalProgress
        }
    }

    /// What the progress is measured against — the cadence for a habit, the step count
    /// for a checklist, the goal's target otherwise. `nil` when there is nothing to
    /// measure against (a target-less goal, an empty checklist).
    static func target(_ g: GoalDisplayable) -> Double? {
        switch g.goalType {
        case "habit": return g.habitTargetPerPeriod.map(Double.init) ?? g.target
        case "checklist":
            let total = g.stepTotal ?? 0
            return total > 0 ? Double(total) : nil
        default:
            // A per_person target is stated PER member ("read 12 books each"), so the
            // figure to measure the pooled progress against grows with the household:
            // 12 each × 4 = 48. It grows as people join, matching the web.
            guard g.targetBasis == "per_person", let t = g.target else { return g.target }
            return t * Double(max(1, g.participantCount))
        }
    }

    /// 0…1 completion, clamped. 0 when there is no positive target, so a ring or bar
    /// renders empty rather than NaN.
    static func fraction(_ g: GoalDisplayable) -> Double {
        guard let t = target(g), t > 0 else { return 0 }
        return min(progress(g) / t, 1)
    }

    /// The window a habit's count covers — "today" / "this week" / "this month" — for
    /// appending to a ring's caption. `nil` for every other goal type.
    static func periodLabel(_ g: GoalDisplayable) -> String? {
        guard g.goalType == "habit" else { return nil }
        switch g.habitPeriod {
        case "day": return "today"
        case "month": return "this month"
        default: return "this week"
        }
    }

    /// The value a milestone's threshold is measured against — the SAME axis the server
    /// used to decide `reached` (`goalDetail`'s `milestoneAxis`): **streak days** for a
    /// habit, **percent complete** for a checklist, the cumulative total otherwise. A
    /// milestone measures whatever the goal itself measures, so a habit's "🔥 7 days"
    /// counts days in a row — never how many times it has ever been logged.
    static func milestoneAxis(_ g: GoalDisplayable) -> Double {
        switch g.goalType {
        case "habit": return Double(g.streakDays)
        case "checklist":
            let total = g.stepTotal ?? 0
            return total > 0 ? Double(g.stepDone ?? 0) / Double(total) * 100 : 0
        default: return g.totalProgress
        }
    }

    /// How far the next milestone is, in the goal's own units: "4-day streak to go",
    /// "15% to go", "188 to go". Never negative.
    static func milestoneToGo(_ g: GoalDisplayable, threshold: Double, fmt: (Double?) -> String) -> String {
        let toGo = max(0, threshold - milestoneAxis(g))
        switch g.goalType {
        case "habit": return "\(fmt(toGo))-day streak to go"
        case "checklist": return "\(Int(toGo.rounded(.up)))% to go"
        default: return "\(fmt(toGo)) to go"
        }
    }

    /// Whether a habit is already marked done today for everyone currently picked.
    ///
    /// A habit is once per day PER PERSON — `logProgress` silently skips a same-day
    /// duplicate, so without this the Log sheet's button looks like it worked and did
    /// nothing. `who` holds the ids the sheet has selected, including the `__family__`
    /// sentinel a no-person (shared) log uses. Nobody picked, a non-habit, or a response
    /// too old to carry `loggedTodayBy` all gate nothing — the server still dedupes.
    /// `loggedTodayBy` overrides the goal's own list — the Log sheet refetches it on open, since
    /// the goal it was handed may predate today's log.
    static func doneToday(_ g: GoalDisplayable, who: Set<String>, loggedTodayBy: [String]? = nil) -> Bool {
        guard g.goalType == "habit", !who.isEmpty, let logged = loggedTodayBy ?? g.loggedTodayBy else { return false }
        let done = Set(logged)
        return who.allSatisfy { done.contains($0) }
    }

    /// Who a log is credited to, in `loggedTodayBy` terms. A goal with no participants never has
    /// anyone picked, and the server writes that as a family row.
    static func logWho(_ g: GoalDisplayable, picked: Set<String>) -> Set<String> {
        g.participantCount == 0 && picked.isEmpty ? ["__family__"] : picked
    }

    static func habitConfirmLabel(doneToday: Bool) -> String {
        doneToday ? "Already submitted today ✓" : "Mark done for today"
    }

    /// The ring caption under the progress number: "of 5 this week" for a habit, "of 5
    /// steps" for a checklist, "of 1,000 miles" otherwise.
    static func targetCaption(_ g: GoalDisplayable, unit: String?, fmt: (Double?) -> String) -> String {
        let base = "of \(fmt(target(g)))"
        if let period = periodLabel(g) { return "\(base) \(period)" }
        if g.goalType == "checklist" { return "\(base) steps" }
        return base + GoalUnit.suffix(unit, for: target(g))
    }

    private static let weekDay: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "yyyy-MM-dd"
        return f
    }()

    private static let weekLabel: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX")
        f.dateFormat = "MMM d"
        return f
    }()

    /// "3 of 10 hours": a planned week's target against what was logged inside it.
    static func weekPlanAmount(_ t: WaffledAPI.Goal.WeekTarget, unit: String?) -> String {
        "\(goalFmt(t.done)) of \(goalFmt(t.target))\(GoalUnit.suffix(unit, for: t.target))"
    }

    /// "This week: 3 of 10 hours", or before that week starts, "Week of Sep 21: 10 hours" — the
    /// Swift twin of web's `goalWeekPlanLabel`.
    static func weekPlanLabel(_ t: WaffledAPI.Goal.WeekTarget, unit: String?) -> String {
        if t.current { return "This week: \(weekPlanAmount(t, unit: unit))" }
        let day = weekDay.date(from: t.weekStart).map { weekLabel.string(from: $0) } ?? t.weekStart
        return "Week of \(day): \(goalFmt(t.target))\(GoalUnit.suffix(unit, for: t.target))"
    }

    static func weekTargetLabel(_ g: WaffledAPI.Goal) -> String? {
        g.weekPlan.map { weekPlanLabel($0, unit: g.unit) }
    }
}

extension WaffledAPI.Goal: GoalDisplayable {
    var participantCount: Int { participants.count }
}
extension WaffledAPI.GoalDetail: GoalDisplayable {
    var participantCount: Int { participants.count }
}
