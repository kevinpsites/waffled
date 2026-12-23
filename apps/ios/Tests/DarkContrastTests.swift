import SwiftUI
import UIKit
import Testing
@testable import Waffled

@MainActor @Suite struct DarkContrastTests {
    private func luminance(_ c: Color, _ style: UIUserInterfaceStyle) -> CGFloat {
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(c).resolvedColor(with: UITraitCollection(userInterfaceStyle: style)).getRed(&r, green: &g, blue: &b, alpha: &a)
        let lin = [r, g, b].map { $0 <= 0.03928 ? $0 / 12.92 : pow(($0 + 0.055) / 1.055, 2.4) }
        return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2]
    }

    private func contrast(_ a: Color, _ b: Color, _ style: UIUserInterfaceStyle) -> CGFloat {
        let l = [luminance(a, style), luminance(b, style)].sorted()
        return (l[1] + 0.05) / (l[0] + 0.05)
    }

    @Test func theOfflineStripReadsInBothThemes() {
        for style in [UIUserInterfaceStyle.light, .dark] {
            #expect(contrast(OfflineBanner.offlineColors.fg, OfflineBanner.offlineColors.bg, style) >= 4.5)
        }
    }

    // The reward price pill and the savings jar keep a white fill in both themes.
    @Test func inkOnAFixedWhiteFillReadsInBothThemes() {
        for style in [UIUserInterfaceStyle.light, .dark] {
            #expect(contrast(WF.inkOnWhite, .white, style) >= 4.5)
        }
    }
}
