package app.waffled.feature.meals

import app.waffled.core.food.PlanSlotPick
import app.waffled.core.food.WeekEntryDTO
import app.waffled.core.model.HouseholdWeekStart
import app.waffled.core.model.RecipeRef
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.time.LocalDate

/** Where a plan sheet is in its config → draft → review flow. */
enum class PlanPhase { Config, Loading, Review, Empty, Failed }

/** Shared state for the two AI plan sheets. What an apply sends is [MealPlanApply]'s to decide. */
abstract class PlanSheetModel(
    protected val api: MealsApi,
    protected val libraryRecipes: List<RecipeRef>,
    protected val householdWeekStart: HouseholdWeekStart?,
    val familySize: Int,
) {
    protected val _phase = MutableStateFlow(PlanPhase.Config)
    protected val _suggestions = MutableStateFlow<List<PlanCardDTO>>(emptyList())
    protected val _locked = MutableStateFlow(emptySet<String>())
    protected val _draftingDates = MutableStateFlow(emptySet<String>())
    protected val _redrafting = MutableStateFlow(false)
    protected val _applying = MutableStateFlow(false)
    protected val _via = MutableStateFlow<String?>(null)
    protected val _errorMessage = MutableStateFlow<String?>(null)
    protected val _notice = MutableStateFlow<String?>(null)
    protected val _applyError = MutableStateFlow<String?>(null)

    /** Dish titles shuffled away — kept out of later drafts. */
    protected val rejected = LinkedHashSet<String>()

    val phase: StateFlow<PlanPhase> = _phase.asStateFlow()
    val suggestions: StateFlow<List<PlanCardDTO>> = _suggestions.asStateFlow()
    val locked: StateFlow<Set<String>> = _locked.asStateFlow()
    val draftingDates: StateFlow<Set<String>> = _draftingDates.asStateFlow()
    val redrafting: StateFlow<Boolean> = _redrafting.asStateFlow()
    val applying: StateFlow<Boolean> = _applying.asStateFlow()
    val via: StateFlow<String?> = _via.asStateFlow()
    val errorMessage: StateFlow<String?> = _errorMessage.asStateFlow()
    val notice: StateFlow<String?> = _notice.asStateFlow()

    /** Why the last apply didn't finish, beside the button that retries it. */
    val applyError: StateFlow<String?> = _applyError.asStateFlow()

    /** "Use up first" chips and the half-typed entry behind them. */
    val useUp = MutableStateFlow<List<String>>(emptyList())
    val useUpInput = MutableStateFlow("")
    val keepInMind = MutableStateFlow("")

    /** 0 means "the whole family" — omitted from the request so the server decides. */
    val cookingFor = MutableStateFlow(0)

    val servings: Int get() = cookingFor.value.takeIf { it > 0 } ?: familySize

    val unlockedDates: List<String>
        get() = _suggestions.value.map { it.date }.filterNot { it in _locked.value }

    /** Whether applying would send anything. */
    open val canApply: Boolean get() = _suggestions.value.isNotEmpty() || unbuilt.isNotEmpty()

    protected val lockedCards: List<PlanCardDTO> get() = _suggestions.value.filter { it.date in _locked.value }

    fun toggleLock(date: String) {
        _locked.value = _locked.value.let { if (date in it) it - date else it + date }
    }

    fun backToConfig() {
        _phase.value = PlanPhase.Config
    }

    /**
     * Fold a half-typed chip entry into the list. Called on submit AND before drafting, so
     * a pending input isn't silently lost when the user taps Plan.
     */
    fun addUseUp() {
        val v = useUpInput.value.trim()
        useUpInput.value = ""
        if (v.isEmpty() || v in useUp.value || useUp.value.size >= USE_UP_CAP) return
        useUp.value = useUp.value + v
    }

    fun removeUseUp(item: String) {
        useUp.value = useUp.value - item
    }

    protected fun capped(values: List<String>): List<String>? =
        values.take(USE_UP_CAP).takeIf { it.isNotEmpty() }

    /** Merge a draft's answer in, repairing echoes and gaps from [libraryRecipes]. */
    protected fun mergeDraft(
        dates: List<String>,
        drafted: List<PlanCardDTO>,
        avoid: List<String>,
        mealType: String,
    ): Boolean {
        val result = PlanDraft.resolve(
            dates = dates,
            drafted = drafted,
            prior = _suggestions.value,
            avoid = avoid,
            pool = libraryRecipes,
            mealType = mealType,
            servings = servings,
        )
        _suggestions.value = result.suggestions
        return result.changed
    }

    /** A failed re-roll keeps the review up, so its reason goes in the notice line. */
    protected fun failWith(message: String, full: Boolean) {
        _errorMessage.value = message
        if (full) _phase.value = PlanPhase.Failed else _notice.value = message
    }

    /**
     * Put what the night picker handed back on [date]. A recipe or meal is fetched, because one
     * made in the picker a moment ago isn't in [libraryRecipes] yet.
     */
    suspend fun choose(date: String, choice: PlanSlotPick.Choice) {
        if (_suggestions.value.none { it.date == date }) return
        var recipes = emptyList<RecipeSummary>()
        var meals = emptyList<MealDTO>()
        // Busy meanwhile: the card still shows the old dish, which an apply would send.
        _redrafting.value = true
        _draftingDates.value = setOf(date)
        try {
            when (choice) {
                is PlanSlotPick.Choice.Recipe -> recipes = listOfNotNull(recipe(choice.id))
                is PlanSlotPick.Choice.Meal -> meals = listOfNotNull(attempt { api.meal(choice.id) }.getOrNull())
                else -> Unit
            }
        } finally {
            _redrafting.value = false
            _draftingDates.value = emptySet()
        }
        // Read after the fetch: the night may have been moved or skipped meanwhile.
        val old = _suggestions.value.firstOrNull { it.date == date } ?: return
        val card = MealPlanApply.pickedCard(choice, old, recipes, meals)
        if (card == null) {
            _notice.value = "Couldn’t load that pick. Try again."
            return
        }
        rejected.add(old.title)
        _suggestions.value = _suggestions.value.map { if (it.date == date) card else it }
        _notice.value = null
        onEdited(setOf(date))
    }

    private suspend fun recipe(id: String): RecipeSummary? =
        attempt { api.recipe(id) }.getOrNull()
            ?: libraryRecipes.firstOrNull { it.id == id }?.let { RecipeSummary(id = it.id, title = it.title, emoji = it.emoji) }

    /** Exchange two review nights. Locked nights refuse to move. */
    fun moveCard(srcDate: String, tgtDate: String) {
        PlanDraft.swapCards(_suggestions.value, srcDate, tgtDate, _locked.value)?.let {
            _suggestions.value = it
            onEdited(setOf(srcDate, tgtDate))
        }
    }

    /** Nights whose dish the user changed by hand. */
    protected open fun onEdited(dates: Set<String>) = Unit

    /** Re-roll every unlocked night, keeping the locked picks and steering away from both. */
    suspend fun reshuffle() {
        val dates = unlockedDates.sorted()
        if (dates.isEmpty()) return
        rejected.addAll(_suggestions.value.filter { it.date in dates }.map { it.title })
        redraft(dates, avoid = lockedCards.map { it.title })
    }

    /** Re-draft [dates], avoiding [avoid] this once on top of everything [rejected]. */
    protected abstract suspend fun redraft(dates: List<String>, avoid: List<String>)

    /** What each slot last took from this sheet, so a retry sends only what is missing. */
    private val landed = mutableMapOf<String, MealPlanApply.Op>()

    /** Grocery weeks still to build for nights that were written. */
    private val unbuilt = sortedSetOf<String>()

    /** [op] reached the server. */
    protected open fun onLanded(op: MealPlanApply.Op) = Unit

    /**
     * Send [ops], writes before rebuilds, and answer whether everything landed. Finishes even
     * when the sheet goes away: stopping part-way would leave nights with no grocery list.
     */
    protected suspend fun send(ops: List<MealPlanApply.Op>): Boolean = withContext(NonCancellable) {
        val writes = ops.filter { it.slot != null && landed[it.slot] != it }
        if (writes.isNotEmpty()) ops.forEach { if (it is MealPlanApply.Op.Rebuild) unbuilt += it.weekStart }
        val missed = api.slotWrites.withLock {
            writes.count { op ->
                val slot = op.slot!!
                landed.remove(slot)
                val ok = attempt { api.perform(op) }.isSuccess
                if (ok) {
                    landed[slot] = op
                    onLanded(op)
                }
                !ok
            }
        }
        unbuilt.removeAll(unbuilt.toList().filter { attempt { api.rebuildGrocery(it) }.isSuccess }.toSet())
        _applyError.value = when {
            missed > 0 -> "Some nights didn’t save. Check your connection and try again."
            unbuilt.isNotEmpty() -> "The nights are saved, but the grocery list didn’t build. Try again."
            else -> null
        }
        missed == 0 && unbuilt.isEmpty()
    }

    /** [runCatching] that lets a cancelled caller stop instead of reading it as a refusal. */
    protected suspend fun <T> attempt(block: suspend () -> T): Result<T> = try {
        Result.success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (e: Exception) {
        Result.failure(e)
    }

    protected companion object {
        /** The chip cap both sheets and the server agree on. */
        const val USE_UP_CAP = 12
        const val NO_RESPONSE = "The AI provider didn’t respond. Check your connection and try again."
    }
}

/**
 * "Plan my week ✨" — a short config, one draft call, then a per-night review the user
 * curates (lock / swap / pick / move / reshuffle). Nothing is saved until Add.
 */
class PlanWeekModel(
    api: MealsApi,
    libraryRecipes: List<RecipeRef>,
    householdWeekStart: HouseholdWeekStart?,
    familySize: Int,
    private val start: String,
    weekDays: List<LocalDate>,
    /** Names to arrive in "Use up first" — Cook from your pantry's spoiling items. */
    seedUseUp: List<String> = emptyList(),
    /** Which meals may be planned; a single entry hides the picker. */
    val mealTypes: List<String> = DEFAULT_MEAL_TYPES,
    /** The nights to arrive selected (`yyyy-MM-dd`, household zone); null keeps Mon-Fri. */
    initialDays: List<String>? = null,
    /**
     * Where an approved week goes INSTEAD of the per-slot writes (Weekly Planning's Meals
     * step owns its own endpoint). Replaces [apply]'s writes rather than running alongside.
     */
    private val onApply: (suspend (List<PlanCardDTO>) -> Boolean)? = null,
) : PlanSheetModel(api, libraryRecipes, householdWeekStart, familySize) {

    companion object {
        /** The standalone planner's meals. */
        val DEFAULT_MEAL_TYPES: List<String> = listOf("breakfast", "lunch", "dinner")
    }

    val days: List<LocalDate> = weekDays

    /** Dinner, unless the host narrowed it away — then its first meal. */
    val mealType = MutableStateFlow(if ("dinner" in mealTypes) "dinner" else mealTypes.firstOrNull() ?: "dinner")

    /** The meal on review. [mealType] stays editable beside it and only steers the next full draft. */
    private var draftedMealType = mealType.value

    /** The host's nights, else Mon-Fri, matching the web kiosk. */
    val selectedDays = MutableStateFlow(
        initialDays?.toSet()
            ?: weekDays.filter { it.dayOfWeek.value in 1..5 }.map(MealsFormat::ymd).toSet(),
    )

    init {
        useUp.value = seedUseUp.map(String::trim).filter(String::isNotEmpty).distinct().take(USE_UP_CAP)
    }

    /** A novelty nudge, plus specific dishes to feature. */
    val trySomethingNew = MutableStateFlow(false)
    val wantToTry = MutableStateFlow<List<String>>(emptyList())
    val wantToTryInput = MutableStateFlow("")

    fun toggleDay(ymd: String) {
        selectedDays.value = selectedDays.value.let { if (ymd in it) it - ymd else it + ymd }
    }

    fun addWantToTry() {
        val v = wantToTryInput.value.trim()
        wantToTryInput.value = ""
        if (v.isEmpty() || v in wantToTry.value || wantToTry.value.size >= USE_UP_CAP) return
        wantToTry.value = wantToTry.value + v
    }

    fun removeWantToTry(item: String) {
        wantToTry.value = wantToTry.value - item
    }

    suspend fun suggest() {
        addUseUp()
        addWantToTry()
        // Locks belong to the meal on review; planning another one starts over.
        val kept = if (mealType.value == draftedMealType) lockedCards else emptyList()
        val dates = selectedDays.value - kept.map { it.date }.toSet()
        if (dates.isEmpty() && kept.isNotEmpty()) {
            _phase.value = PlanPhase.Review
            _notice.value = "Every night you chose is locked. Unlock one to plan it again."
            return
        }
        draft(dates.sorted(), avoid = kept.map { it.title }, full = true)
    }

    /** Re-roll one night. The other nights' dishes are off-limits too, so the week stays distinct. */
    suspend fun swap(card: PlanCardDTO) {
        rejected.add(card.title)
        redraft(listOf(card.date), avoid = _suggestions.value.filter { it.date != card.date }.map { it.title })
    }

    override suspend fun redraft(dates: List<String>, avoid: List<String>) = draft(dates, avoid, full = false)

    private suspend fun draft(dates: List<String>, avoid: List<String>, full: Boolean) {
        val avoiding = (rejected + avoid).distinct()
        val meal = if (full) mealType.value else draftedMealType
        if (dates.isEmpty()) return
        _notice.value = null
        if (full) _phase.value = PlanPhase.Loading else {
            _redrafting.value = true
            _draftingDates.value = dates.toSet()
        }
        try {
            val result = attempt {
                api.planWeek(
                    start = start,
                    mealType = meal,
                    dates = dates,
                    cookingFor = cookingFor.value.takeIf { it > 0 },
                    keepInMind = keepInMind.value,
                    useUp = capped(useUp.value),
                    avoidTitles = avoiding.takeIf { it.isNotEmpty() },
                    // Novelty steering applies to the initial plan; re-rolls steer by avoid.
                    wantToTry = if (full) capped(wantToTry.value) else null,
                    trySomethingNew = if (full) trySomethingNew.value else null,
                )
            }.getOrElse { return failWith(NO_RESPONSE, full) }

            _via.value = result.via
            val err = result.error
            if (err != null && result.suggestions.isEmpty()) return failWith(MealPlanText.friendly(err), full)

            if (full && meal != draftedMealType) {
                _suggestions.value = emptyList()
                _locked.value = emptySet()
            }
            draftedMealType = meal
            val changed = mergeDraft(dates, result.suggestions, avoiding, meal)
            if (_suggestions.value.isEmpty()) {
                if (full) _phase.value = PlanPhase.Empty
                return
            }
            _phase.value = PlanPhase.Review
            if (!full && !changed) {
                _notice.value = "No fresh options left for that night — tap Pick to choose any recipe."
            }
        } finally {
            _redrafting.value = false
            _draftingDates.value = emptySet()
        }
    }

    /** Send the plan, to the host's own endpoint when it has one. False keeps the review up to retry. */
    suspend fun apply(): Boolean {
        _applying.value = true
        _applyError.value = null
        return try {
            if (onApply != null) {
                val taken = withContext(NonCancellable) { attempt { onApply.invoke(_suggestions.value) }.getOrDefault(false) }
                if (!taken) _applyError.value = "Couldn’t save the plan. Check your connection and try again."
                taken
            } else {
                send(MealPlanApply.week(_suggestions.value, householdWeekStart))
            }
        } finally {
            _applying.value = false
        }
    }
}

/**
 * "Plan my month ✨" — guardrails (weeknights, rotation + gap, quick-weeknight cap,
 * leftovers, theme nights) → one draft of the whole month → a per-night review grouped by
 * week, which the user curates (lock / swap / pick / move / skip / reshuffle).
 */
class PlanMonthModel(
    api: MealsApi,
    libraryRecipes: List<RecipeRef>,
    householdWeekStart: HouseholdWeekStart?,
    familySize: Int,
    private val monthStart: String,
    /** The plan as the calendar behind the sheet has it; see [MealPlanApply.withKind]. */
    private val planned: () -> List<WeekEntryDTO> = { emptyList() },
) : PlanSheetModel(api, libraryRecipes, householdWeekStart, familySize) {

    /** Mon-Fri, as day-of-week indices with Sunday = 0 (the server's convention). */
    val weekdays = MutableStateFlow(setOf(1, 2, 3, 4, 5))
    val allowRepeats = MutableStateFlow(true)
    val repeatGapDays = MutableStateFlow(7)
    val quickWeeknights = MutableStateFlow(false)
    val weeknightMax = MutableStateFlow(30)
    val leftovers = MutableStateFlow(false)
    val themes = MutableStateFlow<Map<Int, String>>(emptyMap())

    /** Dates that already had a dinner when the draft ran. */
    private val _plannedDates = MutableStateFlow(emptySet<String>())

    /** Existing nights the user has since edited — these get rewritten. */
    private val _dirty = MutableStateFlow(emptySet<String>())
    private val _skipped = MutableStateFlow(emptySet<String>())
    private val _collapsedWeeks = MutableStateFlow(emptySet<String>())

    val plannedDates: StateFlow<Set<String>> = _plannedDates.asStateFlow()
    val dirty: StateFlow<Set<String>> = _dirty.asStateFlow()
    val collapsedWeeks: StateFlow<Set<String>> = _collapsedWeeks.asStateFlow()

    fun toggleWeekday(dow: Int) {
        weekdays.value = weekdays.value.let {
            if (dow in it) {
                themes.value = themes.value - dow
                it - dow
            } else {
                it + dow
            }
        }
    }

    fun setTheme(dow: Int, key: String?) {
        themes.value = if (key == null) themes.value - dow else themes.value + (dow to key)
    }

    fun toggleWeek(key: String) {
        _collapsedWeeks.value = _collapsedWeeks.value.let { if (key in it) it - key else it + key }
    }

    /**
     * The month's nights grouped by the household week they fall in, in date order —
     * the same cut as the planner grid behind the sheet. See [MealsFormat.reviewWeekKey].
     */
    fun weekGroups(cards: List<PlanCardDTO>): List<Pair<String, List<PlanCardDTO>>> =
        cards.groupBy { MealsFormat.reviewWeekKey(it.date, householdWeekStart ?: HouseholdWeekStart.Sunday) }
            .toSortedMap()
            .map { (k, v) -> k to v.sortedBy { it.date } }

    /**
     * Drop a night from the plan. One that was originally planned gets CLEARED on save —
     * otherwise its shopping stays on the list for a dinner nobody is cooking.
     */
    fun skip(card: PlanCardDTO) {
        _suggestions.value = _suggestions.value.filterNot { it.date == card.date }
        _skipped.value = _skipped.value + card.date
    }

    /** Skipping every night still leaves the planned ones to clear. */
    override val canApply: Boolean
        get() = super.canApply || _skipped.value.any { it in _plannedDates.value }

    /**
     * An already-planned night must be REWRITTEN once its dish has changed, or the apply
     * would leave the old dinner in place.
     */
    override fun onEdited(dates: Set<String>) {
        _dirty.value = _dirty.value + dates
    }

    suspend fun suggest() {
        addUseUp()
        draft(emptyList(), avoid = emptyList(), full = true)
    }

    suspend fun swap(card: PlanCardDTO) {
        rejected.add(card.title)
        redraft(listOf(card.date), avoid = emptyList())
    }

    override suspend fun redraft(dates: List<String>, avoid: List<String>) = draft(dates, avoid, full = false)

    private suspend fun draft(dates: List<String>, avoid: List<String>, full: Boolean) {
        val avoiding = (rejected + avoid).distinct()
        _notice.value = null
        if (full) _phase.value = PlanPhase.Loading else {
            _redrafting.value = true
            _draftingDates.value = dates.toSet()
        }
        try {
            val result = attempt {
                api.planMonth(
                    start = monthStart,
                    weekdays = if (full) weekdays.value.sorted() else null,
                    skipDates = if (full) (_skipped.value + lockedCards.map { it.date }).sorted() else null,
                    dates = if (full) null else dates,
                    cookingFor = cookingFor.value.takeIf { it > 0 },
                    keepInMind = keepInMind.value,
                    useUp = capped(useUp.value),
                    avoidTitles = avoiding.takeIf { it.isNotEmpty() },
                    allowRepeats = allowRepeats.value,
                    repeatGapDays = repeatGapDays.value,
                    weekdayThemes = themes.value
                        .filterKeys { it in weekdays.value }
                        .mapKeys { it.key.toString() }
                        .takeIf { it.isNotEmpty() },
                    weeknightMaxMin = weeknightMax.value.takeIf { quickWeeknights.value },
                    leftovers = leftovers.value,
                )
            }.getOrElse { return failWith(NO_RESPONSE, full) }

            _via.value = result.via
            val err = result.error
            if (err != null && result.suggestions.isEmpty()) return failWith(MealPlanText.friendly(err), full)

            if (full) {
                // Show the WHOLE month: freshly drafted empty nights plus the nights that
                // were already planned (editable, badged "Was planned").
                _plannedDates.value = result.existing.map { it.date }.toSet()
                val kept = lockedCards
                val keptDates = kept.map { it.date }.toSet()
                _dirty.value = _dirty.value intersect keptDates
                // The server's existing nights include the ones skipped here, until Save clears them.
                _suggestions.value = (result.suggestions + result.existing.map { MealPlanApply.withKind(it, planned()) })
                    .filterNot { it.date in _skipped.value || it.date in keptDates }
                    .plus(kept).sortedBy { it.date }
                _phase.value = if (canApply) PlanPhase.Review else PlanPhase.Empty
            } else {
                // No library fill or de-duping here: a month is a rotation, so repeats are
                // the plan's to make, and a night it skipped keeps its dinner.
                val answers = result.suggestions.filter { it.date in dates }.associateBy { it.date }
                _suggestions.value = _suggestions.value.map { answers[it.date] ?: it }
                onEdited(answers.keys)
                if (answers.isEmpty()) {
                    _notice.value = "No fresh options for that night — tap Pick to choose any recipe."
                }
            }
        } finally {
            _redrafting.value = false
            _draftingDates.value = emptySet()
        }
    }

    /** Send the month; [MealPlanApply.month] decides which nights and grocery weeks go out. False: retry. */
    suspend fun apply(): Boolean {
        _applying.value = true
        _applyError.value = null
        return try {
            send(
                MealPlanApply.month(
                    suggestions = _suggestions.value,
                    plannedDates = _plannedDates.value,
                    dirty = _dirty.value,
                    skipped = _skipped.value,
                    firstDay = householdWeekStart,
                ),
            )
        } finally {
            _applying.value = false
        }
    }

    /** A night that landed is planned like any other now: skipping it clears it, an edit rewrites it. */
    override fun onLanded(op: MealPlanApply.Op) {
        when (op) {
            is MealPlanApply.Op.Clear -> _plannedDates.value = _plannedDates.value - op.date
            is MealPlanApply.Op.Rebuild -> Unit
            is MealPlanApply.Op.Set -> landedOn(op.date)
            is MealPlanApply.Op.Placeholder -> landedOn(op.date)
            is MealPlanApply.Op.SchedulePlate -> landedOn(op.date)
        }
    }

    private fun landedOn(date: String) {
        _plannedDates.value = _plannedDates.value + date
        _dirty.value = _dirty.value - date
    }
}
