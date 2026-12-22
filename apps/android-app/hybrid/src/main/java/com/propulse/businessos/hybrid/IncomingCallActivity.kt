package com.propulse.businessos.hybrid

import android.Manifest
import android.app.Activity
import android.app.NotificationManager
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import java.util.concurrent.Executors

/** Only a validated, unexpired private call notification can open this screen.
 * No microphone is opened until the user answers and the service verifies it. */
class IncomingCallActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private val network = Executors.newSingleThreadExecutor()
    private lateinit var screen: NativeCallScreen
    private var connection = ""
    private var callId = ""
    private var caller = ""
    private var expires = 0L
    private var visible = false
    private var ending = false
    private var microphonePrompt = false
    private var answerOnResume = false
    private var checkRunning = false
    private var lastCheck = 0L
    private var message = ""
    private var offerGeneration = 0
    private var promptGeneration = -1

    private fun available(): Boolean {
        val ended = getSharedPreferences("ended_calls", MODE_PRIVATE).getLong(callId.hashCode().toString(), 0)
        return NativeCallUiPolicy.incomingAvailable(expires, System.currentTimeMillis(), ended,
            NativeCallService.snapshot.phase != "idle") &&
            (AndroidAlertRegistration.incomingOwner(this) != null)
    }

    private val update = object : Runnable {
        override fun run() {
            if (!visible || ending) return
            if (!available()) { endScreen("Call is no longer available"); return }
            screen.identity(caller, if (microphonePrompt) "Ready to answer" else "Incoming voice call", message)
            screen.incomingEnabled(!microphonePrompt)
            if (!checkRunning && System.currentTimeMillis() - lastCheck > 3000) checkEnded()
            main.postDelayed(this, 500)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true)
            setTurnScreenOn(true)
        } else {
            @Suppress("DEPRECATION")
            window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or
                android.view.WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
        }
        window.statusBarColor = Color.rgb(11, 23, 29)
        window.navigationBarColor = Color.rgb(11, 23, 29)
        if (!takeOffer(intent)) return finish()
        screen = NativeCallScreen(this) { finish() }
        screen.identity(caller, "Incoming voice call")
        screen.incoming(onAnswer = ::answer, onDecline = ::decline)
        setContentView(screen)
        answerOnResume = savedInstanceState == null && intent.action == "answer"
    }

    private fun takeOffer(candidate: Intent): Boolean {
        val path = BusinessMessagingService.safeNotificationPath(candidate.getStringExtra("path")) ?: return false
        val uri = Uri.parse(path)
        val nextConnection = uri.getQueryParameter("connectionId").orEmpty()
        val nextCall = uri.getQueryParameter("call").orEmpty()
        val nextExpiry = candidate.getLongExtra("expires", 0)
        val ended = getSharedPreferences("ended_calls", MODE_PRIVATE).getLong(nextCall.hashCode().toString(), 0)
        if (!NativeCallUiPolicy.validConnection(nextConnection) || !NativeCallUiPolicy.validCall(nextCall) ||
            AndroidAlertRegistration.incomingOwner(this) == null ||
            !NativeCallUiPolicy.incomingAvailable(nextExpiry, System.currentTimeMillis(), ended, NativeCallService.snapshot.phase != "idle")) return false
        connection = nextConnection; callId = nextCall; expires = nextExpiry
        caller = NativeCallUiPolicy.caller(candidate.getStringExtra("caller").orEmpty(), candidate.getStringExtra("number").orEmpty())
        offerGeneration++; checkRunning = false; lastCheck = 0L; ending = false
        microphonePrompt = false; answerOnResume = false; message = ""
        return true
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        val next = runCatching { Uri.parse(intent.getStringExtra("path").orEmpty()) }.getOrNull()
        if (microphonePrompt && next?.getQueryParameter("call") == callId &&
            next?.getQueryParameter("connectionId") == connection) return
        if (!takeOffer(intent)) return
        setIntent(intent)
        screen.identity(caller, "Incoming voice call")
        screen.incomingEnabled(true)
        if (intent.action == "answer") {
            if (visible) answer() else answerOnResume = true
        }
        main.removeCallbacks(update)
        if (visible) main.post(update)
    }

    private fun checkEnded() {
        if (!available() || !visible || ending) return
        checkRunning = true
        lastCheck = System.currentTimeMillis()
        val ticket = offerGeneration
        val line = connection
        val incoming = callId
        network.execute {
            // This check must never race Answer to write rotated login cookies.
            val result = runCatching { NativeCallApi(applicationContext, line).ringEvents() }
            main.post {
                if (ticket != offerGeneration) return@post
                checkRunning = false
                if (isDestroyed || isFinishing || ending) return@post
                result.onSuccess { events ->
                    if (caller == "WhatsApp caller") {
                        (0 until events.length()).mapNotNull { events.optJSONObject(it) }.firstOrNull {
                            it.optString("id") == incoming && it.optString("event") == "connect"
                        }?.let { caller = NativeCallUiPolicy.caller("", it.optString("from")) }
                    }
                    if ((0 until events.length()).any {
                        val row = events.optJSONObject(it)
                        row?.optString("id") == incoming && row.optString("event") == "terminate"
                    }) { silence(this, incoming, ended = true); endScreen("Call ended") }
                }.onFailure {
                    if (it is NativeCallApi.Failure && it.status in setOf(401, 403)) {
                        silence(this, callId, ended = true)
                        endScreen("Sign in again to answer calls")
                    }
                }
            }
        }
    }

    private fun answer() {
        if (!visible || ending || microphonePrompt || !available()) return
        val missing = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) missing.add(Manifest.permission.POST_NOTIFICATIONS)
        val permissions = missing.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (permissions.isNotEmpty()) {
            microphonePrompt = true
            promptGeneration = offerGeneration
            message = "Allow microphone access to answer this call."
            requestPermissions(permissions.toTypedArray(), MICROPHONE_REQUEST + promptGeneration % 1000)
        } else startAnswer()
    }

    private fun startAnswer() {
        if (!visible || ending || !available()) return
        val owner = AndroidAlertRegistration.incomingOwner(this) ?: return
        ending = true
        main.removeCallbacks(update)
        screen.incomingEnabled(false)
        screen.identity(caller, "Answering…")
        runCatching { NativeCallService.begin(this, connection, callId, true, caller, owner) }
            .onSuccess {
                silence(this, callId)
                startActivity(Intent(this, ActiveCallActivity::class.java).putExtra("caller", caller))
                finish()
            }.onFailure {
                ending = false
                screen.incomingEnabled(true)
                main.post(update)
                message = "Could not answer. Check your connection and try again."
                screen.identity(caller, "Incoming voice call", message)
            }
    }

    private fun decline() {
        if (ending || !available()) return
        silence(this, callId, ended = true)
        ending = true
        screen.identity(caller, "Declining…")
        screen.incomingEnabled(false)
        val ticket = offerGeneration
        val line = connection
        val incoming = callId
        network.execute {
            val result = runCatching { NativeCallApi(applicationContext, line).decline(incoming) }
            main.post {
                if (isDestroyed || isFinishing || ticket != offerGeneration) return@post
                screen.identity(caller, if (result.isSuccess) "Call declined" else "Call dismissed",
                    if (result.isFailure) "Could not confirm the decline. Check your connection." else "")
                main.postDelayed({ if (ticket == offerGeneration) finish() }, if (result.isSuccess) 900 else 1800)
            }
        }
    }

    private fun endScreen(reason: String) {
        if (ending) return
        ending = true
        IncomingRingService.stop(callId.hashCode())
        getSystemService(NotificationManager::class.java).cancel(callId.hashCode())
        screen.identity(caller, reason)
        screen.incomingEnabled(false)
        val ticket = offerGeneration
        main.postDelayed({ if (!isFinishing && ticket == offerGeneration) finish() }, 1200)
    }

    @Suppress("DEPRECATION")
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode != MICROPHONE_REQUEST + promptGeneration % 1000 || promptGeneration != offerGeneration) return
        microphonePrompt = false
        if (results.isNotEmpty() && results.all { it == PackageManager.PERMISSION_GRANTED }) {
            if (visible) startAnswer() else if (available()) answerOnResume = true
        } else message = "Microphone access is needed to answer. You can still decline."
    }

    override fun onResume() {
        super.onResume()
        if (!::screen.isInitialized) return
        visible = true
        if (answerOnResume) { answerOnResume = false; answer() }
        main.post(update)
    }
    override fun onPause() { visible = false; main.removeCallbacks(update); super.onPause() }
    override fun onStop() { answerOnResume = false; super.onStop() }
    override fun onDestroy() { main.removeCallbacksAndMessages(null); network.shutdown(); super.onDestroy() }

    companion object {
        private const val MICROPHONE_REQUEST = 7303
        internal fun open(context: Context, path: String, expires: Long, caller: String = "", number: String = "") =
            Intent(context, IncomingCallActivity::class.java).putExtra("path", path)
                .putExtra("expires", expires).putExtra("caller", caller).putExtra("number", number)
                .setData(Uri.Builder().scheme("businessos").authority("incoming-call")
                    .appendPath(Uri.parse(path).getQueryParameter("connectionId").orEmpty())
                    .appendPath(Uri.parse(path).getQueryParameter("call").orEmpty()).build())
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_SINGLE_TOP)

        internal fun silence(context: Context, call: String, ended: Boolean = false) {
            IncomingRingService.stop(call.hashCode())
            context.getSystemService(NotificationManager::class.java).cancel(call.hashCode())
            if (ended) context.getSharedPreferences("ended_calls", Context.MODE_PRIVATE).edit()
                .putLong(call.hashCode().toString(), System.currentTimeMillis() + 120_000).apply()
        }

        internal fun fullScreenAllowed(context: Context): Boolean = Build.VERSION.SDK_INT < 34 ||
            context.getSystemService(NotificationManager::class.java).canUseFullScreenIntent()
    }
}
