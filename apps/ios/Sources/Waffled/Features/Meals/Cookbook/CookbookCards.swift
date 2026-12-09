import SwiftUI

// The Cookbook's two card kinds. Named `Cookbook…Tile` because `RecipeCard`/`MealCard`
// are the library grid's cards, which pick mode still draws.

struct CookbookRecipeTile: View {
    let card: WaffledAPI.CookbookRecipeCard
    var imageHeight: CGFloat = 128

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            FoodTile(tile: CollageTile(emoji: card.emoji, imageUrl: card.imageUrl, course: card.course))
                .frame(height: imageHeight)
                .overlay(alignment: .bottomLeading) {
                    if let badge = card.badgeText {
                        Text(badge).font(.system(size: 11, weight: .bold)).foregroundStyle(WF.onInk)
                            .padding(.horizontal, 9).padding(.vertical, 4)
                            .background(WF.ink.opacity(0.78)).clipShape(Capsule())
                            .padding(9)
                    }
                }
                .overlay(alignment: .topTrailing) {
                    if card.isFavorite {
                        Image(systemName: "heart.fill").font(.system(size: 13)).foregroundStyle(WF.primary)
                            .padding(7).background(WF.card.opacity(0.9)).clipShape(Circle()).padding(8)
                    }
                }
            VStack(alignment: .leading, spacing: 5) {
                Text(card.title).font(WF.serif(17)).foregroundStyle(WF.ink)
                    .lineLimit(2).multilineTextAlignment(.leading)
                    .frame(maxWidth: .infinity, minHeight: 44, alignment: .topLeading)
                Text(CookbookFormat.meta(minutes: card.totalMinutes, cookedCount: card.cookedCount))
                    .font(.system(size: 12.5)).foregroundStyle(WF.ink2).lineLimit(1)
                CookbookTagLine(tags: Array(([card.course?.capitalized].compactMap { $0 } + card.tags).prefix(2)))
            }
            .padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 12)
        }
        .background(WF.card)
        .clipShape(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous))
        .wfShadow1()
        .contentShape(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous))
    }
}

struct CookbookMealTile: View {
    let card: WaffledAPI.CookbookMealCard
    var imageHeight: CGFloat = 128

    private var tiles: [CollageTile] {
        card.dishes.map { CollageTile(emoji: $0.emoji, imageUrl: $0.imageUrl, course: $0.role == "main" ? "main" : "side") }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            MealCollage(tiles: tiles.isEmpty ? [CollageTile(emoji: "🍽️", course: "main")] : tiles)
                .frame(height: imageHeight)
            VStack(alignment: .leading, spacing: 5) {
                Text(card.title).font(WF.serif(17)).foregroundStyle(WF.ink)
                    .lineLimit(1).frame(maxWidth: .infinity, alignment: .leading)
                Text(card.subtitle).font(.system(size: 12.5)).foregroundStyle(WF.ink2)
                    .lineLimit(2).frame(maxWidth: .infinity, minHeight: 32, alignment: .topLeading)
                CookbookTagLine(tags: ["Meal"])
            }
            .padding(.horizontal, 12).padding(.top, 10).padding(.bottom, 12)
        }
        .background(WF.card)
        .clipShape(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous))
        .wfShadow1()
        .contentShape(RoundedRectangle(cornerRadius: WF.rLG, style: .continuous))
    }
}

/// Up to two small tag pills under a card's meta line.
struct CookbookTagLine: View {
    let tags: [String]

    var body: some View {
        HStack(spacing: 6) {
            ForEach(tags, id: \.self) { t in
                Text(t).font(.system(size: 11, weight: .semibold)).foregroundStyle(WF.ink2)
                    .padding(.horizontal, 8).padding(.vertical, 3)
                    .background(WF.panel).clipShape(Capsule())
            }
        }
        .frame(height: 20, alignment: .leading)
    }
}

/// A card that opens the existing detail screens, or calls back in a picker.
struct CookbookCardLink: View {
    let card: WaffledAPI.CookbookCard
    var imageHeight: CGFloat = 128
    /// Set by the Plan's picker: the card picks itself instead of opening.
    var onPick: ((WaffledAPI.CookbookCard) -> Void)? = nil
    /// Filling a collection: a card already in it is marked and can't be picked again.
    @Environment(CookbookCollectState.self) private var collect: CookbookCollectState?

    var body: some View {
        if let onPick {
            let mark = collect?.mark(card)
            Button { onPick(card) } label: {
                tile.opacity(mark == nil ? 1 : 0.55)
                    .overlay(alignment: .topTrailing) {
                        if let mark {
                            Text(mark).font(.system(size: 12.5, weight: .bold)).foregroundStyle(WF.ink)
                                .padding(.horizontal, 10).padding(.vertical, 4)
                                .background(WF.card).clipShape(Capsule())
                                .padding(10)
                        }
                    }
            }
            .buttonStyle(.plain)
            .disabled(mark != nil)
            .accessibilityValue(mark ?? "")
        } else {
            link
        }
    }

    @ViewBuilder private var tile: some View {
        switch card {
        case .recipe(let r): CookbookRecipeTile(card: r, imageHeight: imageHeight)
        case .meal(let m): CookbookMealTile(card: m, imageHeight: imageHeight)
        }
    }

    @ViewBuilder private var link: some View {
        switch card {
        case .recipe(let r):
            NavigationLink(value: MealsRoute.recipe(r.summary)) { CookbookRecipeTile(card: r, imageHeight: imageHeight) }
                .buttonStyle(.plain)
        case .meal(let m):
            NavigationLink(value: MealsRoute.meal(m.placeholder)) { CookbookMealTile(card: m, imageHeight: imageHeight) }
                .buttonStyle(.plain)
        }
    }
}

/// The Cookbook's search box: the browse grid filters as you type; the home opens the grid.
struct CookbookSearchField: View {
    @Binding var text: String
    let prompt: String
    var focused: FocusState<Bool>.Binding? = nil
    var onSubmit: () -> Void = {}

    var body: some View {
        HStack(spacing: 8) {
            Image(systemName: "magnifyingglass").font(.system(size: 14)).foregroundStyle(WF.ink3)
            field
            if !text.isEmpty {
                Button { text = "" } label: {
                    Image(systemName: "xmark.circle.fill").font(.system(size: 15)).foregroundStyle(WF.ink3)
                }
                .buttonStyle(.plain)
                .accessibilityLabel("Clear search")
            }
        }
        .padding(.horizontal, 14).frame(minHeight: 44)
        .background(WF.panel).clipShape(Capsule())
        .overlay(Capsule().strokeBorder(WF.hair, lineWidth: 1))
    }

    @ViewBuilder private var field: some View {
        let f = TextField(prompt, text: $text)
            .font(.system(size: 15)).textInputAutocapitalization(.never).autocorrectionDisabled()
            .submitLabel(.search).onSubmit(onSubmit)
        if let focused { f.focused(focused) } else { f }
    }
}
