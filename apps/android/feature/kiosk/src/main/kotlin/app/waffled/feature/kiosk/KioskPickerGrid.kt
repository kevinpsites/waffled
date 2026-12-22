package app.waffled.feature.kiosk

/** The profile picker's face grid, in dp: how many [columns], and how [width] the grid is. */
internal data class KioskPickerGrid(val columns: Int, val width: Float) {
    companion object {
        const val GAP = 24f
        private const val MIN_CARD = 160f
        private const val MAX_CARD = 220f

        /** Never more columns than [faces], so a short family is centred instead of left-aligned. */
        fun fit(available: Float, faces: Int): KioskPickerGrid {
            val fitting = ((available + GAP) / (MIN_CARD + GAP)).toInt()
            val columns = minOf(fitting, faces).coerceAtLeast(1)
            return KioskPickerGrid(columns, minOf(available, columns * MAX_CARD + (columns - 1) * GAP))
        }
    }
}
