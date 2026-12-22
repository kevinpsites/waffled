package app.waffled.feature.meals

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.AddShoppingCart
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledBarIcon
import app.waffled.core.design.WaffledPageBar
import app.waffled.core.design.WaffledCard
import app.waffled.core.network.RefreshBus
import app.waffled.core.network.RefreshDomain
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.withLock
import app.waffled.core.design.RecipeGradient
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.material.icons.filled.LocalFireDepartment
import androidx.compose.material.icons.filled.MoreHoriz
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Edit
import java.time.LocalDate
import java.util.Locale
import java.time.format.TextStyle as JavaTextStyle

/**
 * One saved **plate**'s detail: its dishes grouped by role, plus add-to-list.
 *
 * Plates are REST-only by design, so this reloads over the network on appear rather than
 * reading a synced mirror. The [summary] it is handed renders immediately — a planned slot
 * already knows the plate's name and dishes — and the real plate replaces it once fetched.
 *
 * Cook Mode, the Meal Builder and the schedule sheet belong to the recipes feature, so
 * [MealDetailScreen] takes them from the host and hides whatever it is not given.
 */
class MealDetailModel(
    private val api: MealsApi,
    summary: MealDTO,
    private val refreshBus: RefreshBus? = null,
) {
    private val _meal = MutableStateFlow(summary)
    private val _loading = MutableStateFlow(false)
    private val _message = MutableStateFlow<String?>(null)

    val meal: StateFlow<MealDTO> = _meal.asStateFlow()
    val loading: StateFlow<Boolean> = _loading.asStateFlow()
    val message: StateFlow<String?> = _message.asStateFlow()

    fun dismissMessage() {
        _message.value = null
    }

    /**
     * Reload the plate by id.
     *
     * A failed fetch keeps the summary on screen: it is a real, if thinner, version of the
     * same plate, and blanking the page would be strictly worse.
     */
    suspend fun reload() {
        _loading.value = true
        try {
            runCatching { api.meal(_meal.value.id) }.getOrNull()?.let { _meal.value = it }
        } finally {
            _loading.value = false
        }
    }

    /**
     * Put the whole plate's shopping on the list.
     *
     * Those rows land as `source='recipe'` — an explicit off-plan add that the weekly
     * rebuild deliberately never wipes. That is the whole difference from the derived
     * `auto` rows a plan rebuild owns, and getting the two backwards destroys user data.
     */
    suspend fun addToList() {
        val added = runCatching { api.addMealToGrocery(_meal.value.id) }.getOrNull()
        _message.value = when {
            added == null -> "Couldn’t add this plate to the list."
            added == 1 -> "Added 1 item to the grocery list"
            else -> "Added $added items to the grocery list"
        }
        refreshBus?.bump(RefreshDomain.Lists)
    }

    private val _openingDish = MutableStateFlow<String?>(null)

    /** The recipe whose method is being read after "Cook". */
    val openingDish: StateFlow<String?> = _openingDish.asStateFlow()

    /** Cook one dish. [start] reads its method and starts cooking; false when it has no steps. */
    suspend fun cookDish(dish: MealDishDTO, start: suspend (MealDishDTO) -> Boolean) {
        if (_openingDish.value != null) return
        _openingDish.value = dish.recipeId
        try {
            if (!start(dish)) _message.value = "That recipe has no method steps to cook yet."
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            _message.value = "Couldn’t open that recipe. Try again."
        } finally {
            _openingDish.value = null
        }
    }

    /** Copy the plate onto a night. False keeps the sheet open: nothing was scheduled. */
    suspend fun schedule(date: String, mealType: String): Boolean {
        val ok = runCatching { api.slotWrites.withLock { api.scheduleMeal(_meal.value.id, date, mealType) } }.isSuccess
        if (ok) {
            val day = LocalDate.parse(date).dayOfWeek.getDisplayName(JavaTextStyle.FULL, Locale.US)
            _message.value = "Scheduled for $day $mealType."
            refreshBus?.bump(RefreshDomain.Meals)
        }
        return ok
    }

    /** Role heading → its dishes, in plate order. Empty roles are dropped; an unknown one is a side. */
    fun groups(meal: MealDTO): List<Pair<String, List<MealDishDTO>>> {
        val byLabel = meal.recipes.sortedBy { it.sortOrder }.groupBy {
            when (it.role) {
                "main" -> "Main"
                "dessert" -> "Dessert"
                else -> "Sides"
            }
        }
        return listOf("Main", "Sides", "Dessert").mapNotNull { label -> byLabel[label]?.let { label to it } }
    }
}

/** What one dish can honestly say about its shopping. */
internal sealed interface DishStock {
    data object Unknown : DishStock
    data object AllOnHand : DishStock
    data class ToBuy(val count: Int) : DishStock

