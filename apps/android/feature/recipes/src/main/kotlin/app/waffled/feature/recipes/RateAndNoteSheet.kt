package app.waffled.feature.recipes

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.outlined.CalendarMonth
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.SelectableDates
import androidx.compose.material3.SheetValue
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.RatingRow
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledActionPill
import app.waffled.core.design.WaffledCard
import app.waffled.core.design.WaffledTextField
import app.waffled.core.food.RecipeCookDTO
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonObject
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * Rate and note a cook: a new one (Mark cooked), or [editing] a logged one. It knows nothing
 * about the recipe page, so the Plan and Cook Mode open the same sheet.
 *
 * [onSave] gets the request body: `CookDraft.createBody` for a new cook, `editBody` for an
 * edit. Returning false keeps the sheet and what was typed. [onDismiss] always follows a save.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RateAndNoteSheet(
    title: String,
    onSave: suspend (JsonObject) -> Boolean,
    onDismiss: () -> Unit,
    editing: RecipeCookDTO? = null,
    onDelete: (suspend () -> Boolean)? = null,
    /** The night being logged, when it isn't today. */
    initialDate: LocalDate? = null,
    today: LocalDate = LocalDate.now(),
) {
    val scope = rememberCoroutineScope()
    var draft by rememberSaveable(editing?.id, stateSaver = CookDraftSaver) {
        mutableStateOf(editing?.let { CookDraft.of(it, today) } ?: CookDraft(initialDate ?: today))
    }
    var busy by remember { mutableStateOf(false) }
    var failed by rememberSaveable { mutableStateOf(false) }
    var pickingDate by rememberSaveable { mutableStateOf(false) }
    var confirmingDelete by rememberSaveable { mutableStateOf(false) }

    fun run(work: suspend () -> Boolean) {
        if (busy) return
        busy = true
        failed = false
        scope.launch {
            val ok = work()
            busy = false
            if (ok) onDismiss() else failed = true
        }
    }

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        // Leaving mid-save would cancel the request with its outcome unknown.
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true, confirmValueChange = { it != SheetValue.Hidden || !busy }),
        containerColor = WF.colors.canvas,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(start = 20.dp, end = 20.dp, bottom = 20.dp),
            verticalArrangement = Arrangement.spacedBy(20.dp),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                SectionLabel(if (editing == null) "Mark cooked" else "Edit this cook")
                Text(
                    title,
                    style = WF.type.serif(24.sp, FontWeight.Bold),
                    color = WF.colors.ink,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                if (editing == null) {
                    Text(
                        "Ratings and a note are optional. They help next time.",
                        style = WF.type.size(14.sp),
                        color = WF.colors.ink2,
                    )
                }
            }

            WaffledCard {
                Row(
                    Modifier.fillMaxWidth().clickable { pickingDate = true }.heightIn(min = 44.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Text("Cooked on", Modifier.weight(1f), style = WF.type.size(15.sp, FontWeight.SemiBold), color = WF.colors.ink)
                    Text(
                        remember(draft.date, today) { CookLogFormat.dateLabel(draft.date.toString(), today) },
                        style = WF.type.size(15.sp, FontWeight.SemiBold),
                        color = WF.colors.primaryD,
                    )
                    Icon(Icons.Outlined.CalendarMonth, null, tint = WF.colors.primaryD)
                }
            }

            WaffledCard {
                Column(verticalArrangement = Arrangement.spacedBy(18.dp)) {
                    RatingRow("Taste", "not again", "loved it", draft.taste) { draft = draft.copy(taste = it) }
                    RatingRow("Filling", "light", "very filling", draft.filling) { draft = draft.copy(filling = it) }
                    RatingRow("Cost", "cheap", "pricey", draft.cost) { draft = draft.copy(cost = it) }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                SectionLabel("Note")
                WaffledTextField(
                    value = draft.note,
                    onValueChange = { draft = draft.copy(note = it) },
                    placeholder = "e.g. Doubled the sauce, good call.",
                    singleLine = false,
                    minHeight = 96.dp,
                )
            }

            if (failed) SheetError("Couldn’t save that. Try again.")

            WaffledActionPill(
                label = if (busy) "Saving…" else if (editing == null) "Log it" else "Save",
                modifier = Modifier.fillMaxWidth(),
                icon = if (editing == null) Icons.Filled.Check else null,
                prominent = true,
                enabled = !busy,
            ) {
                run { onSave(if (editing == null) draft.createBody(today) else draft.editBody()) }
            }

            if (editing != null && onDelete != null) {
                SheetTextButton("Delete this cook", WF.colors.danger, enabled = !busy) { confirmingDelete = true }
            }
            SheetTextButton("Cancel", WF.colors.ink2, enabled = !busy, onClick = onDismiss)
        }
    }

    if (pickingDate) {
        CookedOnDialog(draft.date, today, onDismiss = { pickingDate = false }) {
            draft = draft.copy(date = it)
            pickingDate = false
        }
    }
    if (confirmingDelete && onDelete != null) {
        RecipeConfirmDialog(
            title = "Delete this cook?",
            body = "It comes off the cook log and the cooked count.",
            confirm = "Delete",
            onDismiss = { confirmingDelete = false },
        ) { run(onDelete) }
    }
}

private val CookDraftSaver = Saver<CookDraft, String>(save = { it.saved() }, restore = { CookDraft.restore(it) })

@Composable
internal fun SheetTextButton(
    text: String,
    color: androidx.compose.ui.graphics.Color,
    enabled: Boolean = true,
    onClick: () -> Unit,
) {
    Text(
        text,
        Modifier.fillMaxWidth().clickable(enabled = enabled, onClick = onClick).padding(vertical = 12.dp),
        style = WF.type.size(15.sp, FontWeight.SemiBold),
        color = color,
        textAlign = TextAlign.Center,
    )
}

/**
 * Material's picker speaks UTC midnights, so the day converts through UTC to stay the day that
 * was tapped. Local because features can't share one until core:design has it.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CookedOnDialog(initial: LocalDate, latest: LocalDate, onDismiss: () -> Unit, onPick: (LocalDate) -> Unit) {
    fun millis(day: LocalDate) = day.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli()
    val ceiling = millis(latest)
    val state = rememberDatePickerState(
        initialSelectedDateMillis = millis(initial),
        selectableDates = object : SelectableDates {
            override fun isSelectableDate(utcTimeMillis: Long) = utcTimeMillis <= ceiling
            override fun isSelectableYear(year: Int) = year <= latest.year
        },
    )
    DatePickerDialog(
        onDismissRequest = onDismiss,
        confirmButton = {
            TextButton(onClick = {
                state.selectedDateMillis
                    ?.let { onPick(Instant.ofEpochMilli(it).atZone(ZoneOffset.UTC).toLocalDate()) }
                    ?: onDismiss()
            }) { Text("OK") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    ) { DatePicker(state) }
}
