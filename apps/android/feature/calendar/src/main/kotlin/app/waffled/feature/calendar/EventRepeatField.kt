package app.waffled.feature.calendar

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.FamilyColor
import app.waffled.core.design.WF
import app.waffled.core.design.wfChip
import app.waffled.core.design.wfField
import java.time.LocalDate
import java.time.format.TextStyle as DateTextStyle
import java.util.Locale

private val FREQUENCIES = listOf(
    "Does not repeat" to RepeatFreq.None,
    "Daily" to RepeatFreq.Daily,
    "Every weekday (Mon–Fri)" to RepeatFreq.Weekdays,
    "Weekly" to RepeatFreq.Weekly,
    "Monthly" to RepeatFreq.Monthly,
    "Custom…" to RepeatFreq.Custom,
)

private val ORDINALS = listOf(1 to "first", 2 to "second", 3 to "third", 4 to "fourth", 5 to "fifth", -1 to "last")

/**
 * The "Repeats" picker: presets, a builder for the rest, when it ends, and the rule in words.
 * A rule the builder can't show is kept as it is until something here is changed.
 */
@Composable
internal fun RepeatField(draft: EventDraft, enabled: Boolean, onChange: (EventDraft) -> Unit) {
    val repeat = draft.repeat
    val start = draft.date
    fun set(next: RepeatState) = onChange(draft.copy(repeat = next))

    EditorGroup("Repeats") {
        MenuField(
            value = FREQUENCIES.first { it.second == repeat.freq }.first,
            options = FREQUENCIES,
            onPick = { set(repeat.withFreq(it)) },
            enabled = enabled,
        )
        if (repeat.freq == RepeatFreq.Weekly) WeekdayChips(repeat, start, enabled, { next -> set(next) })
        if (repeat.freq == RepeatFreq.Custom) CustomBuilder(repeat, start, enabled, { next -> set(next) })
        if (repeat.freq != RepeatFreq.None) {
            EndsField(draft, enabled, onChange)
            Text(
                text = draft.repeatSummary(),
                style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.SemiBold),
                color = WF.colors.ink3,
            )
        }
    }
}

@Composable
private fun CustomBuilder(repeat: RepeatState, start: LocalDate, enabled: Boolean, set: (RepeatState) -> Unit) {
    fun unitLabel(unit: CustomUnit) = unit.name.lowercase() + if (repeat.interval == 1) "" else "s"

    InlineRow("Every") {
        Stepper(repeat.interval, 1..99, enabled) { n -> set(repeat.built { it.copy(interval = n) }) }
        MenuField(
            value = unitLabel(repeat.unit),
            options = CustomUnit.entries.map { unitLabel(it) to it },
            onPick = { unit -> set(repeat.built { it.copy(unit = unit) }) },
            enabled = enabled,
            compact = true,
        )
    }
    if (repeat.unit == CustomUnit.Week) WeekdayChips(repeat, start, enabled, set)
    if (repeat.unit == CustomUnit.Month) {
        val weekday = start.dayOfWeek.getDisplayName(DateTextStyle.FULL, Locale.US)
        val options = listOf("On day ${start.dayOfMonth}" to 0) + ORDINALS.map { (n, word) -> "On the $word $weekday" to n }
        val current = if (repeat.monthlyMode == MonthlyMode.DayOfMonth) 0 else repeat.monthlyOrdinal
        MenuField(
            value = (options.firstOrNull { it.second == current } ?: options.first()).first,
            options = options,
            onPick = { n ->
                set(
                    repeat.built {
                        if (n == 0) {
                            it.copy(monthlyMode = MonthlyMode.DayOfMonth)
                        } else {
                            it.copy(monthlyMode = MonthlyMode.NthWeekday, monthlyOrdinal = n)
                        }
                    },
                )
            },
            enabled = enabled,
        )
    }
}

@Composable
private fun WeekdayChips(repeat: RepeatState, start: LocalDate, enabled: Boolean, set: (RepeatState) -> Unit) {
    val on = repeat.weekdaysOn(start)
    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        for (code in Recurrence.weekdays) {
            Box(
                Modifier
                    .weight(1f)
                    .height(36.dp)
                    .wfChip(selected = code in on, tint = FamilyColor.Person3.solid)
                    .clickable(enabled = enabled) { set(repeat.toggleWeekday(code, start)) },
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    text = code.take(1) + code.drop(1).lowercase(),
                    style = TextStyle(fontSize = 13.sp, fontWeight = FontWeight.Bold),
                    color = WF.colors.ink,
                    maxLines = 1,
                )
            }
        }
    }
}

@Composable
private fun EndsField(draft: EventDraft, enabled: Boolean, onChange: (EventDraft) -> Unit) {
    var pickingDay by remember { mutableStateOf(false) }
    InlineRow("Ends") {
        MenuField(
            value = draft.repeatEnd.label,
            options = RepeatEnd.entries.map { (if (it == RepeatEnd.After) "After…" else it.label) to it },
            onPick = { onChange(draft.copy(repeatEnd = it)) },
            enabled = enabled,
            compact = true,
        )
    }
    when (draft.repeatEnd) {
        RepeatEnd.Never -> Unit
        RepeatEnd.On -> WhenPill(EventEnd.dayLabel(draft.untilDate), "Last day", pickingDay, enabled) { pickingDay = true }
        RepeatEnd.After -> Row(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Stepper(draft.occurrenceCount, 1..365, enabled) { onChange(draft.copy(occurrenceCount = it)) }
            InlineLabel(if (draft.occurrenceCount == 1) "occurrence" else "occurrences")
        }
    }
    if (pickingDay) {
        WaffledDatePickerDialog(
            initial = draft.untilDate,
            minDate = draft.date,
            onDismiss = { pickingDay = false },
            onPick = {
                onChange(draft.copy(untilDate = it))
                pickingDay = false
            },
        )
    }
}

@Composable
private fun InlineRow(label: String, content: @Composable RowScope.() -> Unit) {
    Row(horizontalArrangement = Arrangement.spacedBy(12.dp), verticalAlignment = Alignment.CenterVertically) {
        InlineLabel(label)
        content()
    }
}

@Composable
private fun InlineLabel(text: String) {
    Text(text, style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold), color = WF.colors.ink2)
}

@Composable
private fun Stepper(value: Int, range: IntRange, enabled: Boolean, onChange: (Int) -> Unit) {
    Row(Modifier.wfField(radius = WF.radius.sm), verticalAlignment = Alignment.CenterVertically) {
        StepButton(Icons.Filled.Remove, "Fewer", enabled && value > range.first) { onChange(value - 1) }
        Text(
            text = "$value",
            modifier = Modifier.widthIn(min = 24.dp),
            style = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Bold, textAlign = TextAlign.Center),
            color = WF.colors.ink,
        )
        StepButton(Icons.Filled.Add, "More", enabled && value < range.last) { onChange(value + 1) }
    }
}

@Composable
private fun StepButton(icon: ImageVector, label: String, enabled: Boolean, onClick: () -> Unit) {
    Box(
        Modifier.clickable(enabled = enabled, onClick = onClick).padding(horizontal = 10.dp, vertical = 9.dp),
    ) {
        Icon(icon, contentDescription = label, tint = if (enabled) WF.colors.ink else WF.colors.ink3, modifier = Modifier.size(18.dp))
    }
}
