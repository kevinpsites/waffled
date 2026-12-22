import Foundation
import SwiftUI
import UIKit
import Testing
@testable import Waffled

// Dark mode: the WF token table must resolve to the source-of-truth hex under BOTH
// appearances (mirroring apps/web/src/styles/waffled.css), brand hues stay fixed and
// elevation inverts. See apps/ios/DARK_MODE.md.
@Suite struct ThemeTests {

    /// Resolve a dynamic SwiftUI Color to 8-bit RGB under a specific interface style.
    private func rgb(_ color: Color, _ style: UIUserInterfaceStyle) -> (r: Int, g: Int, b: Int) {
        let ui = UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: style))
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        ui.getRed(&r, green: &g, blue: &b, alpha: &a)
        return (Int((r * 255).rounded()), Int((g * 255).rounded()), Int((b * 255).rounded()))
    }

    private func alpha(_ color: Color, _ style: UIUserInterfaceStyle) -> CGFloat {
        UIColor(color).resolvedColor(with: UITraitCollection(userInterfaceStyle: style)).cgColor.alpha
    }

    // MARK: dynamic init

    @Test func dynamicColorResolvesPerAppearance() {
        let c = Color(light: 0xFAF7F2, dark: 0x14110C)
        #expect(rgb(c, .light) == (0xFA, 0xF7, 0xF2))
        #expect(rgb(c, .dark) == (0x14, 0x11, 0x0C))
    }

    // MARK: surfaces + ink mirror the source of truth

    @Test func surfaceTokensMatchSourceOfTruth() {
        #expect(rgb(WF.canvas, .light) == (0xFA, 0xF7, 0xF2))
        #expect(rgb(WF.canvas, .dark) == (0x14, 0x11, 0x0C))
        #expect(rgb(WF.card, .light) == (0xFF, 0xFF, 0xFF))
        #expect(rgb(WF.card, .dark) == (0x23, 0x20, 0x19))
        #expect(rgb(WF.ink, .light) == (0x1D, 0x1D, 0x1F))
        #expect(rgb(WF.ink, .dark) == (0xF3, 0xEE, 0xE4))
    }

    @Test func elevationInvertsCardIsLighterThanCanvasInDark() {
        // A raised surface catches light: in dark, card must be lighter than canvas.
        let card = rgb(WF.card, .dark), canvas = rgb(WF.canvas, .dark)
        #expect(card.r > canvas.r && card.g > canvas.g && card.b > canvas.b)
        #expect(rgb(WF.card, .light).r >= rgb(WF.canvas, .light).r)
    }

    // MARK: status tokens (new on iOS) flip

    @Test func statusTokensExistAndFlip() {
        #expect(rgb(WF.success, .light) == (0x25, 0xA3, 0x68))
        #expect(rgb(WF.success, .dark) == (0x34, 0xB8, 0x7A))
        #expect(rgb(WF.danger, .light) == (0xC0, 0x39, 0x2B))
        #expect(rgb(WF.danger, .dark) == (0xE1, 0x5B, 0x4C))
        #expect(rgb(WF.warn, .light) == (0xC7, 0x7A, 0x1A))
        #expect(rgb(WF.info, .dark) == (0x4C, 0x9B, 0xFF))
    }

    // MARK: brand fixedness — the lights-off invariant

    @Test func brandHuesAreFixedAcrossThemes() {
        #expect(rgb(WF.primary, .light) == rgb(WF.primary, .dark))
        #expect(rgb(WF.gold, .light) == rgb(WF.gold, .dark))
    }

    /// `--person-N-tx`: text on a person tint. The recipe timer pill is info-t + person-1-tx.
    @Test func personTextTokensMirrorWeb() {
        #expect(rgb(FamilyColor.person1.text, .light) == (0x15, 0x59, 0xB8))
        #expect(rgb(FamilyColor.person1.text, .dark) == (0x6B, 0xA6, 0xFF))
        #expect(rgb(FamilyColor.person2.text, .light) == (0xB2, 0x2F, 0x66))
        #expect(rgb(FamilyColor.person3.text, .dark) == (0x34, 0xB8, 0x7A))
        #expect(rgb(FamilyColor.person4.text, .light) == (0x6A, 0x3F, 0xC4))
    }

    @Test func aiAccentIsLighterInLightRicherInDark() {
        // waffled.css late swap: --ai is #8C74E8 (light) / #6E56CF (dark), locked because an
        // old table had it backwards.
        #expect(rgb(WF.ai, .light) == (0x8C, 0x74, 0xE8))
        #expect(rgb(WF.ai, .dark) == (0x6E, 0x56, 0xCF))
    }

    // MARK: goal hero + success inks

    /// WCAG relative-luminance contrast ratio of two opaque colors under one appearance.
    private func contrast(_ a: Color, _ b: Color, _ style: UIUserInterfaceStyle) -> Double {
        func lum(_ c: Color) -> Double {
            let (r, g, b) = rgb(c, style)
            func lin(_ v: Int) -> Double {
                let s = Double(v) / 255
                return s <= 0.03928 ? s / 12.92 : pow((s + 0.055) / 1.055, 2.4)
            }
            return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b)
        }
        let (hi, lo) = (max(lum(a), lum(b)), min(lum(a), lum(b)))
        return (hi + 0.05) / (lo + 0.05)
    }

    @Test func heroLogPillInkStaysReadableOnItsWhiteFillInDark() {
        // The pill's fill is a fixed .white, so its bold label must not flip lighter in dark.
        for style in [UIUserInterfaceStyle.light, .dark] {
            #expect(contrast(WF.heroGreenInk, .white, style) >= 3)
            #expect(contrast(WF.heroOrangeInk, .white, style) >= 3)
        }
        #expect(rgb(WF.heroGreenInk, .light) == rgb(WF.heroGreenInk, .dark))
    }

    @Test func successInkReadsOnACardInBothThemes() {
        for style in [UIUserInterfaceStyle.light, .dark] {
            #expect(contrast(WF.successInk, WF.card, style) >= 4.5)
        }
        #expect(rgb(WF.successInk, .light) == (0x1C, 0x7A, 0x4E))
        #expect(rgb(WF.successD, .light) == (0x1C, 0x91, 0x60))
        #expect(rgb(WF.successD, .dark) != rgb(WF.successD, .light))
    }

    // MARK: per-person slots (renamed from kevin/kelly/... for web parity)

    @Test func personSlotsSolidHuesAreFixed() {
        for slot in FamilyColor.allCases {
            #expect(rgb(slot.solid, .light) == rgb(slot.solid, .dark))
        }
    }

    @Test func personTintBecomesWashInDark() {
        // Light: a pale solid (alpha ~1). Dark: the base hue at ~18–22% alpha.
        #expect(alpha(FamilyColor.person1.tint, .light) > 0.9)
        #expect(alpha(FamilyColor.person1.tint, .dark) < 0.5)
    }

    // MARK: bottom-bar clearance

    // Two jobs, one source: a SCROLLING screen wants the bar's height plus breathing room; a
    // FIXED footer sits exactly on top of the bar, and the scroll figure leaves ~46pt blank.

    @Test func theBarsHeightIsWhatTheBarActuallyDraws() {
        // Not a guess: `WaffledTabBar` frames the capture button at `captureButtonSize` and
        // pads by `barTopPadding`. The FAB's `-18` offset is cosmetic, so the tallest CHILD wins.
        #expect(WF.tabBarHeight == WF.captureButtonSize + WF.barTopPadding)
        #expect(WF.tabBarHeight == 64)
    }

    @Test func theScrollClearanceIsStillExactlyOneHundredAndTen() {
        // Every scrolling screen is tuned against this number — deriving it must not move it.
        #expect(WF.tabBarClearance == 110)
        #expect(WF.tabBarClearance == WF.tabBarHeight + WF.scrollBreathingRoom)
    }

    @Test func aFixedFooterClearsTheBarWithoutTheBreathingRoom() {
        // Strictly less than the scroll clearance but at least the bar's height: anything less
        // puts the footer's controls UNDER the bar.
        #expect(WF.fixedBarClearance < WF.tabBarClearance)
        #expect(WF.fixedBarClearance >= WF.tabBarHeight || WF.fixedBarClearance == 0)
    }

    // MARK: ThemeStore

    private func freshDefaults(_ name: String) -> UserDefaults {
        let d = UserDefaults(suiteName: name)!
        d.removePersistentDomain(forName: name)
        return d
    }

    @Test func themeStoreDefaultsToSystem() {
        let store = ThemeStore(defaults: freshDefaults("test.theme.default"))
        #expect(store.pref == .system)
        #expect(store.colorScheme == nil)  // nil lets iOS follow the device
    }

    @Test func themeStorePersistsAndMapsColorScheme() {
        let defaults = freshDefaults("test.theme.persist")
        let store = ThemeStore(defaults: defaults)

        store.pref = .dark
        #expect(store.colorScheme == .dark)
        #expect(defaults.string(forKey: "waffled.theme") == "dark")

        store.pref = .light
        #expect(store.colorScheme == .light)
        #expect(defaults.string(forKey: "waffled.theme") == "light")

        // A fresh store reads the persisted value back — mirrors the web localStorage key.
        #expect(ThemeStore(defaults: defaults).pref == .light)
    }
}
