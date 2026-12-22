package app.waffled.feature.recipes

import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/**
 * Read-modify-write of a recipe's `overrides` blob.
 *
 * `PATCH /api/recipes/:id` **replaces the whole object**, so every edit here starts from
 * the recipe's current overrides, changes one key, and sends it all back. An omitted key is
 * therefore a cleared one; an explicit null is not, it breaks the server's SQL readers.
 */
object RecipeOverrideEdits {

    /** The key a substitution is filed under — the same lowercased name the server uses. */
    fun subKey(ingredientName: String): String = ingredientName.trim().lowercase()

    /** Set (or, with a blank [note], clear) one step's note. */
    fun withStepNote(current: RecipeOverrides?, step: Int, note: String): JsonObject {
        val notes = current?.stepNotes.orEmpty().toMutableMap()
        val trimmed = note.trim()
        if (trimmed.isEmpty()) notes.remove(step.toString()) else notes[step.toString()] = trimmed
        return body(current, stepNotes = notes)
    }

    /** Set (or, with a blank [value], clear) one ingredient's substitution. */
    fun withSub(current: RecipeOverrides?, ingredientName: String, value: String): JsonObject {
        val subs = current?.subs.orEmpty().toMutableMap()
        val key = subKey(ingredientName)
        val trimmed = value.trim()
        if (trimmed.isEmpty()) subs.remove(key) else subs[key] = trimmed
        return body(current, subs = subs)
    }

    /** Rebuild the whole blob, overriding only the named parts and leaving out the empty ones. */
    private fun body(
        current: RecipeOverrides?,
        meta: Map<String, String>? = current?.meta,
        dietary: List<String>? = current?.dietary,
        addedTags: List<String>? = current?.addedTags,
        removedTags: List<String>? = current?.removedTags,
        subs: Map<String, String>? = current?.subs,
        stepNotes: Map<String, String>? = current?.stepNotes,
    ): JsonObject = buildJsonObject {
        putMap("meta", meta)
        putList("dietary", dietary)
        putList("addedTags", addedTags)
        putList("removedTags", removedTags)
        putMap("subs", subs)
        putMap("stepNotes", stepNotes)
    }

    private fun JsonObjectBuilder.putList(key: String, values: List<String>?) {
        if (!values.isNullOrEmpty()) put(key, JsonArray(values.map { JsonPrimitive(it) }))
    }

    private fun JsonObjectBuilder.putMap(key: String, values: Map<String, String>?) {
        if (!values.isNullOrEmpty()) put(key, JsonObject(values.mapValues { (_, v) -> JsonPrimitive(v) }))
    }
}
