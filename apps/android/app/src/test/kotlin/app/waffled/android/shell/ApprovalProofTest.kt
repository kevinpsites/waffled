package app.waffled.android.shell

import app.waffled.feature.family.FamilyApi
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue

/** A chore waiting for approval shows the photo that was sent with it. */
class ApprovalProofTest {
    private val chore = FamilyApi.ChoreInstance(
        id = "i1", choreId = "c1", choreTitle = "Dishes", personName = "George", status = "awaiting",
        rewardAmount = 3, rewardCurrency = "stars", requiresPhoto = true, hadProof = true,
        proofUrl = "/media/proofs/p1.jpg?sig=abc",
    )

    @Test
    fun theProofResolvesAgainstTheServer() {
        val row = approvalChoreRow(chore, "http://waffled.test")
        assertEquals("http://waffled.test/media/proofs/p1.jpg?sig=abc", row.proofImageUrl)
        assertFalse(row.proofExpired)
        assertEquals(listOf("i1", "Dishes", "George", "awaiting", "stars"), listOf(row.id, row.title, row.personName, row.status, row.rewardCurrency))
        assertTrue(row.requiresPhoto)
    }

    @Test
    fun anExpiredProofSaysSo() {
        val row = approvalChoreRow(chore.copy(proofUrl = null), "http://waffled.test")
        assertNull(row.proofImageUrl)
        assertTrue(row.proofExpired)
    }
}
