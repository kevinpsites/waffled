import SwiftUI

/// The goal-detail data-view switcher: fetches day-bucketed activity, derives stats once,
/// offers only the views that fit this goal's type + timeframe, and remembers the last one.
struct GoalDataViewSwitcher: View {
    let goal: WaffledAPI.GoalDetail
    /// The week/month/consistency/year views bucket by calendar week, so they follow
    /// the household's own first day rather than a fixed Sunday.
    @Environment(SyncManager.self) private var sync
    @State private var activity: WaffledAPI.GoalActivity?
    @State private var loading = true
    @State private var view: GoalViewKey?
    @State private var selectedDay: DayItem?
    @State private var selectedMonth: MonthItem?
    private let api = WaffledAPI()

    struct DayItem: Identifiable { var id: String { dateKey }; let dateKey: String }
    struct MonthItem: Identifiable { var id: String { "\(year)-\(month)" }; let year: Int; let month: Int }

    private var timeframe: GoalTimeframe? {
        activity.map { GoalStats.classifyTimeframe(startDate: $0.startDate, endDate: $0.endDate) }
    }
    private var offered: [GoalViewKey] {
        guard let timeframe else { return [] }
        return GoalStats.availableViews(goalType: goal.goalType, timeframe: timeframe)
    }
    private var stats: GoalStatsResult? {
        guard let activity else { return nil }
        let days = activity.days.map { DayEntry(dateKey: $0.dateKey, total: $0.total, perMember: $0.perMember) }
        return GoalStats.compute(today: activity.today, startDate: activity.startDate, endDate: activity.endDate, target: goal.target, days: days)
    }
    private var personMap: [String: WaffledAPI.Goal.Participant] {
        Dictionary(uniqueKeysWithValues: goal.participants.map { ($0.personId, $0) })
    }

    // `loading` is checked before `offered.isEmpty` so the very first render never resolves
    // to `EmptyView()` — SwiftUI's `.task`/`.onAppear` don't fire on a modifier host whose
    // content IS `EmptyView`, which would deadlock the load that populates `offered`.
    // Attaching `.task` to a concrete `VStack` (not a bare `Group`) is the other half.
    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            if loading {
                ProgressView().tint(WF.ink3).frame(maxWidth: .infinity, minHeight: 140)
            } else if offered.isEmpty {
                EmptyView() // checklist: the existing steps card covers it
            } else if stats == nil || view == nil {
                ProgressView().tint(WF.ink3).frame(maxWidth: .infinity, minHeight: 140)
            } else {
                content
            }
        }
        // Keyed on more than goal.id: logging progress changes totalProgress/recent/streakDays
        // without changing the id, and activity must refetch then or the charts go stale.
        // `totalProgress` is a CHANGE KEY, not something shown.
        .task(id: "\(goal.id)|\(goal.totalProgress)|\(goal.recent.count)|\(goal.streakDays)") { await load() }
    }

    @ViewBuilder private var content: some View {
        let ctx = GoalDataContext(
            goal: goal, stats: stats!, personMap: personMap,
            onDayTap: { selectedDay = DayItem(dateKey: $0) },
            onMonthTap: { y, m in selectedMonth = MonthItem(year: y, month: m) },
            firstDay: sync.householdWeekStart ?? .sunday
        )
        GoalDataViewCard(ctx: ctx, view: view!, offered: offered) { v in
            view = v
            GoalViewPreference.set(goal.id, v)
        }
        .sheet(item: $selectedDay) { item in
            GoalDayDetailSheet(goal: goal, dateKey: item.dateKey, dayEntry: ctx.stats.dayEntry(item.dateKey), personMap: personMap)
        }
        .sheet(item: $selectedMonth) { item in
            GoalMonthDetailSheet(goal: goal, year: item.year, month: item.month, stats: ctx.stats, personMap: personMap)
        }
    }

    private func load() async {
        loading = true
        activity = try? await api.goalActivity(id: goal.id)
        if let timeframe {
            let saved = GoalViewPreference.get(goal.id)
            view = (saved.map { offered.contains($0) } == true) ? saved : GoalStats.defaultView(goalType: goal.goalType, timeframe: timeframe)
        }
        loading = false
    }
}