    companion object {
        fun of(dish: MealDishDTO): DishStock = when {
            dish.toBuy > 0 -> ToBuy(dish.toBuy)
            dish.onHand == null -> Unknown
            else -> AllOnHand
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun MealDetailScreen(
    model: MealDetailModel,
    onOpenRecipe: (String) -> Unit,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
    /** Read a dish's method and start cooking it; false when it has no steps. Null hides "Cook". */
    onCookDish: (suspend (MealDishDTO) -> Boolean)? = null,
    /** Cook the whole plate at once. Null hides the button. */
    onCookMeal: ((MealDTO) -> Unit)? = null,
    /** Open the meal builder on this plate. Null hides "Edit meal". */
    onEdit: ((MealDTO) -> Unit)? = null,
    /**
     * Draw the day + slot picker. `onSchedule` returns false when nothing was scheduled, so
     * the sheet can stay open. Null hides "Schedule…".
     */
    scheduleSheet: (
        @Composable (
            title: String,
            onSchedule: suspend (date: String, mealType: String) -> Boolean,
            onDismiss: () -> Unit,
        ) -> Unit
    )? = null,
) {
    val scope = rememberCoroutineScope()
    val meal by model.meal.collectAsStateWithLifecycle()
    val loading by model.loading.collectAsStateWithLifecycle()
    val openingDish by model.openingDish.collectAsStateWithLifecycle()
    val message by model.message.collectAsStateWithLifecycle()

    LaunchedEffect(meal.id) { model.reload() }

    val groups = remember(meal) { model.groups(meal) }
    var menuOpen by remember { mutableStateOf(false) }
    var scheduling by remember { mutableStateOf(false) }

    Column(modifier.fillMaxSize().background(WF.colors.canvas)) {
        WaffledPageBar(meal.name, onBack) {
            Box {
                WaffledBarIcon(Icons.Filled.MoreHoriz, "Meal actions", WF.colors.ink) { menuOpen = true }
                MealRowMenu(
                    expanded = menuOpen,
                    onDismiss = { menuOpen = false },
                    items = listOfNotNull(
                        scheduleSheet?.let {
                            MenuAction("Schedule…", Icons.Outlined.CalendarMonth, onClick = { scheduling = true })
                        },
                        MenuAction(
                            "Add plate to list",
                            Icons.Filled.AddShoppingCart,
                            onClick = { scope.launch { model.addToList() } },
                        ),
                        onEdit?.let { edit ->
                            MenuAction("Edit meal", Icons.Outlined.Edit, onClick = { edit(meal) })
                        },
                    ),
                )
            }
        }
        Box(Modifier.weight(1f).fillMaxWidth()) {
            PullToRefreshBox(
                isRefreshing = loading,
                onRefresh = { scope.launch { model.reload() } },
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyColumn(
                    Modifier.fillMaxSize(),
                    contentPadding = PaddingValues(
                        start = 16.dp, end = 16.dp, top = 8.dp, bottom = WF.spacing.tabBarClearance,
                    ),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    item(key = "header") {
                        WaffledCard {
                            Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
                                Column(Modifier.weight(1f)) {
                                    Text(
                                        meal.emojis.takeIf { it.isNotEmpty() }?.joinToString("") ?: "🍽️",
                                        style = TextStyle(fontSize = 28.sp),
                                    )
                                    Spacer(Modifier.size(6.dp))
                                    Text(meal.name, style = WF.type.title, color = WF.colors.ink)
                                    Spacer(Modifier.size(8.dp))
                                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                        PlanTag("🍽️ Serves ${meal.servings}")
                                        val n = meal.recipeCount
                                        PlanTag("🥘 $n ${if (n == 1) "dish" else "dishes"}")
                                        meal.totalMinutes?.takeIf { it > 0 }?.let {
                                            PlanTag("🕐 ${MealsFormat.hoursMinutes(it)}")
                                        }
                                    }
                                }
                            }
                            PlateShopping(meal)
                            if (onCookMeal != null && meal.recipes.isNotEmpty()) {
                                CookMealButton { onCookMeal(meal) }
                            }
                        }
                    }

                    if (meal.recipes.isEmpty()) {
                        item(key = "empty") {
                            // A saved plate can genuinely have no dishes yet, which suppresses
                            // every role section — so say where dishes come from rather than
                            // showing a blank page.
                            WaffledCard(
                                if (onEdit != null) Modifier.clickable { onEdit(meal) } else Modifier,
                                padding = 14.dp,
                            ) {
                                Text(
                                    "No dishes on this meal yet.",
                                    style = WF.type.label,
                                    color = WF.colors.ink,
                                )
                                Text(
                                    if (onEdit != null) "Tap to open the builder and add a main." else "Dishes are added in the meal builder.",
                                    style = WF.type.caption,
                                    color = WF.colors.ink3,
                                )
                            }
                        }
                    }

                    groups.forEach { (role, dishes) ->
                        item(key = "role-$role") { SectionLabel(role) }
                        items(dishes.size, key = { "$role-${dishes[it].recipeId}" }) { index ->
                            PlateDishRow(
                                dish = dishes[index],
                                opening = openingDish == dishes[index].recipeId,
                                onOpen = { onOpenRecipe(dishes[index].recipeId) },
                                onCook = onCookDish?.let { cook -> { scope.launch { model.cookDish(dishes[index], cook) } } },
                            )
                        }
                    }
                }
            }
            message?.let { text ->
                Toast(text, onDismiss = model::dismissMessage, modifier = Modifier.align(Alignment.TopCenter))
            }
        }
    }

    if (scheduling) scheduleSheet?.invoke(meal.name, model::schedule) { scheduling = false }
}

@Composable
private fun CookMealButton(onClick: () -> Unit) {
    val shape = RoundedCornerShape(WF.radius.md)
    // Hand-rolled: the shared CTA labels its fill in white, which disappears on `ink` in dark.
    Text(
        "👨‍🍳 Cook meal",
        Modifier
            .padding(top = 12.dp)
            .fillMaxWidth()
            .clip(shape)
            .background(WF.colors.ink)
            .clickable(onClick = onClick)
            .padding(vertical = 11.dp),
        style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.Bold),
        color = WF.colors.onInk,
        textAlign = TextAlign.Center,
    )
}

