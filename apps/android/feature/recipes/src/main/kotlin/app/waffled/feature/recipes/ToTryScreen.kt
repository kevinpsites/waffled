package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Chat
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Edit
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material.icons.outlined.Delete
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.PhotoCamera
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.CollageTile
import app.waffled.core.design.DismissibleErrorBanner
import app.waffled.core.design.FoodTile
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledActionPill
import app.waffled.core.design.WaffledCard
import app.waffled.core.design.WaffledEmptyState
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.WaffledPageBar
import kotlinx.coroutines.launch

/** How a quick capture opens the recipe editor. */
enum class ToTryCapture { Photo, Describe, Type }

/**
 * The To try shelf in full: quick capture, then recipes cooked once waiting on a decision,
 * then ones not cooked yet.
 *
 * [onPlan] opens the schedule sheet; [onEdit] opens the editor with "Save to To try" off, so
 * saving keeps the recipe. Pass [onBack] null when the host draws its own back row.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ToTryScreen(
    model: ToTryModel,
    kiosk: Boolean,
    onPlan: (RecipeSummary) -> Unit,
    onEdit: (RecipeDetailDTO) -> Unit,
    onOpenRecipe: (RecipeSummary) -> Unit,
    onCapture: (ToTryCapture) -> Unit,
    onBack: (() -> Unit)?,
    modifier: Modifier = Modifier,
) {
    val state by model.state.collectAsStateWithLifecycle()
    val scope = rememberCoroutineScope()
    var refreshing by remember { mutableStateOf(false) }
    /** The id and title being discarded. */
    var discarding by rememberSaveable { mutableStateOf<List<String>?>(null) }

    LaunchedEffect(model) { model.load() }
    LaunchedEffect(model) { model.loadIngest() }
    LaunchedEffect(model) { model.changes.collect { model.load() } }

    Column(
        modifier
            .fillMaxSize()
            .background(WF.colors.canvas)
            .then(if (kiosk) Modifier.recalculateWindowInsets().navigationBarsPadding() else Modifier),
    ) {
        if (onBack != null) WaffledPageBar(null, onBack)
        PullToRefreshBox(
            isRefreshing = refreshing,
            onRefresh = {
                refreshing = true
                scope.launch {
                    try { model.load() } finally { refreshing = false }
                }
            },
            modifier = Modifier.fillMaxSize(),
        ) {
            LazyColumn(
                Modifier.align(Alignment.TopCenter).widthIn(max = 760.dp).fillMaxSize(),
                contentPadding = PaddingValues(
                    start = 20.dp, end = 20.dp, top = 16.dp,
                    bottom = if (kiosk) 24.dp else WF.spacing.tabBarClearance,
                ),
                verticalArrangement = Arrangement.spacedBy(10.dp),
            ) {
                item("title") {
                    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        SectionLabel("Cookbook")
                        Text("To try", style = WF.type.serif(30.sp), color = WF.colors.ink)
                    }
                }
                state.message?.let { item("message") { DismissibleErrorBanner(it, model::dismissMessage) } }
                item("capture") { CaptureRow(state.ingest, onCapture) }
                when {
                    state.isEmpty && state.loading -> item("loading") { WaffledLoading() }
                    state.isEmpty && state.failed -> item("failed") {
                        WaffledEmptyState("⚠️", "Couldn't load To try", message = "Pull to try again.", top = 24.dp)
                    }
                    state.isEmpty -> item("empty") {
                        WaffledEmptyState(
                            "🧪",
                            "Nothing to try yet",
                            message = "Save a recipe you want to try and it waits here until you've cooked it and decided to keep it.",
                            top = 24.dp,
                        )
                    }
                }
                if (state.decide.isNotEmpty()) {
                    item("decide") { SectionLabel("Cooked · decide", Modifier.padding(top = 8.dp)) }
                    items(state.decide, key = { "recipe:${it.card.id}" }) { row ->
                        val id = row.card.id
                        val idle = state.busy != id
                        ToTryRow(row, Modifier.animateItem(), { onOpenRecipe(row.card.summary) }) {
                            WaffledActionPill("Keep", icon = Icons.Filled.Check, compact = true, enabled = idle) {
                                scope.launch { model.keep(id) }
                            }
                            WaffledActionPill("Edit, then keep", icon = Icons.Filled.Edit, compact = true, enabled = idle) {
                                scope.launch { model.detail(id)?.let(onEdit) }
                            }
                            WaffledActionPill("Discard", icon = Icons.Outlined.Delete, compact = true, enabled = idle) {
                                discarding = arrayListOf(id, row.card.title)
                            }
                        }
                    }
                }
                if (state.notCooked.isNotEmpty()) {
                    item("notCooked") {
                        SectionLabel("Not cooked yet · ${state.notCooked.size}", Modifier.padding(top = 8.dp))
                    }
                    items(state.notCooked, key = { "recipe:${it.card.id}" }) { row ->
                        ToTryRow(row, Modifier.animateItem(), { onOpenRecipe(row.card.summary) }) {
                            if (row.planned != null) Planned(row.planned)
                            else WaffledActionPill("Plan", icon = Icons.Outlined.CalendarMonth, compact = true) {
                                onPlan(row.card.summary)
                            }
                        }
                    }
                }
            }
        }
    }

    discarding?.let { (id, title) ->
        AlertDialog(
            onDismissRequest = { discarding = null },
            containerColor = WF.colors.card,
            title = { Text("Discard $title?", style = WF.type.sectionTitle, color = WF.colors.ink) },
            text = { Text("It's deleted from your cookbook.", style = WF.type.body, color = WF.colors.ink2) },
            confirmButton = {
                TextButton({ discarding = null; scope.launch { model.discard(id) } }) {
                    Text("Discard", color = WF.colors.danger, fontWeight = FontWeight.SemiBold)
                }
            },
            dismissButton = { TextButton({ discarding = null }) { Text("Cancel", color = WF.colors.ink2) } },
        )
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CaptureRow(ingest: RecipeIngestConfig, onCapture: (ToTryCapture) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        SectionLabel("Quick capture")
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            if (ingest.vision) {
                WaffledActionPill("Photo", icon = Icons.Outlined.PhotoCamera) { onCapture(ToTryCapture.Photo) }
            }
            if (ingest.text) {
                WaffledActionPill("Describe", icon = Icons.AutoMirrored.Outlined.Chat) { onCapture(ToTryCapture.Describe) }
            }
            WaffledActionPill("Type it in", icon = Icons.Outlined.EditNote) { onCapture(ToTryCapture.Type) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ToTryRow(row: ToTryModel.Row, modifier: Modifier, onOpen: () -> Unit, actions: @Composable () -> Unit) {
    val card = row.card
    WaffledCard(modifier, padding = 12.dp) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            Row(
                Modifier.fillMaxWidth().clip(RoundedCornerShape(WF.radius.md)).clickable(role = Role.Button, onClick = onOpen),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                FoodTile(
                    CollageTile(card.emoji, card.imageUrl, card.course),
                    Modifier.size(56.dp).clip(RoundedCornerShape(WF.radius.md)).clearAndSetSemantics { },
                    emojiSize = 28.dp,
                )
                Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                    Text(
                        card.title,
                        style = WF.type.serif(17.sp),
                        color = WF.colors.ink,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                    Text(row.line, style = WF.type.size(12.5.sp), color = WF.colors.ink2, maxLines = 1)
                }
            }
            FlowRow(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) { actions() }
        }
    }
}

@Composable
private fun Planned(label: String) = Row(
    horizontalArrangement = Arrangement.spacedBy(6.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    Icon(Icons.Outlined.CalendarMonth, null, Modifier.size(16.dp), tint = WF.colors.ink2)
    Text(label, style = WF.type.size(13.sp, FontWeight.SemiBold), color = WF.colors.ink2)
}
