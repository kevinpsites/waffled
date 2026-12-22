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
        if (busy) return null
        val digits = raw.filter { it.isDigit() }
        if (digits.isEmpty()) return null
        // iOS reports UPC-A as an EAN-13 with a leading zero, and the pantry matches a
        // re-scan on the stored barcode, so both phones have to send the same digits.
        val code = if (isUpcA && digits.length == 12) "0$digits" else digits
        if (code == lastCode && nowMs - lastAtMs < REPEAT_MS) return null
        lastCode = code
        lastAtMs = nowMs
        return code
    }

    private companion object {
        const val REPEAT_MS = 3_000L
    }
}