/**
 * The plate-level shopping claim.
 *
 * Counts dedupe shared ingredients across dishes — two dishes both wanting mayonnaise is
 * ONE thing to buy. With the pantry off there is no on-hand claim to make at all, which is
 * why a null `onHand` renders nothing rather than "0 on hand".
 */
@Composable
private fun PlateShopping(meal: MealDTO) {
    val onHand = meal.onHand
    when {
        onHand == null && meal.toBuy == 0 -> Unit
        meal.toBuy == 0 && onHand != null && onHand.total > 0 ->
            Text(
                "✓ Everything for this meal is on hand",
                Modifier.padding(top = 8.dp),
                style = WF.type.label,
                color = WF.colors.success,
            )
        meal.toBuy > 0 ->
            Column(Modifier.padding(top = 8.dp), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                Text("${meal.toBuy} to buy", style = WF.type.label, color = WF.colors.ink)
                // A bare count names nothing — the plate carries the actual shopping.
                Text(
                    meal.toBuyNames.joinToString(", "),
                    style = WF.type.caption,
                    color = WF.colors.ink3,
                    maxLines = 3,
                    overflow = TextOverflow.Ellipsis,
                )
            }
    }
}

@Composable
private fun PlateDishRow(dish: MealDishDTO, opening: Boolean, onOpen: () -> Unit, onCook: (() -> Unit)?) {
    WaffledCard(Modifier.alpha(if (opening) 0.5f else 1f), padding = 12.dp) {
        Row(
            Modifier.fillMaxWidth().clickable(onClick = onOpen),
            horizontalArrangement = Arrangement.spacedBy(11.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Box(
                Modifier
                    .size(46.dp)
                    .clip(RoundedCornerShape(11.dp))
                    .background(remember(dish.category) { RecipeGradient.brush(dish.category) }),
                contentAlignment = Alignment.Center,
            ) {
                Text(dish.emoji ?: RecipeGradient.emoji(dish.category), style = TextStyle(fontSize = 20.sp))
            }
            Column(Modifier.weight(1f)) {
                Text(
                    dish.displayTitle,
                    style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
                    color = WF.colors.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    dish.totalMinutes?.takeIf { it > 0 }?.let {
                        Text("🕐 ${MealsFormat.hoursMinutes(it)}", style = WF.type.caption, color = WF.colors.ink3)
                    }
                    when (val stock = DishStock.of(dish)) {
                        DishStock.Unknown -> Unit
                        DishStock.AllOnHand -> Text(
                            "✓ all on hand",
                            style = TextStyle(fontSize = 11.sp, fontWeight = FontWeight.Bold),
                            color = WF.colors.success,
                        )
                        is DishStock.ToBuy -> PlanTag("${stock.count} to buy")
                    }
                    dish.cook?.name?.let {
                        Text("👩‍🍳 $it", style = WF.type.caption, color = WF.colors.ink3)
                    }
                }
            }
            if (onCook != null) {
                Row(
                    Modifier
                        .clip(RoundedCornerShape(WF.radius.pill))
                        .background(WF.colors.primary)
                        .clickable(onClick = onCook)
                        .padding(horizontal = 11.dp, vertical = 7.dp),
                    horizontalArrangement = Arrangement.spacedBy(4.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    // White is right here: coral stays saturated in both themes.
                    Icon(Icons.Filled.LocalFireDepartment, null, tint = Color.White, modifier = Modifier.size(12.dp))
                    Text(
                        "Cook",
                        style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Bold),
                        color = Color.White,
                    )
                }
            }
        }
    }
}

/** A transient confirmation, on the solid ink fill. */
@Composable
private fun Toast(text: String, onDismiss: () -> Unit, modifier: Modifier = Modifier) {
    LaunchedEffect(text) {
        kotlinx.coroutines.delay(4000)
        onDismiss()
    }
    Text(
        text,
        modifier = modifier
            .padding(top = 8.dp)
            .clip(RoundedCornerShape(WF.radius.pill))
            .background(WF.colors.ink)
            .clickable(onClick = onDismiss)
            .padding(horizontal = 14.dp, vertical = 10.dp),
        style = WF.type.label,
        color = WF.colors.onInk,
    )
}
