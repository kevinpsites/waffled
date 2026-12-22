package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.CollageTile
import app.waffled.core.design.FoodTile
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledActionPill
import app.waffled.core.design.WaffledIconButton
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.WaffledTextField
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.FoodApi
import app.waffled.core.food.RecipePairingsDTO
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** Edit "Pairs well with". Done saves the whole list; the close button discards the edits. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun EditPairingsSheet(
    food: FoodApi,
    recipeId: String,
    recipeTitle: String,
    pairings: RecipePairingsDTO,
    onSaved: (RecipePairingsDTO) -> Unit,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var draft by rememberSaveable(recipeId, stateSaver = PairingDraftSaver) {
        mutableStateOf(PairingDraft.of(recipeId, pairings.pairings))
    }
    var query by rememberSaveable { mutableStateOf("") }
    var results by remember { mutableStateOf(emptyList<CookbookRecipeCard>()) }
    var searching by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var failed by rememberSaveable { mutableStateOf(false) }
    val search = query.trim()

    LaunchedEffect(search) {
        if (search.isEmpty()) {
            results = emptyList()
            searching = false
            return@LaunchedEffect
        }
        searching = true
        delay(250)
        results = try {
            food.cookbookBrowse(listOf("set" to "recipes", "q" to search)).items.filterIsInstance<CookbookRecipeCard>()
        } catch (e: CancellationException) {
            throw e
        } catch (_: Exception) {
            emptyList()
        }
        searching = false
    }

    fun done() {
        if (saving) return
        if (!draft.isDirty) return onDismiss()
        saving = true
        failed = false
        scope.launch {
            // The page hears of a save even when this sheet was swiped away meanwhile.
            val saved = withContext(NonCancellable) {
                runCatching { food.savePairings(recipeId, draft.body()) }.getOrNull()?.also(onSaved)
            }
            ensureActive()
            saving = false
            if (saved == null) failed = true else onDismiss()
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        // A stray swipe can't throw the edits away; the close button says it will.
        sheetState = rememberModalBottomSheetState(
            skipPartiallyExpanded = true,
            confirmValueChange = { it != SheetValue.Hidden || (!draft.isDirty && !saving) },
        ),
        containerColor = WF.colors.card,
    ) {
        Column(Modifier.fillMaxWidth()) {
            LazyColumn(Modifier.weight(1f, fill = false).padding(horizontal = 24.dp)) {
                item(key = "head") {
                    Row(Modifier.padding(bottom = 6.dp), verticalAlignment = Alignment.CenterVertically) {
                        Text("Pairs well with", Modifier.weight(1f), style = WF.type.serif(26.sp, FontWeight.Bold), color = WF.colors.ink)
                        WaffledIconButton(Icons.Filled.Close, if (draft.isDirty) "Discard changes" else "Close") { if (!saving) onDismiss() }
                    }
                    Text(
                        "Shown as suggestions when you build a meal around $recipeTitle. Nothing is added to a meal until you pick it.",
                        style = WF.type.size(14.sp),
                        color = WF.colors.ink2,
                    )
                    SectionLabel("Your pairings", Modifier.padding(top = 22.dp))
                    if (draft.items.isEmpty()) {
                        Text(
                            "Nothing paired yet. Search below for a recipe, or add a tag like “Green veg”.",
                            Modifier.padding(vertical = 8.dp),
                            style = WF.type.size(14.sp),
                            color = WF.colors.ink3,
                        )
                    }
                }
                items(draft.items, key = { "paired:${it.id}" }) { item ->
                    PairingRow(
                        card = (item as? PairingDraft.Item.Recipe)?.card,
                        title = when (item) {
                            is PairingDraft.Item.Recipe -> item.card.title
                            is PairingDraft.Item.Tag -> item.tag
                        },
                        subtitle = when (item) {
                            is PairingDraft.Item.Recipe ->
                                "Recipe · ${(item.card.course ?: "main").replaceFirstChar(Char::uppercase)}"
                            is PairingDraft.Item.Tag -> "Tag · any recipe tagged ${item.tag.lowercase()}"
                        },
                    ) {
                        WaffledIconButton(Icons.Filled.Close, "Remove", size = 40.dp) { draft = draft.removing(item.id) }
                    }
                }
                item(key = "search") {
                    WaffledTextField(
                        query,
                        { query = it },
                        Modifier.padding(vertical = 18.dp),
                        placeholder = "Add a recipe or a tag…",
                        minHeight = 50.dp,
                        fill = WF.colors.card2,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(
                            onDone = {
                                if (results.isEmpty() && draft.tagOffer(query) != null) {
                                    draft = draft.addingTag(query)
                                    query = ""
                                } else {
                                    defaultKeyboardAction(ImeAction.Done)
                                }
                            },
                        ),
                    )
                }
                if (search.isEmpty()) {
                    suggestions(draft, pairings.suggestions) { draft = draft.adding(it) }
                } else {
                    draft.tagOffer(query)?.let { tag ->
                        item(key = "tag") {
                            PairingRow(null, "Add tag “$tag”", "Any recipe tagged ${tag.lowercase()} goes with this") {
                                AddPairingButton { draft = draft.addingTag(tag); query = "" }
                            }
                        }
                    }
                    val found = draft.available(results).take(12)
                    if (searching && found.isEmpty()) item(key = "searching") { WaffledLoading(top = 12.dp) }
                    items(found, key = { "found:${it.id}" }) { card ->
                        PairingRow(card, card.title, RecipeDetailCopy.cardMeta(card)) {
                            AddPairingButton { draft = draft.adding(card); query = "" }
                        }
                    }
                }
            }
            Row(
                Modifier.fillMaxWidth().padding(horizontal = 24.dp, vertical = 12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.weight(1f)) { if (failed) SheetError("Couldn’t save your pairings. Try again.") }
                WaffledActionPill(if (saving) "Saving…" else "Done", prominent = true, enabled = !saving) { done() }
            }
        }
    }
}

private val PairingDraftSaver = Saver<PairingDraft, String>(save = { it.saved() }, restore = { PairingDraft.restore(it) })

private fun LazyListScope.suggestions(draft: PairingDraft, all: List<CookbookRecipeCard>, onAdd: (CookbookRecipeCard) -> Unit) {
    val offered = draft.available(all)
    if (offered.isEmpty()) return
    item(key = "before") { SectionLabel("Cooked with it before") }
    items(offered, key = { "before:${it.id}" }) { card ->
        val covered = draft.coveredBy(card)?.let { " · already covered by $it" }.orEmpty()
        PairingRow(card, card.title, "On the same night before$covered") { AddPairingButton { onAdd(card) } }
    }
}

/** A null [card] draws the tag glyph instead of a picture. */
@Composable
private fun PairingRow(card: CookbookRecipeCard?, title: String, subtitle: String, action: @Composable () -> Unit) {
    Row(
        Modifier.fillMaxWidth().padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        val thumb = Modifier.size(52.dp).clip(RoundedCornerShape(WF.radius.sm))
        if (card == null) {
            Box(thumb.background(WF.colors.panel), contentAlignment = Alignment.Center) {
                Icon(Icons.AutoMirrored.Outlined.Label, null, tint = WF.colors.ink2)
            }
        } else {
            FoodTile(CollageTile(card.emoji, card.imageUrl, card.course), thumb, emojiSize = 26.dp)
        }
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                title,
                style = WF.type.size(16.sp, FontWeight.SemiBold),
                color = WF.colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            Text(subtitle, style = WF.type.bodySmall, color = WF.colors.ink2, maxLines = 2, overflow = TextOverflow.Ellipsis)
        }
        action()
    }
    HorizontalDivider(color = WF.colors.hair)
}

@Composable
private fun AddPairingButton(onClick: () -> Unit) =
    WaffledActionPill("Add", icon = Icons.Filled.Add, compact = true, onClick = onClick)
