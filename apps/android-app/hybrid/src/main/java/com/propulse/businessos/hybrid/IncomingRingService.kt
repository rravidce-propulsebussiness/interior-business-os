package com.propulse.businessos.hybrid

import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioManager
import android.media.Ringtone
import android.media.RingtoneManager
import android.os.Build
import android.os.Handler
import android.os.Looper

/** Play the selected call-channel ringtone for one bounded incoming offer.
 * No microphone or network access is needed while ringing. */
class IncomingRingService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var tone: Ringtone? = null
    private var alertId = 0
    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val id = intent?.getIntExtra("alert", 0) ?: 0
        val alert = intent?.let { androidx.core.content.IntentCompat.getParcelableExtra(it, "notification", Notification::class.java) }
        if (intent == null || alert == null || id == 0) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        val manager = getSystemService(NotificationManager::class.java)
        val remaining = (intent.getLongExtra("expires", 0L) - System.currentTimeMillis()).coerceAtMost(60000L)
        val fallback = androidx.core.content.IntentCompat.getParcelableExtra(intent, "fallback", Notification::class.java)
        val started = runCatching {
            if (Build.VERSION.SDK_INT >= 34) startForeground(id, alert, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
            else startForeground(id, alert)
        }.isSuccess
        if (!started) {
            if (fallback != null && manager.areNotificationsEnabled()) manager.notify(id, fallback)
            stopSelf(startId)
            return START_NOT_STICKY
        }
        handler.removeCallbacksAndMessages(null)
        tone?.stop()
        alertId = id
        current = this
        if (remaining <= 0 || cancelled(id) || !getSharedPreferences("alerts", MODE_PRIVATE).getBoolean("enabled", false)
            || NativeCallService.snapshot.phase != "idle") {
            finishRing()
            return START_NOT_STICKY
        }
        val sound = manager.getNotificationChannel(BusinessMessagingService.CALLS)?.sound
        tone = runCatching {
            if (sound == null || !audible(this)) return@runCatching null
            RingtoneManager.getRingtone(this, sound)?.apply {
                audioAttributes = AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()
                if (Build.VERSION.SDK_INT >= 28) isLooping = true
                play()
            }
        }.getOrNull()
        if (tone == null && fallback != null) {
            finishRing()
            if (manager.areNotificationsEnabled()) manager.notify(id, fallback)
        } else handler.postDelayed({ finishRing() }, remaining)
        return START_NOT_STICKY
    }

    private fun cancelled(id: Int) = getSharedPreferences("ended_calls", MODE_PRIVATE)
        .getLong(id.toString(), 0) > System.currentTimeMillis()

    private fun finishRing() {
        tone?.stop()
        handler.removeCallbacksAndMessages(null)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        if (current === this) current = null
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        tone?.stop()
        if (current === this) current = null
        super.onDestroy()
    }

    companion object {
        private var current: IncomingRingService? = null
        fun stop(id: Int? = null) {
            Handler(Looper.getMainLooper()).post {
                current?.let { if (id == null || it.alertId == id) it.finishRing() }
            }
        }

        fun audible(context: Context): Boolean {
            val manager = context.getSystemService(NotificationManager::class.java)
            val channel = manager.getNotificationChannel(BusinessMessagingService.CALLS) ?: return false
            val audio = context.getSystemService(AudioManager::class.java)
            return manager.areNotificationsEnabled() && manager.currentInterruptionFilter == NotificationManager.INTERRUPTION_FILTER_ALL &&
                channel.importance >= NotificationManager.IMPORTANCE_DEFAULT && channel.sound != null &&
                audio.ringerMode == AudioManager.RINGER_MODE_NORMAL && audio.getStreamVolume(AudioManager.STREAM_RING) > 0
        }
    }
}

class SilenceReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        IncomingRingService.stop(intent.getIntExtra("alert", 0))
    }
}