/// The chart card. The view menu sits in the card's own header row rather than inside
/// each chart's header, so no chart's layout can crowd it out or draw over it.
struct GoalDataViewCard: View {
    let ctx: GoalDataContext
    let view: GoalViewKey
    let offered: [GoalViewKey]
    let onSelect: (GoalViewKey) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 8) {
                Text("Progress").font(.system(size: 15, weight: .bold)).foregroundStyle(WF.ink)
                Spacer(minLength: 8)
                viewMenu
            }
            switch view {
            case .week: WeekHeatmapView(ctx: ctx)
            case .month: MonthHeatmapView(ctx: ctx)
            case .pace: PaceChartView(ctx: ctx)
            case .year: YearGridView(ctx: ctx)
            case .byPerson: ByPersonBarsView(ctx: ctx)
            case .yearRing: YearRingView(ctx: ctx)
            case .collection: CollectionGridView(ctx: ctx)
            case .consistency: ConsistencyCalendarView(ctx: ctx)
            }
        }
        .padding(16)
        .frame(maxWidth: .infinity, alignment: .leading)
        .wfField()
    }

    // A segmented control tops out around 4-5 short labels (HIG); this goal type can offer
    // six. A horizontal-scroll wrapper read as broken rather than scrollable, so a menu:
    // it scales to any option count with no overflow and no hidden gesture.
    private var viewMenu: some View {
        Menu {
            ForEach(offered, id: \.self) { v in
                Button { onSelect(v) } label: {
                    if v == view { Label(Self.label(v), systemImage: "checkmark") } else { Text(Self.label(v)) }
                }
            }
        } label: {
            HStack(spacing: 4) {
                Text(Self.label(view)).font(.system(size: 13, weight: .bold))
                Image(systemName: "chevron.up.chevron.down").font(.system(size: 10, weight: .bold))
            }
            .foregroundStyle(WF.ink2)
            .padding(.horizontal, 10).padding(.vertical, 6)
            .background(WF.panel, in: Capsule())
        }
        .fixedSize()
    }

    static func label(_ v: GoalViewKey) -> String {
        switch v {
        case .week: return "Week"
        case .month: return "Month"
        case .pace: return "Pace"
        case .year: return "Year"
        case .byPerson: return "By person"
        case .yearRing: return "Year ring"
        case .collection: return "Collection"
        case .consistency: return "Consistency"
        }
    }
}

// MARK: - Day / month drill-down

/// The day's log entries. `recent` only keeps the last 12 grouped entries, so an older
/// tapped day falls back to the per-member total breakdown.
struct GoalDayDetailSheet: View {
    @Environment(\.dismiss) private var dismiss
    let goal: WaffledAPI.GoalDetail
    let dateKey: String
    let dayEntry: DayEntry
    let personMap: [String: WaffledAPI.Goal.Participant]

    private var label: String { DateFmt.string(GoalDateKey.parse(dateKey), "EEEE, MMMM d", .current) }
    // Matched on `entry.dateKey` (household-timezone, server-computed) — not a re-parse of
    // `entry.loggedAt` in this device's zone, which could disagree with the bucketing.
    private var matches: [WaffledAPI.GoalDetail.LogEntry] {
        goal.recent.filter { $0.dateKey == dateKey }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("\(GoalViewFmt.num(dayEntry.total))\(GoalUnit.suffix(goal.unit, for: dayEntry.total)) logged")
                        .font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink2)

