package com.propulse.businessos.hybrid

import android.app.ActivityManager
import android.app.NotificationManager
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.activity.ComponentActivity
import androidx.lifecycle.Lifecycle
import org.json.JSONObject

/** System-owned permission settings, opened by foreground onboarding or an explicit action. */
internal object CallNotificationSettings {
    fun status(context: Context): CallNotificationReadiness {
        val manager = context.getSystemService(NotificationManager::class.java)
        val channel = manager.getNotificationChannel(BusinessMessagingService.CALLS)
        return CallNotificationReadiness(
            notificationsAllowed = manager.areNotificationsEnabled(),
            fullScreenAllowed = IncomingCallActivity.fullScreenAllowed(context),
            callChannelHighImportance = channel != null && channel.importance >= NotificationManager.IMPORTANCE_HIGH,
            callChannelSoundEnabled = channel?.sound != null,
        )
    }

    fun backgroundStatus(context: Context): String {
        if (!PhoneSync.enabled(context)) return "Incoming calls and messages are paused while Sync is off."
        val notifications = context.getSystemService(NotificationManager::class.java)
        val settings = status(context)
        val checks = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= 28 && context.getSystemService(ActivityManager::class.java).isBackgroundRestricted)
            checks.add("Android restricts background activity. Open App info and check Battery.")
        if (!settings.notificationsAllowed) checks.add("Allow Business OS notifications in Android settings.")
        else {
            if (!settings.callChannelHighImportance) checks.add("Allow pop-ups for Incoming WhatsApp calls.")
            if (!settings.callChannelSoundEnabled) checks.add("Choose a sound for Incoming WhatsApp calls.")
            if (!settings.fullScreenAllowed) checks.add("Allow full-screen notifications for lock-screen calls.")
        }
        val messages = notifications.getNotificationChannel(BusinessMessagingService.MESSAGES)
        when {
            messages == null || messages.importance == NotificationManager.IMPORTANCE_NONE ->
                checks.add("Allow WhatsApp messages in Android notification settings.")
            messages.importance < NotificationManager.IMPORTANCE_HIGH ->
                checks.add("Allow pop-ups for WhatsApp messages in Android settings.")
            messages.sound == null -> checks.add("Choose a sound for WhatsApp messages.")
        }
        val registration = AndroidAlertRegistration(context, "notification_status").saved()
        when {
            registration.optBoolean("registrationPending") -> checks.add("Waiting to reconnect alerts.")
            !registration.optBoolean("subscribed") -> checks.add("Enable call and message alerts in WhatsApp settings.")
            checks.isEmpty() -> checks.add("Call and message alerts registered on this phone.")
        }
        val alerts = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
        if (alerts.getString("last_call_owner", null) == LocalWork.digest(ChatFiles.scope(context))) {
            val time = alerts.getLong("last_call_received", 0L)
            if (time > 0) checks.add("Last incoming call alert received " +
                android.text.format.DateUtils.getRelativeTimeSpanString(time, System.currentTimeMillis(),
                    android.text.format.DateUtils.SECOND_IN_MILLIS))
        }
        if (alerts.getString("last_message_owner", null) == LocalWork.digest(ChatFiles.scope(context))) {
            val time = alerts.getLong("last_message_received", 0L)
            if (time > 0) checks.add("Last in-app message alert received " +
                android.text.format.DateUtils.getRelativeTimeSpanString(time, System.currentTimeMillis(),
                    android.text.format.DateUtils.SECOND_IN_MILLIS))
        }
        return checks.joinToString("\n")
    }

    fun metadata(context: Context, result: JSONObject = JSONObject()): JSONObject {
        val current = status(context)
        return result.put("notificationsAllowed", current.notificationsAllowed)
            .put("fullScreenAllowed", current.fullScreenAllowed)
            .put("callChannelHighImportance", current.callChannelHighImportance)
            .put("callChannelSoundEnabled", current.callChannelSoundEnabled)
            .put("warning", current.warning)
            .put("notificationSettingsLabel", current.settingsLabel)
    }

    fun openMessages(activity: ComponentActivity) {
        val manager = activity.getSystemService(NotificationManager::class.java)
        val target = if (manager.areNotificationsEnabled()) {
            Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                .putExtra(Settings.EXTRA_CHANNEL_ID, BusinessMessagingService.MESSAGES)
        } else appSettings(activity)
        runCatching { activity.startActivity(target) }.onFailure {
            runCatching { activity.startActivity(appSettings(activity)) }
        }
    }

    fun open(activity: ComponentActivity): Boolean {
        if (activity.isFinishing || activity.isDestroyed ||
            !activity.lifecycle.currentState.isAtLeast(Lifecycle.State.RESUMED)) return false
        val target = when (status(activity).settingsDestination) {
            CallNotificationReadiness.SettingsDestination.FULL_SCREEN -> {
                if (Build.VERSION.SDK_INT >= 34) Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT,
                    Uri.parse("package:${activity.packageName}"))
                else appSettings(activity)
            }
            CallNotificationReadiness.SettingsDestination.CALL_CHANNEL -> Intent(Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS)
                .putExtra(Settings.EXTRA_APP_PACKAGE, activity.packageName)
                .putExtra(Settings.EXTRA_CHANNEL_ID, BusinessMessagingService.CALLS)
            CallNotificationReadiness.SettingsDestination.APP -> appSettings(activity)
        }
        try {
            activity.startActivity(target)
            return true
        } catch (_: ActivityNotFoundException) {
            // Some devices omit a dedicated settings screen. Keep the user in
            // control through the app's ordinary Android settings instead.
        } catch (_: SecurityException) {
            // A restricted settings surface is not permission to bypass it.
        }
        return runCatching {
            activity.startActivity(Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.parse("package:${activity.packageName}")))
        }.isSuccess
    }

    private fun appSettings(context: Context) = Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
        .putExtra(Settings.EXTRA_APP_PACKAGE, context.packageName)
}
