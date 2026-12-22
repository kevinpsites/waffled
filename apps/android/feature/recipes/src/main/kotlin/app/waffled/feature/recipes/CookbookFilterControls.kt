package app.waffled.feature.recipes

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.size
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import app.waffled.core.design.SegmentedRow
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledFilterPill

/** Course / Cuisine / Tags / Rating, shared by the home and the browse grid. Draws into a row. */
@Composable
internal fun CookbookFilterMenus(filters: CookbookFilters, facets: CookbookFacets, onFilters: (CookbookFilters) -> Unit) {
    FacetMenu("Course", facets.courses, filters.course) { onFilters(filters.copy(course = it)) }
    FacetMenu("Cuisine", facets.cuisines, filters.cuisine) { onFilters(filters.copy(cuisine = it)) }
    FacetMenu("Tags", facets.tags, filters.tag) { onFilters(filters.copy(tag = it)) }
    CookbookMenuPill(
        text = filters.minTaste?.let { "$it★+" } ?: "Rating",
        options = RATINGS,
        selected = filters.minTaste,
        active = filters.minTaste != null,
    ) { onFilters(filters.copy(minTaste = it)) }
}

private val RATINGS: List<Pair<Int?, String>> = listOf<Pair<Int?, String>>(null to "Any rating") +
    (5 downTo 2).map { it to if (it == 5) "★★★★★ taste" else "${"★".repeat(it)} taste and up" }

@Composable
private fun FacetMenu(label: String, values: List<String>, value: String?, onSelect: (String?) -> Unit) {
    if (values.isEmpty()) return
    val options = remember(label, values) {
        listOf<Pair<String?, String>>(null to "Any ${label.lowercase()}") + values.map { it to CookbookFormat.capitalized(it) }
    }
    val text = value?.let { if (label == "Tags") it else CookbookFormat.capitalized(it) } ?: label
    CookbookMenuPill(text, options, value, active = value != null, onSelect = onSelect)
}

/** A filter pill that opens a single-choice menu. */
@Composable
internal fun <T> CookbookMenuPill(
    text: String,
    options: List<Pair<T, String>>,
    selected: T,
    active: Boolean = false,
    icon: ImageVector? = null,
    onSelect: (T) -> Unit,
) {
    var open by remember { mutableStateOf(false) }
    Box {
        WaffledFilterPill(text, active = active, icon = icon) { open = true }
        DropdownMenu(open, onDismissRequest = { open = false }) {
            options.forEach { (value, label) ->
                CookbookMenuItem(label, chosen = value == selected) { open = false; onSelect(value) }
            }
        }
    }
}

@Composable
internal fun CookbookMenuItem(label: String, chosen: Boolean = false, icon: ImageVector? = null, onClick: () -> Unit) {
    DropdownMenuItem(
        text = { Text(label, style = WF.type.body, color = WF.colors.ink) },
        onClick = onClick,
        modifier = Modifier.semantics { if (chosen) selected = true },
        leadingIcon = icon?.let { { Icon(it, null, Modifier.size(20.dp), tint = WF.colors.primary) } },
        trailingIcon = if (chosen) ({ Icon(Icons.Filled.Check, null, Modifier.size(18.dp), tint = WF.colors.primary) }) else null,
    )
}

/** Offered only while there is something to clear; a picker's own lock doesn't count. */
@Composable
internal fun CookbookClearPill(filters: CookbookFilters, locked: CookbookFilters.Kind?, onFilters: (CookbookFilters) -> Unit) {
    if (!filters.isNarrowed(locked)) return
    WaffledFilterPill("Clear", icon = Icons.Filled.Close, chevron = false) { onFilters(filters.cleared(locked)) }
}

/** Everything / Recipes / Meals. */
@Composable
internal fun CookbookTypePicker(type: CookbookFilters.Kind, modifier: Modifier = Modifier, onType: (CookbookFilters.Kind) -> Unit) {
    val kinds = CookbookFilters.Kind.entries
    SegmentedRow(kinds.map { it.label }, kinds.indexOf(type), { onType(kinds[it]) }, modifier)
}
