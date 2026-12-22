package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.SearchPick
import app.waffled.core.design.SearchPickRow
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.WaffledPageBar
import app.waffled.core.design.WaffledPillSwitch
import app.waffled.core.design.WaffledTextField
import app.waffled.core.food.CollectionDTO
import app.waffled.core.food.CookbookFilterOptions
import app.waffled.core.food.MealPool

private enum class PoolSource(val label: String, val search: String?) {
    Tag("Tag", "Search tags"),
    Collection("Collection", "Search collections"),
    Recipes("Hand-picked", null),
}

/**
 * Where a pool draws from: a tag, a collection, or recipes picked by hand. [names] are the
 * titles already known for [initial]'s recipes.
 */
@Composable
internal fun PoolEditorSheet(
    role: SlotRole,
    initial: MealPool?,
    names: Map<String, String>,
    model: MealBuilderModel,
    library: RecipesModel?,
    onDismiss: () -> Unit,
    onSave: (MealPool) -> Unit,
) {
    val state by model.state.collectAsStateWithLifecycle()
    var source by rememberSaveable {
        mutableStateOf(
            when (initial) {
                is MealPool.Collection -> PoolSource.Collection
                is MealPool.Recipes -> PoolSource.Recipes
                else -> PoolSource.Tag
            },
        )
    }
    var tag by rememberSaveable { mutableStateOf((initial as? MealPool.Tag)?.tag) }
    var collectionId by rememberSaveable { mutableStateOf((initial as? MealPool.Collection)?.id) }
    var picked by rememberSaveable { mutableStateOf(ArrayList((initial as? MealPool.Recipes)?.ids.orEmpty())) }
    var query by rememberSaveable { mutableStateOf("") }
    var picking by rememberSaveable { mutableStateOf(false) }
    var asked by remember { mutableStateOf(false) }

    val recipes = library?.state?.collectAsStateWithLifecycle()?.value?.recipes.orEmpty()
    LaunchedEffect(Unit) {
        model.loadPoolChoices()
        // Without the server's list, the tags of the recipes it did send are better than none.
        if (model.state.value.tagOptions == null) library?.load()
        asked = true
    }
    LaunchedEffect(source) { if (source == PoolSource.Recipes && recipes.isEmpty()) library?.load() }

    // Pinned to what the pool drew from on opening, so a tap doesn't jump that row to the top.
    val pinnedTag = remember { (initial as? MealPool.Tag)?.tag }
    val tags = remember(state.tagOptions, recipes, asked) {
        val options = state.tagOptions
            ?: CookbookFilterOptions(tags = recipes.flatMap { it.tags.orEmpty() }).takeIf { asked }
        options?.let { MealTemplate.tagChoices(it, pinnedTag) }
    }
    val titles = remember(names, recipes) { names + recipes.associate { it.id to it.title } }
    val pool = when (source) {
        PoolSource.Tag -> tag?.let(MealPool::Tag)
        PoolSource.Collection -> collectionId?.let(MealPool::Collection)
        PoolSource.Recipes -> picked.takeIf { it.isNotEmpty() }?.let { MealPool.Recipes(it.toList()) }
    }

    CookbookPageDialog(onBack = onDismiss) {
        WaffledPageBar("Shuffle a ${role.label.lowercase()}", onBack = null, sideRoom = 120.dp) {
            CookbookBarAction("Cancel", onClick = onDismiss)
            CookbookBarAction("Save", strong = true, enabled = pool != null) {
                pool?.let(onSave)
                onDismiss()
            }
        }
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.TopCenter) {
            Column(Modifier.widthIn(max = 640.dp).fillMaxSize()) {
                WaffledPillSwitch(
                    PoolSource.entries.map { it to it.label },
                    source,
                    Modifier.align(Alignment.CenterHorizontally).padding(vertical = 8.dp),
                ) {
                    source = it
                    query = ""
                }
                source.search?.let { hint ->
                    WaffledTextField(
                        query, { query = it },
                        Modifier.padding(horizontal = 16.dp, vertical = 6.dp),
                        placeholder = hint,
                        fill = WF.colors.panel,
                    )
                }
                LazyColumn(Modifier.weight(1f), contentPadding = PaddingValues(start = 16.dp, end = 16.dp, bottom = 24.dp)) {
                    when (source) {
                        PoolSource.Tag -> choices(
                            all = tags,
                            header = tag?.let { "Tag · $it" },
                            query = query,
                            noun = "tags",
                            none = "No recipes have tags yet.",
                            footer = "Each night draws from every recipe with this tag, including ones you add later.",
                            key = { it },
                            label = { it },
                            isPinned = { it.equals(pinnedTag, ignoreCase = true) },
                            isChosen = { it.equals(tag, ignoreCase = true) },
                        ) { tag = it }

                        PoolSource.Collection -> choices(
                            all = state.collections ?: emptyList<CollectionDTO>().takeIf { asked },
                            header = state.collections?.firstOrNull { it.id == collectionId }?.let { "Collection · ${it.name}" },
                            query = query,
                            noun = "collections",
                            none = "No collections yet. Make one from the Cookbook.",
                            footer = null,
                            key = { it.id },
                            label = { it.name },
                            row = { "${it.emoji ?: "📁"}  ${it.name}" },
                            isPinned = { it.id == (initial as? MealPool.Collection)?.id },
                            isChosen = { it.id == collectionId },
                        ) { collectionId = it.id }

                        PoolSource.Recipes -> handPicked(
                            picked, titles,
                            onAdd = { picking = true }.takeIf { library != null },
                            onRemove = { id -> picked = ArrayList(picked - id) },
                        )
                    }
                }
            }
        }
        if (picking && library != null) {
            RecipePickerSheet(
                model = library,
                title = "Add to the pool",
                onDismiss = { picking = false },
                onPickRecipe = { if (it.id !in picked) picked = ArrayList(picked + it.id) },
            )
        }
    }
}

