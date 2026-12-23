package app.waffled.feature.photos

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.recalculateWindowInsets
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Checklist
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Delete
import androidx.compose.material.icons.filled.Folder
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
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
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.disabled
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.core.design.KioskHeaderButton
import app.waffled.core.design.KioskPageHeader
import app.waffled.core.design.OnReturn
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledEmptyState
import app.waffled.core.design.WaffledLoading
import app.waffled.core.design.wfChip
import app.waffled.core.design.wfShadow1
import kotlinx.coroutines.launch

/**
 * The family photo wall — the port of iOS `PhotosView`.
 *
 * A grid under a title (two columns on a phone, as many as fit when [kiosk]), an album
 * filter, multi-select bulk move/delete, and the add + detail sheets. Photos are not a
 * PowerSync table, so the wall loads over REST on first appear, on pull-to-refresh, and
 * after every mutation.
 *
 * [slideshow] is the full-screen play-through of the photos on the wall. It is the kiosk
 * module's screensaver, so `app` passes it in; without it the Play control is absent.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun PhotosScreen(
    model: PhotosModel,
    modifier: Modifier = Modifier,
    onBack: (() -> Unit)? = null,
    slideshow: (@Composable (photos: List<PhotosApi.Photo>, onClose: () -> Unit) -> Unit)? = null,
    kiosk: Boolean = false,
) {
    val scope = rememberCoroutineScope()
    val snapshot by model.state.collectAsStateWithLifecycle()
    val failed by model.errorState.collectAsStateWithLifecycle()

    val rows = snapshot.value.orEmpty()
    val albums = remember(rows) { model.albums }

    var selectedAlbum by remember { mutableStateOf<String?>(null) }
    var detail by remember { mutableStateOf<PhotoRow?>(null) }
    var showAdd by remember { mutableStateOf(false) }
    var playing by remember { mutableStateOf(false) }

    // Multi-select bulk actions.
    var selecting by remember { mutableStateOf(false) }
    var selection by remember { mutableStateOf(emptySet<String>()) }
    var showMove by remember { mutableStateOf(false) }
    var showNewAlbum by remember { mutableStateOf(false) }
    var showDelete by remember { mutableStateOf(false) }
    var busy by remember { mutableStateOf(false) }

    // An album that disappeared (its last photo moved or deleted) must not keep
    // filtering. Derived rather than assigned, so this never writes state mid-composition.
    val activeAlbum = selectedAlbum?.takeIf { it in albums }
    val shown = remember(rows, activeAlbum) { model.shown(activeAlbum) }
    val allSelected = shown.isNotEmpty() && selection.size == shown.size

    fun exitSelection() {
        selecting = false
        selection = emptySet()
    }

    // Only a pull spins: a reload on return is silent.
    var refreshing by remember { mutableStateOf(false) }
    OnReturn { model.load() }

    // A photo deleted elsewhere can't stay selected, or the bulk action on it fails.
    LaunchedEffect(rows) {
        val ids = rows.mapTo(HashSet()) { it.id }
        selection = selection.filterTo(HashSet()) { it in ids }
    }

    Box(
        modifier
            .fillMaxSize()
            // In portrait the kiosk's own bar already covers the navigation bar.
            .then(if (kiosk) Modifier.recalculateWindowInsets() else Modifier)
            .background(WF.colors.canvas),
    ) {
        val navigationBar = WindowInsets.navigationBars.asPaddingValues().calculateBottomPadding()
        val bar = PhotosBar(
            selecting = selecting,
            allSelected = allSelected,
            canSelectAll = shown.isNotEmpty(),
            canSelect = rows.isNotEmpty(),
            onCancelSelection = { exitSelection() },
            onToggleSelectAll = {
                selection = if (allSelected) emptySet() else shown.map { it.id }.toSet()
            },
            onEnterSelection = { selecting = true; selection = emptySet() },
            onAdd = { showAdd = true },
            onBack = onBack,
            canPlay = shown.isNotEmpty(),
            onPlay = slideshow?.let { { playing = true } },
        )
        val spacing = if (kiosk) 14.dp else 12.dp
        Column(Modifier.fillMaxSize()) {
            if (kiosk) {
                PhotosKioskHeader(bar, Modifier.padding(horizontal = 28.dp).padding(top = 20.dp, bottom = 14.dp))
                if (albums.isNotEmpty()) {
                    AlbumFilter(
                        albums = albums,
                        selected = activeAlbum,
                        onSelect = { selectedAlbum = it },
                        modifier = Modifier.padding(horizontal = 28.dp).padding(bottom = 14.dp),
                    )
                }
            } else {
                PhotosTopBar(bar)
            }

            PullToRefreshBox(
                isRefreshing = refreshing,
                onRefresh = {
                    refreshing = true
                    scope.launch {
                        model.load()
                        refreshing = false
                    }
                },
                modifier = Modifier.fillMaxSize(),
            ) {
                LazyVerticalGrid(
                    // Three columns on a portrait tablet, four in landscape.
                    columns = if (kiosk) GridCells.Adaptive(210.dp) else GridCells.Fixed(2),
                    modifier = Modifier.fillMaxSize(),
                    contentPadding = if (kiosk) {
                        PaddingValues(start = 28.dp, end = 28.dp, bottom = 24.dp + navigationBar)
                    } else {
                        // Content scrolls UNDER the tab bar.
                        PaddingValues(start = 16.dp, end = 16.dp, top = 12.dp, bottom = WF.spacing.tabBarClearance)
                    },
                    horizontalArrangement = Arrangement.spacedBy(spacing),
                    verticalArrangement = Arrangement.spacedBy(spacing),
                ) {
                    if (albums.isNotEmpty() && !kiosk) {
                        item(span = { GridItemSpanFull }) {
                            AlbumFilter(
                                albums = albums,
                                selected = activeAlbum,
                                onSelect = { selectedAlbum = it },
                                modifier = Modifier.padding(bottom = 12.dp),
                            )
                        }
                    }

                    when {
                        rows.isEmpty() && !snapshot.loaded ->
                            item(span = { GridItemSpanFull }) { WaffledLoading(top = 48.dp) }

                        // Gated on the WHOLE wall, not the filtered slice — matching iOS.
                        // An album filter that matches nothing shows an empty grid, not a
                        // second empty state.
                        rows.isEmpty() -> item(span = { GridItemSpanFull }) {
                            WaffledEmptyState(
                                emoji = if (failed) "😕" else "📷",
                                title = if (failed) "Couldn’t load photos" else "No photos yet",
                                message = if (failed) {
                                    "Pull to refresh to try again."
                                } else {
                                    "Tap Add to upload your family’s moments."
                                },
                                top = 56.dp,
                            )
                        }

                        else -> items(shown, key = { it.id }) { row ->
                            PhotoTile(
                                row = row,
                                height = if (kiosk) 220.dp else 150.dp,
                                selecting = selecting,
                                selected = row.id in selection,
                                modifier = Modifier.clickable {
                                    if (selecting) {
                                        selection = if (row.id in selection) {
                                            selection - row.id
                                        } else {
                                            selection + row.id
                                        }
                                    } else {
                                        detail = row
                                    }
                                },
                            )
                        }
                    }
                }
            }
        }

        if (selecting) {
            SelectionBar(
                count = selection.size,
                busy = busy,
                onMove = { showMove = true },
                onDelete = { showDelete = true },
                modifier = Modifier
                    .align(Alignment.BottomCenter)
                    .padding(horizontal = if (kiosk) 28.dp else 16.dp)
                    // The tab bar is 64dp PLUS the navigation-bar inset, so iOS's flat 94pt
                    // would leave this untappable under 3-button navigation.
                    .then(
                        if (kiosk) Modifier.navigationBarsPadding().padding(bottom = 18.dp)
                        else Modifier.padding(bottom = WF.spacing.tabBarClearance),
                    ),
            )
        }
    }

    if (playing) slideshow?.invoke(shown.map { it.photo }) { playing = false }

    // ---- dialogs ----

    if (showMove) {
        MoveDialog(
            albums = albums,
            count = selection.size,
            onDismiss = { showMove = false },
            onNewAlbum = { showMove = false; showNewAlbum = true },
            onPick = { album ->
                showMove = false
                val ids = selection
                scope.launch {
                    busy = true
                    model.move(ids, album)
                    busy = false
                    exitSelection()
                }
            },
        )
    }

    if (showNewAlbum) {
        NewAlbumDialog(
            count = selection.size,
            onDismiss = { showNewAlbum = false },
            onConfirm = { name ->
                showNewAlbum = false
                val ids = selection
                scope.launch {
                    busy = true
                    model.move(ids, name)
                    busy = false
                    exitSelection()
                }
            },
        )
    }

    if (showDelete) {
        AlertDialog(
            onDismissRequest = { showDelete = false },
            title = { Text("Delete ${PhotosFormat.photoCount(selection.size)}?") },
            text = { Text("This removes them from your family wall.") },
            confirmButton = {
                TextButton(onClick = {
                    showDelete = false
                    val ids = selection
                    scope.launch {
                        busy = true
                        model.delete(ids)
                        busy = false
                        exitSelection()
                    }
                }) { Text("Delete", color = WF.colors.danger) }
            },
            dismissButton = {
                TextButton(onClick = { showDelete = false }) { Text("Cancel") }
            },
            containerColor = WF.colors.card,
            titleContentColor = WF.colors.ink,
            textContentColor = WF.colors.ink2,
        )
    }

    detail?.let { row ->
        PhotoDetailSheet(
            row = row,
            albumCount = row.memory?.let { model.countInAlbum(it) } ?: 0,
            albums = albums,
            api = model.api,
            // The sheets write straight through `model.api`, so the bus bump is ours.
            onChanged = { model.invalidate(); scope.launch { model.load() } },
            onDismiss = { detail = null },
        )
    }

    if (showAdd) {
        PhotoAddSheet(
            albums = albums,
            api = model.api,
            // The sheets write straight through `model.api`, so the bus bump is ours.
            onDone = { model.invalidate(); scope.launch { model.load() } },
            onDismiss = { showAdd = false },
        )
    }
}

/** A full-width row inside the grid — filters, spinners and the empty state span it. */
private val androidx.compose.foundation.lazy.grid.LazyGridItemSpanScope.GridItemSpanFull
    get() = androidx.compose.foundation.lazy.grid.GridItemSpan(maxLineSpan)

