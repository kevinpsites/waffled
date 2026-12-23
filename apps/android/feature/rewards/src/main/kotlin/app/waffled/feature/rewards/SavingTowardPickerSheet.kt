package app.waffled.feature.rewards

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledEmojiTile
import app.waffled.core.design.colorFromHex

/**
 * Pick what a person is saving toward, or nothing. Each row's `have` and `toGo` are the
 * server's, from `/api/persons/:id/overview`, so the picker can't disagree with the card
 * it sets.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun SavingTowardPickerSheet(
    options: List<RewardsApi.PersonRewardOverview.ShopReward>,
    currentId: String?,
    symbolFor: (String) -> String,
    onPick: (String?) -> Unit,
    onDismiss: () -> Unit,
    /** A currency's own colour, for the emoji tile. */
    colorHexFor: (String) -> String? = { null },
) {
    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = WF.colors.canvas,
    ) {
        Column(Modifier.fillMaxWidth().padding(horizontal = 16.dp)) {
            SheetTitleRow("Saving toward", onCancel = onDismiss)
            LazyColumn(
                contentPadding = PaddingValues(top = 12.dp, bottom = 28.dp),
                verticalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                item(key = "none") {
                    SavingOptionRow(
                        emoji = "🚫",
                        title = "Not saving toward anything",
                        detail = null,
                        tint = WF.colors.ink3,
                        selected = currentId == null,
                        onClick = { onPick(null) },
                    )
                }
                items(options, key = { it.id }) { option ->
                    SavingOptionRow(
                        emoji = option.emoji ?: "🎁",
                        title = option.title,
                        detail = savingOptionDetail(option, symbolFor(option.currency)),
                        tint = colorFromHex(colorHexFor(option.currency)) ?: WF.colors.ai,
                        selected = option.id == currentId,
                        onClick = { onPick(option.id) },
                    )
                }
            }
        }
    }
}

internal fun savingOptionDetail(option: RewardsApi.PersonRewardOverview.ShopReward, symbol: String): String =
    (if (RewardsMath.canAfford(option.have, option.cost)) "Can afford" else "${option.toGo} to go") +
        " · $symbol${option.cost}"

@Composable
private fun SavingOptionRow(
    emoji: String,
    title: String,
    detail: String?,
    tint: Color,
    selected: Boolean,
    onClick: () -> Unit,
) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .background(WF.colors.card, shape)
            .border(1.dp, if (selected) WF.colors.ai.copy(alpha = 0.4f) else WF.colors.hair, shape)
            .clip(shape)
            .selectable(selected = selected, onClick = onClick)
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        WaffledEmojiTile(emoji = emoji, background = tint.copy(alpha = 0.14f), cornerRadius = 11.dp)
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(
                text = title,
                style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (detail != null) Text(text = detail, style = WF.type.caption, color = WF.colors.ink3)
        }
        if (selected) {
            Icon(
                Icons.Filled.CheckCircle,
                contentDescription = null,
                tint = WF.colors.ai,
                modifier = Modifier.size(20.dp),
            )
        }
    }
}
