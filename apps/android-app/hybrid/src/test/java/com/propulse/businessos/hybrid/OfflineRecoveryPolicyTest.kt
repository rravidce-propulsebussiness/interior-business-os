package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class OfflineRecoveryPolicyTest {
    private val owner = "a".repeat(73)
    private val session = "b".repeat(64)

    @Test fun cachedWorkspaceMustMatchCurrentAccountAndSession() {
        assertTrue(OfflineRecoveryPolicy.savedWorkspace(owner, session, true, owner, session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace(owner, "older", true, owner, session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace("different", session, true, owner, session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace(owner, session, false, owner, session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace(owner, session, true, "", session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace(owner, session, true, owner, ""))
    }

    @Test fun cachedWorkspaceRequiresMatchingOwnerAndSession() {
        val owner = "a".repeat(73)
        val session = "b".repeat(64)
        assertTrue(OfflineRecoveryPolicy.savedWorkspace(owner, session, true, owner, session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace(owner, "old", true, owner, session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace("different", session, true, owner, session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace(owner, session, false, owner, session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace(owner, session, true, "", session))
        assertFalse(OfflineRecoveryPolicy.savedWorkspace(owner, session, true, owner, ""))
    }

    @Test fun offlineMissingDashboardOpensSavedNativeWorkspace() {
        assertTrue(OfflineRecoveryPolicy.openNative(
            online = false, dashboard = true, savedHtml = false,
            sameSessionWorkspace = true, foreground = true))
    }
    @Test fun neverReplacesWorkingWebWorkspaceOrOnlinePage() {
        assertFalse(OfflineRecoveryPolicy.openNative(
            online = false, dashboard = true, savedHtml = true,
            sameSessionWorkspace = true, foreground = true))
        assertFalse(OfflineRecoveryPolicy.openNative(
            online = true, dashboard = true, savedHtml = false,
            sameSessionWorkspace = true, foreground = true))
    }
    @Test fun previousAccountLoginAndBackgroundNeverOpenCachedWorkspace() {
        assertFalse(OfflineRecoveryPolicy.openNative(
            online = false, dashboard = true, savedHtml = false,
            sameSessionWorkspace = false, foreground = true))
        assertFalse(OfflineRecoveryPolicy.openNative(
            online = false, dashboard = false, savedHtml = false,
            sameSessionWorkspace = true, foreground = true))
        assertFalse(OfflineRecoveryPolicy.openNative(
            online = false, dashboard = true, savedHtml = false,
            sameSessionWorkspace = true, foreground = false))
    }
}
