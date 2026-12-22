import SwiftUI

// A searchable single-choice list: the native `.searchable` field over a `List` of
// `SearchPickRow`s, ordered by `SearchPick.ordered`. Same rule as the web `SearchPicker`
// (apps/web/src/kiosk/components/SearchPicker.tsx), so both platforms list alike.

enum SearchPick {
    /// Not searching: the chosen item first, then the rest as given. Searching: only the
    /// matches (case- and diacritic-insensitive), the ones that start with the query first.
    /// Pass the choice the list OPENED on, so a tap doesn't jump the row to the top.
    static func ordered<T>(_ items: [T], query: String, label: (T) -> String, isChosen: (T) -> Bool) -> [T] {
        let q = query.trimmingCharacters(in: .whitespaces)
        guard !q.isEmpty else { return items.filter(isChosen) + items.filter { !isChosen($0) } }
        let opts: String.CompareOptions = [.caseInsensitive, .diacriticInsensitive]
        let matches = items.filter { label($0).range(of: q, options: opts) != nil }
        let prefix = matches.filter { label($0).range(of: q, options: opts.union(.anchored)) != nil }
        let rest = matches.filter { label($0).range(of: q, options: opts.union(.anchored)) == nil }
        return prefix + rest
    }

    /// "No tags match ‘tofu’" / "No tags yet".
    static func emptyText(noun: String, query: String) -> String {
        let q = query.trimmingCharacters(in: .whitespaces)
        return q.isEmpty ? "No \(noun) yet." : "No \(noun) match ‘\(q)’"
    }
}

/// One row of a single-choice list: the label, a checkmark when it is the current choice.
struct SearchPickRow: View {
    let label: String
    let chosen: Bool
    let action: () -> Void

    var body: some View {
        Button(action: action) {
            HStack {
                Text(label).foregroundStyle(WF.ink).fontWeight(chosen ? .semibold : .regular)
                Spacer()
                if chosen { Image(systemName: "checkmark").font(.system(size: 14, weight: .bold)).foregroundStyle(WF.primary) }
            }
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityAddTraits(chosen ? .isSelected : [])
    }
}

extension View {
    /// `.searchable`, always showing its field, only while `enabled` — for a sheet whose
    /// other modes have nothing to search.
    @ViewBuilder func searchable(_ text: Binding<String>, enabled: Bool, prompt: String) -> some View {
        if enabled {
            searchable(text: text, placement: .navigationBarDrawer(displayMode: .always), prompt: Text(prompt))
        } else {
            self
        }
    }
}
