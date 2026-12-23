package app.waffled.core.sync

import kotlinx.coroutines.CancellationException
import java.time.Instant
import java.time.temporal.ChronoUnit
import java.util.UUID

/** One non-repeating event, as the editor or a capture wants it stored. */
data class EventWrite(
    val title: String,
    val startsAt: Instant,
    val endsAt: Instant? = null,
    val allDay: Boolean = false,
    val location: String? = null,
    /** The first person is the owner, which is what routes the event to a calendar. */
    val personIds: List<String> = emptyList(),
    val isCountdown: Boolean = false,
    /** A create's target calendar; null lets the server pick. Ignored by an update. */
    val calendarId: String? = null,
    val timezone: String? = null,
)

/**
 * Event writes that work offline: they land in the local mirror and upload when there is a
 * connection. Repeating events and goal or rhythm links go over REST instead — only the
 * server expands a rule.
 *
 * Every call returns false when nothing was written; the caller then uses REST.
 */
interface EventWriter {
    suspend fun createEvent(event: EventWrite): Boolean
    suspend fun updateEvent(id: String, event: EventWrite): Boolean
    suspend fun deleteEvent(id: String): Boolean
}

/** The two database calls the writes need — a seam, so they are testable without PowerSync. */
internal interface LocalRows {
    suspend fun execute(sql: String, parameters: List<Any?>)

    /** The `id` of the first matching row, or null. */
    suspend fun firstId(sql: String, parameters: List<Any?>): String?
}

/**
 * The rows an event write puts in the mirror — the twin of iOS `SyncManager.createCalendarEvent`
 * and friends.
 *
 * ⚠️ Every statement is its own upload transaction, on purpose. The server checks all of a
 * transaction's references before applying any of it, so people queued in the same
 * transaction as their new event are refused, and a refused transaction is dropped for good.
 */
internal class LocalEventWrites(
    private val rows: LocalRows,
    private val newId: () -> String = { UUID.randomUUID().toString() },
) {
    suspend fun create(event: EventWrite): Boolean = attempt {
        val household = householdId() ?: return@attempt false
        val id = newId()
        rows.execute(
            """
            INSERT INTO events (id, household_id, title, description, location, starts_at, ends_at,
                                all_day, is_countdown, timezone, person_id, calendar_id, origin)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'manual')
            """,
            listOf(
                id, household, event.title, null, event.location, event.startsAt.text(), event.endsAt?.text(),
                event.allDay.int(), event.isCountdown.int(), event.timezone, event.personIds.firstOrNull(), event.calendarId,
            ),
        )
        // The caller falls back to REST on false, so a half-written event must not survive it.
        attempt {
            replacePeople(id, household, event.personIds)
            true
        } || run {
            rows.execute(DELETE_EVENT, listOf(id))
            false
        }
    }

    suspend fun update(id: String, event: EventWrite): Boolean = attempt {
        val household = householdId() ?: return@attempt false
        if (!holds(id)) return@attempt false
        rows.execute(
            "UPDATE events SET title = ?, location = ?, starts_at = ?, ends_at = ?, all_day = ?, " +
                "is_countdown = ?, person_id = ? WHERE id = ?",
            listOf(
                event.title, event.location, event.startsAt.text(), event.endsAt?.text(), event.allDay.int(),
                event.isCountdown.int(), event.personIds.firstOrNull(), id,
            ),
        )
        replacePeople(id, household, event.personIds)
        true
    }

    suspend fun delete(id: String): Boolean = attempt {
        if (!holds(id)) return@attempt false
        rows.execute(DELETE_PEOPLE, listOf(id))
        rows.execute(DELETE_EVENT, listOf(id))
        true
    }

    private suspend fun replacePeople(eventId: String, household: String, personIds: List<String>) {
        rows.execute(DELETE_PEOPLE, listOf(eventId))
        for (person in personIds.distinct()) {
            rows.execute(
                "INSERT INTO event_participants (id, household_id, event_id, person_id) VALUES (?, ?, ?, ?)",
                listOf(newId(), household, eventId, person),
            )
        }
    }

    private suspend fun householdId(): String? = rows.firstId("SELECT id FROM households LIMIT 1", emptyList())

    /** Asked first: these tables are views, so an update's row count can't say it matched nothing. */
    private suspend fun holds(id: String): Boolean = rows.firstId("SELECT id FROM events WHERE id = ?", listOf(id)) != null

    private suspend fun attempt(block: suspend () -> Boolean): Boolean = try {
        block()
    } catch (e: CancellationException) {
        throw e
    } catch (_: Exception) {
        false
    }

    /** Whole seconds, ending in Z — the text iOS and the web write. */
    private fun Instant.text(): String = truncatedTo(ChronoUnit.SECONDS).toString()

    private fun Boolean.int(): Long = if (this) 1L else 0L

    private companion object {
        const val DELETE_PEOPLE = "DELETE FROM event_participants WHERE event_id = ?"
        const val DELETE_EVENT = "DELETE FROM events WHERE id = ?"
    }
}
