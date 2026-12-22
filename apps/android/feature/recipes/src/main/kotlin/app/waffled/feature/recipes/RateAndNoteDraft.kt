package app.waffled.feature.recipes

import app.waffled.core.food.RecipeCookDTO
import app.waffled.core.network.WaffledJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.time.LocalDate

/** The rate-and-note sheet's draft, for a new cook or an edit of a logged one. */
data class CookDraft(
    val date: LocalDate,
    val note: String = "",
    val taste: Int? = null,
    val filling: Int? = null,
    val cost: Int? = null,
) {
    /** POST body. Today is left out so the server logs the household's date. */
    fun createBody(today: LocalDate): JsonObject = buildJsonObject {
        if (date != today) put(DATE, date.toString())
        note.trim().takeIf { it.isNotEmpty() }?.let { put("note", it) }
        taste?.let { put("taste", it) }
        filling?.let { put("filling", it) }
        cost?.let { put("cost", it) }
    }

    /** PATCH body: a missing key means untouched on the server, so a cleared field goes as null. */
    fun editBody(): JsonObject = buildJsonObject {
        put(DATE, date.toString())
        put("note", note.trim().takeIf { it.isNotEmpty() }?.let(::JsonPrimitive) ?: JsonNull)
        put("taste", taste?.let(::JsonPrimitive) ?: JsonNull)
        put("filling", filling?.let(::JsonPrimitive) ?: JsonNull)
        put("cost", cost?.let(::JsonPrimitive) ?: JsonNull)
    }

    fun saved(): String = WaffledJson.encodeToString(Saved.serializer(), Saved(date.toString(), note, taste, filling, cost))

    @Serializable
    private data class Saved(
        val date: String,
        val note: String = "",
        val taste: Int? = null,
        val filling: Int? = null,
        val cost: Int? = null,
    )

    companion object {
        private const val DATE = "date"

        fun of(cook: RecipeCookDTO, today: LocalDate = LocalDate.now()) =
            CookDraft(CookLogFormat.parseDay(cook.cookedOn) ?: today, cook.note.orEmpty(), cook.taste, cook.filling, cook.cost)

        /** Only a cook made today uses up what is in the pantry now; [createBody] sends no date for one. */
        fun offersPantryUpdate(createBody: JsonObject): Boolean = DATE !in createBody

        fun restore(saved: String): CookDraft = WaffledJson.decodeFromString(Saved.serializer(), saved)
            .let { CookDraft(LocalDate.parse(it.date), it.note, it.taste, it.filling, it.cost) }
    }
}
