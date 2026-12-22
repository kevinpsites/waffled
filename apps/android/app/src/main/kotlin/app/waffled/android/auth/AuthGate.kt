package app.waffled.android.auth

import android.net.Uri
import androidx.browser.customtabs.CustomTabsIntent
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalConfiguration
import androidx.compose.ui.platform.LocalContext
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import app.waffled.android.AppContainer
import app.waffled.feature.kiosk.KioskCodeEntrySheet
import app.waffled.feature.kiosk.KioskShellLayout

/**
 * Stands between the user and the app: `loading → login → shell`.
 *
 * The loading phase matters — it stops the login screen flashing at someone who is
 * already signed in while the encrypted token is read back.
 */
@Composable
fun AuthGate(
    container: AppContainer,
    content: @Composable (SessionViewModel) -> Unit,
) {
    val vm: SessionViewModel = viewModel(
        factory = remember(container) { sessionViewModelFactory(container) },
    )
    val phase by vm.phase.collectAsStateWithLifecycle()
    val login by vm.login.collectAsStateWithLifecycle()
    val context = LocalContext.current

    val oidcCallback by container.pendingOidcCallback.collectAsStateWithLifecycle()
    LaunchedEffect(oidcCallback) {
        val uri = oidcCallback ?: return@LaunchedEffect
        container.pendingOidcCallback.value = null
        vm.completeOidc(uri)
    }

    val tablet = KioskShellLayout.isTablet(LocalConfiguration.current.smallestScreenWidthDp)
    var settingUpKiosk by rememberSaveable { mutableStateOf(false) }

    when (val p = phase) {
        SessionPhase.Loading -> SplashView()

        is SessionPhase.SignedOut -> LoginScreen(
            state = login,
            status = p.status,
            onCheckAgain = vm::checkAgain,
            onSetUpKiosk = if (tablet) ({ settingUpKiosk = true }) else null,
            onEmailChange = vm::onEmailChange,
            onPasswordChange = vm::onPasswordChange,
            onSubmit = vm::signIn,
            onDismissError = vm::dismissError,
            onServerUrlChange = vm::onServerUrlChange,
            onUseServer = vm::useServer,
            // The provider's page opens in a Custom Tab and returns through the
            // `waffled://auth/callback` deep link (MainActivity → pendingOidcCallback).
            onStartOidc = {
                CustomTabsIntent.Builder().build().launchUrl(context, Uri.parse(vm.oidcStartUrl()))
            },
        )

        is SessionPhase.SignedIn -> content(vm)
    }

    if (settingUpKiosk && phase is SessionPhase.SignedOut) {
        KioskCodeEntrySheet(container.kioskMode, onDismiss = { settingUpKiosk = false })
    }
}

@Suppress("UNCHECKED_CAST")
private fun sessionViewModelFactory(container: AppContainer) =
    object : ViewModelProvider.Factory {
        override fun <T : ViewModel> create(modelClass: Class<T>): T =
            SessionViewModel(
                auth = container.auth,
                api = container.authApi,
                onSessionChanged = container::newSessionScope,
                _phase = container.sessionPhase,
                onExpired = {
                    // First, or an event arriving now would set this person's reminders again.
                    container.identity.clear()
                    container.eventReminders.clearEventReminders()
                    container.kioskMode.onPersonSessionExpired()
                },
                adoptSession = container::adoptSignIn,
                currentServer = container.serverConnection::currentUrl,
                changeServer = container::changeServerFromLogin,
            ) as T
    }