/** A searchable single choice. [all] is null while it loads. */
private fun <T> LazyListScope.choices(
    all: List<T>?,
    header: String?,
    query: String,
    noun: String,
    none: String,
    footer: String?,
    key: (T) -> String,
    label: (T) -> String,
    row: (T) -> String = label,
    isPinned: (T) -> Boolean,
    isChosen: (T) -> Boolean,
    onPick: (T) -> Unit,
) {
    if (header != null) item("header") { SectionLabel(header, Modifier.padding(start = 16.dp, top = 8.dp, bottom = 6.dp)) }
    if (all == null) {
        item("loading") { WaffledLoading(top = 24.dp) }
        return
    }
    val shown = SearchPick.ordered(all, query, label, isPinned)
    if (shown.isEmpty()) item("none") { QuietLine(if (all.isEmpty()) none else SearchPick.emptyText(noun, query)) }
    items(shown, key = { "choice:" + key(it) }) { SearchPickRow(row(it), isChosen(it)) { onPick(it) } }
    if (footer != null) item("footer") { QuietLine(footer) }
}

private fun LazyListScope.handPicked(
    picked: List<String>,
    titles: Map<String, String>,
    onAdd: (() -> Unit)?,
    onRemove: (String) -> Unit,
) {
    items(picked, key = { "pick:$it" }) { id ->
        val title = titles[id] ?: "Recipe"
        Row(
            Modifier.fillMaxWidth().heightIn(min = 48.dp).padding(start = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text(title, Modifier.weight(1f), style = WF.type.size(16.sp), color = WF.colors.ink)
            IconButton({ onRemove(id) }) {
                Icon(Icons.Filled.Close, "Take $title out of the pool", Modifier.size(18.dp), tint = WF.colors.ink3)
            }
        }
    }
    if (onAdd != null) {
        item("add") {
            Row(
                Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(WF.radius.md))
                    .background(WF.colors.card2)
                    .clickable(role = Role.Button, onClick = onAdd)
                    .heightIn(min = 48.dp)
                    .padding(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Filled.Add, null, Modifier.size(18.dp), tint = WF.colors.primary)
                Text("Add a recipe", style = WF.type.size(15.sp, FontWeight.SemiBold), color = WF.colors.ink2)
            }
        }
    }
    item("hint") {
        QuietLine(
            if (picked.isEmpty()) "Add the recipes this slot can draw from."
            else "Tap ✕ to take a recipe out of the pool.",
        )
    }
}

@Composable
private fun QuietLine(text: String) = Text(
    text,
    Modifier.padding(horizontal = 16.dp, vertical = 10.dp),
    style = WF.type.bodySmall,
    color = WF.colors.ink3,
)
