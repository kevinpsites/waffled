package app.waffled.feature.recipes

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Shuffle
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledActionPill
import app.waffled.core.design.WaffledCard
import app.waffled.core.food.MealInstanceDTO
import app.waffled.core.food.MealPool
import java.time.LocalDate

/** "Suggested for new slots": the main's pairings not already on the meal. */
@Composable
internal fun SuggestionsPanel(
    suggestions: List<TemplateSuggestion>,
    onAddFixed: (recipeId: String, SlotRole) -> Unit,
    onAddShuffle: (SlotRole, MealPool) -> Unit,
) = WaffledCard(padding = 14.dp) {
    SectionLabel("Suggested for new slots")
    for (s in suggestions) {
        Column(Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
            val kind = s.kind
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.CenterVertically) {
                if (kind is TemplateSuggestion.Kind.Recipe) Text(kind.card.emoji ?: "🍽️", style = WF.type.body)
                Text(
                    s.title,
                    Modifier.weight(1f),
                    style = WF.type.size(15.sp, FontWeight.SemiBold),
                    color = WF.colors.ink,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(s.role.label, style = WF.type.caption, color = WF.colors.ink3)
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (kind is TemplateSuggestion.Kind.Recipe) {
                    WaffledActionPill("Add fixed", icon = Icons.Filled.Add, compact = true) { onAddFixed(kind.card.id, s.role) }
                }
                WaffledActionPill("Add as shuffle", icon = Icons.Filled.Shuffle, compact = true) {
                    onAddShuffle(
                        s.role,
                        when (kind) {
                            is TemplateSuggestion.Kind.Tag -> MealPool.Tag(kind.tag)
                            is TemplateSuggestion.Kind.Recipe -> MealTemplate.defaultPool(kind.card.id, kind.card.tags)
                        },
                    )
                }
            }
        }
    }
}

/** "Past instances": nights planned from this meal, what they drew, how they went. */
@Composable
internal fun InstancesPanel(instances: List<MealInstanceDTO>, today: LocalDate) {
    val rows = remember(instances, today) {
        instances.take(8).map { it to MealTemplate.instanceTitle(it, today) }
    }
    WaffledCard(padding = 14.dp) {
        SectionLabel("Past instances")
        for ((night, title) in rows) {
            Column(Modifier.padding(top = 10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    title,
                    style = WF.type.label,
                    color = WF.colors.ink,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    MealTemplate.instanceStatus(night),
                    style = WF.type.size(12.5.sp),
                    color = if (night.status == "cooked") WF.colors.successInk else WF.colors.ink3,
                )
                night.note?.takeIf { it.isNotEmpty() }?.let {
                    Text(
                        "“$it”",
                        style = WF.type.size(12.5.sp),
                        color = WF.colors.ink2,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
        }
    }
}
