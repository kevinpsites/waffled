package app.waffled.core.design

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxScope
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.selection.selectable
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.RectangleShape
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

// Detail-page pieces, ported from iOS `DetailComponents.swift`.

/** A card band under a photo header: square corners, edge to edge. */
@Composable
fun FullBleedBand(
    modifier: Modifier = Modifier,
    horizontalPadding: Dp = 16.dp,
    content: @Composable BoxScope.() -> Unit,
) {
    Box(
        modifier
            .fillMaxWidth()
            .wfShadow1(RectangleShape)
            .background(WF.colors.card)
            .padding(horizontal = horizontalPadding, vertical = 18.dp),
        content = content,
    )
}

/** A pill with a label and − value +. Pass [label] null where the row is too narrow for it. */
@Composable
fun ServingsStepper(
    value: Int,
    modifier: Modifier = Modifier,
    label: String? = "Servings",
    range: IntRange = 1..99,
    onChange: (Int) -> Unit,
) {
    val noun = (label ?: "Servings").lowercase()
    Row(
        modifier.background(WF.colors.panel, CircleShape).padding(horizontal = 2.dp),
        horizontalArrangement = Arrangement.spacedBy(6.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (label != null) {
            Text(
                label,
                Modifier.padding(start = 12.dp),
                style = WF.type.size(14.sp, FontWeight.Medium),
                color = WF.colors.ink2,
                maxLines = 1,
                softWrap = false,
            )
        }
        StepButton(Icons.Filled.Remove, "Fewer $noun", value - 1 in range) { onChange(value - 1) }
        Text(
            value.toString(),
            Modifier.widthIn(min = 22.dp),
            style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.Bold, fontFeatureSettings = "tnum"),
            color = WF.colors.ink,
            textAlign = TextAlign.Center,
        )
        StepButton(Icons.Filled.Add, "More $noun", value + 1 in range) { onChange(value + 1) }
    }
}

@Composable
private fun StepButton(icon: ImageVector, description: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.size(44.dp).clip(CircleShape).clickable(enabled = enabled, onClick = onClick)
            .alpha(if (enabled) 1f else 0.4f),
        contentAlignment = Alignment.Center,
    ) {
        Box(Modifier.size(36.dp).background(WF.colors.card, CircleShape), contentAlignment = Alignment.Center) {
            Icon(icon, description, Modifier.size(17.dp), tint = WF.colors.ink)
        }
    }
}

/**
 * A capsule action: the one coral [prominent] action of a view, or a quiet pill for the rest.
 * [compact] is for a narrow column, such as the tablet week grid.
 */
