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
import androidx.core.app.Person
import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage
import org.json.JSONObject
import java.util.concurrent.Callable
import java.util.concurrent.SynchronousQueue
import java.util.concurrent.ThreadPoolExecutor
import java.util.concurrent.TimeUnit

class BusinessMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        AndroidAlertRegistration.tokenChanged(applicationContext, token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val app = applicationContext
        if (message.data["kind"] == "workspace_refresh") {
            runCatching { LeadAlerts.check(app,true) }
            return
        }
        deliver(message.data, message.priority == RemoteMessage.PRIORITY_HIGH) { connection, kind, eventId ->
            NativeCallApi(app, connection).preview(kind, eventId)
        }
    }

    internal fun deliver(data: Map<String, String>, highPriority: Boolean,
                         fetch: (String, String, String) -> JSONObject) {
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
            IncomingRingService.stop(id)
            manager.cancel(id)
            val edit = ended.edit()
            ended.all.filterValues { it !is Long || it < now }.keys.forEach { edit.remove(it) }
            edit.putLong(key, now + 120_000L).apply()
            return
        }
        if (kind == "call" && (ended.getLong(key, 0L) > now || NativeCallService.snapshot.phase != "idle")) return
        val isCall = kind == "call"
        // Post the system ringtone synchronously. No cookie lookup, network
        // preview or Activity is required while Android is idle.
        val owner = AndroidAlertRegistration.incomingOwner(this) ?: return
        if (!PhoneSync.enabled(this, owner)) return
        val connection = Uri.parse(path).getQueryParameter("connectionId") ?: return
        val eventId = data["eventId"].orEmpty()
        if (isCall && (Uri.parse(path).getQueryParameter("tab") != "calling" ||
                !NativeCallUiPolicy.validConnection(connection) || !NativeCallUiPolicy.validCall(eventId) ||
                Uri.parse(path).getQueryParameter("call") != eventId)) return
        if (isCall) {
            // Local diagnostic only. Receipt does not establish that Android played sound.
            getSharedPreferences("alerts", MODE_PRIVATE).edit()
                .putString("last_call_owner", LocalWork.digest(owner))
                .putLong("last_call_received", now).apply()
        }
        if (!isCall) getSharedPreferences("alerts", MODE_PRIVATE).edit()
            .putString("last_message_owner", LocalWork.digest(owner)).putLong("last_message_received", now).apply()
        val callExpiry = minOf(expiry, now + 60_000L)
        // A cold, previously registered device may show a generic alert, but
        // private previews require the current bound workspace and session.
        val session = LocalWork.session(this)
        val preview = if (isCall || ChatFiles.scope(this) != owner) null else quickPreview(1_000L) {
            try {
                fetch(connection, kind, eventId)
            } catch (error: NativeCallApi.Failure) {
                // A CDN/WAF response or a denied preview for one phone
                // number is not proof that the device login was revoked.
                if (error.apiResponse && error.status == 401)
                    AndroidAlertRegistration.revoke(this, session)
                throw error
            }
        }
        val stillOwner = AndroidAlertRegistration.incomingOwner(this)
        if (expiry <= System.currentTimeMillis() || owner != stillOwner ||
            !PhoneSync.enabled(this, owner) || !getSharedPreferences("alerts", MODE_PRIVATE).getBoolean("enabled", false)) return
        if (isCall && !IncomingRingService.available(this, id, callExpiry)) return
        val contact = preview?.optString("contactId").orEmpty()
        val recipient = preview?.optString("waId").orEmpty()
        val caller = NativeCallUiPolicy.caller(preview?.optString("title").orEmpty(), recipient)
        val intent = if (isCall) IncomingCallActivity.open(this, path, callExpiry, caller, recipient)
        else WhatsAppRoute.open(this, connection, recipient, contact) ?: return
        val open = PendingIntent.getActivity(this, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val channel = if (isCall) CALLS else MESSAGES
        // Give Android a safe lock-screen version when message previews are hidden.
        val redacted = NotificationCompat.Builder(this, channel)
            .setSmallIcon(R.drawable.ic_launcher)
            .setCategory(if (isCall) NotificationCompat.CATEGORY_CALL else NotificationCompat.CATEGORY_MESSAGE)
            .setContentTitle(if (isCall) "Incoming WhatsApp call" else "New WhatsApp message")
            .setContentIntent(open)
        val notification = NotificationCompat.Builder(this, channel)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(if (isCall) caller else preview?.optString("title")?.takeIf { it.isNotBlank() } ?: "New WhatsApp message")
            .setContentText(preview?.optString("body") ?: if (isCall) "Open Business OS to answer" else "Open Business OS to view")
            .setContentIntent(open)
            .setCategory(if (isCall) NotificationCompat.CATEGORY_CALL else NotificationCompat.CATEGORY_MESSAGE)
            .setPriority(NotificationCompat.PRIORITY_HIGH)
            .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .setAutoCancel(!isCall)
            .setOngoing(isCall)
            .setTimeoutAfter(if (isCall) expiry - now else 0L)
        if (!isCall && preview != null) {
            notification.setStyle(NotificationCompat.BigTextStyle().bigText(preview.optString("body")))
            if (recipient.matches(Regex("[1-9][0-9]{7,14}"))) {
                val reply = Intent(this, ReplyReceiver::class.java).apply {
                    this.data = Uri.Builder().scheme("businessos").authority("reply").appendPath(eventId).build()
                    putExtra("alert", id)
                    putExtra("connection", connection)
                    putExtra("recipient", recipient)
                    putExtra("replyOwner", LocalWork.digest(owner))
                    putExtra("operationId", java.util.UUID.randomUUID().toString())
                    putExtra("expires", expiry)
                }
                val pending = PendingIntent.getBroadcast(this, id, reply, PendingIntent.FLAG_UPDATE_CURRENT or
                    PendingIntent.FLAG_ONE_SHOT or PendingIntent.FLAG_MUTABLE)
                val input = androidx.core.app.RemoteInput.Builder("reply").setLabel("Reply").build()
                notification.addAction(NotificationCompat.Action.Builder(android.R.drawable.ic_menu_send, "Reply", pending)
                    .addRemoteInput(input).setAuthenticationRequired(true)
                    .setSemanticAction(NotificationCompat.Action.SEMANTIC_ACTION_REPLY).build())
            }
        }
        val alert = if (isCall) {
            val dismiss = Intent(this, SilenceReceiver::class.java).putExtra("alert", id)
            notification.setDeleteIntent(PendingIntent.getBroadcast(this, id, dismiss, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE))
            fun action(name: String): PendingIntent {
                val target = if (name == "answer") IncomingCallActivity.open(this, path, callExpiry, caller, recipient).setAction(name)
                else Intent(this, CallActionActivity::class.java).setAction(name)
                    .setData(Uri.Builder().scheme("businessos").authority("call-action").appendPath(connection).appendPath(eventId).build())
                    .putExtra("path", path).putExtra("expires", callExpiry)
                    .putExtra("caller", caller).putExtra("number", recipient)
                return PendingIntent.getActivity(this, id, target, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            }
            val decline = action("decline")
            val answer = action("answer")
            // Android can substitute this public version on a locked phone.
            // Keep controls usable without revealing any caller information.
            notification.setPublicVersion(redacted
                .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Decline", decline)
                .addAction(android.R.drawable.ic_menu_call, "Answer", answer)
                .build())
            buildIncomingAlert(notification, caller, open, decline, answer,
                callExpiry - System.currentTimeMillis(), IncomingCallActivity.fullScreenAllowed(this))
        } else notification.setPublicVersion(redacted.build()).build()
        if (isCall && !IncomingRingService.available(this, id, callExpiry)) return
        // Re-posting an ONLY_ALERT_ONCE notification stops ongoing system audio.
        // Duplicate pushes must not silence or extend an already ringing offer.
        if (isCall && ringing(this, id)) return
        // Android 12+ ranks incoming CallStyle alerts directly. Post in the FCM
        // callback instead of relying on a second service starting after it returns.
        // Older Android versions still use a foreground service for call priority.
        if (Build.VERSION.SDK_INT < 31 && isCall && id != 0 && highPriority) {
            val service = Intent(this, IncomingRingService::class.java)
                .putExtra("alert", id).putExtra("expires", callExpiry)
                .putExtra("notification", alert)
            if (runCatching { startForegroundService(service) }.getOrNull() != null) return
        }
        if (isCall && !IncomingRingService.available(this, id, callExpiry)) return
        manager.notify(id, alert)
    }

    companion object {
        const val CALLS = "business_os_calls"
        const val MESSAGES = "business_os_messages"

        internal fun ringing(context: Context, id: Int): Boolean =
            context.getSystemService(NotificationManager::class.java).activeNotifications.any {
                it.id == id && it.notification.category == Notification.CATEGORY_CALL
            }

        // FCM gives the process only a short delivery window. Never queue a call
        // behind a slow preview. The generic notification uses the same actions.
        private val previews = ThreadPoolExecutor(0, 2, 15, TimeUnit.SECONDS, SynchronousQueue())
        internal fun quickPreview(budgetMillis: Long, fetch: () -> JSONObject): JSONObject? {
            val task = runCatching { previews.submit(Callable { fetch() }) }.getOrNull() ?: return null
            return try {
                task.get(budgetMillis, TimeUnit.MILLISECONDS)
            } catch (_: Exception) {
                task.cancel(true)
                null
            }
        }

        internal fun buildIncomingAlert(
            builder: NotificationCompat.Builder,
            caller: String,
            open: PendingIntent,
            decline: PendingIntent,
            answer: PendingIntent,
            remainingMillis: Long,
            fullScreenAllowed: Boolean,
        ): Notification {
            // This is an interruptive call alert. setSilent(true) suppresses heads-up
            // and full-screen delivery; use the channel's sound and Android's
            // insistent notification playback instead of a second Ringtone player.
            builder.setSilent(false)
                .setCategory(NotificationCompat.CATEGORY_CALL)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(open)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setAutoCancel(false)
                .setOngoing(true)
                .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
                .setTimeoutAfter(remainingMillis.coerceIn(1L, 60_000L))
                .setOnlyAlertOnce(true)
            if (fullScreenAllowed) {
                // Android chooses a lock-screen Activity or a heads-up alert.
                // Never start an Activity from FCM directly.
                builder.setFullScreenIntent(open, true)
                    .setStyle(NotificationCompat.CallStyle.forIncomingCall(
                        Person.Builder().setName(caller).build(), decline, answer))
            } else {
                // Keep actions available if special access is off. A non-service
                // CallStyle notification without a full-screen intent can be rejected.
                builder.addAction(android.R.drawable.ic_menu_close_clear_cancel, "Decline", decline)
                    .addAction(android.R.drawable.ic_menu_call, "Answer", answer)
            }
            return builder.build().apply { flags = flags or Notification.FLAG_INSISTENT }
        }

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
            val messages = NotificationChannel(MESSAGES, "WhatsApp messages", NotificationManager.IMPORTANCE_HIGH).apply {
                enableVibration(true)
                lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            }
            val leads = NotificationChannel(LeadAlerts.CHANNEL, "New leads", NotificationManager.IMPORTANCE_HIGH).apply {
                enableVibration(true)
                lockscreenVisibility = Notification.VISIBILITY_PRIVATE
            }
            manager.createNotificationChannels(listOf(calls, messages, leads))
        }
    }
}
