import Foundation

/// Links the app opens in the browser. A link that arrives as data (the server's update
/// check, the App Store lookup) goes through `web(_:)`, so a malformed or non-web value
/// hides its button instead of crashing on a force-unwrap.
enum ExternalLink {
    static let upgradeGuide = URL(string: "https://docs.waffled.app/operations/upgrading/")!

    /// An http(s) URL with a host, or nil.
    static func web(_ raw: String?) -> URL? {
        guard let trimmed = raw?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty,
              let url = URL(string: trimmed),
              let scheme = url.scheme?.lowercased(), scheme == "http" || scheme == "https",
              let host = url.host, !host.isEmpty else { return nil }
        return url
    }
}
