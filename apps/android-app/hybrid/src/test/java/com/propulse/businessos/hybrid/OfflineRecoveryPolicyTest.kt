package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class OfflineRecoveryPolicyTest {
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
