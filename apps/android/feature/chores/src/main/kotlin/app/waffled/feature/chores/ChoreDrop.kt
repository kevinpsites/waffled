package app.waffled.feature.chores

import app.waffled.core.model.Person

/** Hand a chore to [personId], or back to up for grabs when it is null. Never completes it. */
data class ChoreMove(val choreId: String, val personId: String?)

/** Where one column card sits, in the board's own pixels. */
data class ChoreBoardSlot(val columnId: String, val left: Int, val top: Int, val width: Int, val height: Int)

/** The local state of a chore drag; its type is how the board knows the drag is its own. */
internal data class ChoreDrag(val choreId: String) {
    companion object {
        /** Not text, so no text field accepts the drop. */
        const val MIME_TYPE = "application/vnd.waffled.chore"
    }
}

/** The rules for dragging a chore between columns of the tablet board. */
object ChoreDrop {

    /** Whether [columnId] can take a chore: up for grabs, or someone still in the household. */
    fun accepts(columnId: String, members: List<Person>): Boolean =
        columnId == ChoreColumns.GRABS_ID || members.any { it.id == columnId }

    /**
     * What dropping [choreId] on [columnId] does; null for nothing. Judged against the rows
     * as they are at the drop: the board may have reloaded while the chore was in the air.
     */
    fun resolve(
        choreId: String,
        columnId: String?,
        rows: List<ChoreRow>,
        members: List<Person>,
        permissions: ChorePermissions,
    ): ChoreMove? {
        if (columnId == null || !accepts(columnId, members)) return null
        val row = rows.firstOrNull { it.id == choreId } ?: return null
        val target = columnId.takeIf { it != ChoreColumns.GRABS_ID }
        if (row.personId == target || !permissions.canReassign(row.status)) return null
        return ChoreMove(choreId, target)
    }

    fun columnAt(x: Float, y: Float, slots: List<ChoreBoardSlot>): String? = slots.firstOrNull {
        x >= it.left && x < it.left + it.width && y >= it.top && y < it.top + it.height
    }?.columnId

    /** How fast to scroll a board [height] tall for a finger at [y]: -1 up … 0 … 1 down. */
    fun edgeScroll(y: Float, height: Float, zone: Float): Float = when {
        y < zone -> -((zone - y) / zone).coerceAtMost(1f)
        y > height - zone -> ((y - (height - zone)) / zone).coerceAtMost(1f)
        else -> 0f
    }
}
