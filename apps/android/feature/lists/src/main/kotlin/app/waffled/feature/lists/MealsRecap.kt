package app.waffled.feature.lists

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.Restore
import androidx.compose.material.icons.filled.Sync
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.SegmentedRow
import app.waffled.core.design.WF
import app.waffled.core.design.colorFromHex
import app.waffled.core.design.wfField
import app.waffled.core.model.WaffledDates
import java.time.LocalDate
import java.time.ZoneId

/** What the week's-meals card shows — the pure half of [MealsRecapPanel]. */
internal object MealsRecap {

    private val ORDER = listOf("breakfast", "lunch", "dinner", "snack")
    private val EMOJI = mapOf("breakfast" to "🍳", "lunch" to "🥪", "dinner" to "🍽️", "snack" to "🍎")
    private val UTC: ZoneId = ZoneId.of("UTC")

    fun types(meals: List<GroceryBoardDTO.Meal>): List<String> =
        ORDER.filter { type -> meals.any { it.mealType == type } }

    fun effectiveType(selected: String, meals: List<GroceryBoardDTO.Meal>): String {
        val types = types(meals)
        return if (selected in types) selected else types.firstOrNull() ?: "dinner"
    }

    fun rows(type: String, meals: List<GroceryBoardDTO.Meal>): List<GroceryBoardDTO.Meal> =
        meals.filter { it.mealType == type }
            .sortedBy { it.date }
            .distinctBy { it.recipeId ?: it.id }

    fun emoji(meal: GroceryBoardDTO.Meal): String = meal.emoji ?: EMOJI[meal.mealType] ?: "🍽️"

    /** A calendar date has no timezone, so it is formatted in a fixed one. */
    fun weekday(iso: String): String {
        val day = runCatching { LocalDate.parse(iso.take(10)) }.getOrNull() ?: return ""
        return WaffledDates.formatter("EEE", UTC).format(day.atStartOfDay(UTC))
    }

    fun title(weekOffset: Int, weekStart: String): String = when (weekOffset) {
        0 -> "THIS WEEK’S MEALS"
        1 -> "NEXT WEEK’S MEALS"
        else -> "MEALS · ${groceryWeekLabel(weekOffset, weekStart).uppercase()}"
    }

    /** Starting over un-ticks only the week's own rows; hand-typed ones have no week. */
    fun canStartOver(items: List<ListItemDTO>): Boolean = items.any { it.checked && it.weekStart != null }

    fun dishCount(count: Int): String = if (count == 1) "1 dish" else "$count dishes"
}

/** A "By meal" section header: the kind pill, the name, and a plate's dish count. */
internal data class MealHeader(val tag: String?, val title: String, val dishes: String?, val color: String?) {
    companion object {
        fun of(group: MealGroup): MealHeader {
            group.meal?.let { m ->
                return MealHeader(
                    tag = m.mealType?.takeIf { it.isNotEmpty() }?.uppercase(),
                    title = m.title ?: "Meal",
                    dishes = m.recipes.size.takeIf { it > 0 }?.let { "· " + MealsRecap.dishCount(it) },
                    color = m.color,
                )
            }
            group.unscheduledMeal?.let { p ->
                return MealHeader("PLATE", p.name, null, p.color)
            }
            group.unscheduled?.let { r -> return MealHeader("UNSCHEDULED", r.title, null, r.color) }
            return MealHeader(null, "Staples & extras", null, null)
        }
    }
}

/**
 * The week's meals, with the two board-level actions. Both are server operations: Refresh
 * rebuilds the derived rows and keeps what was typed or ticked; Start over only un-ticks.
 */
