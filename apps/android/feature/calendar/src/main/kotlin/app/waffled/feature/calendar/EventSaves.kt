package app.waffled.feature.calendar

import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import app.waffled.core.sync.EventWrite
import app.waffled.core.sync.EventWriter
import app.waffled.core.sync.SyncedEvent
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext
import java.time.ZoneId

/** Which occurrences a change to a repeating event applies to. */
enum class EditScope(val wire: String) {
    This("this"),
    Following("following"),
    All("all"),
    ;

    fun label(deleting: Boolean): String = when (this) {
        This -> if (deleting) "This event" else "Save this event"
        Following -> if (deleting) "This and all future events" else "Save this and all future events"
        All -> if (deleting) "All events" else "Save all events"
    }

    companion object {
        /**
         * Deleting never offers [All], so past events can't be wiped. [This] is offered for an
         * edit only when an override can carry it (see [EventDraft.seriesUnchanged]).
         */
        fun choices(deleting: Boolean, allowSingle: Boolean): List<EditScope> =
            if (deleting) listOf(This, Following) else entries.filter { it != This || allowSingle }
    }
}

/**
 * Where the editor's and the detail's writes go: the offline mirror for a plain event, REST
 * for anything only the server can work out — and whenever the mirror can't take the write.
 */
internal class EventSaves(
    private val api: CalendarApi,
    private val writer: EventWriter?,
    private val zone: ZoneId,
    /** Told when a write moves a goal's count. */
    private val refreshBus: RefreshBus? = null,
) {
    /** [calendarId] is the calendar picked for a new event; null lets the server choose. */
    suspend fun save(draft: EventDraft, scope: EditScope?, calendarId: String?) {
        val title = draft.title.trim()
        val location = draft.location.trim().ifEmpty { null }
        val start = draft.startInstant(zone)
        val end = draft.endInstant(zone)
        val editId = draft.editId

        if (writer != null && draft.savesLocally) {
            val write = EventWrite(
                title = title,
                startsAt = start,
                endsAt = end,
                allDay = draft.allDay,
                location = location,
                personIds = draft.personIds,
                isCountdown = draft.isCountdown,
                calendarId = calendarId,
                timezone = zone.id,
            )
            if (if (editId == null) writer.createEvent(write) else writer.updateEvent(editId, write)) return
        }

        if (editId == null) {
            api.createEvent(
                title = title,
                startsAtIso = start.toString(),
                endsAtIso = end?.toString(),
                allDay = draft.allDay,
                location = location,
                personIds = draft.personIds,
                goalId = draft.goalId,
                goalStepId = draft.goalStepId,
                rhythmId = draft.rhythmId,
                calendarId = calendarId,
                timezone = zone.id,
                rrule = draft.seriesRrule(null),
                recurrenceEndAt = draft.seriesEndAt(null, zone),
                isCountdown = draft.isCountdown,
            )
        } else {
            api.updateEvent(
                id = editId,
                title = title,
                startsAtIso = start.toString(),
                endsAtIso = end?.toString(),
                allDay = draft.allDay,
                location = location,
                personIds = draft.personIds,
                goalId = draft.goalId,
                goalStepId = draft.goalStepId,
                rhythmId = draft.rhythmId.takeIf { draft.rhythmLinkChanged },
                clearRhythmId = draft.rhythmLinkChanged && draft.rhythmId == null,
                rrule = draft.seriesRrule(scope),
                clearRrule = draft.clearsRrule(scope),
                recurrenceEndAt = draft.seriesEndAt(scope, zone),
                clearRecurrenceEndAt = draft.clearsEnd(scope, zone),
                scope = scope?.wire,
                // The ORIGINAL start: it is how the server finds the occurrence to override.
                occurrenceStart = scope?.let { draft.occurrenceStartIso },
                isCountdown = draft.isCountdown,
            )
        }
        if (draft.movesGoals) goalsMoved()
    }

    suspend fun delete(event: SyncedEvent, scope: EditScope?) {
        val repeats = event.isOccurrence || !event.rrule.isNullOrEmpty()
        if (!repeats) {
            if (writer?.deleteEvent(event.id) != true) api.deleteEvent(event.id)
            return
        }
        // An unscoped delete drops the whole series, its past included.
        require(scope == EditScope.This || scope == EditScope.Following) { "a repeating event needs a delete scope" }
        api.deleteEvent(event.editableId, scope.wire, event.originalStart ?: event.startsAt)
        goalsMoved()
    }

    /**
     * After deleting a goal's event through the mirror: goals are counted by the server, which
     * hears of it only once the upload lands. Finishes even if the sheet that asked has closed.
     */
    suspend fun refreshGoalsAfterUpload(deleted: SyncedEvent) {
        if (deleted.goalId == null) return
        withContext(NonCancellable) {
            goalsMoved()
            delay(UPLOAD_GRACE_MS)
            goalsMoved()
        }
    }

    private fun goalsMoved() {
        refreshBus?.bump(RefreshDomain.Goals)
    }
}
