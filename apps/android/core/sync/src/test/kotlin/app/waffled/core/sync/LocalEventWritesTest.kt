package app.waffled.core.sync

import app.waffled.core.model.WaffledDates
import kotlinx.coroutines.test.runTest
import java.time.Instant
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/** What an offline event write puts in the local mirror, and so in the upload queue. */
class LocalEventWritesTest {

    private class FakeDb(
        val household: String? = "h1",
        val known: Set<String> = setOf("ev-1"),
        val failOn: String? = null,
    ) : LocalRows {
        /** One entry per `execute` — and so one upload transaction each. */
        val writes = mutableListOf<Pair<String, List<Any?>>>()

        override suspend fun execute(sql: String, parameters: List<Any?>) {
            if (failOn != null && sql.contains(failOn)) error("disk full")
            writes += sql.replace(Regex("\\s+"), " ").trim() to parameters
        }

        override suspend fun firstId(sql: String, parameters: List<Any?>): String? =
            if (sql.contains("households")) household else (parameters.single() as String).takeIf { it in known }

        fun columnsOf(index: Int): Map<String, Any?> {
            val (sql, params) = writes[index]
            val names = sql.substringAfter("(").substringBefore(")").split(",").map(String::trim)
            val values = sql.substringAfter("VALUES (").substringBefore(")").split(",").map(String::trim)
            val left = ArrayDeque(params)
            return names.zip(values) { n, v -> n to if (v == "?") left.removeFirst() else v.trim('\'') }.toMap()
        }
    }

    private var nextId = 0
    private fun writes(db: LocalRows) = LocalEventWrites(db) { "new-${++nextId}" }

    private val picnic = EventWrite(
        title = "Picnic",
        startsAt = Instant.parse("2026-06-16T17:00:00.123Z"),
        endsAt = Instant.parse("2026-06-16T18:30:00Z"),
        location = "Park",
        personIds = listOf("p2", "p1", "p2"),
        isCountdown = true,
        calendarId = "cal-1",
        timezone = "America/Denver",
    )

    @Test
    fun aCreateWritesTheEventWithTheColumnsTheOtherClientsWrite() = runTest {
        val db = FakeDb()
        assertTrue(writes(db).create(picnic))

        assertEquals(
            mapOf(
                "id" to "new-1", "household_id" to "h1", "title" to "Picnic", "description" to null,
                "location" to "Park", "starts_at" to "2026-06-16T17:00:00Z", "ends_at" to "2026-06-16T18:30:00Z",
                "all_day" to 0L, "is_countdown" to 1L, "timezone" to "America/Denver",
                "person_id" to "p2", "calendar_id" to "cal-1", "origin" to "manual",
            ),
            db.columnsOf(0),
        )
    }

    @Test
    fun everyColumnWrittenIsInTheSyncSchema() = runTest {
        val db = FakeDb()
        writes(db).create(picnic)
        val schema = WaffledSyncSchema.schema.tables.associate { t -> t.name to t.columns.map { it.name }.toSet() + "id" }
        db.writes.forEachIndexed { i, (sql, _) ->
            if (!sql.startsWith("INSERT")) return@forEachIndexed
            val table = sql.substringAfter("INSERT INTO ").substringBefore(" ")
            assertEquals(emptySet(), db.columnsOf(i).keys - schema.getValue(table), "unknown column in $table")
        }
        val update = FakeDb().also { writes(it).update("ev-1", picnic) }.writes.first().first
        val set = update.substringAfter("SET ").substringBefore(" WHERE").split(",").map { it.substringBefore("=").trim() }
        assertEquals(emptySet(), set.toSet() - schema.getValue("events"))
    }

    @Test
    fun theEventIsItsOwnWriteBeforeItsPeople() = runTest {
        // The server validates a whole upload transaction before applying any of it, so a
        // participant queued alongside its own new event is refused and the lot is dropped.
        val db = FakeDb()
        writes(db).create(picnic)
        val tables = db.writes.map { it.first.substringAfter("INTO ").substringAfter("FROM ").substringBefore(" ") }
        assertEquals("events", tables.first())
        assertTrue(tables.drop(1).all { it == "event_participants" })
        assertEquals(
            listOf("p2", "p1"),
            db.writes.indices.filter { db.writes[it].first.startsWith("INSERT INTO event_participants") }
                .map { db.columnsOf(it).getValue("person_id") },
        )
    }

    @Test
    fun theTimestampsWrittenReadBackThroughTheMirrorsMapper() = runTest {
        val db = FakeDb()
        writes(db).create(picnic)
        val raw = db.columnsOf(0).getValue("starts_at") as String
        assertEquals(
            Instant.parse("2026-06-16T17:00:00Z"),
            WaffledDates.parseInstant(EventRowMapper.isoTimestamp(raw)),
        )
    }

    @Test
    fun anAllDayOpenEndedEventStoresOneAndNull() = runTest {
        val db = FakeDb()
        writes(db).create(picnic.copy(allDay = true, endsAt = null, personIds = emptyList(), location = null))
        val row = db.columnsOf(0)
        assertEquals(1L, row["all_day"])
        assertEquals(null, row["ends_at"])
        assertEquals(null, row["person_id"])
        assertEquals(1, db.writes.count { it.first.startsWith("INSERT") })
    }

    @Test
    fun nothingIsWrittenBeforeTheHouseholdHasSynced() = runTest {
        val db = FakeDb(household = null)
        assertFalse(writes(db).create(picnic))
        assertFalse(writes(db).update("ev-1", picnic))
        assertTrue(db.writes.isEmpty())
    }

    @Test
    fun anUpdateLeavesTheColumnsItDoesNotOwnAlone() = runTest {
        val db = FakeDb()
        assertTrue(writes(db).update("ev-1", picnic))
        val (sql, params) = db.writes.first()
        assertEquals(
            "UPDATE events SET title = ?, location = ?, starts_at = ?, ends_at = ?, all_day = ?, " +
                "is_countdown = ?, person_id = ? WHERE id = ?",
            sql,
        )
        assertEquals(
            listOf<Any?>("Picnic", "Park", "2026-06-16T17:00:00Z", "2026-06-16T18:30:00Z", 0L, 1L, "p2", "ev-1"),
            params,
        )
        assertEquals("DELETE FROM event_participants WHERE event_id = ?", db.writes[1].first)
        assertEquals(4, db.writes.size)
    }

    @Test
    fun anEventTheMirrorDoesNotHoldIsReportedSoTheCallerUsesTheServer() = runTest {
        // Such a write would match no row, queue nothing, and look like a success.
        val db = FakeDb()
        assertFalse(writes(db).update("elsewhere", picnic))
        assertFalse(writes(db).delete("elsewhere"))
        assertTrue(db.writes.isEmpty())
    }

    @Test
    fun aDeleteRemovesThePeopleThenTheEvent() = runTest {
        val db = FakeDb()
        assertTrue(writes(db).delete("ev-1"))
        assertEquals(
            listOf("DELETE FROM event_participants WHERE event_id = ?", "DELETE FROM events WHERE id = ?"),
            db.writes.map { it.first },
        )
    }

    @Test
    fun aHalfWrittenCreateIsTakenBackSoARetryCannotDuplicateIt() = runTest {
        val db = FakeDb(failOn = "INTO event_participants")
        assertFalse(writes(db).create(picnic))
        val (sql, params) = db.writes.last()
        assertEquals("DELETE FROM events WHERE id = ?", sql)
        assertEquals(listOf<Any?>("new-1"), params)
    }
}
