package app.waffled.android.auth

import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import app.waffled.core.design.R
import app.waffled.core.design.WF

/**
 * The bouncing house mark, while the stored session is read. The system splash draws the
 * same mark at the same size on the same colour, so it picks up from there.
 */
@Composable
fun SplashView(modifier: Modifier = Modifier) {
    val bob by rememberInfiniteTransition(label = "splash").animateFloat(
        initialValue = 0f,
        targetValue = -18f,
        animationSpec = infiniteRepeatable(tween(600, easing = FastOutSlowInEasing), RepeatMode.Reverse),
        label = "bob",
    )
    Box(modifier.fillMaxSize().background(WF.colors.canvas), contentAlignment = Alignment.Center) {
        Image(
            painterResource(R.drawable.waffled_mark),
            contentDescription = "Waffled",
            modifier = Modifier.size(128.dp).graphicsLayer {
                translationY = bob.dp.toPx()
            },
        )
    }
}
