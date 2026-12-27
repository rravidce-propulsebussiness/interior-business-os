package com.propulse.businessos.hybrid

/** Device presentation settings are separate from the server push subscription.
 * Readiness never grants access or overrides a user's notification choices. */
internal data class CallNotificationReadiness(
    val notificationsAllowed: Boolean,
    val fullScreenAllowed: Boolean,
    val callChannelHighImportance: Boolean,
    val callChannelSoundEnabled: Boolean,
) {
    enum class SettingsDestination { APP, FULL_SCREEN, CALL_CHANNEL }

    enum class OnboardingAction { NONE, REQUEST_NOTIFICATIONS, OPEN_FULL_SCREEN }

    // Ordinary runtime permission and Android 14 special access are two
    // distinct requests. Never keep opening Settings after the user declines.
    fun onboardingAction(sdk: Int, runtimeGranted: Boolean,
                         notificationsRequested: Boolean, fullScreenRequested: Boolean): OnboardingAction =
        when {
            sdk >= 33 && !runtimeGranted && !notificationsRequested -> OnboardingAction.REQUEST_NOTIFICATIONS
            sdk >= 34 && notificationsAllowed && runtimeGranted && !fullScreenAllowed &&
                !fullScreenRequested -> OnboardingAction.OPEN_FULL_SCREEN
            else -> OnboardingAction.NONE
        }

    val settingsDestination: SettingsDestination
        get() = when {
            !notificationsAllowed -> SettingsDestination.APP
            !fullScreenAllowed -> SettingsDestination.FULL_SCREEN
            !callChannelHighImportance || !callChannelSoundEnabled -> SettingsDestination.CALL_CHANNEL
            else -> SettingsDestination.APP
        }

    val warning: String
        get() = when {
            !notificationsAllowed -> "Allow Business OS notifications in Android settings."
            !fullScreenAllowed -> "Allow full-screen calls in Android settings to show incoming calls on the lock screen."
            !callChannelHighImportance -> "Allow pop-up alerts for Incoming WhatsApp calls in Android settings."
            !callChannelSoundEnabled -> "Turn on sound for Incoming WhatsApp calls in Android settings."
            else -> ""
        }

    val settingsLabel: String
        get() = when (settingsDestination) {
            SettingsDestination.FULL_SCREEN -> "Enable full-screen calls"
            SettingsDestination.CALL_CHANNEL -> "Call notification settings"
            SettingsDestination.APP -> "Android notification settings"
        }
}
