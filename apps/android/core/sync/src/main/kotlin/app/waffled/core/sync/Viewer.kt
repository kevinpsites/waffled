package app.waffled.core.sync

import app.waffled.core.model.Person

/** Works out who is using this device, for [SyncManager.currentPerson]. */
object Viewer {

    /**
     * The synced row for display (live name/avatar edits) with the REST session's grants:
     * synced persons carry no `is_admin`/`capabilities`. [grants] for anyone but
     * [currentId] (a re-claimed shared device mid-update) are never inherited.
     */
    fun resolve(members: List<Person>, currentId: String?, grants: Person?): Person? {
        if (currentId == null) return null
        val synced = members.firstOrNull { it.id == currentId }
        val rest = grants?.takeIf { it.id == currentId }
        return when {
            rest == null -> synced
            synced == null -> rest
            else -> synced.copy(isAdmin = rest.isAdmin, capabilities = rest.capabilities)
        }
    }
}
