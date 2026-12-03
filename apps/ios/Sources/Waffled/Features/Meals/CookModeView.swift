import SwiftUI
import AVFoundation
import UserNotifications

/// One concurrent cook-mode timer. Counts down off an absolute `fireAt` `Date` (set
/// from the step's total seconds) so it stays accurate across backgrounding — the
/// on-screen ticker only *reads* `remaining`, it never owns the source of truth.
/// `firing` flips when `fireAt` passes (live or on foreground), driving the alarm.
struct CookTimer: Identifiable, Equatable {
    let id = UUID()
    /// Notification identifier so we can cancel/replace the matching local alarm.
    let notifId: String
    /// Which dish (recipe id) this timer belongs to. A plate cooks several dishes at
    /// once, so "step 3" on its own names nothing — a timer is keyed by (dish, step).
    let dishId: String
    /// The dish's name, on a plate. nil ⇒ one recipe cooked alone, where repeating its
    /// title in every timer label would just be noise.
    let dishTitle: String?
    let stepIndex: Int         // where "Jump to step" lands, *within that dish*
    let stepNumber: Int        // the step's own number, as printed ("Step 3")
    let total: Int             // seconds, for +1:00 / restart math
    var fireAt: Date           // absolute instant it hits zero
    var running: Bool          // false = paused
    var firing: Bool           // true = ringing, shows the alarm overlay
    /// Remaining when paused — so resume re-anchors `fireAt` from this, not the clock.
    var pausedRemaining: Int

    /// Live seconds remaining (clamped ≥ 0). Reads the wall clock for running timers,
    /// the frozen value for paused ones.
    var remaining: Int {
        if !running { return max(0, pausedRemaining) }
        return max(0, Int(fireAt.timeIntervalSinceNow.rounded()))
    }

    static func mmss(_ secs: Int) -> String {
        let s = max(0, secs)
        return String(format: "%d:%02d", s / 60, s % 60)
    }

    /// What a timer is really identified by: (dish, step). Step 3 of the main and step 3
    /// of the side are two different timers, on two different pans.
    struct Key: Hashable { let dishId: String; let stepIndex: Int }
    var key: Key { Key(dishId: dishId, stepIndex: stepIndex) }

    /// The short form, for buttons — "Step 3".
    var stepLabel: String { "Step \(stepNumber)" }

    /// Dish-qualified on a plate — "Potato Salad · Step 2" — so the dock and the lock
    /// screen say which dish is beeping; the bare step alone when cooking one recipe.
    var label: String { dishTitle.map { "\($0) · \(stepLabel)" } ?? stepLabel }

    /// A self-describing name combining the dish, the step and this timer's duration —
    /// e.g. "Potato Salad · Step 5 · 3-minute timer". Several timers can ring at once
    /// (`firingTimer = timers.first { $0.firing }`), so both the in-app alarm and
    /// the background notification use this to say *which* timer is up.
    var displayName: String {
        let m = total / 60, s = total % 60
        let duration: String
        if m > 0 && s == 0 { duration = "\(m)-minute" }
        else if m == 0 { duration = "\(s)-second" }
        else { duration = CookTimer.mmss(total) }
        return "\(label) · \(duration) timer"
    }
}

/// Full-screen, step-by-step cook mode — big type for across-the-kitchen reading,
/// a progress bar, the current step's ingredients, and a finish button that marks
/// the recipe cooked. Keeps the screen awake while you cook. Mirrors the kiosk
/// `CookMode`.
///
/// Per-step timers live here (not on the step subview) so they survive step
/// navigation: starting a 10-min timer on step 2 keeps counting while you read
/// step 3. A single ticker re-renders all of them; each timer counts off an
/// absolute fire `Date` so it stays correct even if the app is backgrounded, and
/// it also schedules a local notification so the alarm reaches you outside the app.
struct CookModeView: View {
    /// The active cook session — recipe, current step, timers, alarm — all live in this
    /// app-level store so they survive the app backgrounding (the presenting cover is torn
    /// down on return, especially on the iPad kiosk). Cook Mode is presented from the app
    /// root off `store.isActive`; ✕/Finish close it by clearing the store.
    @Environment(CookSessionStore.self) private var store
    @Environment(\.scenePhase) private var scenePhase
    @State private var showOverview = false
    /// Mark cooked's rate-and-note sheet.
    @State private var rating = false

    /// One ticker drives every timer's countdown + fire detection.
    private let tick = Timer.publish(every: 1, on: .main, in: .common).autoconnect()

    // Session data + timer state, read from the store.
    private var title: String { store.title }
    // The dish on screen. On a plate these follow the selected tab; each dish keeps its
    // own step position, so switching back and forth loses nobody's place.
    private var steps: [WaffledAPI.RecipeStepDTO] { store.steps }
    private var ingredients: [WaffledAPI.RecipeIngredientDTO] { store.ingredients }
    private var alarm: TimerAlarm { store.alarm }

    private var step: WaffledAPI.RecipeStepDTO? { steps.indices.contains(store.index) ? steps[store.index] : nil }

