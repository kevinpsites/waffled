import SwiftUI

// Weekly Planning · step 7 (Meals): the shopper and grocery sheets. A night opens the Plan's
// own `PlanPickerSheet` (see MealsStep), and the shopper sheet writes a REAL one-off chore
// through this step's own route.

/// Who's shopping, and when. Saving writes a REAL one-off chore. `onSave` reports `(dueOn,
/// personId, dueTime)`; `dueOn == nil` is "no trip this week", which removes the chore rather
/// than leaving one nobody planned on somebody's board.
struct MealsStepShopperSheet: View {
    let weekStart: String
    let nights: [PlanningMealsNightRow]
    let trip: WaffledAPI.PlanningShoppingTrip?
    let people: [SyncedMember]
    let myPersonId: String?
    /// `chore.manage`. Handing the trip to somebody ELSE is that capability; putting it on
    /// yourself, or leaving it up for grabs, is not. The server enforces it, and the picker
    /// states it so it never offers a tap that 403s.
    let canManage: Bool
    let busy: Bool
    let onSave: (_ dueOn: String?, _ personId: String?, _ dueTime: String?) -> Void

    @Environment(\.dismiss) private var dismiss

    @State private var personId: String?
    @State private var dueOn: String
    @State private var hasTime: Bool
    @State private var time: Date

    init(
        weekStart: String, nights: [PlanningMealsNightRow],
        trip: WaffledAPI.PlanningShoppingTrip?, people: [SyncedMember],
        myPersonId: String?, canManage: Bool, busy: Bool,
        onSave: @escaping (_ dueOn: String?, _ personId: String?, _ dueTime: String?) -> Void
    ) {
        self.weekStart = weekStart
        self.nights = nights
        self.trip = trip
        self.people = people
        self.myPersonId = myPersonId
        self.canManage = canManage
        self.busy = busy
        self.onSave = onSave
        _personId = State(initialValue: trip?.personId)
        // Default to the LAST night of the week: pencilled in beats blank, one tap to change.
        _dueOn = State(initialValue: trip?.dueOn ?? nights.last?.date ?? weekStart)
        _hasTime = State(initialValue: trip?.dueTime != nil)
        _time = State(initialValue: MealsStepShopperSheet.parse(trip?.dueTime))
    }

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    Text("It lands on the Tasks board as a real assignment — leaving it up for grabs is a real answer.")
                        .font(.system(size: 13)).foregroundStyle(WF.ink2)
                        .fixedSize(horizontal: false, vertical: true)

