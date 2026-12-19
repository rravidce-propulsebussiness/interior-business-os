package com.propulse.businessos.hybrid

import android.app.Activity
import android.content.Intent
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
        when (intent.action) {
            "answer" -> {
                startActivity(IncomingCallActivity.open(this, path,
                    minOf(intent.getLongExtra("expires", 0), System.currentTimeMillis() + 60_000),
                    intent.getStringExtra("caller").orEmpty(), intent.getStringExtra("number").orEmpty())
                    .setAction("answer"))
                finish()
            }
            "decline" -> {
                IncomingCallActivity.silence(this, call, ended = true)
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