    private var progress: Double { steps.isEmpty ? 0 : Double(store.index + 1) / Double(steps.count) }
    private var isKiosk: Bool { DeviceExperience.current == .kiosk }
    /// Big across-the-kitchen type — larger on the iPad wall display than the phone.
    private var instructionSize: CGFloat { isKiosk ? 56 : 38 }
    private var firingTimer: CookTimer? { store.timers.first { $0.firing } }
    private var dockTimers: [CookTimer] { store.timers.filter { !$0.firing } }

    var body: some View {
        ZStack {
            VStack(spacing: 0) {
                topBar
                dishTabs
                returnPill
                ProgressView(value: progress).tint(WF.primary).padding(.horizontal, 20)

                // The current step, centered in the available space — but scrollable so a
                // long step is never clipped (short steps sit dead-center; long ones scroll).
                // On the iPad wall display (kiosk) the step's ingredients move into a fixed
                // LEFT sidebar so they stay visible while the big instruction fills the rest;
                // on the phone we keep the single scrolling column with ingredients inline.
                GeometryReader { geo in
                    if isKiosk {
                        HStack(alignment: .top, spacing: 0) {
                            if stepHasIngredients {
                                ingredientsSidebar
                            }
                            stepScroll(geo)
                        }
                    } else {
                        stepScroll(geo)
                    }
                }
                // Swipe left/right to move between steps (in addition to the Back/Next
                // buttons). Simultaneous so it doesn't block the step column's vertical
                // scroll; acts only on a clearly-horizontal drag.
                .contentShape(Rectangle())
                .simultaneousGesture(stepSwipe)

                navBar
            }
            .background(WF.canvas)

            if !dockTimers.isEmpty && firingTimer == nil {
                // Pinned bottom-right and width-capped, so it occupies one side instead of
                // spanning the whole screen.
                HStack {
                    Spacer(minLength: 0)
                    VStack { Spacer(); timerDock }.frame(maxWidth: 360)
                }
                .padding(.horizontal, 16)
                .padding(.bottom, 92)
                .transition(.move(edge: .trailing).combined(with: .opacity))
            }

            if let firing = firingTimer {
                alarmOverlay(firing)
                    .transition(.opacity)
            }
        }
        .onAppear {
            UIApplication.shared.isIdleTimerDisabled = true
            Task { await alarm.prepare() }
        }
        .onDisappear {
            UIApplication.shared.isIdleTimerDisabled = false
            alarm.stop()   // stop the in-app chime; the OS notification is independent
            // NOTE: deliberately do NOT cancel the pending timer notifications here.
            // `onDisappear` also fires when the app is backgrounded and this cover is
            // torn down involuntarily — cancelling then would kill the very notification
            // meant to reach the cook while they're away (the original bug: press Home
            // with a timer running → no alert ever fired). Pending notifications are only
            // cancelled on explicit user action: pause (`togglePause`), dismiss
            // (`dismissTimer`), or a timer being acknowledged in-app (`refreshFiring`).
        }
        .onReceive(tick) { _ in refreshFiring() }
        .onChange(of: scenePhase) { _, phase in
            // A timer can hit zero while backgrounded — re-evaluate on return.
            if phase == .active { refreshFiring() }
        }
        .sheet(isPresented: $showOverview) { allIngredientsSheet }
        // Cancel leaves you on the last step with nothing logged; after a log, closing
        // the sheet ends Cook mode (see CookSessionStore.completeAfterLog).
        .sheet(isPresented: $rating, onDismiss: { store.completeAfterLog() }) {
            RateAndNoteSheet(recipeTitle: title, mode: .log, draft: CookDraft(date: Date())) { await store.logCook($0) }
        }
    }

    // MARK: the plate's dishes

