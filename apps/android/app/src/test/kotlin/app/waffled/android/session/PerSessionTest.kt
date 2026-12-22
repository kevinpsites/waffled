package app.waffled.android.session

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotSame
import kotlin.test.assertSame

/** One household's cached screens must not outlive its session. */
class PerSessionTest {
    private var session = Any()
    private var built = 0
    private val model by PerSession({ session }) { built += 1; Any() }

    @Test
    fun oneInstanceForAsLongAsTheSessionLasts() {
        assertSame(model, model)
        assertEquals(1, built)
    }

    @Test
    fun aNewSessionStartsWithAFreshOne() {
        val before = model
        session = Any()
        assertNotSame(before, model)
        assertSame(model, model)
        assertEquals(2, built)
    }

    @Test
    fun nothingIsBuiltUntilItIsRead() = assertEquals(0, built)
}
