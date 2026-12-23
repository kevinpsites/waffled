package app.waffled.core.design

import androidx.compose.foundation.Image
import androidx.compose.foundation.layout.size
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.Dp

/** The Waffled logo mark. Decorative: the words beside it carry the name. */
@Composable
fun WaffledMark(size: Dp, modifier: Modifier = Modifier) {
    Image(painterResource(R.drawable.waffled_mark), contentDescription = null, modifier = modifier.size(size))
}
