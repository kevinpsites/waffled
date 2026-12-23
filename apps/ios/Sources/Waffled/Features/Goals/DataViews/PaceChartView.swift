import SwiftUI
import Charts

/// Pace — cumulative logged amount vs. the straight-line path to target. Handles
/// three timeframes generically (fixed short/long, or open-ended) — never a
/// hard-coded 365; everything derives from the goal's own start/end.
struct PaceChartView: View {
    let ctx: GoalDataContext

    private var target: Double { ctx.goal.target ?? 0 }
    private var pace: GoalPace? { ctx.stats.pace }
    private var projectedFinish: String? { ctx.stats.projectedFinish }

    private var domainEnd: String {
        if let e = ctx.stats.endDate { return e }
        if let pf = projectedFinish, pf > ctx.stats.today { return pf }
        return GoalDateKey.addDays(ctx.stats.today, 14)
    }

    // Walking every calendar day (potentially years' worth) to emit one chart
    // point apiece is wasted work: between logged days the cumulative total never
    // changes, so those interior points are collinear and contribute nothing to
    // the visible line. `ctx.stats.byDay` only holds days that actually have a
    // log (sparse), so instead we walk just those, emitting a flat point just
    // before each jump (holding the previous value right up to the day before)
    // and the jump point itself — the same rendered staircase shape, without
    // visiting every no-op day in between.
    private var points: [(date: Date, cumulative: Double)] {
        var cum = 0.0
        var result: [(Date, Double)] = [(GoalDateKey.parse(ctx.stats.startDate), 0)]
        let activeDates = ctx.stats.byDay.keys.filter { $0 >= ctx.stats.startDate && $0 <= ctx.stats.today }.sorted()
        for d in activeDates {
            let dayBefore = GoalDateKey.addDays(d, -1)
            if dayBefore >= ctx.stats.startDate { result.append((GoalDateKey.parse(dayBefore), cum)) }
            cum += ctx.stats.dayEntry(d).total
            result.append((GoalDateKey.parse(d), cum))
        }
        result.append((GoalDateKey.parse(ctx.stats.today), cum))
        return result
    }
    private var total: Double { points.last?.1 ?? 0 }
    private var yUpper: Double { max(target, total) > 0 ? max(target, total) * 1.05 : 1 }

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            // Badge beside the title when it fits, under it on a narrow card — never squeezed.
            ViewThatFits(in: .horizontal) {
                HStack(alignment: .top, spacing: 12) { titleBlock; Spacer(minLength: 0); paceBadge }
                VStack(alignment: .leading, spacing: 8) { titleBlock; paceBadge }
            }

            Chart {
                ForEach(points, id: \.date) { p in
                    AreaMark(x: .value("Date", p.date), y: .value("Total", p.cumulative))
                        .foregroundStyle(LinearGradient(colors: [WF.success.opacity(0.28), WF.success.opacity(0)], startPoint: .top, endPoint: .bottom))
                    LineMark(x: .value("Date", p.date), y: .value("Total", p.cumulative))
                        .foregroundStyle(WF.successD)
                        .lineStyle(StrokeStyle(lineWidth: 3, lineJoin: .round))
                }
                if pace != nil {
                    LineMark(x: .value("Date", GoalDateKey.parse(ctx.stats.startDate)), y: .value("Pace", 0.0), series: .value("Series", "pace"))
                        .foregroundStyle(WF.ink3).lineStyle(StrokeStyle(lineWidth: 2, dash: [5, 5]))
                    LineMark(x: .value("Date", GoalDateKey.parse(domainEnd)), y: .value("Pace", target), series: .value("Series", "pace"))
                        .foregroundStyle(WF.ink3).lineStyle(StrokeStyle(lineWidth: 2, dash: [5, 5]))
                } else if target > 0 {
                    RuleMark(y: .value("Target", target))
                        .foregroundStyle(WF.ink3).lineStyle(StrokeStyle(lineWidth: 2, dash: [5, 5]))
                }
                RuleMark(x: .value("Today", GoalDateKey.parse(ctx.stats.today)))
                    .foregroundStyle(WF.primary.opacity(0.6))
                    .lineStyle(StrokeStyle(lineWidth: 1.5, dash: [3, 3]))
                PointMark(x: .value("Today", GoalDateKey.parse(ctx.stats.today)), y: .value("Total", total))
                    .foregroundStyle(WF.successD)
                    .symbolSize(80)
                    .annotation(position: .top) {
                        Text("\(GoalViewFmt.num(total))\(GoalUnit.suffix(ctx.goal.unit, for: total))")
                            .font(WF.serif(13, .bold)).foregroundStyle(WF.successInk)
                    }
            }
            .chartYScale(domain: 0...yUpper)
            .frame(height: 220)

            ViewThatFits(in: .horizontal) {
                HStack(spacing: 16) { legendKeys; Spacer(minLength: 0); finishNote }
                VStack(alignment: .leading, spacing: 8) { HStack(spacing: 16) { legendKeys }; finishNote }
                VStack(alignment: .leading, spacing: 8) { legendKeys; finishNote }
            }
        }
    }

    private var titleBlock: some View {
        VStack(alignment: .leading, spacing: 2) {
            Text("Path to \(GoalViewFmt.num(target))").font(WF.serif(17, .semibold)).foregroundStyle(WF.ink)
            Text("cumulative \(ctx.goal.unit ?? "") vs. the pace you need")
                .font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ink3)
        }
    }

    @ViewBuilder private var paceBadge: some View {
        if let pace {
            Text("\(pace.delta >= 0 ? "+" : "")\(GoalViewFmt.num(pace.delta))\(GoalUnit.suffix(ctx.goal.unit, for: pace.delta)) vs pace")
                .font(.system(size: 12, weight: .heavy))
                .foregroundStyle(pace.delta >= 0 ? WF.success : WF.danger)
                .padding(.horizontal, 11).padding(.vertical, 5)
                .background(pace.delta >= 0 ? WF.successT : WF.dangerT)
                .clipShape(Capsule())
                .fixedSize()
        }
    }

    @ViewBuilder private var legendKeys: some View {
        legendDot(WF.successD, "Logged so far")
        if let pace {
            legendDot(WF.ink3, "Pace to hit \(GoalViewFmt.num(target)) by \(GoalViewFmt.monthDay(pace.endLabel))")
        } else {
            legendDot(WF.ink3, "Target · \(GoalViewFmt.num(target))\(GoalUnit.suffix(ctx.goal.unit, for: target))")
        }
    }

    @ViewBuilder private var finishNote: some View {
        if let pf = projectedFinish {
            (Text(pace != nil ? "Projected finish · " : "On track to finish ~ ")
                .font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ink2)
                + Text(GoalViewFmt.monthDay(pf)).font(WF.serif(12, .semibold)).foregroundStyle(WF.success))
        } else if pace == nil {
            Text("Keep going — \(GoalViewFmt.num(max(0, target - total)))\(GoalUnit.suffix(ctx.goal.unit, for: max(0, target - total))) to go")
                .font(.system(size: 12, weight: .semibold)).foregroundStyle(WF.ink2)
        }
    }

    private func legendDot(_ color: Color, _ text: String) -> some View {
        HStack(spacing: 6) {
            RoundedRectangle(cornerRadius: 4).fill(color).frame(width: 11, height: 11)
            Text(text).font(.system(size: 12, weight: .bold)).foregroundStyle(WF.ink2)
        }
    }
}