// ---------------------------------------------------------------------------
// Top bar
// ---------------------------------------------------------------------------

/** What the title bar offers, on either layout. Back and Play draw only when they are supplied. */
private class PhotosBar(
    val selecting: Boolean,
    val allSelected: Boolean,
    val canSelectAll: Boolean,
    val canSelect: Boolean,
    val onCancelSelection: () -> Unit,
    val onToggleSelectAll: () -> Unit,
    val onEnterSelection: () -> Unit,
    val onAdd: () -> Unit,
    val onBack: (() -> Unit)?,
    val canPlay: Boolean,
    val onPlay: (() -> Unit)?,
)

@Composable
private fun PhotosKioskHeader(bar: PhotosBar, modifier: Modifier = Modifier) {
    Row(modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
        bar.onBack?.let { BarIcon(Icons.AutoMirrored.Filled.ArrowBack, "Back", WF.colors.ink, onClick = it) }
        KioskPageHeader("Photos", "Your family's moments, all in one place.", Modifier.weight(1f)) {
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                if (bar.selecting) {
                    val label = if (bar.allSelected) "Deselect all" else "Select all"
                    HeaderPill(Icons.Filled.Checklist, label, bar.canSelectAll, bar.onToggleSelectAll)
                    HeaderPill(Icons.Filled.Close, "Cancel", onClick = bar.onCancelSelection)
                } else {
                    bar.onPlay?.let { HeaderPill(Icons.Filled.PlayArrow, "Play", bar.canPlay, it) }
                    HeaderPill(Icons.Outlined.CheckCircle, "Select", bar.canSelect, bar.onEnterSelection)
                    HeaderPill(Icons.Filled.Add, "Add photos", onClick = bar.onAdd)
                }
            }
        }
    }
}

