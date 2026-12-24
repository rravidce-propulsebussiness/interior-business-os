package com.propulse.businessos.hybrid

/** Never display cached workspace records for a different login or company. */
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
