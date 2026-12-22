import SwiftUI

/// "Edit rows": reorder by drag and show/hide each home row, saved for the whole
/// household on Save. A native `List` in permanent edit mode gives the drag handles.
struct CookbookEditRowsSheet: View {
    @State var draft: CookbookRowEditor
    let onSave: (CookbookRowEditor) async throws -> Void

    @Environment(\.dismiss) private var dismiss
    @State private var saving = false
    @State private var failed = false

    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(draft.rows) { row in
                        Toggle(isOn: Binding(get: { !row.hidden }, set: { _ in draft.toggleHidden(row.key) })) {
                            VStack(alignment: .leading, spacing: 2) {
                                Text(row.title).font(.system(size: 16, weight: .semibold)).foregroundStyle(WF.ink)
                                Text(kindLabel(row.kind)).font(.system(size: 12)).foregroundStyle(WF.ink3)
                            }
                        }
                        .tint(WF.primary)
                    }
                    .onMove { draft.move(from: $0, to: $1) }
                } footer: {
                    Text("Drag to reorder. Hidden rows stay in Browse all. Everyone in the household sees this order.")
                }
                if failed {
                    Section { Text("Couldn’t save. Try again.").foregroundStyle(WF.danger) }
                }
            }
            .environment(\.editMode, .constant(.active))
            .navigationTitle("Edit rows")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") { save() }.fontWeight(.semibold).disabled(saving)
                }
            }
        }
        .presentationDetents([.large])
    }

    private func kindLabel(_ kind: String) -> String {
        switch kind {
        case "meals": return "Meal templates"
        case "collection": return "Your collection"
        default: return "Smart shelf"
        }
    }

    private func save() {
        saving = true
        failed = false
        Task {
            do {
                try await onSave(draft)
                dismiss()
            } catch {
                failed = true
            }
            saving = false
        }
    }
}