    /// The plate's dishes as tabs — shown only when there's more than one to move
    /// between. Each tab badges how many of its own timers are running, so a side
    /// simmering away on another tab still says so, and tapping one restores that dish's
    /// own step rather than restarting it.
    /// "Back to the chicken · step 6" — where a fired timer pulled you off.
    ///
    /// A timer moves you to its own dish and step, which costs you the place you were
    /// reading; on a plate you could tab back, but a timer on the dish you're *already*
    /// on leaves nothing remembering. Stays until it's used or dismissed (it retires
    /// itself if you walk back by hand — see `CookSession.pendingReturn`).
    @ViewBuilder private var returnPill: some View {
        if let mark = store.pendingReturn, let title = store.pendingReturnTitle {
            HStack(spacing: 8) {
                Button {
                    withAnimation(.easeOut(duration: 0.18)) { store.goBack() }
                } label: {
                    HStack(spacing: 7) {
                        Image(systemName: "arrow.uturn.backward")
                            .font(.system(size: 12, weight: .bold))
                        // Step FIRST, dish second: recipe titles run long ('"Open Sesame"
                        // Chicken with Sweet Soy Glaze'), and when the title led it ate the
                        // pill and pushed the step number — the part you actually need —
                        // clean off the end.
                        Text("Back to step \(mark.step + 1)")
                            .font(.system(size: 14, weight: .bold))
                            .fixedSize(horizontal: true, vertical: false)
                        Text("· \(title)")
                            .font(.system(size: 14))
                            .foregroundStyle(WF.ink2)
                            .lineLimit(1).truncationMode(.tail)
                    }
                    .foregroundStyle(WF.ink)
                    .frame(maxWidth: .infinity, alignment: .leading)
                }
                .buttonStyle(.plain)

                Button {
                    withAnimation(.easeOut(duration: 0.18)) { store.dismissReturn() }
                } label: {
                    Image(systemName: "xmark")
                        .font(.system(size: 12, weight: .bold))
                        .foregroundStyle(WF.ink3)
                        .padding(6)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Dismiss")
            }
            .padding(.leading, 14).padding(.trailing, 6).padding(.vertical, 9)
            .background(WF.panel)
            .clipShape(Capsule())
            .padding(.horizontal, 20).padding(.top, 4)
            .transition(.move(edge: .top).combined(with: .opacity))
        }
    }

    /// The plate's dishes as a tab strip — only when there's more than one, since a
    /// lone tab is noise. Each tab badges that dish's running timers.
    @ViewBuilder private var dishTabs: some View {
        if store.dishes.count > 1 {
            ScrollView(.horizontal, showsIndicators: false) {
                // Ticks so each tab's soonest timer counts down live.
                TimelineView(.periodic(from: .now, by: 1)) { _ in
                    HStack(spacing: 8) {
                        ForEach(store.dishes) { dish in
                            Button { withAnimation { store.switchToDish(dish.id) } } label: { dishTab(dish) }
                                .buttonStyle(.plain)
                        }
                    }
                }
                .padding(.horizontal, 20).padding(.bottom, 10)
            }
        }
    }

    /// The dish, its progress ("step 2 of 5" / "not started" / "✓ done") and its soonest
    /// running timer.
    private func dishTab(_ dish: CookDish) -> some View {
        let isOn = dish.id == store.activeDishId
        let soonest = store.dishTimers(dish.id).filter { $0.running }.min { $0.remaining < $1.remaining }
        return VStack(alignment: .leading, spacing: 2) {
            Text(dish.title)
                .font(.system(size: isKiosk ? 16 : 14, weight: .bold)).lineLimit(1)
            HStack(spacing: 5) {
                Text(store.status(of: dish.id)).font(.system(size: 12, weight: .medium))
                if let t = soonest {
                    HStack(spacing: 3) {
                        Image(systemName: "timer").font(.system(size: 10, weight: .bold))
                        Text(CookTimer.mmss(t.remaining)).font(.system(size: 12, weight: .heavy)).monospacedDigit()
                    }
                    // WF.onInk, not .white: WF.ink flips to a warm off-white in dark mode.
                    .foregroundStyle(isOn ? WF.onInk : WF.primaryD)
                }
            }
            .opacity(0.85)
        }
        .foregroundStyle(isOn ? WF.onInk : WF.ink2)
        .padding(.horizontal, 14).padding(.vertical, 7)
        .background(isOn ? WF.ink : WF.panel)
        .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
        .contentShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
    }

    // MARK: step content

    private var stepHasIngredients: Bool { !(step?.ingredients.isEmpty ?? true) }

    /// The scrolling step column — STEP label, the big instruction, the timer control,
    /// and the optional note. On the phone the step's ingredients render inline
    /// underneath; on the iPad they live in `ingredientsSidebar` instead.
    private func stepScroll(_ geo: GeometryProxy) -> some View {
        ScrollView {
            // Left-aligned and using the full width (with margins) so the big
            // type fills the screen instead of wrapping into a narrow center
            // column — long steps fit without scrolling.
            stepColumn
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, isKiosk ? 56 : 28).padding(.vertical, 24)
            // Leave room so the floating dock never hides content.
            .padding(.bottom, dockTimers.isEmpty ? 0 : 96)
            // Center vertically when the step is short; grow (and scroll) when long.
            .frame(minHeight: geo.size.height, alignment: .center)
        }
    }

    /// STEP label + instruction + timer control + note. On the phone the step's
    /// ingredient chips render inline between the timer and the note (the original
    /// single-column order); on the iPad they're pulled out into `ingredientsSidebar`.
    private var stepColumn: some View {
        VStack(alignment: .leading, spacing: 24) {
            Text("STEP \(step?.stepNumber ?? store.index + 1) OF \(steps.count)")
                .font(.system(size: 14, weight: .heavy)).tracking(1.4)
                .foregroundStyle(WF.success)
            Text(step?.instruction ?? "")
                .font(WF.serif(instructionSize, .semibold)).foregroundStyle(WF.ink)
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            if let secs = step?.timerSeconds, secs > 0 {
                startTimerButton(secs: secs)
            } else {
                // Step has no built-in timer — let the cook add one on the
                // fly, tied to this step via the same runtime timer path.
                // `id(index)` resets the control when navigating steps.
                AddTimerControl { secs in
                    startTimer(secs: secs, stepIndex: store.index, stepNumber: step?.stepNumber ?? store.index + 1)
                }
                .id(store.index)
            }
            // Phone: ingredients inline here (between the timer and the note) — the
            // original single-column order. On iPad they live in the left sidebar instead.
            if !isKiosk, let igs = step?.ingredients, !igs.isEmpty {
                ingredientChips(igs)
            }
            if let note = step?.note {
                Text("📝 \(note)").font(.system(size: isKiosk ? 19 : 16)).foregroundStyle(WF.ink2)
                    .multilineTextAlignment(.leading)
                    .padding(14).frame(maxWidth: .infinity, alignment: .leading)
                    .background(WF.panel).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
            }
            lastTimeNote
        }
    }

