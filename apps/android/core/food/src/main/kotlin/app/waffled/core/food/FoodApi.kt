package app.waffled.core.food

import app.waffled.core.network.TokenProvider
import app.waffled.core.network.WaffledHttp
import io.ktor.client.HttpClient
import io.ktor.client.call.body
import io.ktor.client.request.HttpRequestBuilder
import io.ktor.client.request.header
import io.ktor.client.request.parameter
import io.ktor.client.request.request
import io.ktor.client.request.setBody
import io.ktor.client.statement.HttpResponse
import io.ktor.http.ContentType
import io.ktor.http.HttpHeaders
import io.ktor.http.HttpMethod
import io.ktor.http.contentType
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray

/**
 * The calls more than one food screen makes: the Cookbook, collections, the cook log,
 * pairings, and a planned night's picks.
 *
 * Bodies are [JsonObject] because `WaffledJson` drops nulls, and clearing a rating or a note
 * has to put an explicit null on the wire.
 */
class FoodApi(
    private val client: HttpClient,
    private val tokens: TokenProvider,
) {
    @Serializable private data class CollectionEnvelope(val collection: CollectionDTO)
    @Serializable private data class CollectionsEnvelope(val collections: List<CollectionDTO> = emptyList())
    @Serializable private data class EntryEnvelope(val entry: WeekEntryDTO? = null)
    @Serializable private data class CookEnvelope(val cook: RecipeCookDTO)
    @Serializable private data class CooksEnvelope(
        @Serializable(with = LossyListSerializer::class) val cooks: List<RecipeCookDTO> = emptyList(),
    )
    @Serializable private data class InstancesEnvelope(
        @Serializable(with = LossyListSerializer::class) val instances: List<MealInstanceDTO> = emptyList(),
    )

    // ---- cookbook ---------------------------------------------------------------

    suspend fun cookbookHome(filters: List<Pair<String, String>>): CookbookHome =
        send(HttpMethod.Get, "api/cookbook/home") { filters.forEach { (k, v) -> parameter(k, v) } }

    /** [query] carries `set`, `q`, `sort` and the filters. */
    suspend fun cookbookBrowse(query: List<Pair<String, String>>): CookbookBrowseResult =
        send(HttpMethod.Get, "api/cookbook/browse") { query.forEach { (k, v) -> parameter(k, v) } }

    /** Per household: every row in order with its hidden flag, saved whole. */
    suspend fun saveCookbookRows(rows: List<CookbookRowOption>) = sendUnit(HttpMethod.Put, "api/cookbook/rows") {
        json {
            putJsonArray("rows") {
                rows.forEach { row -> add(buildJsonObject { put("key", row.key); put("hidden", row.hidden) }) }
            }
        }
    }

    // ---- collections ------------------------------------------------------------

    suspend fun collections(): List<CollectionDTO> =
        send<CollectionsEnvelope>(HttpMethod.Get, "api/collections").collections

    suspend fun createCollection(name: String): CollectionDTO =
        send<CollectionEnvelope>(HttpMethod.Post, "api/collections") { json { put("name", name) } }.collection

    suspend fun addToCollection(id: String, recipeIds: List<String> = emptyList(), mealIds: List<String> = emptyList()) =
        sendUnit(HttpMethod.Post, "api/collections/$id/items") { items(recipeIds, mealIds) }

    suspend fun removeFromCollection(id: String, recipeIds: List<String> = emptyList(), mealIds: List<String> = emptyList()) =
        sendUnit(HttpMethod.Delete, "api/collections/$id/items") { items(recipeIds, mealIds) }

    // ---- a planned night ----------------------------------------------------------

    /** Re-pick every unlocked pick on a night, or one pick given its slot and index. */
    suspend fun rerollNight(entryId: String, slotId: String? = null, index: Int? = null): WeekEntryDTO? =
        send<EntryEnvelope>(HttpMethod.Post, "api/meals/entries/$entryId/reroll") {
            json {
                if (slotId != null) put("slotId", slotId)
                if (index != null) put("index", index)
            }
        }.entry

    /** Locked, a pick is left alone by Reroll. */
    suspend fun lockPick(entryId: String, slotId: String, index: Int, locked: Boolean): WeekEntryDTO? =
        patchPick(entryId, slotId, index) { put("locked", locked) }

    /** Swap once: another recipe in one pick, for this night only. The template is untouched. */
    suspend fun swapPick(entryId: String, slotId: String, index: Int, recipeId: String): WeekEntryDTO? =
        patchPick(entryId, slotId, index) { put("recipeId", recipeId) }

    /**
     * Log every dish of a night on the night's own date. Not [logCook]'s route, which leaves
     * a back-dated plan alone.
     */
    suspend fun markNightCooked(entryId: String, body: JsonObject = JsonObject(emptyMap())): WeekEntryDTO? =
        send<EntryEnvelope>(HttpMethod.Post, "api/meals/entries/$entryId/cooked") { json(body) }.entry

    /** Re-pick every unlocked pick on the nights in `[start, start + days)`. */
    suspend fun rerollPlan(start: String, days: Int) = sendUnit(HttpMethod.Post, "api/meals/plan/reroll") {
        json { put("start", start); put("days", days) }
    }

    /** The nights planned from a template, newest first. */
    suspend fun mealInstances(mealId: String): List<MealInstanceDTO> =
        send<InstancesEnvelope>(HttpMethod.Get, "api/meals/$mealId/instances").instances

    // ---- cook log and pairings ----------------------------------------------------

    suspend fun recipeCooks(recipeId: String): List<RecipeCookDTO> =
        send<CooksEnvelope>(HttpMethod.Get, "api/recipes/$recipeId/cooks").cooks

    suspend fun updateCook(recipeId: String, cookId: String, body: JsonObject): RecipeCookDTO =
        send<CookEnvelope>(HttpMethod.Patch, "api/recipes/$recipeId/cooks/$cookId") { json(body) }.cook

    suspend fun deleteCook(recipeId: String, cookId: String) =
        sendUnit(HttpMethod.Delete, "api/recipes/$recipeId/cooks/$cookId")

    suspend fun recipePairings(recipeId: String): RecipePairingsDTO =
        send(HttpMethod.Get, "api/recipes/$recipeId/pairings")

    /** Replaces the whole list. */
    suspend fun savePairings(recipeId: String, body: JsonObject): RecipePairingsDTO =
        send(HttpMethod.Put, "api/recipes/$recipeId/pairings") { json(body) }

    // ---- plumbing -------------------------------------------------------------------

    private suspend fun patchPick(
        entryId: String,
        slotId: String,
        index: Int,
        change: JsonObjectBuilder.() -> Unit,
    ): WeekEntryDTO? = send<EntryEnvelope>(HttpMethod.Patch, "api/meals/entries/$entryId/picks") {
        json { put("slotId", slotId); put("index", index); change() }
    }.entry

    private fun HttpRequestBuilder.items(recipeIds: List<String>, mealIds: List<String>) = json {
        putJsonArray("recipeIds") { recipeIds.forEach { add(it) } }
        putJsonArray("mealIds") { mealIds.forEach { add(it) } }
    }

    private fun HttpRequestBuilder.json(build: JsonObjectBuilder.() -> Unit) = json(buildJsonObject(build))

    private fun HttpRequestBuilder.json(body: JsonObject) {
        contentType(ContentType.Application.Json)
        setBody(body)
    }

    private suspend inline fun <reified T> send(
        method: HttpMethod,
        path: String,
        noinline configure: HttpRequestBuilder.() -> Unit = {},
    ): T = execute(method, path, configure) { it.body<T>() }

    private suspend fun sendUnit(
        method: HttpMethod,
        path: String,
        configure: HttpRequestBuilder.() -> Unit = {},
    ): Unit = execute(method, path, configure) { }

    private suspend fun <T> execute(
        method: HttpMethod,
        path: String,
        configure: HttpRequestBuilder.() -> Unit,
        parse: suspend (HttpResponse) -> T,
    ): T = withContext(Dispatchers.IO) {
        val sentToken = tokens.accessToken()

        suspend fun attempt(token: String?): HttpResponse = client.request(path) {
            this.method = method
            if (token != null) header(HttpHeaders.Authorization, "Bearer $token")
            configure()
        }

        WaffledHttp.unwrap(
            response = attempt(sentToken),
            tokens = tokens,
            sentToken = sentToken,
            retry = { fresh -> attempt(fresh) },
            parse = parse,
        )
    }
}