                    WaffledFieldCard(title: "Who’s going") {
                        ChipFlow(spacing: 8, lineSpacing: 8) {
                            personChip(nil, label: "Up for grabs", emoji: nil)
                            ForEach(people) { member in
                                personChip(member.id, label: member.name, emoji: member.emoji)
                            }
                        }
                        if !canManage {
                            Text("Only a parent can hand the shopping to somebody else.")
                                .font(.system(size: 12)).foregroundStyle(WF.ink3)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                    }

                    WaffledFieldCard(title: "Which day") {
                        ChipFlow(spacing: 8, lineSpacing: 8) {
                            ForEach(nights) { night in
                                Button { dueOn = night.date } label: {
                                    Text(night.dow)
                                        .font(.system(size: 13, weight: .bold))
                                        .foregroundStyle(dueOn == night.date ? WF.primary : WF.ink2)
                                        .padding(.horizontal, 13).padding(.vertical, 7)
                                        .wfChip(selected: dueOn == night.date)
                                }
                                .buttonStyle(.plain)
                            }
                        }
                    }

                    WaffledFieldCard(title: "What time") {
                        Toggle("Set a time", isOn: $hasTime)
                            .font(.system(size: 14, weight: .semibold))
                        if hasTime {
                            DatePicker("", selection: $time, displayedComponents: .hourAndMinute)
                                .labelsHidden()
                        }
                    }

                    if trip != nil {
                        Button {
                            onSave(nil, nil, nil)
                            dismiss()
                        } label: {
                            Text("No trip this week")
                                .font(.system(size: 14, weight: .bold)).foregroundStyle(WF.danger)
                        }
                        .buttonStyle(.plain).disabled(busy)
                    }

                    WaffledPrimaryCTA(
                        label: trip == nil ? "Add it to Tasks" : "Update the trip",
                        isBusy: busy
                    ) {
                        onSave(dueOn, personId, hasTime ? Self.hhmm(time) : nil)
                        dismiss()
                    }
                }
                .padding(16)
            }
            .background(WF.canvas)
            .navigationTitle("The shopping trip")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
            }
        }
    }

    private func personChip(_ id: String?, label: String, emoji: String?) -> some View {
        let allowed = PlanningMealsShopper.mayAssign(
            personId: id, myPersonId: myPersonId, canManage: canManage)
        return Button { personId = id } label: {
            HStack(spacing: 6) {
                if let emoji { Text(emoji).font(.system(size: 13)) }
                Text(label).font(.system(size: 13, weight: .semibold))
            }
            .foregroundStyle(personId == id ? WF.primary : WF.ink2)
            .padding(.horizontal, 13).padding(.vertical, 7)
            .wfChip(selected: personId == id)
        }
        .buttonStyle(.plain)
        .disabled(!allowed)
        .opacity(allowed ? 1 : 0.4)
    }

    /// "09:00" → a `Date` carrying just that clock, defaulting to a plausible 9am.
    private static func parse(_ hhmm: String?) -> Date {
        var c = DateComponents()
        c.hour = 9
        c.minute = 0
        if let hhmm {
            let parts = hhmm.split(separator: ":")
            if parts.count == 2, let h = Int(parts[0]), let m = Int(parts[1]) {
                c.hour = h
                c.minute = m
            }
        }
        return Calendar.current.date(from: c) ?? Date()
    }

    /// Back to the `HH:mm` the route validates — POSIX and 24-hour, never a localized clock,
    /// because the server matches `^\d{2}:\d{2}$` and quietly drops anything else.
    static func hhmm(_ date: Date) -> String {
        let c = Calendar.current.dateComponents([.hour, .minute], from: date)
        return String(format: "%02d:%02d", c.hour ?? 0, c.minute ?? 0)
    }
}

/// The planned week's grocery list, opened from the count on the grocery line: tick an item off
/// or put it back. Editing, aisles and staples stay on the Meals screen's board.
struct MealsStepGroceryListSheet: View {
    let model: PlanningMealsModel
    let weekStart: String

    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            ScrollView {
                VStack(alignment: .leading, spacing: 14) {
                    if let message = model.groceryError {
                        Text(message)
                            .font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.danger)
                            .fixedSize(horizontal: false, vertical: true)
                    }
                    if model.groceries == nil, model.groceryError == nil {
                        WaffledLoading()
                    } else if model.groceriesToBuy.isEmpty, model.groceriesInCart.isEmpty {
                        Text("Nothing on this week’s list yet.")
                            .font(.system(size: 13)).foregroundStyle(WF.ink3)
                    } else {
                        WaffledFieldCard(title: "To buy · \(model.groceriesToBuy.count)") {
                            ForEach(model.groceriesToBuy) { row($0) }
                        }
                        if !model.groceriesInCart.isEmpty {
                            WaffledFieldCard(title: "In the cart · \(model.groceriesInCart.count)") {
                                ForEach(model.groceriesInCart) { row($0) }
                            }
                        }
                    }
                }
                .padding(16)
            }
            .background(WF.canvas)
            .navigationTitle("This week’s groceries")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
        }
        .task { await model.loadGroceries(weekStart: weekStart) }
    }

    private func row(_ item: WaffledAPI.ListItemDTO) -> some View {
        Button {
            Task { await model.setGroceryChecked(item, weekStart: weekStart) }
        } label: {
            HStack(spacing: 10) {
                Image(systemName: item.checked ? "checkmark.circle.fill" : "circle")
                    .font(.system(size: 19))
                    .foregroundStyle(item.checked ? WF.success : WF.ink3)
                Text(item.name)
                    .font(.system(size: 14.5, weight: .medium))
                    .foregroundStyle(item.checked ? WF.ink3 : WF.ink)
                    .strikethrough(item.checked)
                Spacer(minLength: 6)
                if let quantity = item.quantity {
                    Text(quantity)
                        .font(.system(size: 13, weight: .semibold)).foregroundStyle(WF.ink2)
                }
            }
            .padding(.vertical, 6)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .accessibilityLabel(item.checked ? "Put \(item.name) back" : "Check off \(item.name)")
    }
}
