package app.waffled.feature.rewards

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowForward
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledPrimaryCTA
import kotlinx.coroutines.launch

/** One trade priced up: [rate] applied [times] times against a balance of [have]. */
internal data class TradeQuote(val rate: RewardsApi.Conversion, val times: Int, val have: Int) {
    val cost: Int get() = rate.fromAmount * times
    val gain: Int get() = rate.toAmount * times
    val canAfford: Boolean get() = times <= RewardsMath.maxTrades(have, rate.fromAmount)
    val shortfall: String get() = "Not enough ${rate.from.label ?: rate.fromCurrency} to trade $times×."

    companion object {
        fun symbol(side: RewardsApi.Conversion.Side): String = side.symbol?.takeIf { it.isNotBlank() } ?: "•"

        fun rateLabel(rate: RewardsApi.Conversion): String =
            "${rate.fromAmount} ${symbol(rate.from)} ${rate.from.label ?: rate.fromCurrency}  →  " +
                "${rate.toAmount} ${symbol(rate.to)} ${rate.to.label ?: rate.toCurrency}"

        fun errorText(reason: String?): String =
            if (reason?.contains("not enough", ignoreCase = true) == true) {
                "Not enough to trade that many times."
            } else {
                "Couldn’t complete that trade."
            }
    }
}

/** Trade a person's balance through one of the household's rates. */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun TradeSheet(
    personId: String,
    personName: String,
    conversions: List<RewardsApi.Conversion>,
    model: RewardsModel,
    onDismiss: () -> Unit,
) {
    val scope = rememberCoroutineScope()
    var rateId by remember { mutableStateOf(conversions.firstOrNull()?.id) }
    var times by remember { mutableIntStateOf(1) }
    var busy by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    var menuOpen by remember { mutableStateOf(false) }

    val rate = conversions.firstOrNull { it.id == rateId }
    val quote = rate?.let { TradeQuote(it, times, model.balance(personId, it.fromCurrency)) }
    val box = RoundedCornerShape(WF.radius.md)

    ModalBottomSheet(
        onDismissRequest = onDismiss,
        sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
        containerColor = WF.colors.canvas,
    ) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .padding(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(18.dp),
        ) {
            SheetTitleRow("Trade", onCancel = onDismiss)

            Column(verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text("Trade currencies", style = WF.type.title, color = WF.colors.ink)
                Text("for $personName", style = WF.type.bodySmall, color = WF.colors.ink3)
            }

            Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                SectionLabel("Trade")
                Box {
                    Row(
                        Modifier
                            .fillMaxWidth()
                            .clip(box)
                            .background(WF.colors.panel)
                            .clickable { menuOpen = true }
                            .padding(horizontal = 14.dp, vertical = 12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text(
                            text = rate?.let(TradeQuote::rateLabel) ?: "Pick a rate",
                            modifier = Modifier.weight(1f),
                            style = TextStyle(fontSize = 15.sp, fontWeight = FontWeight.SemiBold),
                            color = if (rate != null) WF.colors.ink else WF.colors.ink3,
                        )
                        Icon(
                            Icons.Filled.KeyboardArrowDown,
                            contentDescription = null,
                            tint = WF.colors.ink3,
                            modifier = Modifier.size(18.dp),
                        )
                    }
                    DropdownMenu(
                        expanded = menuOpen,
                        onDismissRequest = { menuOpen = false },
                        containerColor = WF.colors.card,
                    ) {
                        conversions.forEach { c ->
                            DropdownMenuItem(
                                text = { Text(TradeQuote.rateLabel(c), style = WF.type.body, color = WF.colors.ink) },
                                onClick = {
                                    menuOpen = false
                                    rateId = c.id
                                    error = null
                                },
                            )
                        }
                    }
                }
            }

            Column(verticalArrangement = Arrangement.spacedBy(9.dp)) {
                SectionLabel("How many times")
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    AmountStep(plus = false) { times = (times - 1).coerceAtLeast(1); error = null }
                    Text(
                        text = "$times",
                        modifier = Modifier.widthIn(min = 30.dp),
                        style = TextStyle(fontSize = 18.sp, fontWeight = FontWeight.Bold),
                        color = WF.colors.ink,
                    )
                    AmountStep(plus = true) { times += 1; error = null }
                }
            }

            if (quote != null) {
                val from = TradeQuote.symbol(quote.rate.from)
                val total = TextStyle(fontSize = 16.sp, fontWeight = FontWeight.Black)
                Row(
                    Modifier.fillMaxWidth().background(WF.colors.panel, box).padding(14.dp),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                ) {
                    Text("−${quote.cost} $from", style = total, color = WF.colors.primary)
                    Icon(
                        Icons.AutoMirrored.Filled.ArrowForward,
                        contentDescription = "becomes",
                        tint = WF.colors.ink3,
                        modifier = Modifier.size(15.dp),
                    )
                    Text("+${quote.gain} ${TradeQuote.symbol(quote.rate.to)}", style = total, color = WF.colors.success)
                    Spacer(Modifier.weight(1f))
                    Text("has ${quote.have} $from", style = WF.type.caption, color = WF.colors.ink3)
                }
            }

            (error ?: quote?.takeIf { !it.canAfford }?.shortfall)?.let {
                Text(it, style = WF.type.bodySmall, color = WF.colors.primary)
            }

            WaffledPrimaryCTA(
                label = if (busy) "Trading…" else "Trade",
                onClick = {
                    val id = rateId ?: return@WaffledPrimaryCTA
                    scope.launch {
                        busy = true
                        error = model.trade(id, personId, times)
                        busy = false
                        if (error == null) onDismiss()
                    }
                },
                isBusy = busy,
                isDisabled = busy || quote?.canAfford != true,
            )
        }
    }
}

/** Cancel on the left, the title centred — the sheets' shared header. */
@Composable
internal fun SheetTitleRow(title: String, onCancel: () -> Unit) {
    Box(Modifier.fillMaxWidth(), contentAlignment = Alignment.Center) {
        TextButton(onClick = onCancel, modifier = Modifier.align(Alignment.CenterStart)) {
            Text("Cancel", style = WF.type.label, color = WF.colors.primary)
        }
        Text(title, style = TextStyle(fontSize = 17.sp, fontWeight = FontWeight.Bold), color = WF.colors.ink)
    }
}
