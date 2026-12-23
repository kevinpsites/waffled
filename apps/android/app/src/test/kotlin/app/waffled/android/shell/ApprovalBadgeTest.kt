package app.waffled.android.shell

import app.waffled.core.model.Capability
import app.waffled.core.model.Person
import app.waffled.core.model.WaffledModule
import app.waffled.core.sync.ModuleGate
import app.waffled.feature.family.ApprovalsSnapshot
import app.waffled.feature.family.FamilyApi
import kotlin.test.Test
import kotlin.test.assertEquals

/** The Family tab's badge — iOS `AppRoot.approvalCount`. */
class ApprovalBadgeTest {

    private val queue = ApprovalsSnapshot(
        redemptions = listOf(FamilyApi.Redemption(id = "r1")),
        chores = listOf(FamilyApi.ChoreInstance(id = "c1"), FamilyApi.ChoreInstance(id = "c2")),
        loading = false,
        isAuthoritative = true,
    )
    private val choresOn = ModuleGate(flags = mapOf(WaffledModule.Chores to true), loaded = true)

    private fun person(vararg caps: String, admin: Boolean = false) =
        Person(id = "p", name = "P", isAdmin = admin, capabilities = caps.toList())

    @Test
    fun anAdminOwesBothQueues() =
        assertEquals(3, approvalBadgeCount(queue, choresOn, rewardsOn = true, viewer = person(admin = true)))

    @Test
    fun onlyWhatTheViewerCanActionCounts() {
        assertEquals(2, approvalBadgeCount(queue, choresOn, true, person(Capability.CHORE_APPROVE)))
        assertEquals(1, approvalBadgeCount(queue, choresOn, true, person(Capability.REWARD_APPROVE)))
        assertEquals(0, approvalBadgeCount(queue, choresOn, true, person()))
        assertEquals(0, approvalBadgeCount(queue, choresOn, true, viewer = null))
    }

    @Test
    fun rewardsOffLeavesOnlyChores() =
        assertEquals(2, approvalBadgeCount(queue, choresOn, rewardsOn = false, viewer = person(admin = true)))

    @Test
    fun choresOffOwesNothing() {
        val off = ModuleGate(flags = mapOf(WaffledModule.Chores to false), loaded = true)
        assertEquals(0, approvalBadgeCount(queue, off, rewardsOn = true, viewer = person(admin = true)))
    }
}
