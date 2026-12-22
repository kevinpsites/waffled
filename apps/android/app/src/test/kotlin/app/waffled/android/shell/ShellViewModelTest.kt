package app.waffled.android.shell

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class ShellViewModelTest {
    @Test fun `the next person to sign in starts on Today`() {
        val shell = ShellViewModel()
        shell.begin("jerry")
        shell.nav = shell.nav.copy(tab = TAB_CALENDAR).push(AppRoute.Settings())
        shell.pendingEventId = "e1"
        shell.begin("george")
        assertEquals(TAB_TODAY, shell.nav.tab)
        assertNull(shell.nav.top)
        assertNull(shell.pendingEventId)
    }

    @Test fun `the same session keeps its pages when the screen is rebuilt`() {
        val shell = ShellViewModel()
        shell.begin("jerry")
        shell.nav = shell.nav.push(AppRoute.Chores)
        shell.begin("jerry")
        assertEquals(AppRoute.Chores, shell.nav.top)
    }
}
