import SwiftUI

// Streaming-style browsing pieces from the Cookbook redesign handoff ("New patterns"):
// the hero card, the meal collage, the shelf row header, the dashed add tile and the
// filter pill. Generic on purpose, so the Plan and recipe-detail redesigns reuse them.

/// One picture in a collage or card: a photo when there is one, else the course
/// gradient + emoji. Nothing depends on a photo.
struct CollageTile: Hashable, Sendable {
    var emoji: String?
    var imageUrl: String?
    var course: String?
}

/// A photo-or-placeholder tile. `CachedImage`, never `AsyncImage`: these sit in lazy rows.
struct FoodTile: View {
    let tile: CollageTile
    var emojiSize: CGFloat = 40

    var body: some View {
        CachedImage(tile.imageUrl, contentMode: .fill) {
            RecipeGradient.forCourse(tile.course)
                .overlay(Text(tile.emoji ?? RecipeGradient.emoji(forCourse: tile.course)).font(.system(size: emojiSize)))
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .clipped()
    }
}

/// The meal collage: the main at two thirds width, up to two sides stacked beside it.
struct MealCollage: View {
    let tiles: [CollageTile]
    var spacing: CGFloat = 3
    var mainEmojiSize: CGFloat = 44

    var body: some View {
        GeometryReader { geo in
            let side = Array(tiles.dropFirst().prefix(2))
            HStack(spacing: spacing) {
                FoodTile(tile: tiles.first ?? CollageTile(), emojiSize: mainEmojiSize)
                    .frame(width: side.isEmpty ? geo.size.width : (geo.size.width - spacing) * 2 / 3)
                if !side.isEmpty {
                    VStack(spacing: spacing) {
                        ForEach(Array(side.enumerated()), id: \.offset) { _, t in
                            FoodTile(tile: t, emojiSize: mainEmojiSize * 0.55)
                        }
                    }
                }
            }
        }
        .clipped()
    }
}

/// A shelf's header: eyebrow, serif title, and "See all N" on the right.
struct ShelfRowHeader: View {
    var eyebrow: String? = nil
    let title: String
    var count: Int? = nil
    /// Replaces "See all" (the recipe page's "Edit pairings").
    var linkLabel: String? = nil
    var onSeeAll: (() -> Void)? = nil

    var body: some View {
        HStack(alignment: .bottom) {
            VStack(alignment: .leading, spacing: 3) {
                if let eyebrow { SectionLabel(text: eyebrow) }
                Text(title).font(WF.serif(22)).foregroundStyle(WF.ink)
            }
            Spacer(minLength: 12)
            if let onSeeAll {
                Button(action: onSeeAll) {
                    HStack(spacing: 4) {
                        Text(linkLabel ?? count.map { "See all \($0)" } ?? "See all")
                        Image(systemName: "chevron.right").font(.system(size: 11, weight: .bold))
                    }
                    .font(.system(size: 14, weight: .semibold)).foregroundStyle(WF.ink)
                    .frame(minHeight: 44)
                    .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
    }
}

/// A dashed `line` outline at card radius holding a plus and a label: "Add to
/// collection", "Build a meal around this", an empty plan slot.
struct DashedAddTile: View {
    let label: String
    var systemImage: String = "plus"
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            VStack(spacing: 8) {
                Image(systemName: systemImage).font(.system(size: 18, weight: .semibold))
                // An empty label is a bare plus (an open plan slot); callers set an
                // accessibility label instead.
                if !label.isEmpty {
                    Text(label).font(.system(size: 14, weight: .semibold)).multilineTextAlignment(.center)
                }
            }
            .foregroundStyle(WF.ink2)
            .padding(12)
            .frame(maxWidth: .infinity, maxHeight: .infinity)
            .overlay(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous)
                .strokeBorder(WF.line, style: StrokeStyle(lineWidth: 1.5, dash: [6, 5])))
            .contentShape(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous))
        }
        .buttonStyle(.plain)
    }
}

/// A pill for a filter or sort trigger (usually a `Menu` label). Coral-tinted while a
/// value is chosen; never shrinks, so a row of them scrolls sideways instead.
struct WaffledFilterPill: View {
    let text: String
    var active: Bool = false
    var systemImage: String? = nil
    var chevron: Bool = true

    var body: some View {
        HStack(spacing: 6) {
            if let systemImage { Image(systemName: systemImage).font(.system(size: 13, weight: .semibold)) }
            Text(text).font(.system(size: 14, weight: .semibold)).lineLimit(1)
            if chevron { Image(systemName: "chevron.down").font(.system(size: 10, weight: .bold)) }
        }
        .foregroundStyle(active ? WF.primary : WF.ink)
        .padding(.horizontal, 14)
        .frame(minHeight: 40)
        .wfChip(selected: active)
        .fixedSize()
        .padding(.vertical, 2)
        .contentShape(Capsule())
    }
}

/// The hero card (`r-xl`): copy on one side and media on the other; stacked (media on
/// top) where there's no room for two columns.
struct HeroCard<Copy: View, Media: View>: View {
    var stacked: Bool
    var mediaHeight: CGFloat = 300
    /// Stretch to the height offered, so cards side by side in a carousel match.
    var fillsHeight = false
    @ViewBuilder var copy: () -> Copy
    @ViewBuilder var media: () -> Media

    var body: some View {
        Group {
            if stacked {
                VStack(alignment: .leading, spacing: 0) {
                    media().frame(height: mediaHeight).frame(maxWidth: .infinity)
                    copy().padding(20).frame(maxWidth: .infinity, alignment: .leading)
                }
            } else {
                HStack(spacing: 0) {
                    copy().padding(32).frame(maxWidth: .infinity, alignment: .leading)
                    media().frame(maxWidth: .infinity).frame(height: mediaHeight)
                }
            }
        }
        .frame(maxHeight: fillsHeight ? .infinity : nil, alignment: .top)
        .background(WF.card)
        .clipShape(RoundedRectangle(cornerRadius: WF.rXL, style: .continuous))
        .wfShadow1()
    }
}

/// Page dots under a paged carousel: the current page is a wider coral pill, a tap jumps.
/// To VoiceOver it is one adjustable element ("2 of 5, Tomorrow"); swipe up/down pages.
struct PageDots: View {
    let labels: [String]
    let current: Int
    var accessibilityName = "Pages"
    let select: (Int) -> Void

    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        HStack(spacing: 0) {
            ForEach(labels.indices, id: \.self) { i in
                Button { select(i) } label: {
                    Capsule()
                        .fill(i == current ? WF.primary : WF.ink3.opacity(0.5))
                        .frame(width: i == current ? 20 : 8, height: 8)
                        .frame(width: 26, height: 28)
                        .contentShape(Rectangle())
                }
                .buttonStyle(.plain)
            }
        }
        .animation(reduceMotion ? nil : .snappy, value: current)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(accessibilityName)
        .accessibilityValue(labels.indices.contains(current) ? "\(current + 1) of \(labels.count), \(labels[current])" : "")
        .accessibilityAdjustableAction { direction in
            switch direction {
            case .increment: if current + 1 < labels.count { select(current + 1) }
            case .decrement: if current > 0 { select(current - 1) }
            @unknown default: break
            }
        }
    }
}