    /// The dish's latest cook note, on its first step only.
    @ViewBuilder private var lastTimeNote: some View {
        if store.index == 0, let id = store.activeDishId, let note = store.lastNotes[id] {
            VStack(alignment: .leading, spacing: 6) {
                SectionLabel(text: "Note from last time")
                Text("\(note.dateLabel): \(note.text)")
                    .font(.system(size: isKiosk ? 19 : 16)).foregroundStyle(WF.ink)
                    .fixedSize(horizontal: false, vertical: true)
            }
            .padding(14).frame(maxWidth: .infinity, alignment: .leading)
            .background(WF.panel).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
        }
    }

    /// iPad-only: the current step's ingredients in a fixed-width, scrollable LEFT
    /// sidebar (with an "INGREDIENTS" header) so they stay put while cooking. Each
    /// ingredient is a full-width row whose text *wraps* to as many lines as it needs
    /// — a single-line capsule would truncate long names mid-word in this narrow
    /// column. On the phone the chips render inline inside `stepColumn` instead.
    @ViewBuilder private var ingredientsSidebar: some View {
        if let igs = step?.ingredients, !igs.isEmpty {
            ScrollView {
                VStack(alignment: .leading, spacing: 10) {
                    Text("INGREDIENTS")
                        .font(.system(size: 13, weight: .heavy)).tracking(1.2)
                        .foregroundStyle(WF.ink3)
                        .padding(.bottom, 4)
                    ForEach(igs, id: \.self) { ig in
                        let key = CookSession.ingredientKey(ig, in: store.ingredients)
                        let on = store.isTicked(key)
                        Button { store.toggleTick(key) } label: {
                            HStack(alignment: .top, spacing: 10) {
                                tickBox(on: on).padding(.top, 1)
                                Text(CookSession.chipLabel(ig, in: store.ingredients))
                                    .font(.system(size: 17, weight: .medium))
                                    .foregroundStyle(on ? WF.ink3 : WF.ink)
                                    .strikethrough(on)
                                    .lineLimit(nil)
                                    .fixedSize(horizontal: false, vertical: true)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                            .padding(.horizontal, 12).padding(.vertical, 9)
                            .background(WF.success.opacity(on ? 0.04 : 0.10))
                            .clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                    }
                }
                .frame(maxWidth: .infinity, alignment: .leading)
                .padding(.horizontal, 24).padding(.vertical, 28)
            }
            .frame(width: 300)
            .background(WF.panel)
        }
    }

    /// The tick box shared by the sidebar rows, the inline chips and the overview list —
    /// the same fill-on-check mark the Lists and grocery rows use.
    private func tickBox(on: Bool) -> some View {
        RoundedRectangle(cornerRadius: 6, style: .continuous)
            .strokeBorder(WF.success, lineWidth: 2)
            .background(
                RoundedRectangle(cornerRadius: 6, style: .continuous)
                    .fill(on ? WF.success : .clear)
            )
            .frame(width: 20, height: 20)
            .overlay {
                if on {
                    Image(systemName: "checkmark")
                        .font(.system(size: 11, weight: .heavy))
                        .foregroundStyle(.white)
                }
            }
    }

    private func ingredientChips(_ igs: [String]) -> some View {
        ChipFlow(spacing: 8, lineSpacing: 8, alignment: .leading) {
            ForEach(igs, id: \.self) { ig in
                let key = CookSession.ingredientKey(ig, in: store.ingredients)
                let on = store.isTicked(key)
                Button { store.toggleTick(key) } label: {
                    HStack(spacing: 8) {
                        tickBox(on: on)
                        Text(CookSession.chipLabel(ig, in: store.ingredients)).font(.system(size: isKiosk ? 18 : 15, weight: .medium))
                            .foregroundStyle(WF.success)
                            .strikethrough(on)
                    }
                    .padding(.horizontal, 12).padding(.vertical, 7)
                    .background(WF.success.opacity(on ? 0.05 : 0.12))
                    .clipShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
            }
        }
    }

    // MARK: timer UI

    private func startTimerButton(secs: Int) -> some View {
        Button {
            startTimer(secs: secs, stepIndex: store.index, stepNumber: step?.stepNumber ?? store.index + 1)
        } label: {
            HStack(spacing: 8) {
                Image(systemName: "timer").font(.system(size: 16, weight: .bold))
                Text("Start \(CookTimer.mmss(secs))").font(.system(size: 17, weight: .bold))
            }
            .foregroundStyle(.white)
            .padding(.horizontal, 18).padding(.vertical, 12)
            .background(WF.primary).clipShape(Capsule())
        }
        .buttonStyle(.plain)
    }

    /// Floating dock of running/paused timers — stays put across step navigation.
    /// Wrapped in a TimelineView so each timer's remaining ticks live every second
    /// (the parent's per-second pass alone didn't reliably refresh the dock — e.g. a
    /// timer froze at its new value right after "+1:00" until you paused/resumed it).
    private var timerDock: some View {
        TimelineView(.periodic(from: .now, by: 1)) { _ in
            VStack(spacing: 8) {
                ForEach(dockTimers) { t in
                    HStack(spacing: 12) {
                        // Tap the timer to jump to its step (the timer keeps running).
                        Button { goToStep(t) } label: {
                            HStack(spacing: 12) {
                                Image(systemName: "timer").font(.system(size: 15, weight: .bold)).foregroundStyle(WF.primaryD)
                                VStack(alignment: .leading, spacing: 1) {
                                    // Dish-qualified on a plate ("Potato Salad · Step 2"),
                                    // so the dock names what's beeping across every dish.
                                    Text(t.label).font(.system(size: 11, weight: .heavy)).tracking(0.6)
                                        .foregroundStyle(WF.ink2).lineLimit(1)
                                    Text(CookTimer.mmss(t.remaining))
                                        .font(.system(size: 22, weight: .heavy, design: .rounded))
                                        .monospacedDigit().foregroundStyle(WF.ink)
                                }
                            }
                            .contentShape(Rectangle())
                        }.buttonStyle(.plain)
                        Spacer(minLength: 8)
                        Button { togglePause(t) } label: {
                            Image(systemName: t.running ? "pause.fill" : "play.fill")
                                .font(.system(size: 14, weight: .bold)).foregroundStyle(WF.ink)
                                .frame(width: 34, height: 34).background(WF.panel).clipShape(Circle())
                        }.buttonStyle(.plain)
                        Button { dismissTimer(t) } label: {
                            Image(systemName: "xmark").font(.system(size: 12, weight: .bold)).foregroundStyle(WF.ink2)
                                .frame(width: 34, height: 34).background(WF.panel).clipShape(Circle())
                        }.buttonStyle(.plain)
                    }
                    .padding(.horizontal, 14).padding(.vertical, 10)
                    .background(WF.card)
                    .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous).stroke(WF.hair, lineWidth: 1))
                    .shadow(color: .black.opacity(0.12), radius: 12, y: 4)
                }
            }
        }
    }

    /// Full-screen "Timer done" alarm — Jump to step / +1:00 / Dismiss.
    private func alarmOverlay(_ t: CookTimer) -> some View {
        ZStack {
            Color.black.opacity(0.55).ignoresSafeArea()
            VStack(spacing: 18) {
                Image(systemName: "timer").font(.system(size: 44, weight: .bold)).foregroundStyle(WF.primary)
                Text("Timer done").font(WF.serif(28, .bold)).foregroundStyle(WF.ink)
                Text(t.displayName).font(.system(size: 16, weight: .semibold)).foregroundStyle(WF.ink2)

                VStack(spacing: 10) {
                    Button { jumpTo(t) } label: {
                        Text("Jump to \(t.stepLabel)").font(.system(size: 17, weight: .bold)).foregroundStyle(WF.onInk)
                            .frame(maxWidth: .infinity).padding(.vertical, 14)
                            .background(WF.ink).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                    }.buttonStyle(.plain)

                    HStack(spacing: 10) {
                        Button { addMinute(t) } label: {
                            Text("+1:00").font(.system(size: 17, weight: .bold)).foregroundStyle(WF.primaryD)
                                .frame(maxWidth: .infinity).padding(.vertical, 14)
                                .background(WF.primary.opacity(0.14)).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                        }.buttonStyle(.plain)
                        Button { dismissTimer(t) } label: {
                            Text("Dismiss").font(.system(size: 17, weight: .bold)).foregroundStyle(WF.ink2)
                                .frame(maxWidth: .infinity).padding(.vertical, 14)
                                .background(WF.panel).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                        }.buttonStyle(.plain)
                    }
                }
            }
            .padding(26)
            .frame(maxWidth: 360)
            .background(WF.card)
            .clipShape(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous))
            .shadow(color: .black.opacity(0.25), radius: 30, y: 10)
            .padding(28)
        }
    }

