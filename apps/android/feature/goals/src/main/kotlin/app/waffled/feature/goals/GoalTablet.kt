package app.waffled.feature.goals

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Tv
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.Text
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.compose.ui.window.DialogWindowProvider
import androidx.core.view.WindowCompat
import app.waffled.core.design.SectionLabel
import app.waffled.core.design.WF
import app.waffled.core.design.WaffledEmojiTile
import app.waffled.core.design.wfShadow1
import app.waffled.core.design.wfShadow3

/** Where the tablet's goal pages split, and what the editor's large preview says. */
internal object GoalTabletLayout {

    /** Whether a goal's cards sit in two columns across [widthDp] of page. */
    fun pairsCards(widthDp: Float): Boolean = widthDp >= 680f

    /** The editor's preview pane, or null where it would squeeze the form. */
    fun previewPaneWidth(widthDp: Float): Float? =
        if (widthDp < 900f) null else (widthDp * 0.4f).coerceAtMost(480f)

    fun previewPlacement(draft: GoalDraft): String = when (draft.tier) {
        GoalDraft.Tier.Spotlight -> "The spotlight on the home screen"
        GoalDraft.Tier.Pinned -> "Pinned to the top of the goals list"
        GoalDraft.Tier.Normal -> "Lives in the goals list"
    }

    fun previewMilestones(draft: GoalDraft): List<GoalDraft.MilestoneDraft> =
        if (draft.hasRewards) draft.milestones.filter { it.threshold.isNotBlank() }.take(4) else emptyList()
}

/**
 * Holds [GoalCreateSheet]: a full page on a tablet, so its two panes have room; a sheet on a
 * phone. Public because Weekly Planning opens the same editor.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun GoalEditorHost(kiosk: Boolean, onDismiss: () -> Unit, content: @Composable () -> Unit) {
    if (!kiosk) {
        ModalBottomSheet(
            onDismissRequest = onDismiss,
            sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true),
            containerColor = WF.colors.canvas,
        ) { content() }
        return
    }
    Dialog(
        onDismissRequest = onDismiss,
        properties = DialogProperties(
            dismissOnClickOutside = false,
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        val view = LocalView.current
        val dark = WF.colors.isDark
        SideEffect {
            // The dialog has its own window, so the app's bar icon colours don't reach it.
            val window = (view.parent as? DialogWindowProvider)?.window ?: return@SideEffect
            WindowCompat.getInsetsController(window, view).apply {
                isAppearanceLightStatusBars = !dark
                isAppearanceLightNavigationBars = !dark
            }
        }
        Box(
            Modifier
                .fillMaxSize()
                .background(WF.colors.canvas)
                .windowInsetsPadding(WindowInsets.safeDrawing),
        ) { content() }
    }
}

/** The editor's right-hand pane: the goal at the size the family display shows it. */
@Composable
internal fun GoalPreviewPane(draft: GoalDraft, modifier: Modifier = Modifier) {
    Column(modifier.background(WF.colors.panel).padding(28.dp)) {
        SectionLabel("Live preview")
        Text(
            "How this goal appears on the family hub.",
            modifier = Modifier.padding(top = 4.dp),
            style = WF.type.size(12.5.sp, FontWeight.Medium),
            color = WF.colors.ink2,
        )
        Column(
            // Scrolls so an open keyboard can't clip it; a tall pane still centres the card.
            Modifier.weight(1f).fillMaxWidth().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        ) {
            LargePreviewCard(draft)
            val milestones = GoalTabletLayout.previewMilestones(draft)
            if (milestones.isNotEmpty()) MilestoneTrack(milestones)
            Row(
                Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Icon(Icons.Outlined.Tv, contentDescription = null, tint = WF.colors.ink3, modifier = Modifier.size(16.dp))
                Text(
                    GoalTabletLayout.previewPlacement(draft),
                    style = WF.type.size(12.sp, FontWeight.SemiBold),
                    color = WF.colors.ink3,
                )
            }
        }
    }
}

