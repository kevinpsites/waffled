package app.waffled.feature.lists

/** Which recipes and planned meals a grocery row comes from, and the board's counts line. */
object GroceryProvenance {
    /** [detail] is the recipes behind a combined row, on a second line. */
    data class Line(val text: String, val detail: String?)

    /**
     * One source names its recipe (or "Shrimp night · shuffled side" for a pick); several
     * say "Combined from N recipes". A hand-added row has none and says nothing.
     */
    fun line(sources: List<ListItemDTO.Source>?, pickRoles: Map<String, String>): Line? {
        val first = sources?.firstOrNull() ?: return null
        return when {
            sources.size > 1 ->
                Line("Combined from ${sources.size} recipes", sources.joinToString(" · ") { it.title })
            first.pick && first.mealTitle != null ->
                Line("${first.mealTitle} · shuffled ${pickRoles[first.recipeId] ?: "pick"}", null)
            else -> Line(first.title, null)
        }
    }

    /** The role of each night's shuffled pick, by recipe id. */
    fun pickRoles(meals: List<GroceryBoardDTO.Meal>): Map<String, String> = buildMap {
        for (meal in meals) for (dish in meal.recipes) if (dish.isPick) putIfAbsent(dish.recipeId, dish.role)
    }

    /** "from 4 planned meals · 3 of 17 checked" */
    fun header(meals: Int, checked: Int, total: Int): String? {
        if (meals == 0 && total == 0) return null
        val counts = "$checked of $total checked"
        return if (meals == 0) counts else "from $meals planned ${if (meals == 1) "meal" else "meals"} · $counts"
    }

    /** By meal: the night's dishes, its shuffled picks marked. */
    fun dishLine(meal: GroceryBoardDTO.Meal): String? = meal.recipes
        .mapNotNull { dish -> dish.title?.let { if (dish.isPick) "$it (this week’s pick)" else it } }
        .takeIf { it.isNotEmpty() }
        ?.joinToString(" · ")
}