    // MARK: timer actions

    /// Start a timer on the dish that's on screen. The store stamps it with that dish
    /// (and the plate) so the dock, the alarm and the notification all know which pan
    /// it belongs to.
    private func startTimer(secs: Int, stepIndex: Int, stepNumber: Int) {
        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
            _ = store.startTimer(secs: secs, stepIndex: stepIndex, stepNumber: stepNumber)
        }
    }

    private func togglePause(_ t: CookTimer) {
        guard let i = store.timers.firstIndex(where: { $0.id == t.id }) else { return }
        if store.timers[i].running {
            // Pause: freeze remaining, drop the pending notification.
            store.timers[i].pausedRemaining = store.timers[i].remaining
            store.timers[i].running = false
            alarm.cancelNotification(store.timers[i].notifId)
        } else {
            // Resume: re-anchor fireAt from the frozen remaining, reschedule the alarm.
            let rem = max(1, store.timers[i].pausedRemaining)
            store.timers[i].fireAt = Date().addingTimeInterval(TimeInterval(rem))
            store.timers[i].running = true
            store.schedule(store.timers[i])
        }
    }

    private func dismissTimer(_ t: CookTimer) {
        withAnimation { store.removeTimer(t) }
        if store.timers.allSatisfy({ !$0.firing }) { alarm.stop() }
    }

    /// The alarm's "Jump to step" — goes to the timer's OWN dish (on a plate that may not
    /// be the one on screen) at its step, then clears the finished timer.
    private func jumpTo(_ t: CookTimer) {
        withAnimation { store.jump(to: t) }
        dismissTimer(t)
    }

    /// Tap a running dock timer → jump to its dish + step, keeping the timer counting
    /// (unlike the alarm's "Jump to step", which clears the finished timer).
    private func goToStep(_ t: CookTimer) {
        withAnimation { store.jump(to: t) }
    }

    private func addMinute(_ t: CookTimer) {
        guard let i = store.timers.firstIndex(where: { $0.id == t.id }) else { return }
        store.timers[i].firing = false
        store.timers[i].running = true
        store.timers[i].fireAt = Date().addingTimeInterval(60)
        store.timers[i].pausedRemaining = 60
        store.schedule(store.timers[i])
        if store.timers.allSatisfy({ !$0.firing }) { alarm.stop() }
    }

    /// Flip any running timer whose fire instant has passed into `firing`; start/stop
    /// the alarm so it follows whether anything is ringing. Called every tick and on
    /// foreground (a timer can reach zero while the app is backgrounded).
    private func refreshFiring() {
        var becameFiring = false
        for i in store.timers.indices where store.timers[i].running && !store.timers[i].firing {
            if store.timers[i].remaining <= 0 {
                store.timers[i].firing = true
                store.timers[i].running = false
                becameFiring = true
            }
        }
        let anyFiring = store.timers.contains { $0.firing }
        if anyFiring { alarm.start() } else { alarm.stop() }
        if becameFiring {
            // The in-app alarm already covers the firing timer; drop its pending notif.
            for t in store.timers where t.firing { alarm.cancelNotification(t.notifId) }
        }
    }

    // MARK: chrome

    private var topBar: some View {
        HStack {
            Button { store.end() } label: {
                Image(systemName: "xmark").font(.system(size: 16, weight: .bold)).foregroundStyle(WF.ink2)
            }
            Spacer()
            Text(title).font(.system(size: 15, weight: .bold)).foregroundStyle(WF.ink).lineLimit(1)
            Spacer()
            Button { showOverview = true } label: {
                Image(systemName: "list.bullet").font(.system(size: 16, weight: .semibold)).foregroundStyle(WF.ink2)
            }
        }
        .padding(.horizontal, 20).padding(.vertical, 12)
    }

    /// Horizontal swipe to change steps: left = next, right = back. Only fires on a
    /// clearly-horizontal flick so it never fights the step column's vertical scroll.
    private var stepSwipe: some Gesture {
        DragGesture(minimumDistance: 24, coordinateSpace: .local)
            .onEnded { v in
                guard abs(v.translation.width) > abs(v.translation.height) * 1.5,
                      abs(v.translation.width) > 44 else { return }
                if v.translation.width < 0 { goNext() } else { goBack() }
            }
    }

    private func goNext() { if store.index < steps.count - 1 { withAnimation { store.index += 1 } } }
    private func goBack() { if store.index > 0 { withAnimation { store.index -= 1 } } }

    private var navBar: some View {
        HStack(spacing: 12) {
            Button { withAnimation { store.index = max(0, store.index - 1) } } label: {
                Text("Back").font(.system(size: 16, weight: .semibold)).foregroundStyle(WF.ink2)
                    .frame(maxWidth: .infinity).padding(.vertical, 15)
                    .background(WF.panel).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
            }
            .buttonStyle(.plain).opacity(store.index == 0 ? 0.4 : 1).disabled(store.index == 0)

            switch store.primaryAction {
            case .markCooked:
                Button { rating = true } label: {
                    Text("Mark cooked").font(.system(size: 16, weight: .bold)).foregroundStyle(.white)
                        .frame(maxWidth: .infinity).padding(.vertical, 15)
                        .background(WF.primary).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
                }
                .buttonStyle(.plain)
            case .nextDish:
                navButton("Next dish") { store.finishDish() }
            case .next:
                navButton("Next") { store.index = min(steps.count - 1, store.index + 1) }
            }
        }
        .padding(.horizontal, 20).padding(.top, 8).padding(.bottom, 16)
    }

    private func navButton(_ label: String, action: @escaping () -> Void) -> some View {
        Button { withAnimation { action() } } label: {
            Text(label).font(.system(size: 16, weight: .bold)).foregroundStyle(WF.onInk)
                .frame(maxWidth: .infinity).padding(.vertical, 15)
                .background(WF.ink).clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
        }
        .buttonStyle(.plain)
    }

    /// The recipe overview: every step (tap to jump to it) and the full ingredient
    /// list, in one large sheet — so the list button is "see the whole recipe", not
    /// just ingredients.
    private var allIngredientsSheet: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 28) {
                    VStack(alignment: .leading, spacing: 10) {
                        sectionLabel("STEPS")
                        ForEach(Array(steps.enumerated()), id: \.element.id) { i, st in
                            Button {
                                withAnimation { store.index = i }
                                showOverview = false
                            } label: { overviewStepRow(i, st) }
                            .buttonStyle(.plain)
                            if st.id != steps.last?.id { Divider().background(WF.hair) }
                        }
                    }
                    if !ingredients.isEmpty {
                        VStack(alignment: .leading, spacing: 8) {
                            HStack {
                                sectionLabel("INGREDIENTS")
                                Spacer(minLength: 0)
                                Text("\(store.tickedCount) of \(ingredients.count)")
                                    .font(.system(size: 13, weight: .heavy)).tracking(0.6)
                                    .foregroundStyle(WF.ink3)
                            }
                            ForEach(ingredients) { ing in
                                let on = store.isTicked(ing.id)
                                Button { store.toggleTick(ing.id) } label: {
                                    HStack(alignment: .top, spacing: 12) {
                                        tickBox(on: on)
                                        Text(CookSession.amountText(ing)).font(.system(size: 15, weight: .semibold, design: .rounded))
                                            .foregroundStyle(on ? WF.ink3 : WF.ink2).strikethrough(on)
                                            .frame(width: 70, alignment: .trailing)
                                        Text(CookSession.listName(ing)).font(.system(size: 16))
                                            .foregroundStyle(on ? WF.ink3 : WF.ink).strikethrough(on)
                                        Spacer(minLength: 0)
                                    }
                                    .contentShape(Rectangle())
                                    .padding(.vertical, 8)
                                }
                                .buttonStyle(.plain)
                                .accessibilityAddTraits(on ? [.isButton, .isSelected] : .isButton)
                                if ing.id != ingredients.last?.id { Divider().background(WF.hair) }
                            }
                        }
                    }
                }
                .padding(20)
            }
            .background(WF.canvas)
            // The overview is about the dish on screen, so it takes the dish's name on a
            // plate (the plate's own name stays in the top bar).
            .navigationTitle(store.activeDish?.title ?? title).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button("Done") { showOverview = false } } }
        }
        .presentationDetents([.large])
    }

    private func sectionLabel(_ text: String) -> some View {
        Text(text).font(.system(size: 12, weight: .heavy)).tracking(1.2).foregroundStyle(WF.ink3)
    }

    /// A tappable step row in the overview — number badge, the (current-highlighted)
    /// instruction, and a chevron. Tapping jumps Cook Mode to that step.
    private func overviewStepRow(_ i: Int, _ st: WaffledAPI.RecipeStepDTO) -> some View {
        let isCurrent = i == store.index
        return HStack(alignment: .top, spacing: 12) {
            Text("\(st.stepNumber)")
                .font(.system(size: 14, weight: .heavy)).foregroundStyle(isCurrent ? .white : WF.success)
                .frame(width: 28, height: 28)
                .background(isCurrent ? WF.success : WF.success.opacity(0.12)).clipShape(Circle())
            Text(st.instruction).font(.system(size: 16, weight: isCurrent ? .semibold : .regular))
                .foregroundStyle(WF.ink).fixedSize(horizontal: false, vertical: true)
                .frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "chevron.right").font(.system(size: 12, weight: .bold)).foregroundStyle(WF.ink3)
                .padding(.top, 5)
        }
        .padding(.vertical, 8).contentShape(Rectangle())
    }
}