@Composable
fun WaffledActionPill(
    label: String,
    modifier: Modifier = Modifier,
    icon: ImageVector? = null,
    prominent: Boolean = false,
    compact: Boolean = false,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    // White is correct on the saturated coral fill.
    val tint = if (prominent) Color.White else WF.colors.ink
    Row(
        modifier
            .alpha(if (enabled) 1f else 0.5f)
            .clip(CircleShape)
            .background(if (prominent) WF.colors.primary else WF.colors.panel)
            .clickable(enabled = enabled, role = Role.Button, onClick = onClick)
            .heightIn(min = if (compact) 44.dp else 48.dp)
            .padding(horizontal = if (compact) 10.dp else 20.dp),
        horizontalArrangement = Arrangement.spacedBy(if (compact) 5.dp else 8.dp, Alignment.CenterHorizontally),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (icon != null) Icon(icon, null, Modifier.size(if (compact) 14.dp else 18.dp), tint = tint)
        Text(
            label,
            style = WF.type.size(if (compact) 14.sp else 16.sp, FontWeight.SemiBold),
            color = tint,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** A round card-coloured icon button (reroll, lock) with a 44dp target. */
@Composable
fun WaffledIconButton(
    icon: ImageVector,
    label: String,
    modifier: Modifier = Modifier,
    size: Dp = 36.dp,
    onClick: () -> Unit,
) {
    Box(
        modifier.size(maxOf(44.dp, size)).clip(CircleShape).clickable(role = Role.Button, onClick = onClick),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            Modifier.size(size).background(WF.colors.card, CircleShape).border(1.dp, WF.colors.hair, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Icon(icon, label, Modifier.size(size * 0.48f), tint = WF.colors.ink)
        }
    }
}

/** A switch between two or more short options, sized to its labels (unlike [SegmentedRow]). */
@Composable
fun <T> WaffledPillSwitch(
    options: List<Pair<T, String>>,
    selected: T,
    modifier: Modifier = Modifier,
    onSelect: (T) -> Unit,
) {
    Row(
        modifier.background(WF.colors.panel, CircleShape).padding(3.dp),
        horizontalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        options.forEach { (value, label) ->
            val on = value == selected
            Box(
                Modifier
                    .clip(CircleShape)
                    .background(if (on) WF.colors.card else Color.Transparent)
                    .selectable(selected = on, role = Role.Tab) { onSelect(value) }
                    .heightIn(min = 38.dp)
                    .padding(horizontal = 16.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    style = WF.type.size(14.sp, if (on) FontWeight.SemiBold else FontWeight.Medium),
                    color = if (on) WF.colors.ink else WF.colors.ink2,
                    maxLines = 1,
                    softWrap = false,
                )
            }
        }
    }
}

/** A step timer's length. */
@Composable
fun TimerPill(text: String, modifier: Modifier = Modifier) {
    Text(
        text,
        modifier.background(WF.colors.infoT, CircleShape).padding(horizontal = 10.dp, vertical = 5.dp),
        style = WF.type.size(12.5.sp, FontWeight.SemiBold),
        color = FamilyColor.Person1.text(WF.colors.isDark),
        maxLines = 1,
    )
}

/** A 1–5 rating where every value is optional: tapping the chosen one clears it. */
@Composable
fun RatingRow(
    label: String,
    low: String,
    high: String,
    value: Int?,
    modifier: Modifier = Modifier,
    onChange: (Int?) -> Unit,
) {
    Column(modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text(label, Modifier.weight(1f), style = WF.type.size(15.sp, FontWeight.SemiBold), color = WF.colors.ink)
            Text(value?.let { "$it of 5" } ?: "Not rated", style = WF.type.bodySmall, color = WF.colors.ink3)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (n in 1..5) {
                val on = (value ?: 0) >= n
                Box(
                    Modifier
                        .weight(1f)
                        .height(44.dp)
                        .clip(RoundedCornerShape(WF.radius.sm))
                        .background(if (on) WF.colors.ink else WF.colors.panel)
                        .selectable(selected = value == n, role = Role.RadioButton) {
                            onChange(if (value == n) null else n)
                        }
                        .semantics { contentDescription = "$label $n" },
                    contentAlignment = Alignment.Center,
                ) {
                    Text(
                        n.toString(),
                        style = WF.type.size(15.sp, FontWeight.Bold),
                        color = if (on) WF.colors.onInk else WF.colors.ink2,
                    )
                }
            }
        }
        Row {
            Text("1 · $low", style = WF.type.caption, color = WF.colors.ink3)
            Spacer(Modifier.weight(1f))
            Text("5 · $high", style = WF.type.caption, color = WF.colors.ink3)
        }
    }
}

/** One row of a single-choice list, with a check when it is the current choice. */
@Composable
fun SearchPickRow(label: String, chosen: Boolean, modifier: Modifier = Modifier, onClick: () -> Unit) {
    Row(
        modifier
            .fillMaxWidth()
            .selectable(selected = chosen, role = Role.RadioButton, onClick = onClick)
            .heightIn(min = 48.dp)
            .padding(horizontal = 16.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(
            label,
            Modifier.weight(1f),
            style = WF.type.size(16.sp, if (chosen) FontWeight.SemiBold else FontWeight.Normal),
            color = WF.colors.ink,
        )
        if (chosen) Icon(Icons.Filled.Check, null, Modifier.size(18.dp), tint = WF.colors.primary)
    }
}
