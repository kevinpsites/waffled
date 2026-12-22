package app.waffled.feature.recipes

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.BasicTextField
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.Favorite
import androidx.compose.material.icons.filled.Search
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.SolidColor
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.clearAndSetSemantics
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.CollageTile
import app.waffled.core.design.FoodTile
import app.waffled.core.design.MealCollage
import app.waffled.core.design.WF
import app.waffled.core.design.wfShadow1
import app.waffled.core.food.CookbookCard
import app.waffled.core.food.CookbookMealCard
import app.waffled.core.food.CookbookRecipeCard

// The Cookbook's two cards, ported from iOS `CookbookCards.swift`.

/**
 * A card that opens its detail, or picks itself in a picker. [mark] is a picker's "✓ Added" /
 * "Adding…": the card then can't be picked again.
 */
@Composable
internal fun CookbookCardTile(
    card: CookbookCard,
    imageHeight: Dp,
    modifier: Modifier = Modifier,
    mark: String? = null,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.lg)
    Box(
        modifier
            .wfShadow1(shape)
            .clip(shape)
            .background(WF.colors.card)
            .clickable(enabled = mark == null, role = Role.Button, onClick = onClick)
            .semantics { if (mark != null) stateDescription = mark },
    ) {
        Column(Modifier.alpha(if (mark == null) 1f else 0.55f)) {
            when (card) {
                is CookbookRecipeCard -> RecipeFace(card, imageHeight)
                is CookbookMealCard -> MealFace(card, imageHeight)
            }
        }
        if (mark != null) {
            Text(
                mark,
                Modifier
                    .align(Alignment.TopEnd)
                    .padding(10.dp)
                    .background(WF.colors.card, CircleShape)
                    .padding(horizontal = 10.dp, vertical = 4.dp),
                style = WF.type.size(12.5.sp, FontWeight.Bold),
                color = WF.colors.ink,
            )
        }
    }
}

@Composable
private fun RecipeFace(card: CookbookRecipeCard, imageHeight: Dp) {
    val tags = remember(card) {
        (listOfNotNull(card.course?.let(CookbookFormat::capitalized)) + card.tags).distinct().take(2)
    }
    Box(Modifier.fillMaxWidth().height(imageHeight)) {
        FoodTile(
            CollageTile(card.emoji, card.imageUrl, card.course),
            Modifier.matchParentSize().clearAndSetSemantics { },
        )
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
                Modifier
                    .align(Alignment.TopEnd)
                    .padding(8.dp)
                    .background(WF.colors.card.copy(alpha = 0.9f), CircleShape)
                    .padding(7.dp),
            ) {
                Icon(Icons.Filled.Favorite, "Favorite", Modifier.size(14.dp), tint = WF.colors.primary)
            }
        }
    }
    Words {
        Text(
            card.title,
            style = WF.type.serif(17.sp),
            color = WF.colors.ink,
            minLines = 2,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        Meta(CookbookFormat.meta(card.totalMinutes, card.cookedCount))
        TagLine(tags)
    }
}

@Composable
private fun MealFace(card: CookbookMealCard, imageHeight: Dp) {
    val tiles = remember(card) {
        card.dishes.map { CollageTile(it.emoji, it.imageUrl, if (it.role == "main") "main" else "side") }
            .ifEmpty { listOf(EmptyPlate) }
    }
    val subtitle = remember(card) {
        CookbookFormat.mealLine(card.dishes.mapNotNull { it.title }, card.pools.map { it.label })
    }
    MealCollage(tiles, Modifier.fillMaxWidth().height(imageHeight).clearAndSetSemantics { })
    Words {
        Text(card.title, style = WF.type.serif(17.sp), color = WF.colors.ink, maxLines = 1, overflow = TextOverflow.Ellipsis)
        Meta(subtitle, lines = 2)
        TagLine(listOf("Meal"))
    }
}

internal val EmptyPlate = CollageTile(emoji = "🍽️", course = "main")

@Composable
private fun Words(content: @Composable ColumnScope.() -> Unit) = Column(
    Modifier.fillMaxWidth().padding(start = 12.dp, end = 12.dp, top = 10.dp, bottom = 12.dp),
    verticalArrangement = Arrangement.spacedBy(5.dp),
    content = content,
)

@Composable
private fun Meta(text: String, lines: Int = 1) = Text(
    text,
    style = WF.type.size(12.5.sp),
    color = WF.colors.ink2,
    minLines = lines,
    maxLines = lines,
    overflow = TextOverflow.Ellipsis,
)

/** Up to two small tag pills. The row keeps its height without any, so a shelf lines up. */
@Composable
private fun TagLine(tags: List<String>) = Row(
    Modifier.heightIn(min = 20.dp),
    horizontalArrangement = Arrangement.spacedBy(6.dp),
    verticalAlignment = Alignment.CenterVertically,
) {
    tags.forEach { t ->
        Text(
            t,
            Modifier
                .weight(1f, fill = false)
                .background(WF.colors.panel, CircleShape)
                .padding(horizontal = 8.dp, vertical = 3.dp),
            style = WF.type.micro,
            color = WF.colors.ink2,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * The Cookbook's search box: the browse grid filters as you type; the home opens the grid.
 * A bare text field, because `WaffledTextField` draws a box that would fight the capsule.
 */
@Composable
internal fun CookbookSearchField(
    text: String,
    prompt: String,
    modifier: Modifier = Modifier,
    onText: (String) -> Unit,
    onSubmit: () -> Unit = {},
) {
    Row(
        modifier
            .fillMaxWidth()
            .heightIn(min = 44.dp)
            .clip(CircleShape)
            .background(WF.colors.panel)
            .border(1.dp, WF.colors.hair, CircleShape)
            .padding(start = 14.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.Search, null, Modifier.size(18.dp), tint = WF.colors.ink3)
        BasicTextField(
            value = text,
            onValueChange = onText,
            modifier = Modifier.weight(1f).padding(vertical = 12.dp),
            singleLine = true,
            textStyle = TextStyle(fontSize = 15.sp, color = WF.colors.ink),
            cursorBrush = SolidColor(WF.colors.primary),
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.None,
                autoCorrectEnabled = false,
                imeAction = ImeAction.Search,
            ),
            keyboardActions = KeyboardActions(onSearch = { onSubmit(); defaultKeyboardAction(ImeAction.Done) }),
            decorationBox = { inner ->
                Box(contentAlignment = Alignment.CenterStart) {
                    if (text.isEmpty()) {
                        Text(prompt, style = WF.type.body, color = WF.colors.ink3, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    inner()
                }
            },
        )
        if (text.isNotEmpty()) {
            Box(
                Modifier.size(44.dp).clip(CircleShape).clickable(role = Role.Button) { onText("") },
                contentAlignment = Alignment.Center,
            ) {
                Icon(Icons.Filled.Cancel, "Clear search", Modifier.size(18.dp), tint = WF.colors.ink3)
            }
        }
    }
}
