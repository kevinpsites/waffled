package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.IntrinsicSize
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Label
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.CollageTile
import app.waffled.core.design.DashedAddTile
import app.waffled.core.design.FoodTile
import app.waffled.core.design.MealCollage
import app.waffled.core.design.ShelfRowHeader
import app.waffled.core.design.WF
import app.waffled.core.design.wfShadow1
import app.waffled.core.food.CookbookMealCard
import app.waffled.core.food.CookbookRecipeCard
import app.waffled.core.food.RecipePairingsDTO

// The recipe page's two shelves. The tiles look like the Cookbook's own cards.

/** iPhone shows about 2.3 cards, so the cut-off one invites a scroll. */
private fun recipeCardWidth(page: Dp): Dp = if (page.value < RecipeDetailLayout.COMPACT_LIMIT) (page - 16.dp) / 2.3f - 12.dp else 200.dp

private fun mealCardWidth(page: Dp): Dp = if (page.value < RecipeDetailLayout.COMPACT_LIMIT) (page - 16.dp) / 1.3f - 12.dp else 330.dp

private val IMAGE_HEIGHT = 120.dp

@Composable
internal fun PairingsShelf(
    pairings: RecipePairingsDTO,
    page: Dp,
    edge: Dp,
    onEdit: () -> Unit,
    onOpen: ((CookbookRecipeCard) -> Unit)?,
) {
    val card = Modifier.width(recipeCardWidth(page)).fillMaxHeight()
    val compact = page.value < RecipeDetailLayout.COMPACT_LIMIT
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ShelfRowHeader(
            "Pairs well with",
            Modifier.padding(horizontal = edge),
            linkLabel = if (compact) "Edit" else "Edit pairings",
            onSeeAll = onEdit,
        )
        Shelf(edge) {
            pairings.pairings.forEach { p ->
                key(p.id) {
                    val recipe = p.recipe
                    if (recipe != null) {
                        PairedRecipeTile(recipe, card, onOpen?.let { { it(recipe) } })
                    } else {
                        PairedTagTile(p.tag.orEmpty(), card)
                    }
                }
            }
            if (pairings.pairings.isEmpty()) {
                DashedAddTile("Add what goes with it", card.heightIn(min = 150.dp), onClick = onEdit)
            }
        }
    }
}

@Composable
internal fun IncludedMealsShelf(
    meals: List<CookbookMealCard>,
    addLabel: String,
    page: Dp,
    edge: Dp,
    onOpen: ((CookbookMealCard) -> Unit)?,
    onAdd: (() -> Unit)?,
) {
    if (meals.isEmpty() && onAdd == null) return
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        ShelfRowHeader("Meals that include this", Modifier.padding(horizontal = edge))
        Shelf(edge) {
            meals.forEach { m ->
                key(m.id) {
                    IncludedMealTile(m, Modifier.width(mealCardWidth(page)).fillMaxHeight(), onOpen?.let { { it(m) } })
                }
            }
            if (onAdd != null) {
                val width = if (meals.isEmpty()) mealCardWidth(page) else recipeCardWidth(page)
                DashedAddTile(addLabel, Modifier.width(width).fillMaxHeight().heightIn(min = 150.dp), onClick = onAdd)
            }
        }
    }
}

/** Cards of one height, scrolling edge to edge. */
@Composable
private fun Shelf(edge: Dp, content: @Composable RowScope.() -> Unit) = Row(
    Modifier
        .fillMaxWidth()
        .horizontalScroll(rememberScrollState())
        .padding(horizontal = edge, vertical = 4.dp)
        .height(IntrinsicSize.Max),
    horizontalArrangement = Arrangement.spacedBy(12.dp),
    content = content,
)

@Composable
private fun ShelfTile(
    title: String,
    titleLines: Int,
    subtitle: String,
    subtitleLines: Int,
    tags: List<String>,
    modifier: Modifier,
    onClick: (() -> Unit)?,
    picture: @Composable BoxScope.() -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.lg)
    Column(
        modifier
            .wfShadow1(shape)
            .background(WF.colors.card, shape)
            .clip(shape)
            .then(if (onClick != null) Modifier.clickable(onClick = onClick) else Modifier),
    ) {
        Box(Modifier.fillMaxWidth().height(IMAGE_HEIGHT), content = picture)
        Column(
            Modifier.padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 12.dp),
            verticalArrangement = Arrangement.spacedBy(5.dp),
        ) {
            Text(
                title,
                style = WF.type.serif(17.sp),
                color = WF.colors.ink,
                minLines = titleLines,
                maxLines = titleLines,
                overflow = TextOverflow.Ellipsis,
            )
            Text(
                subtitle,
                style = WF.type.size(12.5.sp),
                color = WF.colors.ink2,
                minLines = subtitleLines,
                maxLines = subtitleLines,
                overflow = TextOverflow.Ellipsis,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                tags.forEach {
                    Text(
                        it,
                        Modifier.weight(1f, fill = false).background(WF.colors.panel, CircleShape).padding(horizontal = 8.dp, vertical = 3.dp),
                        style = WF.type.micro,
                        color = WF.colors.ink2,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}

@Composable
private fun PairedRecipeTile(card: CookbookRecipeCard, modifier: Modifier, onClick: (() -> Unit)?) = ShelfTile(
    title = card.title,
    titleLines = 2,
    subtitle = RecipeDetailCopy.cardMeta(card),
    subtitleLines = 1,
    tags = (listOfNotNull(card.course?.replaceFirstChar(Char::uppercase)) + card.tags).take(2),
    modifier = modifier,
    onClick = onClick,
) {
    FoodTile(CollageTile(card.emoji, card.imageUrl, card.course), Modifier.fillMaxSize())
    card.badgeText?.let {
        Text(
            it,
            Modifier
                .align(Alignment.BottomStart)
                .padding(9.dp)
                .background(WF.colors.ink.copy(alpha = 0.78f), CircleShape)
                .padding(horizontal = 9.dp, vertical = 4.dp),
            style = WF.type.size(11.sp, FontWeight.Bold),
            color = WF.colors.onInk,
        )
    }
    if (card.isFavorite) {
        Box(
            Modifier.align(Alignment.TopEnd).padding(8.dp).size(28.dp).background(WF.colors.card.copy(alpha = 0.9f), CircleShape),
            contentAlignment = Alignment.Center,
        ) { Icon(Icons.Filled.Favorite, "Favorite", Modifier.size(14.dp), tint = WF.colors.primary) }
    }
}

@Composable
private fun PairedTagTile(tag: String, modifier: Modifier) =
    ShelfTile(tag, 2, "Any recipe with this tag", 1, listOf("Tag"), modifier, onClick = null) {
        Box(Modifier.fillMaxSize().background(WF.colors.panel), contentAlignment = Alignment.Center) {
            Icon(Icons.AutoMirrored.Outlined.Label, null, Modifier.size(32.dp), tint = WF.colors.ink3)
        }
    }

@Composable
private fun IncludedMealTile(card: CookbookMealCard, modifier: Modifier, onClick: (() -> Unit)?) {
    val tiles = card.dishes.map { CollageTile(it.emoji, it.imageUrl, if (it.role == "main") "main" else "side") }
    ShelfTile(card.title, 1, RecipeDetailCopy.mealLine(card), 2, listOf("Meal"), modifier, onClick) {
        MealCollage(tiles.ifEmpty { listOf(CollageTile("🍽️", course = "main")) }, Modifier.fillMaxSize())
    }
}
