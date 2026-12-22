import SwiftUI

// Detail-page pieces from the Cookbook redesign handoff ("New patterns"): the full-bleed
// title band, the servings stepper, the action pills, a two-option switch, the timer
// pill and a 1–5 rating row. Generic, so meal and plan detail pages reuse them.

/// A `card` band under a photo header: square corners, edge to edge.
struct FullBleedBand<Content: View>: View {
    var horizontalPadding: CGFloat = 16
    @ViewBuilder var content: () -> Content

    var body: some View {
        content()
            .padding(.horizontal, horizontalPadding).padding(.vertical, 18)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(WF.card)
            .wfShadow1()
    }
}

/// A `panel` pill holding a label and minus / value / plus icon buttons.
struct ServingsStepper: View {
    var label: String = "Servings"
    let value: Int
    var range: ClosedRange<Int> = 1...99
    let onChange: (Int) -> Void

    // On a narrow row the label would wrap a letter at a time; drop it and keep − n +
    // (the buttons still say "servings" to VoiceOver).
    var body: some View {
        ViewThatFits(in: .horizontal) {
            pill(showLabel: true)
            pill(showLabel: false)
        }
    }

    private func pill(showLabel: Bool) -> some View {
        HStack(spacing: 6) {
            if showLabel {
                Text(label).font(.system(size: 14, weight: .medium)).foregroundStyle(WF.ink2)
                    .lineLimit(1).fixedSize().padding(.leading, 12)
            }
            step("minus", value - 1).accessibilityLabel("Fewer \(label.lowercased())")
            Text("\(value)").font(.system(size: 17, weight: .bold)).foregroundStyle(WF.ink)
                .frame(minWidth: 22).monospacedDigit()
            step("plus", value + 1).accessibilityLabel("More \(label.lowercased())")
        }
        .padding(.horizontal, 2)
        .background(WF.panel).clipShape(Capsule())
        .accessibilityElement(children: .contain)
    }

    private func step(_ symbol: String, _ next: Int) -> some View {
        let enabled = range.contains(next)
        return Button { onChange(next) } label: {
            Image(systemName: symbol).font(.system(size: 13, weight: .bold)).foregroundStyle(WF.ink)
                .frame(width: 36, height: 36).background(WF.card).clipShape(Circle())
                .frame(width: 44, height: 44).contentShape(Circle())
        }
        .buttonStyle(.plain).disabled(!enabled).opacity(enabled ? 1 : 0.4)
    }
}

/// A capsule action: the one coral `primary` action of a view, or a `panel` ghost pill
/// for everything else (one coral per view).
struct WaffledActionPill: View {
    let label: String
    var systemImage: String? = nil
    var prominent: Bool = false
    var fullWidth: Bool = false
    /// Smaller type and padding, for a narrow column (the iPad week grid's day cells).
    var compact: Bool = false
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack(spacing: compact ? 5 : 8) {
                if let systemImage { Image(systemName: systemImage).font(.system(size: compact ? 11 : 14, weight: .bold)) }
                Text(label).font(.system(size: compact ? 14 : 16, weight: .semibold)).lineLimit(1)
                    .minimumScaleFactor(compact ? 0.85 : 1)
            }
            // White on coral stays readable in both themes; ink on panel flips with them.
            .foregroundStyle(prominent ? Color.white : WF.ink)
            .padding(.horizontal, compact ? 10 : 20)
            .frame(maxWidth: fullWidth ? .infinity : nil, minHeight: compact ? 44 : 48)
            .background(prominent ? WF.primary : WF.panel)
            .clipShape(Capsule())
            .contentShape(Capsule())
        }
        .buttonStyle(.plain)
    }
}

/// A round `card` icon button (reroll, lock) with a 44 pt tap target.
struct WaffledIconButton: View {
    let systemImage: String
    let label: String
    var size: CGFloat = 36
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            Image(systemName: systemImage).font(.system(size: size * 0.38, weight: .bold)).foregroundStyle(WF.ink)
                .frame(width: size, height: size).background(WF.card).clipShape(Circle())
                .overlay(Circle().strokeBorder(WF.hair, lineWidth: 1))
                .frame(width: max(44, size), height: max(44, size)).contentShape(Circle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(label)
    }
}

/// A two-or-more option switch in a `panel` capsule; the chosen option sits on `card`.
struct WaffledPillSwitch<Value: Hashable>: View {
    let options: [(value: Value, label: String)]
    @Binding var selection: Value

    var body: some View {
        HStack(spacing: 2) {
            ForEach(options.indices, id: \.self) { i in
                let opt = options[i]
                let on = opt.value == selection
                Button { selection = opt.value } label: {
                    Text(opt.label).font(.system(size: 14, weight: on ? .semibold : .medium))
                        .foregroundStyle(on ? WF.ink : WF.ink2)
                        .padding(.horizontal, 16).frame(minHeight: 36)
                        .background(on ? WF.card : .clear).clipShape(Capsule())
                        .frame(minHeight: 44).contentShape(Capsule())
                }
                .buttonStyle(.plain)
                .accessibilityAddTraits(on ? .isSelected : [])
            }
        }
        .padding(.horizontal, 3)
        .background(WF.panel.frame(height: 42).clipShape(Capsule()))
    }
}

/// A step timer: `info-t` fill with `person-1-tx` text, per the design system note.
struct TimerPill: View {
    let text: String

    var body: some View {
        Text(text).font(.system(size: 12.5, weight: .semibold))
            .foregroundStyle(FamilyColor.person1.text)
            .padding(.horizontal, 10).padding(.vertical, 5)
            .background(WF.infoT).clipShape(Capsule())
    }
}

/// A 1–5 rating where every value is optional: tapping the chosen one clears it.
struct RatingRow: View {
    let label: String
    /// The two ends of the scale, e.g. ("light", "very filling").
    let ends: (low: String, high: String)
    @Binding var value: Int?

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            HStack {
                Text(label).font(.system(size: 15, weight: .semibold)).foregroundStyle(WF.ink)
                Spacer()
                Text(value.map { "\($0) of 5" } ?? "Not rated").font(.system(size: 13)).foregroundStyle(WF.ink3)
            }
            HStack(spacing: 8) {
                ForEach(1...5, id: \.self) { n in
                    let on = (value ?? 0) >= n
                    Button { value = CookDraft.tapped(n, current: value) } label: {
                        Text("\(n)").font(.system(size: 15, weight: .bold))
                            .foregroundStyle(on ? WF.onInk : WF.ink2)
                            .frame(maxWidth: .infinity, minHeight: 44)
                            .background(on ? WF.ink : WF.panel)
                            .clipShape(RoundedRectangle(cornerRadius: WF.rSM, style: .continuous))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel("\(label) \(n)")
                    .accessibilityAddTraits(value == n ? .isSelected : [])
                }
            }
            HStack {
                Text("1 · \(ends.low)")
                Spacer()
                Text("5 · \(ends.high)")
            }
            .font(.system(size: 12)).foregroundStyle(WF.ink3)
        }
    }
}
