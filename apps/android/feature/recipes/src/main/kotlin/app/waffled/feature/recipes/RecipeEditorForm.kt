package app.waffled.feature.recipes

import androidx.compose.runtime.Immutable
import kotlinx.serialization.Serializable

/** Consecutive ingredient rows under one section heading. */
@Immutable
data class IngredientRun(val section: String, val uids: List<String>, val hasHeader: Boolean)

/**
 * The section whose heading is being typed: its first row, and the first row of the section
 * after it. Both keep starting their own run, whatever the heading reads mid-edit.
 */
@Immutable
@Serializable
data class SectionPin(val first: String, val next: String? = null) {
    /**
     * The pin once [uid] has been moved by [delta]. [before] is the runs it was moved in and
     * [rows] the order now; each anchor becomes whichever row now leads its section.
     */
    fun moved(uid: String, delta: Int, before: List<IngredientRun>, rows: List<EditIngredient>): SectionPin? {
        val order = rows.map { it.uid }
        // The row it swapped places with, whose section it is now in.
        val neighbour = order.getOrNull(order.indexOf(uid) - delta) ?: return this
        fun anchor(old: String): String? {
            val members = before.firstOrNull { it.uids.first() == old }?.uids?.toSet() ?: return null
            val now = if (neighbour in members) members + uid else members - uid
            return order.firstOrNull { it in now }
        }
        return anchor(first)?.let { SectionPin(it, next?.let(::anchor)) }
    }

    /** The pin once [uid], a row of [run], is deleted. */
    fun without(uid: String, run: IngredientRun): SectionPin? = when (uid) {
        first -> run.uids.firstOrNull { it != uid }?.let { copy(first = it) }
        next -> copy(next = null)
        else -> this
    }
}

/**
 * The editor's section model. Rows stay one flat list, each carrying its section name, and
 * the list order IS the grouping: a run is whatever consecutive rows share a name.
 */
object IngredientSections {

    fun runs(rows: List<EditIngredient>, pin: SectionPin?): List<IngredientRun> {
        val runs = mutableListOf<IngredientRun>()
        for (row in rows) {
            val last = runs.lastOrNull()
            if (last != null && last.section == row.section && row.uid != pin?.first && row.uid != pin?.next) {
                runs[runs.lastIndex] = last.copy(uids = last.uids + row.uid)
            } else {
                runs += IngredientRun(row.section, listOf(row.uid), row.section.isNotEmpty() || row.uid == pin?.first)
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

    /**
     * [uid] dragged past row [over], or past the heading above it ([header]). Past a row it
     * joins that row's section; down past a heading it leads that section, and up past one it
     * ends the section above.
     */
    fun dragged(
        rows: List<EditIngredient>,
        pin: SectionPin?,
        uid: String,
        over: String,
        header: Boolean,
    ): Pair<List<EditIngredient>, SectionPin?> {
        val from = rows.indexOfFirst { it.uid == uid }
        val target = rows.indexOfFirst { it.uid == over }
        val runs = runs(rows, pin)
        val into = runs.indexOfFirst { over in it.uids }
        val down = target > from
        val landing = if (header && !down) into - 1 else into
        if (from < 0 || target < 0 || landing < 0 || (uid == over && !header)) return rows to pin

        val groups = runs.map { it.uids.toMutableList().apply { remove(uid) } }
        groups[landing].let { group ->
            group.add(if (header) (if (down) 0 else group.size) else group.indexOf(over) + (if (down) 1 else 0), uid)
        }
        val byUid = rows.associateBy { it.uid }
        val moved = groups.flatMapIndexed { i, ids ->
            ids.map { id -> byUid.getValue(id).let { if (id == uid) it.copy(section = runs[i].section) else it } }
        }
        fun anchor(old: String?): String? = groups.getOrNull(runs.indexOfFirst { it.uids.first() == old })?.firstOrNull()
        return moved to anchor(pin?.first)?.let { SectionPin(it, anchor(pin?.next)) }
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

    /** A new answer for the same recipe; what was waved away stays away. */
    fun refreshed(next: RecipeMetadataSuggestion): RecipeSuggestions = copy(suggestion = next)

    fun scalar(draft: RecipeEditorDraft, key: String): String? {
        if (key.lowercase() in dismissed || !draft.meta[key].isNullOrBlank()) return null
        val value = when (key) {
            "cuisine" -> suggestion.cuisine
            "protein" -> suggestion.protein
            "base" -> suggestion.base
            "effort" -> suggestion.effort
            "cookMethod" -> suggestion.cookMethod
            "flavorProfile" -> suggestion.flavorProfile
            else -> null
        }
        return value?.trim()?.takeIf { it.isNotEmpty() }
    }

    /** The AI answers in meal types; offered when one names a course the cook hasn't chosen. */
    fun course(draft: RecipeEditorDraft): String? {
        if (draft.courseTouched || "course" in dismissed) return null
        return RecipeCourses.fromMealType(suggestion.mealType)?.takeIf { it != draft.course }
    }

    fun dietary(draft: RecipeEditorDraft): List<String> = open(suggestion.dietary, draft.dietary, "dietary")
    fun vegetables(draft: RecipeEditorDraft): List<String> = open(suggestion.vegetables, draft.vegetables, "veg")
    fun tags(draft: RecipeEditorDraft): List<String> = open(suggestion.tags, draft.tags, "tag")

    fun any(draft: RecipeEditorDraft): Boolean =
        course(draft) != null || RecipeEditorDraft.SCALAR_FIELDS.any { scalar(draft, it.key) != null } ||
            dietary(draft).isNotEmpty() || vegetables(draft).isNotEmpty() || tags(draft).isNotEmpty()

    fun keepAll(draft: RecipeEditorDraft): RecipeEditorDraft = draft.copy(
        meta = draft.meta + RecipeEditorDraft.SCALAR_FIELDS.mapNotNull { f -> scalar(draft, f.key)?.let { f.key to it } },
        dietary = draft.dietary + dietary(draft),
        vegetables = draft.vegetables + vegetables(draft),
        tags = draft.tags + tags(draft),
    ).let { kept -> course(draft)?.let(kept::withCourse) ?: kept }

    private fun open(values: List<String>?, current: List<String>, prefix: String): List<String> =
        values.orEmpty().filter { v ->
            current.none { it.equals(v, ignoreCase = true) } && "$prefix:$v".lowercase() !in dismissed
        }
}

/** Point the photo at a link. An uploaded photo wins over a link in the body, so it goes. */
fun RecipeEditorDraft.withImageLink(link: String): RecipeEditorDraft =
    copy(imageUrl = link, storageKey = null, contentType = null)

/** Step [uid] dragged past step [over]. */
fun List<EditStep>.dragged(uid: String, over: String): List<EditStep> {
    val from = indexOfFirst { it.uid == uid }
    val to = indexOfFirst { it.uid == over }
    if (from < 0 || to < 0) return this
    return toMutableList().also { it.add(to, it.removeAt(from)) }
}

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

/** 0 is kept while editing, so "0 min" can still be given its seconds; the body drops it. */
private fun EditStep.withTimer(total: Int): EditStep = copy(timerSeconds = total)
