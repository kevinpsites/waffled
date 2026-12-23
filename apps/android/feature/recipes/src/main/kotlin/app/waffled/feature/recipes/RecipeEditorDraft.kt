package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import app.waffled.core.network.WaffledJson
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.JsonObjectBuilder
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.math.floor

/** The four courses, and how an older meal type maps to one. */
object RecipeCourses {
    val ALL = listOf("main" to "Main", "side" to "Side", "dessert" to "Dessert", "snack" to "Snack")

    fun label(key: String): String =
        ALL.firstOrNull { it.first == key }?.second ?: key.replaceFirstChar(Char::uppercase)

    /**
     * AI answers and imports still speak meal type. Null when it names no course: "dinner"
     * says nothing about main or side.
     */
    fun fromMealType(mealType: String?): String? {
        val type = mealType.orEmpty().trim().lowercase()
        return if (type == "full-meal") "main" else type.takeIf { t -> ALL.any { it.first == t } }
    }

    fun initial(course: String?, mealType: String?): String =
        course?.takeIf { c -> ALL.any { it.first == c } } ?: fromMealType(mealType) ?: "main"
}

/** One editable ingredient row. */
@Immutable
@Serializable
data class EditIngredient(
    val uid: String,
    val amount: String = "",
    val unit: String = "",
    val name: String = "",
    val prepNote: String = "",
    val section: String = "",
) {
    val isBlank: Boolean get() = name.isBlank()

    companion object {
        fun of(dto: RecipeIngredientDTO, uid: String) = EditIngredient(
            uid = uid,
            amount = numberText(dto.amount),
            unit = dto.unit.orEmpty(),
            name = dto.name,
            prepNote = dto.prepNote.orEmpty(),
            section = dto.section.orEmpty(),
        )

        fun of(parsed: ParsedRecipe.Ing, uid: String) = EditIngredient(
            uid = uid,
            amount = numberText(parsed.amount),
            unit = parsed.unit.orEmpty(),
            name = parsed.name,
            prepNote = parsed.prepNote.orEmpty(),
            section = parsed.section.orEmpty(),
        )

        /** "2", not "2.0" — the field is what the cook typed, not a double's toString. */
        fun numberText(value: Double?): String = when {
            value == null -> ""
            value == floor(value) && !value.isInfinite() -> value.toInt().toString()
            else -> value.toString()
        }
    }
}

/**
 * One ingredient used at a step, with its own per-step amount — "½ the soy sauce here,
 * the rest later".
 */
@Immutable
@Serializable
data class StepPick(val ingredientUid: String, val amount: String = "")

/** One editable method step. */
@Immutable
@Serializable
data class EditStep(
    val uid: String,
    val instruction: String = "",
    val picks: List<StepPick> = emptyList(),
    /** Lines that matched no ingredient — kept verbatim rather than dropped. */
    val extra: List<String> = emptyList(),
    /** Total seconds for this step's optional timer; null = no timer. */
    val timerSeconds: Int? = null,
) {
    val isBlank: Boolean get() = instruction.isBlank()

    companion object {
        /**
         * Seed a step from saved or parsed data: match each "amount name" line back to an
         * ingredient (best effort) so the per-step amount stays editable, and keep the
         * unmatched lines as free extras rather than losing them.
         *
         * Longest ingredient name first, so "brown sugar" wins over "sugar" — otherwise a
         * step line reading "2 tbsp brown sugar" would file itself under the wrong row and
         * take the wrong amount with it.
         */
        fun seed(
            uid: String,
            instruction: String,
            ingredientLines: List<String>,
            ingredients: List<EditIngredient>,
            timerSeconds: Int? = null,
        ): EditStep {
            val named = ingredients.filterNot { it.isBlank }.sortedByDescending { it.name.length }
            val picks = mutableListOf<StepPick>()
            val extra = mutableListOf<String>()
            for (line in ingredientLines) {
                val lower = line.lowercase()
                val match = named.firstOrNull { lower.contains(it.name.lowercase()) }
                if (match == null) {
                    extra += line
                } else {
                    val at = lower.indexOf(match.name.lowercase())
                    picks += StepPick(match.uid, line.substring(0, at).trim())
                }
            }
            return EditStep(uid, instruction, picks, extra, timerSeconds)
        }
    }
}