/// On-the-spot timer for a step the author never gave one. Collapsed to a dashed
/// "⏱ Add timer" pill; expands to minute + second steppers and starts an ephemeral
/// (runtime-only) timer via the parent's `startTimer` path — so it lives in the dock,
/// chimes, and stays tied to its step. Nothing is persisted to `step.timerSeconds`.
/// Mirrors the web kiosk `AddTimer`.
private struct AddTimerControl: View {
    /// Called with the chosen total seconds when the cook taps Start.
    let onStart: (Int) -> Void

    @State private var open = false
    @State private var minutes = 0
    @State private var seconds = 0

    private var total: Int { max(0, minutes) * 60 + max(0, min(59, seconds)) }

    var body: some View {
        if open {
            form
        } else {
            Button {
                withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) { open = true }
            } label: {
                HStack(spacing: 8) {
                    Image(systemName: "timer").font(.system(size: 16, weight: .bold))
                    Text("Add timer").font(.system(size: 17, weight: .bold))
                }
                .foregroundStyle(WF.primaryD)
                .padding(.horizontal, 18).padding(.vertical, 12)
                .background(
                    Capsule().stroke(style: StrokeStyle(lineWidth: 2, dash: [6, 4]))
                        .foregroundStyle(WF.primary.opacity(0.6))
                )
            }
            .buttonStyle(.plain)
        }
    }

    private var form: some View {
        VStack(alignment: .leading, spacing: 14) {
            HStack(spacing: 18) {
                field("MINUTES", value: $minutes, range: 0...600)
                field("SECONDS", value: $seconds, range: 0...59)
            }
            HStack(spacing: 10) {
                Button {
                    guard total > 0 else { return }
                    onStart(total)
                    reset()
                } label: {
                    Text("Start \(CookTimer.mmss(total))").font(.system(size: 17, weight: .bold)).foregroundStyle(.white)
                        .padding(.horizontal, 18).padding(.vertical, 12)
                        .background(total > 0 ? WF.primary : WF.ink3).clipShape(Capsule())
                }
                .buttonStyle(.plain).disabled(total <= 0)

                Button { reset() } label: {
                    Text("Cancel").font(.system(size: 17, weight: .semibold)).foregroundStyle(WF.ink2)
                        .padding(.horizontal, 18).padding(.vertical, 12)
                        .background(WF.panel).clipShape(Capsule())
                }
                .buttonStyle(.plain)
            }
        }
        .padding(16)
        .background(WF.card)
        .clipShape(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous))
        .overlay(RoundedRectangle(cornerRadius: WF.rMD, style: .continuous).stroke(WF.hair, lineWidth: 1))
    }

    /// A labeled wheel picker — flick straight to any value (a stepper would take
    /// forever to reach, say, 45 seconds), big enough to poke across the kitchen.
    private func field(_ label: String, value: Binding<Int>, range: ClosedRange<Int>) -> some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.system(size: 11, weight: .heavy)).tracking(0.8).foregroundStyle(WF.ink3)
            Picker(label, selection: value) {
                ForEach(Array(range), id: \.self) { n in
                    Text(String(format: "%02d", n))
                        .font(.system(size: 24, weight: .heavy, design: .rounded)).monospacedDigit()
                        .foregroundStyle(WF.ink)
                        .tag(n)
                }
            }
            .pickerStyle(.wheel)
            .frame(width: 92, height: 116)
            .clipped()
        }
    }

    private func reset() {
        withAnimation(.spring(response: 0.3, dampingFraction: 0.85)) {
            open = false
            minutes = 0
            seconds = 0
        }
    }
}

