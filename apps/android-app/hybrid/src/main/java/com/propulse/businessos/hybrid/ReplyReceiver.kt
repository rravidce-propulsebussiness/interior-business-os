package com.propulse.businessos.hybrid

import android.app.KeyguardManager
import android.app.NotificationManager
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import androidx.core.app.NotificationCompat
import androidx.core.app.RemoteInput

/** Explicit, non-exported receiver. Only the reply text comes from RemoteInput. */
class ReplyReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val text = RemoteInput.getResultsFromIntent(intent)?.getCharSequence("reply")?.toString()?.trim().orEmpty()
        val connection = intent.getStringExtra("connection") ?: return
        val to = intent.getStringExtra("recipient") ?: return
        val id = intent.getIntExtra("alert", 0)
        if (!connection.matches(Regex("[0-9a-fA-F-]{36}")) || !to.matches(Regex("[1-9][0-9]{7,14}"))) return
        val ownerHash = intent.getStringExtra("replyOwner") ?: return
        val operationId = intent.getStringExtra("operationId") ?: return
        val result = goAsync()
        LocalWork.queueIO.execute {
            try {
                val manager = context.getSystemService(NotificationManager::class.java)
                val original = manager.activeNotifications.firstOrNull { it.id == id }?.notification ?: return@execute
                val enabled = context.getSharedPreferences("alerts", Context.MODE_PRIVATE).getBoolean("enabled", false)
                val locked = context.getSystemService(KeyguardManager::class.java).isDeviceLocked
                val allowed = enabled && !locked && text.length in 1..4096 &&
                    intent.getLongExtra("expires", 0) > System.currentTimeMillis()
                val owner = ChatFiles.scope(context)
                if (owner.isBlank() || LocalWork.digest(owner) != ownerHash ||
                    AndroidAlertRegistration.incomingOwner(context) != owner) return@execute
                // A direct reply shares the same encrypted queue as an in-app
                // message. Only the delivery worker may acknowledge the POST.
                val queued = allowed && PhoneSync.enabled(context, owner) && runCatching {
                    LocalWork.add(context, owner, connection, to, text, operationId)
                }.isSuccess
                if (owner != ChatFiles.scope(context)) return@execute
                val update = NotificationCompat.Builder(context, BusinessMessagingService.MESSAGES)
                    .setSmallIcon(R.drawable.ic_launcher).setContentIntent(original.contentIntent)
                    .setContentTitle(if (queued) "Reply queued" else "Reply not confirmed")
                    .setContentText(if (queued) "Check delivery in WhatsApp" else "Open the chat to check before retrying.")
                    .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).setSilent(true)
                    .setAutoCancel(true).setTimeoutAfter(if (queued) 4000L else 60000L)
                if (manager.areNotificationsEnabled()) manager.notify(id, update.build())
            } finally { result.finish() }
        }
    }
}
