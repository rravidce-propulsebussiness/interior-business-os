package com.propulse.businessos.hybrid

/**
 * Recover only owner-bound native snapshots when an uncached dashboard fails
 * offline. Login pages, other accounts and already-saved website pages never
 * get replaced by a stale native workspace.
 */
internal object OfflineRecoveryPolicy {
    fun savedWorkspace(
        snapshotScope: String?,
        snapshotSession: String?,
        hasMenu: Boolean,
        currentScope: String,
        currentSession: String,
    ): Boolean = hasMenu && currentScope.length == 73 && currentSession.isNotBlank() &&
        snapshotScope == currentScope && snapshotSession == currentSession

    fun openNative(
        online: Boolean,
        dashboard: Boolean,
        savedHtml: Boolean,
        sameSessionWorkspace: Boolean,
        foreground: Boolean,
    ): Boolean = !online && dashboard && !savedHtml && sameSessionWorkspace && foreground
}