/// Drives cook-mode timer alerts: an in-app repeating chime while any timer is ringing
/// (AVAudioPlayer looping a system sound, configured to mix with the silent switch so
/// it's reliably audible across the kitchen), plus a one-shot local notification per
/// timer so the alarm still reaches the cook if they've left the app. The notification
/// is cancelled the moment its timer fires in-app (or is paused/dismissed) to avoid a
/// double alert.
@MainActor
final class TimerAlarm {
    private var player: AVAudioPlayer?
    private let center = UNUserNotificationCenter.current()

    /// Ask once for permission and pre-load the looping chime so `start()` is instant.
    func prepare() async {
        _ = try? await center.requestAuthorization(options: [.alert, .sound])
        try? AVAudioSession.sharedInstance().setCategory(.playback, options: [.mixWithOthers])
        // A short bundled system sound, looped. Falls back silently if unavailable —
        // the local notification still alerts.
        if let url = systemSoundURL() {
            player = try? AVAudioPlayer(contentsOf: url)
            player?.numberOfLoops = -1
            player?.prepareToPlay()
        }
    }

    /// Begin (or keep) the looping chime while a timer is ringing.
    func start() {
        guard let player else { return }
        if !player.isPlaying {
            try? AVAudioSession.sharedInstance().setActive(true)
            player.currentTime = 0
            player.play()
        }
    }

