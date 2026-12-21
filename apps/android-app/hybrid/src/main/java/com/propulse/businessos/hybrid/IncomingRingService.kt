package com.propulse.businessos.hybrid

import android.app.Notification
import android.app.NotificationManager
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.Looper

/** Keep one bounded incoming offer alive while Android presents and rings its
 * call notification. No separate sound player, microphone or network access. */
class IncomingRingService : Service() {
    private val handler = Handler(Looper.getMainLooper())
    private var alertId = 0
    override fun onBind(intent: Intent?) = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val id = intent?.getIntExtra("alert", 0) ?: 0
        val alert = intent?.let { androidx.core.content.IntentCompat.getParcelableExtra(it, "notification", Notification::class.java) }
        if (intent == null || alert == null || id == 0) {
            if (alertId == 0) stopSelf(startId)
            return START_NOT_STICKY
        }
        val manager = getSystemService(NotificationManager::class.java)
        val expires = intent.getLongExtra("expires", 0L)
        if (!available(this, id, expires)) {
            if (alertId == id) finishRing() else if (alertId == 0) stopSelf(startId)
            return START_NOT_STICKY
        }
        // FCM can deliver another copy before the first service intent starts.
        // Keep the original notification and deadline instead of re-alerting it.
        if (current === this && alertId == id) return START_NOT_STICKY
        val started = runCatching {
            if (Build.VERSION.SDK_INT >= 34) startForeground(id, alert, ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE)
            else startForeground(id, alert)
        }.isSuccess
        if (!started) {
            if (available(this, id, expires)) manager.notify(id, alert)
            stopSelf(startId)
            return START_NOT_STICKY
        }
        handler.removeCallbacksAndMessages(null)
        if (alertId != 0 && alertId != id) manager.cancel(alertId)
        alertId = id
        current = this
        if (!available(this, id, expires)) {
            finishRing()
            return START_NOT_STICKY
        }
        handler.postDelayed({ finishRing() }, (expires - System.currentTimeMillis()).coerceIn(1L, 60_000L))
        return START_NOT_STICKY
    }

    private fun finishRing() {
        handler.removeCallbacksAndMessages(null)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
        if (current === this) current = null
    }

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        if (current === this) current = null
        super.onDestroy()
    }

    companion object {
        private var current: IncomingRingService? = null
        internal fun isRinging() = current != null
        fun stop(id: Int? = null) {
            Handler(Looper.getMainLooper()).post {
                current?.let { if (id == null || it.alertId == id) it.finishRing() }
            }
        }

        internal fun available(context: Context, id: Int, expires: Long): Boolean {
            val manager = context.getSystemService(NotificationManager::class.java)
            val ended = context.getSharedPreferences("ended_calls", Context.MODE_PRIVATE)
                .getLong(id.toString(), 0)
            return manager.areNotificationsEnabled() &&
                context.getSharedPreferences("alerts", Context.MODE_PRIVATE).getBoolean("enabled", false) &&
                NativeCallUiPolicy.incomingAvailable(expires, System.currentTimeMillis(), ended,
                    NativeCallService.snapshot.phase != "idle")
        }
    }
}

class SilenceReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        IncomingRingService.stop(intent.getIntExtra("alert", 0))
    }
}
