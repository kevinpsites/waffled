import Foundation
import Testing
@testable import Waffled

// Links that arrive as data (the server's update check, the App Store lookup) must never
// crash the app when malformed — and must only ever open as a web page.
@Suite struct ExternalLinkTests {
    @Test func acceptsWebLinks() {
        #expect(ExternalLink.web("https://github.com/kevinpsites/waffled/releases/tag/v0.18.1")?.host == "github.com")
        #expect(ExternalLink.web("  http://example.com/notes  ")?.absoluteString == "http://example.com/notes")
        #expect(ExternalLink.web("https://apps.apple.com/app/id123") != nil)
    }

    @Test func rejectsEmptyMalformedAndNonWebLinks() {
        #expect(ExternalLink.web(nil) == nil)
        #expect(ExternalLink.web("") == nil)
        #expect(ExternalLink.web("   ") == nil)
        #expect(ExternalLink.web("not a link") == nil)
        #expect(ExternalLink.web("https://") == nil)
        #expect(ExternalLink.web("javascript:alert(1)") == nil)
        #expect(ExternalLink.web("tel:5551234") == nil)
        #expect(ExternalLink.web("file:///etc/passwd") == nil)
    }

    @Test func theUpgradeGuideIsADocsPage() {
        #expect(ExternalLink.upgradeGuide.absoluteString == "https://docs.waffled.app/operations/upgrading/")
    }
}