    /// Stop the chime once nothing is ringing.
    func stop() {
        player?.stop()
        try? AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
    }

    /// Schedule the out-of-app fallback alert at this timer's absolute fire instant.
    /// Re-adding with the same id replaces, so pause→resume / +1:00 stay idempotent.
    /// `name` names *which* timer fired (step + duration) so overlapping timers are
    /// distinguishable on the lock screen. The interruption level is `.timeSensitive`
    /// so it behaves like a kitchen alarm — breaking through Focus and the scheduled
    /// notification summary — without needing the Critical Alerts entitlement.
    /// The `link` rides along in `userInfo` so tapping the notification deep-links
    /// straight back into Cook Mode — at the DISH whose timer fired (re-opening its whole
    /// plate if it had one), on the step it fired on.
    func scheduleNotification(id: String, fireAt: Date, name: String, link: CookTimerLink) {
        let interval = fireAt.timeIntervalSinceNow
        guard interval > 0.5 else { return }
        let c = UNMutableNotificationContent()
        c.title = "Timer done"
        c.body = "\(name) — your cook timer is up."
        c.sound = .default
        c.interruptionLevel = .timeSensitive
        c.threadIdentifier = "waffled-cook-timers"
        c.userInfo = link.userInfo(timerId: id)
        let trigger = UNTimeIntervalNotificationTrigger(timeInterval: interval, repeats: false)
        center.add(UNNotificationRequest(identifier: id, content: c, trigger: trigger))
    }

    func cancelNotification(_ id: String) {
        center.removePendingNotificationRequests(withIdentifiers: [id])
        center.removeDeliveredNotifications(withIdentifiers: [id])
    }

    /// A short, looping-friendly system sound shipped with iOS.
    private func systemSoundURL() -> URL? {
        URL(fileURLWithPath: "/System/Library/Audio/UISounds/alarm.caf")
    }
}
