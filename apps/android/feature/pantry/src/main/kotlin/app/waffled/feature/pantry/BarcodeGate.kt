package app.waffled.feature.pantry

/**
 * Decides which camera reads become a lookup. The analyser reports the same barcode on
 * every frame it can see it, so this drops repeats and anything read while a lookup or its
 * confirm sheet is open.
 */
class BarcodeGate {
    private var lastCode: String? = null
    private var lastAtMs = 0L

    /** The code to look up, or null to ignore this read. */
    fun accept(raw: String, isUpcA: Boolean, busy: Boolean, nowMs: Long): String? {
        val digits = raw.filter { it.isDigit() }
        if (digits.isEmpty()) return null
        val code = if (isUpcA) typed(digits) else digits
        if (busy) {
            if (code == lastCode) lastAtMs = nowMs
            return null
        }
        if (code == lastCode && nowMs - lastAtMs < REPEAT_MS) return null
        lastCode = code
        lastAtMs = nowMs
        return code
    }

    companion object {
        private const val REPEAT_MS = 3_000L

        /**
         * A 12-digit UPC-A as the EAN-13 iOS reports it as. The pantry matches on the stored
         * barcode, so scanning, typing and both phones have to send the same digits.
         */
        fun typed(digits: String): String = if (digits.length == 12) "0$digits" else digits
    }
}
