package app.waffled.feature.pantry

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class BarcodeGateTest {

    private val gate = BarcodeGate()

    private fun read(raw: String, at: Long = 0, upcA: Boolean = false, busy: Boolean = false) =
        gate.accept(raw, isUpcA = upcA, busy = busy, nowMs = at)

    @Test
    fun onlyDigitsReachTheLookup() {
        assertEquals("3017620422003", read("3017620-422003"))
        assertNull(read("HELLO"))
    }

    /** iOS reports UPC-A as an EAN-13 with a leading zero; the stored barcode must agree. */
    @Test
    fun upcAIsReadAsTheSameThirteenDigitsAsOnIos() {
        assertEquals("0049000028200", read("049000028200", upcA = true))
        assertEquals("049000028201", read("049000028201"))
    }

    @Test
    fun aRepeatWithinThreeSecondsIsDroppedButADifferentCodeIsNot() {
        assertEquals("111", read("111", at = 0))
        assertNull(read("111", at = 2_999))
        assertEquals("222", read("222", at = 3_000))
        assertEquals("111", read("111", at = 3_001))
        assertEquals("111", read("111", at = 6_001))
    }

    /** A read ignored while busy must not start the repeat window either. */
    @Test
    fun nothingIsAcceptedWhileALookupIsOpen() {
        assertNull(read("111", busy = true))
        assertEquals("111", read("111", at = 1))
    }
}