                    if dayEntry.total == 0, matches.isEmpty {
                        Text("No activity logged this day.").font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink3)
                    }

                    ForEach(matches) { entry in
                        HStack(spacing: 12) {
                            if entry.participants.isEmpty {
                                Avatar(colorHex: nil, emoji: "🙂", size: 30)
                            } else {
                                HStack(spacing: -8) {
                                    ForEach(entry.participants) { p in Avatar(colorHex: p.colorHex, emoji: p.avatarEmoji ?? "🙂", size: 30) }
                                }
                            }
                            Text(entry.note?.isEmpty == false ? entry.note! : "Logged progress").font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
                            Spacer()
                            Text("+\(GoalViewFmt.num(entry.amount))\(GoalUnit.suffix(goal.unit, for: entry.amount))").font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink2)
                        }
                    }

                    if matches.isEmpty, !dayEntry.perMember.isEmpty {
                        ForEach(Array(dayEntry.perMember.keys), id: \.self) { pid in
                            let p = personMap[pid]
                            HStack(spacing: 10) {
                                Avatar(colorHex: p?.colorHex, emoji: p?.avatarEmoji ?? "🙂", size: 26)
                                Text(p.map { goalFirstName($0.name) } ?? "Someone").font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink)
                                Spacer()
                                Text("\(GoalViewFmt.num(dayEntry.perMember[pid] ?? 0))\(GoalUnit.suffix(goal.unit, for: dayEntry.perMember[pid] ?? 0))").font(.system(size: 12, weight: .bold)).foregroundStyle(WF.ink2)
                            }
                        }
                        Text("Individual entries aren't kept in the recent log this far back — showing the day's totals only.")
                            .font(.system(size: 11.5, weight: .semibold)).foregroundStyle(WF.ink3)
                    }
                }
                .padding(16)
            }
            .navigationTitle(label)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}

/// By-person columns and Year-ring wedges are MONTH-scoped, so this pulls that month's
/// total + per-member breakdown rather than a single synthesized day.
struct GoalMonthDetailSheet: View {
    @Environment(\.dismiss) private var dismiss
    let goal: WaffledAPI.GoalDetail
    let year: Int
    let month: Int // 0-indexed
    let stats: GoalStatsResult
    let personMap: [String: WaffledAPI.Goal.Participant]

    private var total: Double { stats.byMonth[month] }
    private var perMember: [String: Double] { stats.byMonthPerMember[month] }
    // Parsed out of the household-tz `dateKey` string, not `parseTimestamp` +
    // `Calendar.current`, which reads the month in this device's zone.
    private var matches: [WaffledAPI.GoalDetail.LogEntry] {
        goal.recent.filter { entry in
            let parts = entry.dateKey.split(separator: "-")
            guard parts.count == 3, let y = Int(parts[0]), let m = Int(parts[1]) else { return false }
            return y == year && m - 1 == month
        }
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("\(GoalViewFmt.num(total))\(GoalUnit.suffix(goal.unit, for: total)) logged")
                        .font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink2)

                    if total == 0, matches.isEmpty {
                        Text("No activity logged this month.").font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink3)
                    }

                    ForEach(matches) { entry in
                        HStack(spacing: 12) {
                            if entry.participants.isEmpty {
                                Avatar(colorHex: nil, emoji: "🙂", size: 30)
                            } else {
                                HStack(spacing: -8) {
                                    ForEach(entry.participants) { p in Avatar(colorHex: p.colorHex, emoji: p.avatarEmoji ?? "🙂", size: 30) }
                                }
                            }
                            Text(entry.note?.isEmpty == false ? entry.note! : "Logged progress").font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
                            Spacer()
                            Text("+\(GoalViewFmt.num(entry.amount))\(GoalUnit.suffix(goal.unit, for: entry.amount))").font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink2)
                        }
                    }

                    if matches.isEmpty, !perMember.isEmpty {
                        ForEach(Array(perMember.keys.filter { (perMember[$0] ?? 0) > 0 }), id: \.self) { pid in
                            let p = personMap[pid]
                            HStack(spacing: 10) {
                                Avatar(colorHex: p?.colorHex, emoji: p?.avatarEmoji ?? "🙂", size: 26)
                                Text(p.map { goalFirstName($0.name) } ?? "Someone").font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink)
                                Spacer()
                                Text("\(GoalViewFmt.num(perMember[pid] ?? 0))\(GoalUnit.suffix(goal.unit, for: perMember[pid] ?? 0))").font(.system(size: 12, weight: .bold)).foregroundStyle(WF.ink2)
                            }
                        }
                        Text("Individual entries aren't kept in the recent log this far back — showing the month's totals only.")
                            .font(.system(size: 11.5, weight: .semibold)).foregroundStyle(WF.ink3)
                    }
                }
                .padding(16)
            }
            .navigationTitle("\(GoalViewFmt.monthName(month)) \(year)")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button("Close") { dismiss() } } }
        }
        .presentationDetents([.medium, .large])
    }
}
