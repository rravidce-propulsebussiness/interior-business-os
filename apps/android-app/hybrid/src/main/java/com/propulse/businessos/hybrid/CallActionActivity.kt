package com.propulse.businessos.hybrid

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Bundle
import android.widget.Toast

/** Only immutable notification intents can reach this private component. */
class CallActionActivity : Activity() {
    private var started = false

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        started = state?.getBoolean("started") == true
        if (started) finish()
    }

    override fun onSaveInstanceState(state: Bundle) {
        state.putBoolean("started", started)
        super.onSaveInstanceState(state)
    }

    override fun onResume() {
        super.onResume()
        if (started) return
        started = true
        val path = BusinessMessagingService.safeNotificationPath(intent.getStringExtra("path"))
            ?: return finish()
        val uri = Uri.parse(path)
        val connection = uri.getQueryParameter("connectionId") ?: return finish()
        val call = uri.getQueryParameter("call") ?: return finish()
        if (!connection.matches(Regex("[0-9a-fA-F-]{36}")) || call.length !in 5..256 ||
            !getSharedPreferences("alerts", MODE_PRIVATE).getBoolean("enabled", false) ||
            intent.getLongExtra("expires", 0L) <= System.currentTimeMillis()) return finish()
        IncomingRingService.stop(call.hashCode())
        getSystemService(NotificationManager::class.java).cancel(call.hashCode())
        when (intent.action) {
            "answer" -> {
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    runCatching { NativeCallService.begin(this, connection, call, true) }
                        .onSuccess {
                            startActivity(Intent(this, ActiveCallActivity::class.java))
                            finish()
                            return
                        }
                        .onFailure { Toast.makeText(this, "Open Business OS to answer", Toast.LENGTH_SHORT).show() }
                } else {
                    Toast.makeText(this, "Tap Answer to allow microphone access", Toast.LENGTH_SHORT).show()
                }
                startActivity(Intent(this, MainActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
                    .putExtra("notification_path", path))
                finish()
            }
            "decline" -> {
                Thread {
                    val result = runCatching { NativeCallApi(applicationContext, connection).post("reject", "callId" to call) }
                    runOnUiThread {
                        if (result.isFailure) Toast.makeText(applicationContext, "Could not decline. Check Business OS.", Toast.LENGTH_SHORT).show()
                        finish()
                    }
                }.start()
                finish()
            }
            else -> finish()
        }
    }
}
