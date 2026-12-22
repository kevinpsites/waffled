package app.waffled.feature.rewards

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import app.waffled.core.design.OnReturn

/**
 * Loads the balances each time the screen comes into view, and when a chore or reward
 * changes elsewhere. One per screen: a page that embeds another rewards view loads for both.
 */
@Composable
fun KeepRewardsFresh(model: RewardsModel) {
    OnReturn(model) { model.load() }
    LaunchedEffect(model) {
        model.refreshBus?.state?.collect { if (model.loaded && model.isStale()) model.load() }
    }
}
