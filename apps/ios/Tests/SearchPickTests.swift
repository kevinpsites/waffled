import Testing
@testable import Waffled

// The order a searchable single-choice list shows (DesignSystem/SearchPick.swift), the same
// rule as the web SearchPicker: not searching, the current choice first; searching, only
// the matches, the ones that start with the query first.

private let tags = ["Seafood", "Green veg", "Rice dishes", "Greek", "Vegetarian"]

private func order(_ query: String, chosen: String?) -> [String] {
    SearchPick.ordered(tags, query: query, label: { $0 }, isChosen: { $0 == chosen })
}

struct SearchPickTests {
    @Test func notSearchingPutsTheCurrentChoiceFirst() {
        #expect(order("", chosen: "Rice dishes") == ["Rice dishes", "Seafood", "Green veg", "Greek", "Vegetarian"])
        #expect(order("  ", chosen: nil) == tags)
    }

    @Test func searchingKeepsMatchesCaseInsensitiveWithPrefixMatchesFirst() {
        #expect(order("VEG", chosen: nil) == ["Vegetarian", "Green veg"])
    }

    @Test func searchingLeavesOutACurrentChoiceThatDoesNotMatch() {
        #expect(order("gre", chosen: "Seafood") == ["Green veg", "Greek"])
    }

    @Test func aMatchingCurrentChoiceKeepsItsMatchOrder() {
        #expect(order("gre", chosen: "Greek") == ["Green veg", "Greek"])
    }

    @Test func nothingMatchesIsEmpty() {
        #expect(order("tofu", chosen: "Seafood").isEmpty)
    }
}
