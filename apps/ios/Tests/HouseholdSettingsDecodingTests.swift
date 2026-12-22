import Foundation
import Testing
@testable import Waffled

// `/api/household/settings` sends a member's login email, password flag and PIN flag only
// to an admin or to that member. A kid's payload leaves them out, and the screen must
// still load.
@Suite struct HouseholdSettingsDecodingTests {

    @Test func decodesMembersWithoutAdminOnlyFields() throws {
        let json = """
        {
          "household": { "id": "h1", "name": "Seinfelds", "timezone": "America/New_York", "weekStart": "sunday", "location": null, "ownerPersonId": "p1" },
          "members": [
            { "id": "p1", "name": "Jerry", "memberType": "adult", "isAdmin": true, "avatarEmoji": null, "colorHex": null,
              "birthday": null, "dietaryNotes": null, "showOnKiosk": true, "hasLogin": true, "isOwner": true },
            { "id": "p2", "name": "George", "memberType": "kid", "isAdmin": false, "avatarEmoji": null, "colorHex": null,
              "birthday": null, "dietaryNotes": null, "showOnKiosk": true, "hasLogin": true,
              "loginEmail": "george@example.com", "hasPassword": true, "hasPin": false, "isOwner": false }
          ]
        }
        """
        let s = try WaffledAPI.decoder.decode(WaffledAPI.HouseholdSettings.self, from: Data(json.utf8))
        #expect(s.members[0].loginEmail == nil)
        #expect(s.members[0].hasPin == nil)
        #expect(s.members[0].hasPassword == nil)
        #expect(s.members[1].loginEmail == "george@example.com")
        #expect(s.members[1].hasPassword == true)
    }
}
