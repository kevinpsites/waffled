package app.waffled.feature.calendar

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledIcons
import kotlinx.coroutines.delay
import kotlinx.coroutines.ensureActive

private const val SUGGEST_DEBOUNCE_MS = 600L

/**
 * "Counts toward · optional": the goals everyone on the event shares, a checklist goal's
 * step, and — while creating — a live suggestion from the title.
 */
@Composable
internal fun GoalField(
    api: CalendarApi,
    draft: EventDraft,
    goals: List<CalendarApi.GoalOption>,
    isNew: Boolean,
    enabled: Boolean,
    onLink: (goalId: String?, stepId: String?) -> Unit,
) {
    var touched by remember { mutableStateOf(false) }
    var autoLinked by remember { mutableStateOf<String?>(null) }
    var suggesting by remember { mutableStateOf(false) }
    var suggestion by remember { mutableStateOf<CalendarApi.GoalSuggestion?>(null) }
    var linked by remember { mutableStateOf<CalendarApi.GoalLink?>(null) }

    LaunchedEffect(draft.goalId) {
        linked = null
        linked = draft.goalId?.let { id -> runCatching { api.goalLink(id) }.getOrNull() }
    }
    val asks = isNew && enabled && EventLinks.shouldSuggest(draft.title, draft.personIds, draft.goalId, touched)
    LaunchedEffect(asks, draft.title.trim(), draft.personIds) {
        suggestion = null
        suggesting = asks
        if (!asks) return@LaunchedEffect
        delay(SUGGEST_DEBOUNCE_MS)
        val found = runCatching { api.suggestGoal(draft.title.trim(), draft.personIds) }.getOrNull()
        ensureActive() // runCatching also swallows the cancel, and a newer lookup owns the state now
        suggesting = false
        if (found?.auto == true) {
            autoLinked = found.goalId
            onLink(found.goalId, null)
        } else {
            suggestion = found
        }
    }

    val options = EventLinks.eligibleGoals(goals, draft.personIds)
    val goal = goals.firstOrNull { it.id == draft.goalId }
    val label = goal?.label ?: linked?.label

    when {
        label != null && draft.goalId == autoLinked && !touched -> GoalHint(
            "Auto-linked to $label — we've learned this. Change it below if needed.",
        )
        suggesting -> GoalHint("Looking for a goal this counts toward…") {
            CircularProgressIndicator(Modifier.size(16.dp), color = WF.colors.ai, strokeWidth = 2.dp)
        }
        else -> suggestion?.let { s ->
            GoalHint("Looks like this counts toward ${s.label}") {
                Text(
                    "Link",
                    Modifier.clickable { onLink(s.goalId, null) }.padding(6.dp),
                    style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.ExtraBold),
                    color = WF.colors.ai,
                )
                Icon(
                    Icons.Filled.Close,
                    contentDescription = "Dismiss",
                    tint = WF.colors.ink3,
                    modifier = Modifier.size(16.dp).clickable { suggestion = null },
                )
            }
        }
    }

    if (options.isEmpty() && draft.goalId == null) return
    EditorGroup("Counts toward · optional") {
        MenuField(
            value = if (draft.goalId == null) "No goal" else label ?: "Linked goal",
            options = listOf<Pair<String, String?>>("No goal" to null) + options.map { it.label to it.id },
            onPick = {
                touched = true
                onLink(it, null)
            },
            enabled = enabled,
            isPlaceholder = draft.goalId == null,
        )
        val steps = linked?.takeIf { it.id == draft.goalId }?.steps.orEmpty()
        if (steps.isNotEmpty()) {
            val step = steps.firstOrNull { it.id == draft.goalStepId }
            MenuField(
                value = step?.let { "Completes: ${it.label}" } ?: "Whole goal — no specific step",
                options = listOf<Pair<String, String?>>("No specific step" to null) +
                    steps.map { (if (it.done) "✓ " else "") + it.label to it.id },
                onPick = { onLink(draft.goalId, it) },
                enabled = enabled,
                isPlaceholder = step == null,
            )
        }
    }
}

@Composable
private fun GoalHint(text: String, trailing: @Composable RowScope.() -> Unit = {}) {
    val shape = RoundedCornerShape(WF.radius.md)
    Row(
        Modifier
            .fillMaxWidth()
            .background(WF.colors.ai.copy(alpha = 0.07f), shape)
            .border(1.dp, WF.colors.ai.copy(alpha = 0.25f), shape)
            .padding(12.dp),
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(WaffledIcons.Sparkles, contentDescription = null, tint = WF.colors.ai, modifier = Modifier.size(16.dp))
        Text(
            text,
            Modifier.weight(1f),
            style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
            color = WF.colors.ink2,
        )
        trailing()
    }
}
