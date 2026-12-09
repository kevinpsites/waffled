import SwiftUI

/// Course / Cuisine / Tags / Rating as menu pills. Shared by the home and the browse grid
/// so both narrow by the same rules.
struct CookbookFilterMenus: View {
    @Binding var filters: CookbookFilters
    let facets: CookbookFacets

    var body: some View {
        if !facets.courses.isEmpty {
            menu("Course", value: filters.course?.capitalized, options: facets.courses, selection: $filters.course)
        }
        if !facets.cuisines.isEmpty {
            menu("Cuisine", value: filters.cuisine?.capitalized, options: facets.cuisines, selection: $filters.cuisine)
        }
        if !facets.tags.isEmpty {
            menu("Tags", value: filters.tag, options: facets.tags, selection: $filters.tag)
        }
        Menu {
            Picker("Rating", selection: $filters.minTaste) {
                Text("Any rating").tag(Int?.none)
                ForEach([5, 4, 3, 2], id: \.self) { n in
                    Text(n == 5 ? "★★★★★ taste" : "\(String(repeating: "★", count: n)) taste and up").tag(Int?.some(n))
                }
            }
        } label: {
            WaffledFilterPill(text: filters.minTaste.map { "\($0)★+" } ?? "Rating", active: filters.minTaste != nil)
        }
    }

    private func menu(_ label: String, value: String?, options: [String], selection: Binding<String?>) -> some View {
        Menu {
            Picker(label, selection: selection) {
                Text("Any \(label.lowercased())").tag(String?.none)
                ForEach(options, id: \.self) { o in Text(o.capitalized).tag(String?.some(o)) }
            }
        } label: {
            WaffledFilterPill(text: value ?? label, active: value != nil)
        }
    }
}

/// Everything / Recipes / Meals — the native segmented control.
struct CookbookTypePicker: View {
    @Binding var type: CookbookFilters.Kind

    var body: some View {
        Picker("Show", selection: $type) {
            ForEach(CookbookFilters.Kind.allCases) { k in Text(k.label).tag(k) }
        }
        .pickerStyle(.segmented)
    }
}
