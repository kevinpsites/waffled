package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable

/** Consecutive ingredient rows under one section heading. */
@Immutable
data class IngredientRun(val section: String, val uids: List<String>, val hasHeader: Boolean)

/**
 * The editor's section model. Rows stay one flat list, each carrying its section name, and
 * the list order IS the grouping: a run is whatever consecutive rows share a name.
 */
object IngredientSections {

    /**
     * [pendingUid] is the first row of a section just added and not named yet. It always
     * starts its own run, or a blank heading would merge into the rows above it.
     */
    fun runs(rows: List<EditIngredient>, pendingUid: String?): List<IngredientRun> {
        val runs = mutableListOf<IngredientRun>()
        for (row in rows) {
            val last = runs.lastOrNull()
            if (last != null && last.section == row.section && row.uid != pendingUid) {
                runs[runs.lastIndex] = last.copy(uids = last.uids + row.uid)
            } else {
                runs += IngredientRun(row.section, listOf(row.uid), row.section.isNotEmpty() || row.uid == pendingUid)
            }
        }
        return runs
    }

    fun rename(rows: List<EditIngredient>, run: IngredientRun, name: String): List<EditIngredient> {
        val ids = run.uids.toSet()
        return rows.map { if (it.uid in ids) it.copy(section = name) else it }
    }

    fun added(rows: List<EditIngredient>, uid: String): List<EditIngredient> =
        rows + EditIngredient(uid, section = rows.lastOrNull()?.section.orEmpty())

    /** One slot up or down. Stepping over a run's edge adopts the neighbour's section. */
    fun moved(rows: List<EditIngredient>, uid: String, delta: Int): List<EditIngredient> {
        val from = rows.indexOfFirst { it.uid == uid }
        val to = from + delta
        if (from < 0 || to !in rows.indices) return rows
        return rows.toMutableList().also {
            it[from] = rows[to]
            it[to] = rows[from].copy(section = rows[to].section)
        }
    }

    /** The common sections first, then the household's own. */
    fun names(used: List<String>): List<String> =
        (RecipeEditorDraft.DEFAULT_SECTIONS + used)
            .map { it.trim() }
            .filter { it.isNotEmpty() }
            .distinctBy { it.lowercase() }

    fun matches(names: List<String>, typed: String): List<String> =
        names.filter { it.contains(typed.trim(), ignoreCase = true) }.take(12)
}

/** What the AI proposed for Details, minus what the cook has already filled in or waved away. */
@Immutable
data class RecipeSuggestions(
    val suggestion: RecipeMetadataSuggestion,
    private val dismissed: Set<String> = emptySet(),
) {
    /** A field key ("cuisine"), or "dietary:", "veg:" or "tag:" and the value. */
    fun dismiss(key: String): RecipeSuggestions = copy(dismissed = dismissed + key.lowercase())

    fun scalar(draft: RecipeEditorDraft, key: String): String? {
        if (key.lowercase() in dismissed || !draft.meta[key].isNullOrBlank()) return null
        val value = when (key) {
            "cuisine" -> suggestion.cuisine
            "protein" -> suggestion.protein
            "mealType" -> suggestion.mealType
            "base" -> suggestion.base
            "effort" -> suggestion.effort
            "cookMethod" -> suggestion.cookMethod
            "flavorProfile" -> suggestion.flavorProfile
            else -> null
        }
        return value?.trim()?.takeIf { it.isNotEmpty() }
    }

    fun dietary(draft: RecipeEditorDraft): List<String> = open(suggestion.dietary, draft.dietary, "dietary")
    fun vegetables(draft: RecipeEditorDraft): List<String> = open(suggestion.vegetables, draft.vegetables, "veg")
    fun tags(draft: RecipeEditorDraft): List<String> = open(suggestion.tags, draft.tags, "tag")

    fun any(draft: RecipeEditorDraft): Boolean =
        RecipeEditorDraft.SCALAR_FIELDS.any { scalar(draft, it.key) != null } ||
            dietary(draft).isNotEmpty() || vegetables(draft).isNotEmpty() || tags(draft).isNotEmpty()

    fun keepAll(draft: RecipeEditorDraft): RecipeEditorDraft = draft.copy(
        meta = draft.meta + RecipeEditorDraft.SCALAR_FIELDS.mapNotNull { f -> scalar(draft, f.key)?.let { f.key to it } },
        dietary = draft.dietary + dietary(draft),
        vegetables = draft.vegetables + vegetables(draft),
        tags = draft.tags + tags(draft),
    )

    private fun open(values: List<String>?, current: List<String>, prefix: String): List<String> =
        values.orEmpty().filter { v ->
            current.none { it.equals(v, ignoreCase = true) } && "$prefix:$v".lowercase() !in dismissed
        }
}

/** Point the photo at a link. An uploaded photo wins over a link in the body, so it goes. */
fun RecipeEditorDraft.withImageLink(link: String): RecipeEditorDraft =
    copy(imageUrl = link, storageKey = null, contentType = null)

/** Tag or untag an ingredient; a new tag starts from the ingredient's whole amount. */
fun EditStep.toggled(ingredient: EditIngredient): EditStep =
    if (picks.any { it.ingredientUid == ingredient.uid }) {
        copy(picks = picks.filterNot { it.ingredientUid == ingredient.uid })
    } else {
        val amount = listOf(ingredient.amount.trim(), ingredient.unit.trim()).filter { it.isNotEmpty() }
        copy(picks = picks + StepPick(ingredient.uid, amount.joinToString(" ")))
    }

fun EditStep.withTimerMinutes(minutes: Int): EditStep =
    withTimer(minutes.coerceAtLeast(0) * 60 + (timerSeconds ?: 0) % 60)

fun EditStep.withTimerSeconds(seconds: Int): EditStep =
    withTimer((timerSeconds ?: 0) / 60 * 60 + seconds.coerceIn(0, 59))

private fun EditStep.withTimer(total: Int): EditStep = copy(timerSeconds = total.takeIf { it > 0 })
