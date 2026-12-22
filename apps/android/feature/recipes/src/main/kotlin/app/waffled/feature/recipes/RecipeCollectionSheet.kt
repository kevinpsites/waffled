package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material.icons.filled.RadioButtonUnchecked
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.WaffledTextField
import app.waffled.core.food.FoodApi
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/**
 * Put a recipe in the family's collections. With a [recipeId] each tick saves at once; without
 * one the caller keeps the ids from [onChange] and saves them with the recipe.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun AddToCollectionSheet(
    food: FoodApi,
    recipeId: String?,
    recipeTitle: String,
    selected: List<String>,
    onChange: (List<String>) -> Unit,
    onDismiss: () -> Unit,
    onSaved: () -> Unit = {},
) {
    val scope = rememberCoroutineScope()
    val change by rememberUpdatedState(onChange)
    val saved by rememberUpdatedState(onSaved)
    val picker = remember(recipeId) { CollectionPicker(food, recipeId, selected, { change(it) }, { saved() }) }
    val state by picker.state.collectAsStateWithLifecycle()
    var naming by rememberSaveable { mutableStateOf(false) }
    var newName by rememberSaveable { mutableStateOf("") }

    LaunchedEffect(picker) { picker.load() }

    // A tick followed straight away by Done must still reach the server.
    fun write(work: suspend () -> Unit) {
        scope.launch { withContext(NonCancellable) { work() } }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = WF.colors.canvas,
    ) {
        Row(Modifier.padding(start = 20.dp, end = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("Add to collection", Modifier.weight(1f), style = WF.type.title, color = WF.colors.ink)
            TextButton(onClick = onDismiss) { Text("Done", style = WF.type.size(16.sp, FontWeight.SemiBold), color = WF.colors.primaryD) }
        }
        LazyColumn(Modifier.fillMaxWidth().padding(horizontal = 20.dp).padding(bottom = 20.dp)) {
            item(key = "intro") {
                Text(
                    "Collections hold recipes you group yourself. A recipe can be in many.",
                    Modifier.padding(top = 4.dp, bottom = 12.dp),
                    style = WF.type.bodySmall,
                    color = WF.colors.ink2,
                )
            }
            when {
                state.loading -> item(key = "loading") { WaffledLoading(Modifier.padding(bottom = 12.dp), top = 12.dp) }
                state.loadFailed -> item(key = "unreachable") { SheetError("Couldn’t load your collections. Try again.") }
                state.collections.isEmpty() -> item(key = "none") {
                    Text("No collections yet. Start one below.", style = WF.type.size(14.sp), color = WF.colors.ink2)
                }
            }
            items(state.collections, key = { "c:${it.id}" }) { c ->
                val on = c.id in state.selected
                Row(
                    Modifier
                        .fillMaxWidth()
                        .toggleable(on, role = Role.Checkbox) { write { picker.toggle(c.id) } }
                        .heightIn(min = 52.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Box(Modifier.size(36.dp).background(WF.colors.panel, CircleShape), contentAlignment = Alignment.Center) {
                        Text(c.emoji ?: "📁", style = WF.type.size(18.sp))
                    }
                    Text(c.name, Modifier.weight(1f), style = WF.type.size(16.sp), color = WF.colors.ink)
                    Icon(
                        if (on) Icons.Filled.CheckCircle else Icons.Filled.RadioButtonUnchecked,
                        null,
                        Modifier.size(24.dp),
                        tint = if (on) WF.colors.primary else WF.colors.ink3,
                    )
                }
                HorizontalDivider(color = WF.colors.hair)
            }
            item(key = "add") {
                Row(
                    Modifier.fillMaxWidth().clickable { newName = ""; naming = true }.heightIn(min = 52.dp),
                    horizontalArrangement = Arrangement.spacedBy(12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Icon(Icons.Filled.Add, null, tint = WF.colors.ink)
                    Text("New collection", style = WF.type.size(16.sp, FontWeight.SemiBold), color = WF.colors.ink)
                }
                if (state.failed) SheetError("Couldn’t update that collection. Try again.")
            }
        }
    }

    if (naming) {
        val focus = rememberInitialFocus()
        AlertDialog(
            onDismissRequest = { naming = false },
            containerColor = WF.colors.card,
            title = { Text("New collection", color = WF.colors.ink) },
            text = {
                androidx.compose.foundation.layout.Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    if (recipeTitle.isNotBlank()) Text("“$recipeTitle” goes in it.", color = WF.colors.ink2)
                    WaffledTextField(newName, { newName = it }, Modifier.focusRequester(focus), placeholder = "Name")
                }
            },
            confirmButton = {
                TextButton(
                    enabled = newName.isNotBlank(),
                    onClick = { naming = false; write { picker.create(newName) } },
                ) { Text("Create", color = if (newName.isBlank()) WF.colors.ink3 else WF.colors.primaryD) }
            },
            dismissButton = { TextButton(onClick = { naming = false }) { Text("Cancel", color = WF.colors.ink2) } },
        )
    }
}
