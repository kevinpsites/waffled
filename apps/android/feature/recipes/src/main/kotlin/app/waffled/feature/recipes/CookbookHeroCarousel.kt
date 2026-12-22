package app.waffled.feature.recipes

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.ui.semantics.role
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.HeroCard
import app.waffled.core.design.MealCollage
import app.waffled.core.design.PageDots
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledActionPill
import kotlinx.coroutines.launch

/**
 * One card per planned dinner this week, paged, opening on tonight. A lone card has no pager.
 * It keeps its card across reloads; a week without that card falls back to the start card.
 */
@Composable
internal fun CookbookHeroCarousel(
    heroes: List<CookbookHeroContent>,
    start: Int,
    edge: Dp,
    compact: Boolean,
    card: @Composable (CookbookHeroContent, Modifier) -> Unit,
) {
    if (heroes.size == 1) {
        card(heroes.single(), Modifier.padding(horizontal = edge))
        return
    }
    val ids = remember(heroes) { heroes.map { it.id } }
    var shown by rememberSaveable { mutableStateOf<String?>(null) }
    val wanted = remember(ids) { CookbookHeroContent.page(ids, shown, start) }
    val pager = rememberPagerState(initialPage = wanted) { heroes.size }
    val scope = rememberCoroutineScope()

    LaunchedEffect(ids) { if (pager.currentPage != wanted) pager.scrollToPage(wanted) }
    val latest by rememberUpdatedState(ids)
    LaunchedEffect(pager) {
        snapshotFlow { pager.settledPage }.collect { latest.getOrNull(it)?.let { id -> shown = id } }
    }

    // A pager sizes each page to itself, so the tallest one is measured and handed to the rest.
    var tallest by remember(heroes, compact, edge) { mutableIntStateOf(0) }
    val minHeight = with(LocalDensity.current) { tallest.toDp() }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        HorizontalPager(
            pager,
            key = { heroes[it].id },
            beyondViewportPageCount = heroes.size,
            verticalAlignment = Alignment.Top,
        ) { i ->
            card(
                heroes[i],
                Modifier
                    // The vertical room is for the card's shadow, which the pager clips.
                    .padding(horizontal = edge, vertical = 3.dp)
                    .onSizeChanged { if (it.height > tallest) tallest = it.height }
                    .heightIn(min = minHeight),
            )
        }
        PageDots(remember(heroes) { heroes.map { it.dayLabel } }, pager.currentPage) { i ->
            scope.launch { pager.animateScrollToPage(i) }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun CookbookHeroCard(
    hero: CookbookHeroContent,
    compact: Boolean,
    starting: Boolean,
    /** The id of the night being rerolled, if any. */
    rerolling: String?,
    onCook: () -> Unit,
    onReroll: (entryId: String) -> Unit,
    onOpen: (CookbookHeroContent.Open) -> Unit,
    modifier: Modifier = Modifier,
) {
    val open = hero.open
    val openLabel = if (open is CookbookHeroContent.Open.Meal) "Open meal" else "Open recipe"
    HeroCard(
        stacked = compact,
        modifier = modifier.semantics { contentDescription = hero.dayLabel },
        mediaHeight = if (compact) 190.dp else 300.dp,
        copy = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                SectionLabel(hero.eyebrow)
                Text(hero.title, style = WF.type.serif(if (compact) 24.sp else 32.sp), color = WF.colors.ink)
                hero.dishLine?.takeIf { it.isNotEmpty() }?.let {
                    Text(it, style = WF.type.body, color = WF.colors.ink2)
                }
                hero.meta?.let { Text(it, style = WF.type.bodySmall, color = WF.colors.ink3) }
                FlowRow(
                    Modifier.padding(top = 8.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    if (hero.canCook) {
                        WaffledActionPill(
                            if (starting) "Starting…" else "Start cooking",
                            icon = Icons.Filled.PlayArrow,
                            prominent = true,
                            enabled = !starting,
                            onClick = onCook,
                        )
                    }
                    if (hero.canReroll && hero.entry != null) {
                        WaffledActionPill(
                            if (rerolling == hero.entry.id) "Rerolling…" else "Reroll",
                            icon = Icons.Filled.Shuffle,
                            enabled = rerolling == null,
                        ) { onReroll(hero.entry.id) }
                    }
                    // A phone has no room for a third button; the picture opens the night there.
                    if (open != null && !(compact && hero.canReroll && hero.canCook)) {
                        WaffledActionPill(openLabel) { onOpen(open) }
                    }
                }
            }
        },
        media = { size ->
            MealCollage(
                hero.tiles.ifEmpty { listOf(EmptyPlate) },
                size
                    .then(if (open != null) Modifier.clickable { onOpen(open) } else Modifier)
                    .clearAndSetSemantics {
                        if (open != null) {
                            contentDescription = openLabel
                            role = Role.Button
                            onClick { onOpen(open); true }
                        }
                    },
                mainEmojiSize = if (compact) 64.dp else 84.dp,
            )
        },
    )
}
