package app.waffled.core.design

import androidx.compose.foundation.isSystemInDarkTheme
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.Immutable
import androidx.compose.runtime.ReadOnlyComposable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp

/**
 * The Waffled palette — the Android mirror of `apps/ios/.../DesignSystem/Theme.swift`.
 *
 * ⚠️ FROZEN. The **web CSS (`apps/web/src/styles/waffled.css`) is the source of truth**;
 * iOS mirrors it and Android is the third mirror. Never invent a platform-only colour,
 * and never hardcode a hex at a call site — always a token from here.
 *
 * Two documented exceptions where a literal colour is correct:
 *  1. `Color(hexString:)` applied to real `persons.color_hex` data.
 *  2. Identity palettes that must stay distinct regardless of theme — allergen badges,
 *     per-person/per-category coding, reward confetti.
 *
 * Locked by `ThemeTokensTest`, which is checked against `apps/ios/Tests/ThemeTests.swift`.
 */
@Immutable
data class WaffledColors(
    // Surfaces — note elevation INVERTS in dark: `card` is lighter than `canvas`.
    val canvas: Color,
    val rail: Color,
    val panel: Color,
    val card: Color,
    val card2: Color,
    // Ink
    val ink: Color,
    val ink2: Color,
    val ink3: Color,
    /** Text/icons on a solid [ink] fill. NEVER use literal white — see the onInk rule. */
    val onInk: Color,
    // Hairlines
    val hair: Color,
    val hair2: Color,
    val line: Color,
    // Brand — deliberately FIXED across themes; that fixedness is the brand identity.
    val primary: Color,
    val primaryD: Color,
    val gold: Color,
    // AI
    val ai: Color,
    val ai2: Color,
    val aiD: Color,
    // Status
    val success: Color,
    val danger: Color,
    val warn: Color,
    val info: Color,
    // Tints — solid pastels in light, low-opacity washes of the same hue in dark.
    val primaryT: Color,
    val aiT: Color,
    val successT: Color,
    val dangerT: Color,
    val warnT: Color,
    val infoT: Color,
    /**
     * Text/icons drawn on top of a photo or video, under [scrim].
     *
     * The `onInk` rule permits a literal white only on a *saturated coloured* fill, and a
     * photo is neither `ink` nor saturated — so media captions had no legal answer. This
     * is that answer: **fixed white in both themes**, because it sits on a darkened
     * scrim, not on a theme surface. Photo tiles, recipe cards and the screensaver all
     * use it. Never substitute `onInk` here (it is warm off-white in dark and near-black
     * in light, so it would vanish on a dark scrim).
     */
    val onMedia: Color,
    /** The darkening gradient placed under [onMedia]. Fixed across themes. */
    val scrim: Color,
    /** Chart strokes and points; lifted in dark so they read on a card. */
    val successD: Color,
    /** Success-green text on a card or panel. */
    val successInk: Color,
    // Goal heroes carry white text, so they deepen in dark. The "Log" pill on them is a fixed
    // white fill, so its ink ([heroGreenInk] / [heroOrangeInk]) is fixed too.
    val heroGreen: List<Color>,
    val heroOrange: List<Color>,
    /** The picture panel behind a meal's emoji: cooked at home / eating out. */
    val mealPanel: List<Color>,
    val mealPanelOut: List<Color>,
    val isDark: Boolean,
) {
    val heroGreenInk: Color get() = Color(0xFF1C8A56)

    /** The star wallet's gradient, deep enough for white text in both themes (iOS wallet hero). */
    val walletHero: List<Color>
        get() = if (isDark) listOf(Color(0xFF6E56CF), Color(0xFF574299)) else listOf(Color(0xFF9169EA), Color(0xFF7B54E8))
    val heroOrangeInk: Color get() = Color(0xFFC77A1A)
}

private fun hex(value: Long): Color = Color(0xFF000000L or value)