/**
 * The whole recipe editor's state, and the body it sends — the testable half of iOS
 * `RecipeEditorView`.
 *
 * Kept out of the Composable so the two rules that fail silently are covered by tests:
 *
 *  1. **Clearing the photo needs `storageKey: null`, not just `imageUrl: null`.** The
 *     stored blob otherwise keeps winning and "remove the image" does nothing visible.
 *  2. **Every optional field goes out explicitly.** `PATCH /api/recipes/:id` replaces the
 *     recipe's content, and `WaffledJson` sets `explicitNulls = false` — so a data class
 *     would omit every field the user cleared, and clearing a cuisine or a prep time would
 *     silently leave the old value in place.
 */
@Immutable
@Serializable
data class RecipeEditorDraft(
    /** null ⇒ creating; otherwise the recipe being edited. */
    val editingId: String? = null,
    val emoji: String = "",
    val title: String = "",
    val servings: String = "4",
    val prep: String = "",
    val cook: String = "",
    val course: String = "main",
    /** Once the cook picks a course, an AI guess no longer offers to change it. */
    val courseTouched: Boolean = false,
    /** Null when the recipe came without them, which is not the same as being in none. */
    val collectionIds: List<String>? = null,
    val loadedCollectionIds: List<String>? = null,
    val source: String = "",
    val loadedSource: String? = null,
    val saveToTry: Boolean = true,
    val loadedToTry: Boolean? = null,
    /** "Edit, then keep" from To try: saving also takes the recipe off the shelf. */
    val keepOnSave: Boolean = false,
    /** The scalar Details fields, keyed by their wire name. */
    val meta: Map<String, String> = emptyMap(),
    val dietary: List<String> = emptyList(),
    val vegetables: List<String> = emptyList(),
    val tags: List<String> = emptyList(),
    val notes: String = "",
    /** An external image link, or the resolved URL of an existing photo. */
    val imageUrl: String = "",
    val loadedImageUrl: String? = null,
    /** Set once a picked photo has been uploaded; wins over [imageUrl]. */
    val storageKey: String? = null,
    val contentType: String? = null,
    val ingredients: List<EditIngredient> = emptyList(),
    val steps: List<EditStep> = emptyList(),
) {

    val creating: Boolean get() = editingId == null
    val canSave: Boolean get() = title.isNotBlank()

    /** The first row to be saved whose amount is typed but isn't a number. */
    val unreadableAmount: EditIngredient?
        get() = ingredients.firstOrNull { !it.isBlank && it.amount.isNotBlank() && RecipeAmount.parse(it.amount) == null }

    /** The course the cook chose, which an AI guess then leaves alone. */
    fun withCourse(key: String): RecipeEditorDraft = copy(course = key, courseTouched = true)

    /**
     * The create / save body. A field the editor shows always goes out, as null once it is
     * emptied; a missing key would leave the old value. Collections, source and To try change
     * on other screens too, so an edit sends those only when they moved here.
     */
    fun body(): JsonObject = buildJsonObject {
        put("title", title.trim())
        put("emoji", strOrNull(emoji))
        put("servings", servings.trim().toIntOrNull() ?: 4)
        put("prepTimeMinutes", intOrNull(prep))
        put("cookTimeMinutes", intOrNull(cook))
        put("course", course)
        for (field in SCALAR_FIELDS) put(field.key, strOrNull(meta[field.key].orEmpty()))
        put("dietary", strings(dietary))
        put("vegetables", strings(vegetables))
        put("tags", strings(tags))
        put("notes", strOrNull(notes))
        sourceBody()
        collectionsBody()
        if (creating || keepOnSave || saveToTry != (loadedToTry ?: false)) put("toTry", saveToTry)
        put("ingredients", ingredientsBody())
        put("steps", stepsBody())

        val link = imageUrl.trim()
        when {
            storageKey != null -> {
                put("storageKey", storageKey)
                if (contentType != null) put("contentType", contentType)
            }
            // No uploaded blob and no link → clear the image. Sending `storageKey: null`
            // (not just `imageUrl: null`) is what makes the server drop a previously
            // uploaded blob — otherwise the stored photo keeps winning and "removing" the
            // image does nothing.
            link.isEmpty() -> {
                put("imageUrl", JsonNull)
                put("storageKey", JsonNull)
                put("contentType", JsonNull)
            }

            else -> {
                put("imageUrl", link)
                // The server shows a stored upload over a link, so a new link has to drop it.
                if (!creating && link != loadedImageUrl.orEmpty().trim()) {
                    put("storageKey", JsonNull)
                    put("contentType", JsonNull)
                }
            }
        }
    }

    private fun JsonObjectBuilder.sourceBody() {
        val typed = source.trim()
        val changed = if (creating) typed.isNotEmpty() else typed != loadedSource.orEmpty()
        if (changed) put("sourceName", strOrNull(typed))
    }

    private fun JsonObjectBuilder.collectionsBody() {
        if (creating) {
            put("collectionIds", strings(collectionIds.orEmpty()))
        } else if (collectionIds != null && collectionIds.toSet() != loadedCollectionIds.orEmpty().toSet()) {
            put("collectionIds", strings(collectionIds))
        }
    }

    /** As one string, for a saved-state bundle. */
    fun saved(): String = WaffledJson.encodeToString(serializer(), this)

    private fun ingredientsBody(): JsonArray = JsonArray(
        ingredients.filterNot { it.isBlank }.mapIndexed { i, g ->
            buildJsonObject {
                put("name", g.name.trim())
                put("sortOrder", i)
                put("amount", RecipeAmount.parse(g.amount)?.let(::JsonPrimitive) ?: JsonNull)
                put("unit", strOrNull(g.unit))
                put("prepNote", strOrNull(g.prepNote))
                put("section", strOrNull(g.section))
            }
        },
    )

    private fun stepsBody(): JsonArray {
        val byUid = ingredients.associateBy { it.uid }
        return JsonArray(
            steps.filterNot { it.isBlank }.map { s ->
                val lines = buildList {
                    for (p in s.picks) {
                        val name = byUid[p.ingredientUid]?.name?.trim().orEmpty()
                        if (name.isEmpty()) continue
                        add(listOf(p.amount.trim(), name).filter { it.isNotEmpty() }.joinToString(" "))
                    }
                    addAll(s.extra)
                }
                buildJsonObject {
                    put("instruction", s.instruction.trim())
                    put("ingredients", strings(lines))
                    put("timerSeconds", s.timerSeconds?.takeIf { it > 0 }?.let(::JsonPrimitive) ?: JsonNull)
                }
            },
        )
    }

    companion object {
        /**
         * The scalar Details fields, in the order the editor lays them out. Meal type and the
         * free-text collection stay out: they record what an import said, and sending them
         * would clear them.
         */
        val SCALAR_FIELDS = listOf(
            ScalarField("cuisine", "CUISINE", "Italian, Thai…"),
            ScalarField("protein", "PROTEIN", "chicken, beef…"),
            ScalarField("base", "BASE", "rice, pasta…"),
            ScalarField("effort", "EFFORT", "weeknight…"),
            ScalarField("cookMethod", "COOK METHOD", "sheet-pan, skillet…"),
            ScalarField("flavorProfile", "FLAVOR", "savory, spicy…"),
        )

        /**
         * Curated common ingredient sections, merged with the household's own (a global
         * look across recipes) for the section-name autocomplete — canonical first.
         */
        val DEFAULT_SECTIONS = listOf(
            "Produce", "Meat", "Poultry", "Seafood", "Dairy", "Eggs", "Pantry",
            "Spices & seasonings", "Grains & pasta", "Canned goods", "Condiments & sauces",
            "Baking", "Bakery", "Frozen", "Herbs", "Nuts & seeds", "Beverages", "Sauce",
            "Garnish", "For serving",
        )

        /** A blank draft with one empty row of each, so the form is never an empty page. */
        fun create(uid: () -> String) = RecipeEditorDraft(
            collectionIds = emptyList(),
            ingredients = listOf(EditIngredient(uid())),
            steps = listOf(EditStep(uid())),
        )

        fun restore(saved: String): RecipeEditorDraft = WaffledJson.decodeFromString(serializer(), saved)

        /** Seed from an existing recipe for editing. */
        fun edit(detail: RecipeDetailDTO, uid: () -> String, keepOnSave: Boolean = false): RecipeEditorDraft {
            val r = detail.recipe
            val ings = detail.ingredients.map { EditIngredient.of(it, uid()) }
                .ifEmpty { listOf(EditIngredient(uid())) }
            val steps = detail.steps
                .map { EditStep.seed(uid(), it.instruction, it.ingredients, ings, it.timerSeconds?.takeIf { t -> t > 0 }) }
                .ifEmpty { listOf(EditStep(uid())) }
            return RecipeEditorDraft(
                editingId = r.id,
                emoji = r.emoji.orEmpty(),
                title = r.title,
                servings = (r.servings ?: 4).toString(),
                prep = r.prepTimeMinutes?.toString().orEmpty(),
                cook = r.cookTimeMinutes?.toString().orEmpty(),
                course = RecipeCourses.initial(r.course, r.mealType),
                courseTouched = true,
                collectionIds = r.collectionIds,
                loadedCollectionIds = r.collectionIds,
                source = r.sourceName.orEmpty(),
                loadedSource = r.sourceName,
                saveToTry = !keepOnSave && r.toTry == true,
                loadedToTry = r.toTry,
                keepOnSave = keepOnSave,
                meta = buildMap {
                    r.cuisine?.let { put("cuisine", it) }
                    r.protein?.let { put("protein", it) }
                    r.base?.let { put("base", it) }
                    r.effort?.let { put("effort", it) }
                    r.cookMethod?.let { put("cookMethod", it) }
                    r.flavorProfile?.let { put("flavorProfile", it) }
                },
                dietary = r.dietary.orEmpty(),
                vegetables = r.vegetables.orEmpty(),
                tags = r.tags.orEmpty(),
                notes = r.notes.orEmpty(),
                imageUrl = r.imageUrl.orEmpty(),
                loadedImageUrl = r.imageUrl,
                ingredients = ings,
                steps = steps,
            )
        }

        /**
         * Hydrate from a parsed / dictated / photographed draft.
         *
         * Deliberately merges onto an existing draft rather than replacing it: the import
         * buttons sit inside a form the user may already have typed a title into.
         */
        fun hydrated(base: RecipeEditorDraft, parsed: ParsedRecipe, uid: () -> String): RecipeEditorDraft {
            val m = parsed.recipe
            val ings = parsed.ingredients.map { EditIngredient.of(it, uid()) }
                .ifEmpty { listOf(EditIngredient(uid())) }
            val steps = parsed.steps
                .map { EditStep.seed(uid(), it.instruction, it.ingredients.orEmpty(), ings, it.timerSeconds?.takeIf { t -> t > 0 }) }
                .ifEmpty { listOf(EditStep(uid())) }
            return base.copy(
                title = m.title.ifBlank { base.title },
                emoji = m.emoji ?: base.emoji,
                servings = m.servings?.toString() ?: base.servings,
                notes = m.notes ?: base.notes,
                course = RecipeCourses.fromMealType(m.mealType) ?: base.course,
                source = m.sourceName?.takeIf { it.isNotBlank() } ?: base.source,
                meta = base.meta + buildMap {
                    m.cuisine?.let { put("cuisine", it) }
                    m.protein?.let { put("protein", it) }
                    m.base?.let { put("base", it) }
                    m.effort?.let { put("effort", it) }
                    m.cookMethod?.let { put("cookMethod", it) }
                    m.flavorProfile?.let { put("flavorProfile", it) }
                },
                dietary = m.dietary ?: base.dietary,
                vegetables = m.vegetables ?: base.vegetables,
                tags = m.tags ?: base.tags,
                ingredients = ings,
                steps = steps,
            )
        }

        private fun strOrNull(value: String): JsonElement =
            value.trim().takeIf { it.isNotEmpty() }?.let(::JsonPrimitive) ?: JsonNull

        private fun intOrNull(value: String): JsonElement =
            value.trim().toIntOrNull()?.let(::JsonPrimitive) ?: JsonNull

        private fun strings(values: List<String>): JsonArray =
            JsonArray(values.map(::JsonPrimitive))
    }
}

@Immutable
data class ScalarField(val key: String, val label: String, val placeholder: String)
