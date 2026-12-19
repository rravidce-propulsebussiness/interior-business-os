package com.propulse.businessos.hybrid

import android.Manifest
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.media.AudioAttributes
import android.media.RingtoneManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

class BusinessMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        // Re-register only after the authenticated user returns to the app.
        getSharedPreferences("alerts", MODE_PRIVATE).edit().remove("registered_token").apply()
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val kind = data["kind"] ?: return
        if (kind !in setOf("call", "message", "stop")) return
        val expiry = data["expires"]?.toLongOrNull() ?: return
        val now = System.currentTimeMillis()
        if (expiry <= now || expiry > now + 360_000) return
        val path = safeNotificationPath(data["path"]) ?: return
        if (!getSharedPreferences("alerts", MODE_PRIVATE).getBoolean("enabled", false)) return
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val id = (data["eventId"] ?: path).hashCode()
        val manager = getSystemService(NotificationManager::class.java)
        val ended = getSharedPreferences("ended_calls", MODE_PRIVATE)
        val key = id.toString()
        if (kind == "stop") {
            manager.cancel(id)
            val edit = ended.edit()
            ended.all.filterValues { it !is Long || it < now }.keys.forEach { edit.remove(it) }
            edit.putLong(key, now + 120_000L).apply()
            return
        }
        if (kind == "call" && (ended.getLong(key, 0L) > now || NativeCallService.snapshot.phase != "idle")) return
        val intent = Intent(this, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP
            putExtra("notification_path", path)
        }
        val open = PendingIntent.getActivity(this, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val isCall = kind == "call"
        val notification = NotificationCompat.Builder(this, if (isCall) CALLS else MESSAGES)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(if (isCall) "Incoming WhatsApp call" else "New WhatsApp message")
            .setContentText(if (isCall) "Open Business OS to answer" else "Open Business OS to view")
            .setContentIntent(open)
            .setCategory(if (isCall) NotificationCompat.CATEGORY_CALL else NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(if (isCall) NotificationCompat.PRIORITY_HIGH else NotificationCompat.PRIORITY_DEFAULT)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(true)
            .setTimeoutAfter(expiry - now)
        if (isCall) {
            fun action(name: String): PendingIntent {
                val target = Intent(this, CallActionActivity::class.java).setAction(name)
                    .putExtra("path", path).putExtra("expires", expiry)
                return PendingIntent.getActivity(this, id, target, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            }
            // FirebaseMessagingService is not a foreground service. Android can reject
            // CallStyle here before the channel even gets a chance to play sound.
            // Use an actionable CATEGORY_CALL alert until the user answers and
            // NativeCallService starts its foreground call notification.
            notification
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Decline", action("decline"))
                .addAction(android.R.drawable.ic_menu_call, "Answer", action("answer"))
                .setTimeoutAfter(minOf(expiry - now, 60_000L))
                .setOnlyAlertOnce(true)
        }
        val alert = notification.build()
        if (isCall) alert.flags = alert.flags or Notification.FLAG_INSISTENT
        manager.notify(id, alert)
    }

    companion object {
        const val CALLS = "business_os_calls"
        const val MESSAGES = "business_os_messages"

        fun safeNotificationPath(path: String?): String? {
            if (path == null || path.length > 1500 || !path.startsWith("/dashboard/whatsapp?")) return null
            val uri = Uri.parse(path)
            if (uri.isAbsolute || uri.authority != null || uri.path != "/dashboard/whatsapp") return null
            val tab = uri.getQueryParameter("tab")
            return if (tab == "calling" || tab == "chats") path else null
        }

        fun createChannels(context: Context) {
            val manager = context.getSystemService(NotificationManager::class.java)
            val calls = NotificationChannel(CALLS, "Incoming WhatsApp calls", NotificationManager.IMPORTANCE_HIGH).apply {
                enableVibration(true)
                setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
                    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE).build())
                lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            }
            val messages = NotificationChannel(MESSAGES, "WhatsApp messages", NotificationManager.IMPORTANCE_DEFAULT).apply {
                enableVibration(true)
                lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            }
            manager.createNotificationChannels(listOf(calls, messages))
        }
    }
}