private fun hex(value: Long, alpha: Float): Color =
    Color(0xFF000000L or value).copy(alpha = alpha)

internal val LightColors = WaffledColors(
    canvas = hex(0xFAF7F2),
    rail = hex(0xF1ECE3),
    panel = hex(0xF4EFE7),
    card = hex(0xFFFFFF),
    card2 = hex(0xFCFAF6),
    ink = hex(0x1D1D1F),
    ink2 = hex(0x6B6B70),
    ink3 = hex(0xA6A29B),
    onInk = hex(0xFAF7F2),
    hair = hex(0x282118, 0.08f),
    hair2 = hex(0x282118, 0.045f),
    line = hex(0x282118, 0.18f),
    primary = hex(0xEC6049),
    primaryD = hex(0xD84A33),
    gold = hex(0xF3A93B),
    ai = hex(0x8C74E8),
    ai2 = hex(0xA48CF0),
    aiD = hex(0x6A3FC4),
    success = hex(0x25A368),
    danger = hex(0xC0392B),
    warn = hex(0xC77A1A),
    info = hex(0x2F7FED),
    primaryT = hex(0xF3E2D8),
    aiT = hex(0xEFEAFC),
    successT = hex(0xE4F5EC),
    dangerT = hex(0xFBE3E1),
    warnT = hex(0xFDF2DD),
    infoT = hex(0xE7F0FE),
    onMedia = Color.White,
    scrim = hex(0x000000, 0.42f),
    successD = hex(0x1C9160),
    successInk = hex(0x1C7A4E),
    heroGreen = listOf(hex(0x2BA86B), hex(0x1C8A56)),
    heroOrange = listOf(hex(0xF3A93B), hex(0xE08A1C)),
    mealPanel = listOf(hex(0xF6D9C6), hex(0xE9B596)),
    mealPanelOut = listOf(hex(0xD9E7F6), hex(0xBCD0E9)),
    isDark = false,
)

internal val DarkColors = WaffledColors(
    canvas = hex(0x14110C),
    rail = hex(0x1B160F),
    panel = hex(0x1A1710),
    card = hex(0x232019),
    card2 = hex(0x1C1811),
    ink = hex(0xF3EEE4),
    ink2 = hex(0xADA69A),
    ink3 = hex(0x726B5E),
    onInk = hex(0x14110C),
    hair = hex(0xFFFFFF, 0.10f),
    hair2 = hex(0xFFFFFF, 0.06f),
    line = hex(0xFFFFFF, 0.18f),
    primary = hex(0xEC6049),
    primaryD = hex(0xF0745F),
    gold = hex(0xF3A93B),
    ai = hex(0x6E56CF),
    ai2 = hex(0x8C74E8),
    aiD = hex(0xB9A3F5),
    success = hex(0x34B87A),
    danger = hex(0xE15B4C),
    warn = hex(0xE8A13E),
    info = hex(0x4C9BFF),
    primaryT = hex(0xEC6049, 0.18f),
    aiT = hex(0x8C74E8, 0.20f),
    successT = hex(0x34B87A, 0.20f),
    dangerT = hex(0xE15B4C, 0.18f),
    warnT = hex(0xE8A13E, 0.18f),
    infoT = hex(0x4C9BFF, 0.20f),
    // Fixed across themes on purpose — these sit on a photo, not on a theme surface.
    onMedia = Color.White,
    scrim = hex(0x000000, 0.42f),
    successD = hex(0x34B87A),
    successInk = hex(0x5CCB95),
    heroGreen = listOf(hex(0x1F8A57), hex(0x146B42)),
    heroOrange = listOf(hex(0xC9862A), hex(0xA9650F)),
    mealPanel = listOf(hex(0x3A2A20), hex(0x54392A)),
    mealPanelOut = listOf(hex(0x22303F), hex(0x2C3E55)),
    isDark = true,
)

/**
 * Per-person identity colours. `solid` is FIXED in both themes; only `tint` adapts,
 * washing instead of using a solid pastel in dark.
 */
