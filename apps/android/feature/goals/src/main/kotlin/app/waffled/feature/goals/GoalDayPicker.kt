package app.waffled.feature.goals

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CalendarMonth
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.WF
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

// The Material picker works in UTC milliseconds; reading a day back in any other zone lands
// a negative-offset device on the previous date.
internal fun dayMillis(day: LocalDate): Long = day.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()

internal fun dayOf(utcMillis: Long): LocalDate = Instant.ofEpochMilli(utcMillis).atZone(ZoneOffset.UTC).toLocalDate()

internal fun isPickable(utcMillis: Long, latest: LocalDate?): Boolean =
    latest == null || !dayOf(utcMillis).isAfter(latest)

/** A pill showing [day] that opens the date picker, up to [latest] when given. */
@Composable
internal fun GoalDayChip(
    day: LocalDate,
    onPick: (LocalDate) -> Unit,
    modifier: Modifier = Modifier,
    latest: LocalDate? = null,
) {
    var open by remember { mutableStateOf(false) }
    val shape = RoundedCornerShape(WF.radius.sm)
    Row(
        modifier
            .background(WF.colors.panel, shape)
            .border(1.dp, WF.colors.hair, shape)
            .clip(shape)
            .clickable(onClickLabel = "Pick a date") { open = true }
            .padding(horizontal = WF.spacing.lg, vertical = 9.dp),
        horizontalArrangement = Arrangement.spacedBy(WF.spacing.xs),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Filled.CalendarMonth, contentDescription = null, tint = WF.colors.ink3, modifier = Modifier.size(15.dp))
        Text(
            dayText(day),
            style = WF.type.size(14.sp, FontWeight.SemiBold),
            color = WF.colors.ink,
            maxLines = 1,
            softWrap = false,
        )
    }
    if (open) GoalDayPickerDialog(day, latest, onPick, onDismiss = { open = false })
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun GoalDayPickerDialog(
    day: LocalDate,
    latest: LocalDate?,
    onPick: (LocalDate) -> Unit,
    onDismiss: () -> Unit,
) {
    val state = rememberDatePickerState(
        initialSelectedDateMillis = dayMillis(day),
        selectableDates = remember(latest) {
            object : SelectableDates {
                override fun isSelectableDate(utcTimeMillis: Long) = isPickable(utcTimeMillis, latest)
                override fun isSelectableYear(year: Int) = latest == null || year <= latest.year
            }
        },
    )
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = {
                state.selectedDateMillis?.let { onPick(dayOf(it)) }
                onDismiss()
            }) { Text("Done", color = WF.colors.primary) }
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel", color = WF.colors.ink2) }
        },
    ) {
        DatePicker(state = state)
    }
}
