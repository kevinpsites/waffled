package app.waffled.core.design

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.KeyboardArrowRight
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil3.compose.AsyncImage
import coil3.request.ImageRequest

// Shelf browsing pieces, ported from iOS `ShelfComponents.swift`.

/**
 * Turns a stored media path into a cached request against this household's server. The app
 * provides it, so a tile deep in a shelf needs no server address passed down to it.
 */
val LocalMediaRequest = staticCompositionLocalOf<(String) -> ImageRequest?> { { null } }

/** One picture: a photo when there is one, else the course gradient and emoji. */
data class CollageTile(
    val emoji: String? = null,
    val imageUrl: String? = null,
    val course: String? = null,
)

@Composable
fun FoodTile(tile: CollageTile, modifier: Modifier = Modifier, emojiSize: Dp = 40.dp) {
    Box(
        modifier.background(Brush.linearGradient(RecipeGradient.courseStops(tile.course))),
        contentAlignment = Alignment.Center,
    ) {
        Text(
            tile.emoji ?: RecipeGradient.courseEmoji(tile.course),
            style = TextStyle(fontSize = emojiSize.value.sp, lineHeight = (emojiSize.value * 1.2f).sp),
        )
        // Over the gradient, so a photo that is loading or missing still leaves a picture.
        tile.imageUrl?.takeIf { it.isNotBlank() }?.let(LocalMediaRequest.current)?.let {
            AsyncImage(it, contentDescription = null, Modifier.fillMaxSize(), contentScale = ContentScale.Crop)
        }
    }
}

/** The main at two thirds width, with up to two sides stacked beside it. */
@Composable
fun MealCollage(
    tiles: List<CollageTile>,
    modifier: Modifier = Modifier,
    spacing: Dp = 3.dp,
    mainEmojiSize: Dp = 44.dp,
) {
    val sides = tiles.drop(1).take(2)
    Row(modifier, horizontalArrangement = Arrangement.spacedBy(spacing)) {
        FoodTile(tiles.firstOrNull() ?: CollageTile(), Modifier.weight(2f).fillMaxHeight(), mainEmojiSize)
        if (sides.isNotEmpty()) {
            Column(Modifier.weight(1f).fillMaxHeight(), verticalArrangement = Arrangement.spacedBy(spacing)) {
                sides.forEach { FoodTile(it, Modifier.weight(1f).fillMaxWidth(), mainEmojiSize * 0.55f) }
            }
        }
    }
}

/** A shelf's header. [linkLabel] replaces "See all" (the recipe page's "Edit pairings"). */
@Composable
fun ShelfRowHeader(
    title: String,
    modifier: Modifier = Modifier,
    eyebrow: String? = null,
    count: Int? = null,
    linkLabel: String? = null,
    onSeeAll: (() -> Unit)? = null,
) {
    Row(
        modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.Bottom,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
            if (eyebrow != null) SectionLabel(eyebrow)
            Text(title, style = WF.type.title, color = WF.colors.ink)
        }
        if (onSeeAll != null) {
            Row(
                Modifier.clip(RoundedCornerShape(WF.radius.xs)).clickable(onClick = onSeeAll).heightIn(min = 44.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(
                    linkLabel ?: count?.let { "See all $it" } ?: "See all",
                    style = WF.type.label,
                    color = WF.colors.ink,
                    maxLines = 1,
                )
                Icon(Icons.AutoMirrored.Filled.KeyboardArrowRight, null, Modifier.size(18.dp), tint = WF.colors.ink)
            }
        }
    }
}

/**
 * A dashed "add something here" card. An empty [label] is a bare plus (an open plan slot);
 * [description] then says what it adds.
 */
@Composable
fun DashedAddTile(
    label: String,
    modifier: Modifier = Modifier,
    icon: ImageVector = Icons.Filled.Add,
    description: String = label,
    onClick: () -> Unit,
) {
    Column(
        modifier
            .clip(RoundedCornerShape(WF.radius.lg))
            .wfDashedBorder(WF.colors.line, WF.radius.lg)
            .clickable(onClick = onClick)
            .semantics(mergeDescendants = true) { contentDescription = description }
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Icon(icon, null, Modifier.size(22.dp), tint = WF.colors.ink2)
        if (label.isNotEmpty()) {
            Text(label, style = WF.type.label, color = WF.colors.ink2, textAlign = TextAlign.Center)
        }
    }
}

/** A filter or sort trigger, coral-tinted while a value is chosen. The caller owns its menu. */
@Composable
fun WaffledFilterPill(
    text: String,
    modifier: Modifier = Modifier,
    active: Boolean = false,
    icon: ImageVector? = null,
    chevron: Boolean = true,
    onClick: () -> Unit,
) {
    val tint = if (active) WF.colors.primary else WF.colors.ink
    Row(
        modifier.wfChip(active).clickable(onClick = onClick).heightIn(min = 40.dp).padding(horizontal = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(16.dp), tint = tint)
        Text(text, style = WF.type.label, color = tint, maxLines = 1, softWrap = false)
        if (chevron) Icon(Icons.Filled.KeyboardArrowDown, null, Modifier.size(16.dp), tint = tint)
    }
}

/**
 * The hero card: copy beside media, or media on top when [stacked]. [fillsHeight] stretches
 * it to the height offered, so cards side by side in a carousel match.
 */
@Composable
fun HeroCard(
    stacked: Boolean,
    modifier: Modifier = Modifier,
    mediaHeight: Dp = 300.dp,
    fillsHeight: Boolean = false,
    copy: @Composable () -> Unit,
    media: @Composable (Modifier) -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.xl)
    val card = modifier
        .fillMaxWidth()
        .then(if (fillsHeight) Modifier.fillMaxHeight() else Modifier)
        .wfShadow1(shape)
        .background(WF.colors.card, shape)
        .clip(shape)
    if (stacked) {
        Column(card) {
            media(Modifier.fillMaxWidth().height(mediaHeight))
            Box(Modifier.fillMaxWidth().padding(20.dp)) { copy() }
        }
    } else {
        Row(card, verticalAlignment = Alignment.CenterVertically) {
            Box(Modifier.weight(1f).padding(32.dp)) { copy() }
            media(Modifier.weight(1f).height(mediaHeight))
        }
    }
}

/** Page dots under a carousel: the current page is a wider coral pill, and a tap jumps. */
@Composable
fun PageDots(labels: List<String>, current: Int, modifier: Modifier = Modifier, onSelect: (Int) -> Unit) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.Center) {
        labels.forEachIndexed { i, label ->
            val on = i == current
            val width by animateDpAsState(if (on) 20.dp else 8.dp, label = "dot width")
            val fill by animateColorAsState(
                if (on) WF.colors.primary else WF.colors.ink3.copy(alpha = 0.5f),
                label = "dot colour",
            )
            Box(
                Modifier
                    .size(26.dp, 28.dp)
                    .clip(CircleShape)
                    .clickable { onSelect(i) }
                    .semantics {
                        contentDescription = "${i + 1} of ${labels.size}, $label"
                        selected = on
                    },
                contentAlignment = Alignment.Center,
            ) {
                Box(Modifier.size(width, 8.dp).background(fill, CircleShape))
            }
        }
    }
}
