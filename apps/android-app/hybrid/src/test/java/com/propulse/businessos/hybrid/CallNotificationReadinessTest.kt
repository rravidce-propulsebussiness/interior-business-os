package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class CallNotificationReadinessTest {
    @Test fun blockedAppNotificationsAreResolvedBeforePresentationSettings() {
        for (fullScreen in listOf(false, true)) {
            for (highImportance in listOf(false, true)) {
                val state = CallNotificationReadiness(false, fullScreen, highImportance, false)
                assertEquals(CallNotificationReadiness.SettingsDestination.APP, state.settingsDestination)
                assertEquals("Android notification settings", state.settingsLabel)
                assertTrue(state.warning.contains("Allow Business OS notifications"))
            }
        }
    }

    @Test fun notificationPermissionDoesNotImplyFullScreenPermission() {
        val state = CallNotificationReadiness(true, false, true, true)
        assertEquals(CallNotificationReadiness.SettingsDestination.FULL_SCREEN, state.settingsDestination)
        assertEquals("Enable full-screen calls", state.settingsLabel)
        assertTrue(state.warning.contains("lock screen"))
    }

    @Test fun firstUseRequestsSystemNotificationPermissionThenSpecialAccessOnce() {
        val blocked = CallNotificationReadiness(false, false, true, true)
        assertEquals(CallNotificationReadiness.OnboardingAction.REQUEST_NOTIFICATIONS, blocked.onboardingAction(34, false, false, false))
        assertEquals(CallNotificationReadiness.OnboardingAction.NONE, blocked.onboardingAction(34, false, true, false))
        val allowed = blocked.copy(notificationsAllowed = true)
        assertEquals(CallNotificationReadiness.OnboardingAction.OPEN_FULL_SCREEN, allowed.onboardingAction(34, true, true, false))
        assertEquals(CallNotificationReadiness.OnboardingAction.NONE, allowed.onboardingAction(34, true, true, true))
        assertEquals(CallNotificationReadiness.OnboardingAction.NONE, allowed.copy(fullScreenAllowed = true).onboardingAction(34, true, true, false))
        assertEquals(CallNotificationReadiness.OnboardingAction.NONE, blocked.onboardingAction(34, true, true, false))
        assertEquals(CallNotificationReadiness.OnboardingAction.NONE, allowed.onboardingAction(33, true, true, false))
        assertEquals(CallNotificationReadiness.OnboardingAction.NONE, blocked.onboardingAction(32, false, false, false))
    }

    @Test fun returningFromEachSettingsScreenRevealsTheNextUnresolvedSetting() {
        var state = CallNotificationReadiness(false, false, false, true)
        assertEquals(CallNotificationReadiness.SettingsDestination.APP, state.settingsDestination)
        state = state.copy(notificationsAllowed = true)
        assertEquals(CallNotificationReadiness.SettingsDestination.FULL_SCREEN, state.settingsDestination)
        state = state.copy(fullScreenAllowed = true)
        assertEquals(CallNotificationReadiness.SettingsDestination.CALL_CHANNEL, state.settingsDestination)
        assertTrue(state.warning.contains("pop-up"))
        state = state.copy(callChannelHighImportance = true)
        assertTrue(state.warning.isEmpty())
    }

    @Test fun downgradedOrSilentCallChannelsOpenTheirOwnSettings() {
        val quiet = CallNotificationReadiness(true, true, true, false)
        assertEquals(CallNotificationReadiness.SettingsDestination.CALL_CHANNEL, quiet.settingsDestination)
        assertEquals("Call notification settings", quiet.settingsLabel)
        assertTrue(quiet.warning.contains("sound"))
        val downgraded = quiet.copy(callChannelHighImportance = false)
        assertEquals(CallNotificationReadiness.SettingsDestination.CALL_CHANNEL, downgraded.settingsDestination)
        assertTrue(downgraded.warning.contains("pop-up"))
    }

    @Test fun readySettingsDoNotPromiseThatAndroidWillAlwaysLaunchFullScreen() {
        val state = CallNotificationReadiness(true, true, true, true)
        assertEquals(CallNotificationReadiness.SettingsDestination.APP, state.settingsDestination)
        assertTrue(state.warning.isEmpty())
        assertEquals("Android notification settings", state.settingsLabel)
    }
}