@Composable
internal fun MealsRecapPanel(
    board: GroceryBoardDTO,
    title: String,
    canStartOver: Boolean,
    rebuilding: Boolean,
    onRebuild: () -> Unit,
    onStartOver: () -> Unit,
    onRemoveRecipe: (String) -> Unit,
    onRemoveMeal: (String) -> Unit,
    onOpenRecipe: ((id: String, title: String, emoji: String?) -> Unit)?,
    onOpenMeal: ((id: String, name: String) -> Unit)?,
) {
    var picked by remember { mutableStateOf("dinner") }
    val types = remember(board.meals) { MealsRecap.types(board.meals) }
    val type = MealsRecap.effectiveType(picked, board.meals)
    val rows = remember(board.meals, type) { MealsRecap.rows(type, board.meals) }

    Column(
        Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 6.dp)
            .wfField()
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            Text(
                title,
                style = WF.type.sectionLabel,
                color = WF.colors.ink3,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (canStartOver) {
                RecapAction(Icons.Filled.Restore, "Start over", WF.colors.ink2, onClick = onStartOver)
            }
            RecapAction(
                Icons.Filled.Sync,
                if (rebuilding) "Refreshing…" else "Refresh",
                WF.colors.ai,
                busy = rebuilding,
                onClick = onRebuild,
            )
        }

        if (types.size > 1) {
            SegmentedRow(
                options = types.map { it.replaceFirstChar(Char::uppercase) },
                selectedIndex = types.indexOf(type),
                onSelect = { picked = types[it] },
            )
        }

        for (meal in rows) {
            val mealId = meal.mealId
            val recipeId = meal.recipeId
            RecapRow(
                color = meal.color,
                day = MealsRecap.weekday(meal.date),
                title = meal.title ?: "—",
                emoji = MealsRecap.emoji(meal),
                onOpen = when {
                    mealId != null -> onOpenMeal?.let { open -> { open(mealId, meal.title ?: "Meal") } }
                    recipeId != null -> onOpenRecipe?.let { open -> { open(recipeId, meal.title ?: "Recipe", meal.emoji) } }
                    else -> null
                },
            )
        }

        if (board.unscheduledMeals.isNotEmpty() || board.unscheduled.isNotEmpty()) {
            if (rows.isNotEmpty()) HorizontalDivider(color = WF.colors.hair)
            Text("UNSCHEDULED", style = WF.type.sectionLabel, color = WF.colors.ink3)
            for (plate in board.unscheduledMeals) {
                RecapRow(
                    color = plate.color,
                    title = plate.name,
                    detail = MealsRecap.dishCount(plate.recipes.size),
                    emoji = "🍽️",
                    onRemove = { onRemoveMeal(plate.mealId) },
                    onOpen = onOpenMeal?.let { open -> { open(plate.mealId, plate.name) } },
                )
            }
            for (recipe in board.unscheduled) {
                RecapRow(
                    color = recipe.color,
                    title = recipe.title,
                    emoji = recipe.emoji ?: "🍽️",
                    onRemove = { onRemoveRecipe(recipe.recipeId) },
                    onOpen = onOpenRecipe?.let { open -> { open(recipe.recipeId, recipe.title, recipe.emoji) } },
                )
            }
        }
    }
}

@Composable
private fun RecapAction(
    icon: ImageVector,
    label: String,
    tint: androidx.compose.ui.graphics.Color,
    busy: Boolean = false,
    onClick: () -> Unit,
) {
    Row(
        Modifier.clickable(enabled = !busy, onClick = onClick).padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (busy) {
            CircularProgressIndicator(color = tint, strokeWidth = 1.5.dp, modifier = Modifier.size(12.dp))
        } else {
            Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(14.dp))
        }
        Text(label, style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.SemiBold), color = tint)
    }
}

@Composable
private fun RecapRow(
    color: String,
    title: String,
    emoji: String,
    onOpen: (() -> Unit)?,
    day: String? = null,
    detail: String? = null,
    onRemove: (() -> Unit)? = null,
) {
    val tint = colorFromHex(color) ?: WF.colors.ink3
    Row(
        Modifier.fillMaxWidth().then(if (onOpen != null) Modifier.clickable(onClick = onOpen) else Modifier),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        Box(Modifier.size(9.dp).background(tint, CircleShape))
        if (day != null) {
            Text(
                day,
                style = TextStyle(fontSize = 12.sp, fontWeight = FontWeight.Bold),
                color = WF.colors.ink3,
                modifier = Modifier.width(34.dp),
            )
        }
        Row(
            Modifier.weight(1f),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            Text(
                title,
                style = WF.type.label,
                color = WF.colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f, fill = false),
            )
            if (detail != null) Text(detail, style = WF.type.caption, color = WF.colors.ink3, maxLines = 1)
        }
        if (onRemove != null) {
            Icon(
                Icons.Filled.Cancel,
                contentDescription = "Remove $title from list",
                tint = WF.colors.ink3,
                modifier = Modifier.size(20.dp).clickable(onClick = onRemove),
            )
        }
        if (onOpen != null) {
            Icon(
                Icons.AutoMirrored.Filled.KeyboardArrowRight,
                contentDescription = null,
                tint = WF.colors.ink3,
                modifier = Modifier.size(16.dp),
            )
        }
        Box(Modifier.size(28.dp).background(tint.copy(alpha = 0.12f), CircleShape), contentAlignment = Alignment.Center) {
            Text(emoji, style = TextStyle(fontSize = 14.sp))
        }
    }
}