/** The shared header button, faded and inert while there is nothing for it to act on. */
@Composable
private fun HeaderPill(icon: ImageVector, label: String, enabled: Boolean = true, onClick: () -> Unit) {
    if (enabled) {
        KioskHeaderButton(icon, label, onClick)
    } else {
        Box(Modifier.alpha(0.5f).clearAndSetSemantics { contentDescription = label; disabled() }) {
            KioskHeaderButton(icon, label) {}
        }
    }
}

@Composable
private fun PhotosTopBar(bar: PhotosBar) {
    Box(
        Modifier.fillMaxWidth().statusBarsPadding().padding(horizontal = 12.dp, vertical = 4.dp).heightIn(min = 40.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            text = "Photos",
            style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.SemiBold),
            color = WF.colors.ink,
        )
        Row(Modifier.align(Alignment.CenterStart), verticalAlignment = Alignment.CenterVertically) {
            if (bar.selecting) {
                BarText("Cancel", onClick = bar.onCancelSelection)
            } else {
                bar.onBack?.let { BarIcon(Icons.AutoMirrored.Filled.ArrowBack, "Back", WF.colors.ink, onClick = it) }
                bar.onPlay?.let {
                    BarIcon(
                        Icons.Filled.PlayArrow,
                        "Play",
                        if (bar.canPlay) WF.colors.primary else WF.colors.ink3,
                        enabled = bar.canPlay,
                        onClick = it,
                    )
                }
            }
        }
        Row(Modifier.align(Alignment.CenterEnd), verticalAlignment = Alignment.CenterVertically) {
            if (bar.selecting) {
                BarText(if (bar.allSelected) "Deselect All" else "Select All", enabled = bar.canSelectAll, onClick = bar.onToggleSelectAll)
            } else {
                BarText("Select", enabled = bar.canSelect, onClick = bar.onEnterSelection)
                BarIcon(Icons.Filled.Add, "Add", WF.colors.primary, onClick = bar.onAdd)
            }
        }
    }
}