enum class FamilyColor(
    val solid: Color,
    private val tintLight: Color,
    private val tintDark: Color,
    private val textLight: Color,
    private val textDark: Color,
) {
    Person1(hex(0x2F7FED), hex(0xE7F0FE), hex(0x2F7FED, 0.20f), hex(0x1559B8), hex(0x6BA6FF)),
    Person2(hex(0xE0548B), hex(0xFCE9F1), hex(0xE0548B, 0.22f), hex(0xB22F66), hex(0xEC7FAE)),
    Person3(hex(0x25A368), hex(0xE4F5EC), hex(0x25A368, 0.20f), hex(0x167A4A), hex(0x34B87A)),
    Person4(hex(0x8A5CF0), hex(0xF0E9FD), hex(0x8A5CF0, 0.22f), hex(0x6A3FC4), hex(0xB9A3F5));

    fun tint(isDark: Boolean): Color = if (isDark) tintDark else tintLight

    /** Text on [tint]: deeper in light, lifted in dark. */
    fun text(isDark: Boolean): Color = if (isDark) textDark else textLight

    companion object {
        /** Stable slot assignment, matching the iOS ordering. */
        fun forIndex(index: Int): FamilyColor = entries[((index % entries.size) + entries.size) % entries.size]
    }
}

/** Corner radii — the only non-colour scale iOS actually declares. */
object WaffledRadius {
    val xs: Dp = 8.dp
    val sm: Dp = 12.dp
    val md: Dp = 16.dp
    val lg: Dp = 22.dp
    val xl: Dp = 30.dp
    /** Fully-rounded pill. */
    val pill: Dp = 999.dp
}

/**
 * Spacing scale. iOS does NOT tokenise spacing — every call site inlines a number.
 * These are the measured de-facto values (by frequency across `apps/ios/Sources`),
 * declared properly here so Android doesn't inherit that inconsistency.
 */
object WaffledSpacing {
    /** The phone tab bar above the system navigation inset. */
    val tabBarHeight: Dp = 64.dp

    val xxs: Dp = 4.dp
    val xs: Dp = 6.dp
    val sm: Dp = 8.dp
    val md: Dp = 10.dp
    val lg: Dp = 12.dp
    val xl: Dp = 14.dp
    val xxl: Dp = 16.dp
    val xxxl: Dp = 20.dp

    /**
     * Bottom padding every screen owes, because content scrolls UNDER the tab bar.
     *
     * iOS uses 110. Android needs more: the bar is 64dp of content PLUS
     * `navigationBarsPadding()`, which is ~48dp under 3-button navigation — so 110 leaves
     * the last row clipped on exactly the devices least likely to be tested. 128 clears
     * both gesture and 3-button navigation.
     */
    val tabBarClearance: Dp = 128.dp
}

val LocalWaffledColors = staticCompositionLocalOf { LightColors }

/** Token entry point: `WF.colors.card`, `WF.radius.lg`, `WF.spacing.lg`. */
object WF {
    val colors: WaffledColors
        @Composable @ReadOnlyComposable get() = LocalWaffledColors.current
    val radius = WaffledRadius
    val spacing = WaffledSpacing
    val type = WaffledType
}

@Composable
fun WaffledTheme(
    darkTheme: Boolean = isSystemInDarkTheme(),
    content: @Composable () -> Unit,
) {
    val colors = if (darkTheme) DarkColors else LightColors
    CompositionLocalProvider(LocalWaffledColors provides colors) {
        // Material3 components draw their OWN container from MaterialTheme.colorScheme —
        // menus, sheets, dialogs, pickers. Left at the default, a menu opened over a dark
        // screen with a near-white surface and unreadable text. Bridging our tokens into
        // the M3 scheme fixes every such component at once; see MaterialBridge.
        MaterialTheme(colorScheme = colors.toMaterialScheme(), content = content)
    }
}
