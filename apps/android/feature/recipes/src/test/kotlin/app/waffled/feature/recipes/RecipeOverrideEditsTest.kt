package app.waffled.feature.recipes

import app.waffled.core.network.WaffledJson
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/**
 * Editing a recipe's `overrides` blob.
 *
 * `PATCH /api/recipes/:id` replaces the whole object, so an omitted key is a cleared key,
 * and a JSON null inside the blob is something the server's SQL cannot read. Every
 * assertion is on the JSON that goes on the wire.
 */
class RecipeOverrideEditsTest {

    private val current = RecipeOverrides(
        meta = mapOf("cuisine" to "thai"),
        dietary = listOf("vegetarian"),
        addedTags = listOf("weeknight"),
        removedTags = listOf("spicy"),
        subs = mapOf("milk" to "oat milk"),
        stepNotes = mapOf("2" to "watch it"),
    )

    @Test
    fun addsAStepNoteAndKeepsEverythingElse() {
        val body = RecipeOverrideEdits.withStepNote(current, step = 3, note = " low heat ")
        val notes = body["stepNotes"]!!.jsonObject
        assertEquals("low heat", notes["3"]!!.jsonPrimitive.content)
        assertEquals("watch it", notes["2"]!!.jsonPrimitive.content)
        // The rest of the blob survives the replace.
        assertEquals("oat milk", body["subs"]!!.jsonObject["milk"]!!.jsonPrimitive.content)
        assertEquals("thai", body["meta"]!!.jsonObject["cuisine"]!!.jsonPrimitive.content)
        assertEquals("weeknight", body["addedTags"]!!.jsonArray[0].jsonPrimitive.content)
    }

    @Test
    fun clearingTheLastStepNoteDropsOnlyThatKey() {
        val body = RecipeOverrideEdits.withStepNote(current, step = 2, note = "   ")
        assertEquals(setOf("meta", "dietary", "addedTags", "removedTags", "subs"), body.keys)
    }

    @Test
    fun clearingOneOfSeveralStepNotesKeepsTheOthers() {
        val many = current.copy(stepNotes = mapOf("1" to "a", "2" to "b"))
        val body = RecipeOverrideEdits.withStepNote(many, step = 1, note = "")
        val notes = body["stepNotes"]!!.jsonObject
        assertEquals(1, notes.size)
        assertEquals("b", notes["2"]!!.jsonPrimitive.content)
    }

    /** Substitutions key on the lowercased, trimmed name — the same key the server uses. */
    @Test
    fun aSubstitutionKeysOnTheLowercasedName() {
        val body = RecipeOverrideEdits.withSub(current, "  Butter ", "olive oil")
        assertEquals("olive oil", body["subs"]!!.jsonObject["butter"]!!.jsonPrimitive.content)
        assertEquals("butter", RecipeOverrideEdits.subKey(" BUTTER "))
    }

    @Test
    fun clearingTheLastSubstitutionDropsTheKey() {
        val body = RecipeOverrideEdits.withSub(current, "milk", "")
        assertFalse("subs" in body)
    }

    @Test
    fun replacesTheUsersTagsAndDietary() {
        val body = RecipeOverrideEdits.withTags(current, listOf("quick"), listOf("vegan"))
        assertEquals("quick", body["addedTags"]!!.jsonArray.single().jsonPrimitive.content)
        assertEquals("vegan", body["dietary"]!!.jsonArray.single().jsonPrimitive.content)
        // removedTags is not what this editor touches, so it rides along unchanged.
        assertEquals("spicy", body["removedTags"]!!.jsonArray.single().jsonPrimitive.content)
    }

    @Test
    fun clearingEveryTagDropsTheKeys() {
        val body = RecipeOverrideEdits.withTags(current, emptyList(), emptyList())
        assertFalse("addedTags" in body)
        assertFalse("dietary" in body)
    }

    /** A recipe that has never been edited starts from nothing rather than crashing. */
    @Test
    fun editsARecipeWithNoOverridesYet() {
        val body = RecipeOverrideEdits.withStepNote(null, step = 1, note = "salt first")
        assertEquals("salt first", body["stepNotes"]!!.jsonObject["1"]!!.jsonPrimitive.content)
        assertEquals(setOf("stepNotes"), body.keys)
    }

    /** The last override cleared leaves an empty object, which is what empties the row. */
    @Test
    fun clearingTheOnlyOverrideLeavesAnEmptyObject() {
        val only = RecipeOverrides(subs = mapOf("milk" to "oat milk"))
        assertEquals("{}", WaffledJson.encodeToString(RecipeOverrideEdits.withSub(only, "milk", "")))
    }

    @Test
    fun neverWritesANull() {
        val body = RecipeOverrideEdits.withStepNote(RecipeOverrides(), step = 1, note = "x")
        assertFalse(WaffledJson.encodeToString(body).contains("null"))
    }
}