@Composable
private fun BarText(label: String, enabled: Boolean = true, onClick: () -> Unit) {
    TextButton(onClick = onClick, enabled = enabled, contentPadding = PaddingValues(horizontal = 8.dp)) {
        Text(label, style = WF.type.label, color = if (enabled) WF.colors.primary else WF.colors.ink3)
    }
}

@Composable
private fun BarIcon(icon: ImageVector, label: String, tint: Color, enabled: Boolean = true, onClick: () -> Unit) {
    Box(
        Modifier.size(40.dp).clip(CircleShape).clickable(enabled = enabled, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Icon(icon, contentDescription = label, tint = tint, modifier = Modifier.size(22.dp))
    }
}

// ---------------------------------------------------------------------------
// Album filter
// ---------------------------------------------------------------------------

/**
 * Album chips — "All photos" plus each album — so the wall can scope to one album.
 * Hidden by the caller until there is more than nothing to choose between.
 */
@Composable
private fun AlbumFilter(
    albums: List<String>,
    selected: String?,
    onSelect: (String?) -> Unit,
    modifier: Modifier = Modifier,
) {
    LazyRow(
        modifier = modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        item { AlbumChip("All photos", on = selected == null) { onSelect(null) } }
        items(albums) { album ->
            AlbumChip(album, on = selected == album) { onSelect(album) }
        }
    }
}

@Composable
private fun AlbumChip(label: String, on: Boolean, onClick: () -> Unit) {
    Text(
        text = label,
        modifier = Modifier
            .wfChip(selected = on)
            .clickable(onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 7.dp),
        style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
        color = if (on) WF.colors.ink else WF.colors.ink2,
    )
}

// ---------------------------------------------------------------------------
// Selection bar
// ---------------------------------------------------------------------------

/**
 * The floating Move / Delete bar shown while selecting.
 *
 * Hand-rolled rather than a Material `BottomAppBar`: it is a floating capsule sitting
 * ABOVE the app's own tab bar, not a docked bar, and Material's bar would fight the tab
 * bar for the same edge. Chrome is all tokens (`card` + hairline + `wfShadow1`).
 */
@Composable
private fun SelectionBar(
    count: Int,
    busy: Boolean,
    onMove: () -> Unit,
    onDelete: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val shape = RoundedCornerShape(WF.radius.pill)
    val enabled = count > 0 && !busy
    Row(
        modifier = modifier
            .fillMaxWidth()
            .wfShadow1(shape)
            .background(WF.colors.card, shape)
            .border(1.dp, WF.colors.line, shape)
            .clip(shape)
            .padding(horizontal = 20.dp, vertical = 13.dp),
        horizontalArrangement = Arrangement.spacedBy(18.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        SelectionAction(
            icon = Icons.Filled.Folder,
            label = "Move",
            tint = if (enabled) WF.colors.ink else WF.colors.ink3,
            enabled = enabled,
            onClick = onMove,
        )
        SelectionAction(
            icon = Icons.Filled.Delete,
            label = "Delete",
            tint = if (enabled) WF.colors.danger else WF.colors.ink3,
            enabled = enabled,
            onClick = onDelete,
        )
        Spacer(Modifier.weight(1f))
        if (busy) {
            CircularProgressIndicator(
                modifier = Modifier.size(16.dp),
                color = WF.colors.ink3,
                strokeWidth = 2.dp,
            )
        }
        Text(
            text = if (count == 0) "Select photos" else "$count selected",
            style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold),
            color = WF.colors.ink2,
        )
    }
}

@Composable
private fun SelectionAction(
    icon: androidx.compose.ui.graphics.vector.ImageVector,
    label: String,
    tint: androidx.compose.ui.graphics.Color,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    Row(
        modifier = Modifier.clickable(enabled = enabled, onClick = onClick),
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(imageVector = icon, contentDescription = null, tint = tint, modifier = Modifier.size(17.dp))
        Text(text = label, style = TextStyle(fontSize = 14.sp, fontWeight = FontWeight.SemiBold), color = tint)
    }
}

// ---------------------------------------------------------------------------
// Move dialogs
// ---------------------------------------------------------------------------

/** The album picker for a bulk move — the port of iOS's move `confirmationDialog`. */
@Composable
private fun MoveDialog(
    albums: List<String>,
    count: Int,
    onDismiss: () -> Unit,
    onNewAlbum: () -> Unit,
    onPick: (String?) -> Unit,
) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Move ${PhotosFormat.photoCount(count)}") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                albums.forEach { album ->
                    DialogChoice(album) { onPick(album) }
                }
                DialogChoice("New album…", onClick = onNewAlbum)
                DialogChoice("Remove from album") { onPick(null) }
            }
        },
        confirmButton = {},
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
        containerColor = WF.colors.card,
        titleContentColor = WF.colors.ink,
        textContentColor = WF.colors.ink2,
    )
}

@Composable
private fun DialogChoice(label: String, onClick: () -> Unit) {
    Text(
        text = label,
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick)
            .padding(vertical = 11.dp),
        style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
        color = WF.colors.ink,
    )
}

/** "New album" — name it, then move the selection into it. */
@Composable
private fun NewAlbumDialog(
    count: Int,
    onDismiss: () -> Unit,
    onConfirm: (String) -> Unit,
) {
    var name by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("New album") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                Text(
                    text = "Move ${PhotosFormat.photoCount(count)} into a new album.",
                    style = WF.type.bodySmall,
                    color = WF.colors.ink2,
                )
                PhotoTextField(
                    value = name,
                    onValueChange = { name = it },
                    placeholder = "Album name",
                )
            }
        },
        confirmButton = {
            TextButton(
                onClick = { onConfirm(name.trim()) },
                enabled = name.isNotBlank(),
            ) { Text("Move") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
        containerColor = WF.colors.card,
        titleContentColor = WF.colors.ink,
        textContentColor = WF.colors.ink2,
    )
}