@Composable
private fun LargePreviewCard(draft: GoalDraft) {
    val featured = draft.tier != GoalDraft.Tier.Normal
    val shape = RoundedCornerShape(if (featured) WF.radius.xl else WF.radius.lg)
    val fill = if (featured) {
        Modifier.wfShadow3(shape).background(goalHeroBrush(listOf(WF.colors.primary, WF.colors.primaryD)), shape)
    } else {
        Modifier.wfShadow1(shape).background(WF.colors.card, shape)
    }
    // White on the saturated coral fill is the allowed literal-white case.
    val main = if (featured) Color.White else WF.colors.ink
    val soft = if (featured) Color.White.copy(alpha = 0.92f) else WF.colors.ink2
    Column(Modifier.fillMaxWidth().then(fill).padding(if (featured) 22.dp else 20.dp)) {
        Row(
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = if (featured) Alignment.CenterVertically else Alignment.Top,
        ) {
            WaffledEmojiTile(
                emoji = "🎯",
                size = if (featured) 30.dp else 27.dp,
                frame = if (featured) 60.dp else 52.dp,
                background = if (featured) Color.White.copy(alpha = 0.18f) else WF.colors.dangerT,
                cornerRadius = 16.dp,
            )
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(3.dp)) {
                if (featured) {
                    GoalHeroPill("★ FEATURED · ${if (draft.shared) "SHARED" else "EACH TRACKS"}")
                } else {
                    Text(
                        if (draft.shared) "SHARED GOAL" else "EACH TRACKS OWN",
                        style = WF.type.size(11.sp, FontWeight.Black),
                        color = WF.colors.ink3,
                    )
                }
                Text(
                    draft.previewTitle,
                    style = WF.type.serif(if (featured) 23.sp else 20.sp),
                    color = main,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    draft.previewSubtitle,
                    style = WF.type.size(12.5.sp, FontWeight.SemiBold),
                    color = soft,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
            if (featured && !draft.isChecklist) {
                GoalRing(
                    value = 0f,
                    size = 60.dp,
                    lineWidth = 6.dp,
                    stroke = Color.Transparent,
                    track = Color.White.copy(alpha = 0.3f),
                ) { Text("0", style = WF.type.serif(19.sp), color = Color.White) }
            }
        }
        if (!featured && !draft.isChecklist) {
            Box(Modifier.padding(top = 18.dp).fillMaxWidth().height(9.dp).background(WF.colors.panel, CircleShape))
            Text(
                if (draft.isHabit) "Just getting started" else "0 of ${draft.target} ${draft.unit.trim()} · just getting started",
                modifier = Modifier.padding(top = 9.dp),
                style = WF.type.size(12.5.sp, FontWeight.SemiBold),
                color = WF.colors.ink2,
            )
        }
    }
}

@Composable
private fun MilestoneTrack(milestones: List<GoalDraft.MilestoneDraft>) {
    val shape = RoundedCornerShape(WF.radius.lg)
    Column(
        Modifier.fillMaxWidth().wfShadow1(shape).background(WF.colors.card, shape).padding(18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        SectionLabel("Milestones & rewards")
        Box {
            Box(
                Modifier
                    .padding(start = 20.dp, end = 20.dp, top = 15.dp)
                    .fillMaxWidth()
                    .height(3.dp)
                    .background(WF.colors.hair, CircleShape),
            )
            Row {
                milestones.forEach { m ->
                    Column(
                        Modifier.weight(1f),
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                    ) {
                        Box(
                            Modifier
                                .size(32.dp)
                                .clip(CircleShape)
                                .background(WF.colors.panel)
                                .border(3.dp, WF.colors.card, CircleShape),
                            contentAlignment = Alignment.Center,
                        ) { Text(m.emoji, style = WF.type.size(15.sp)) }
                        Text(m.threshold, style = WF.type.size(11.sp, FontWeight.Black), color = WF.colors.ink)
                        if (m.reward.isNotBlank()) {
                            Text(
                                m.reward,
                                style = WF.type.size(10.sp, FontWeight.SemiBold).copy(textAlign = TextAlign.Center),
                                color = WF.colors.ink3,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }
                    }
                }
            }
        }
    }
}
