package app.waffled.android.session

import kotlin.properties.ReadOnlyProperty
import kotlin.reflect.KProperty

/**
 * A `lazy` that starts over when [session] changes: these models cache one household's rows
 * and one server's address, and the container holding them lives as long as the process.
 */
internal class PerSession<T : Any>(
    private val session: () -> Any,
    private val build: () -> T,
) : ReadOnlyProperty<Any?, T> {
    private var held: Pair<Any, T>? = null

    @Synchronized
    override fun getValue(thisRef: Any?, property: KProperty<*>): T {
        val now = session()
        held?.let { (owner, value) -> if (owner === now) return value }
        return build().also { held = now to it }
    }
}
