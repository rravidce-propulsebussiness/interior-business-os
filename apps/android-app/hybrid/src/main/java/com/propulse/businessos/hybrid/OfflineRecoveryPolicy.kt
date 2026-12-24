package com.propulse.businessos.hybrid

/**
 * A saved, owner-bound native workspace is the offline fallback only when the
 * requested dashboard document itself is unavailable. Never expose a previous
 * account's snapshot, navigate from a login/auth URL or replace a working web
 * page with a different UI.
 */
internal object OfflineRecoveryPolicy {
    fun openNative(
        online: Boolean,
        dashboard: Boolean,
        savedHtml: Boolean,
        sameSessionWorkspace: Boolean,
        foreground: Boolean,
    ): Boolean = !online && dashboard && !savedHtml && sameSessionWorkspace && foreground
}
