package com.propulse.businessos.hybrid

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import org.json.JSONObject
import java.lang.ref.WeakReference
import java.util.UUID
import java.util.concurrent.Executors

/** The service owns established calls. This screen owns only the user's
 * visible, cancellable attempt to prepare an outgoing call. */
class ActiveCallActivity : Activity() {
    private val main = Handler(Looper.getMainLooper())
    private val network = Executors.newSingleThreadExecutor()
    private lateinit var screen: NativeCallScreen
    private var visible = false
    private var preparing = false
    private var pending = false
    private var autoStart = false
    private var firstPreparation = false
    private var microphonePrompt = false
    private var startOnResume = false
    private var closing = false
    private var generation = 0
    private var started = 0L
    private var session = ""
    private var connection = ""
    private var recipient = ""
    private var caller = ""
    private var state = NativeCallUiPolicy.Preparation.UNAVAILABLE
    private var message = "Checking call availability…"
    private var retryAt = 0L
    private var preparationToken = ""

    private val checkAgain = Runnable {
        if (pending && autoStart && canContinue()) checkReadiness(sendRequest = false)
    }
    private val update = object : Runnable {
        override fun run() {
            if (!visible || closing) return
            val call = NativeCallService.snapshot
            if (call.phase != "idle") {
                caller = call.displayName
                if (pending) { pending = false; generation++; main.removeCallbacks(checkAgain) }
                screen.identity(call.displayName,
                    NativeCallUiPolicy.callStatus(call.phase, call.held, call.connectedAtElapsed, SystemClock.elapsedRealtime()),
                    if (call.phase == "ending") call.message else if (call.recording) "● Recording" else "")
                if (call.held) screen.primary("Resume call") { NativeCallService.command(this@ActiveCallActivity, "native_call_hold") }
                else if (call.phase == "connected" && call.canRecord) {
                    screen.primary(if (call.recording) "Stop recording" else "Record with consent") {
                        val activity = this@ActiveCallActivity
                        if (call.recording) {
                            if (NativeCallService.snapshot.recording) NativeCallService.recording(activity,call)
                        } else android.app.AlertDialog.Builder(activity)
                            .setTitle("Confirm recording consent")
                            .setMessage("Tell everyone that the call will be recorded and stored privately. Has everyone agreed?")
                            .setNegativeButton("Cancel",null)
                            .setPositiveButton("Agreed") { _,_ ->
                                val active=NativeCallService.snapshot
                                if (active.connectedAtElapsed==call.connectedAtElapsed && !active.recording && active.canRecord)
                                    NativeCallService.recording(activity,call)
                            }.show()
                    }
                } else screen.primary()
                screen.controls(call.phase in setOf("connected", "dialing") && !call.held, call.muted, call.speaker)
            } else if (pending) {
                if (session != LocalWork.session(this@ActiveCallActivity)) {
                    autoStart = false
                    preparing = false
                    message = "Your session changed. Return to the chat and try again."
                    state = NativeCallUiPolicy.Preparation.UNAVAILABLE
                    main.removeCallbacks(checkAgain)
                }
                if (autoStart && !canContinue()) { autoStart = false; main.removeCallbacks(checkAgain) }
                renderPreparation()
            } else {
                screen.identity(caller.ifBlank { call.displayName }, "Call ended", call.message)
                screen.controls(false)
                closing = true
                main.postDelayed({ if (!isFinishing) finish() }, 1600)
                return
            }
            main.postDelayed(this, 400)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Keep answered-call controls available without dismissing keyguard.
        if (Build.VERSION.SDK_INT >= 27) setShowWhenLocked(true)
        else {
            @Suppress("DEPRECATION")
            window.addFlags(android.view.WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED)
        }
        window.statusBarColor = Color.rgb(11, 23, 29)
        window.navigationBarColor = Color.rgb(11, 23, 29)
        screen = NativeCallScreen(this) { finish() }
        screen.active(
            onMute = { NativeCallService.command(this, "native_call_mute") },
            onSpeaker = { NativeCallService.command(this, "native_call_speaker") },
            onEnd = {
                if (pending) { cancelPreparation(); finish() }
                else NativeCallService.command(this, "native_call_end")
            },
        )
        setContentView(screen)
        connection = intent.getStringExtra("connection").orEmpty()
        recipient = intent.getStringExtra("recipient").orEmpty()
        caller = NativeCallUiPolicy.caller(intent.getStringExtra("caller").orEmpty(), recipient)
        if (intent.getBooleanExtra("prepare", false) && NativeCallService.snapshot.phase == "idle") {
            preparationToken = intent.getStringExtra("preparationToken").orEmpty()
            val registered = pendingCall?.takeIf { it.token == preparationToken } ?: return finish()
            connection = registered.connection; recipient = registered.recipient; caller = registered.caller
            session = registered.session
            if (session.isBlank() || session != LocalWork.session(this)) return finish()
            activePreparation = WeakReference(this)
            pending = true
            firstPreparation = savedInstanceState == null
            autoStart = firstPreparation
            started = SystemClock.elapsedRealtime()
            if (!firstPreparation) message = "Tap Check again when you are ready to call."
            renderPreparation()
        }
    }

    private fun canContinue() = NativeCallUiPolicy.mayContinue(visible,
        !pending || !autoStart || pendingCall?.token != preparationToken,
        started, SystemClock.elapsedRealtime(), session, LocalWork.session(this)) &&
        !isFinishing && !isDestroyed

    private fun checkReadiness(sendRequest: Boolean) {
        if (preparing || !pending || !visible || isFinishing || session != LocalWork.session(this)) return
        main.removeCallbacks(checkAgain)
        preparing = true
        message = if (sendRequest) "Checking call availability…" else "Checking for an update…"
        renderPreparation()
        val ticket = ++generation
        network.execute {
            val result = runCatching {
                val api = NativeCallApi(applicationContext, connection)
                if (sendRequest) api.post("prepare", "waId" to recipient)
                else api.get("permissions", "waId" to recipient)
            }
            main.post {
                if (isDestroyed || isFinishing || ticket != generation || !pending || !visible) return@post
                preparing = false
                if (session != LocalWork.session(this)) {
                    autoStart = false
                    state = NativeCallUiPolicy.Preparation.UNAVAILABLE
                    message = "Your session changed. Return to the chat and try again."
                    renderPreparation()
                    return@post
                }
                result.onSuccess { applyReadiness(it) }.onFailure {
                    autoStart = false
                    state = NativeCallUiPolicy.Preparation.UNAVAILABLE
                    message = if (it is NativeCallApi.Failure) it.message.orEmpty()
                        else "Could not check calling. Check your connection and try again."
                    renderPreparation()
                }
            }
        }
    }

    private fun applyReadiness(value: JSONObject) {
        state = NativeCallUiPolicy.preparation(value.optString("state"), value.opt("ready") == true)
        message = NativeCallUiPolicy.clean(value.optString("message"), 240)
        retryAt = value.optLong("retryAt", 0L)
        if (state == NativeCallUiPolicy.Preparation.READY && canContinue()) {
            requestMicrophoneOrStart()
            return
        }
        if (state in setOf(NativeCallUiPolicy.Preparation.REQUESTED, NativeCallUiPolicy.Preparation.PENDING) && canContinue()) {
            // Polling is read-only. Never resend a permission message on a timer.
            main.postDelayed(checkAgain, 5000)
        } else if (state != NativeCallUiPolicy.Preparation.READY) autoStart = false
        renderPreparation()
    }

    private fun renderPreparation() {
        val title = when {
            preparing -> "Checking availability…"
            state == NativeCallUiPolicy.Preparation.READY -> "Ready to call"
            state in setOf(NativeCallUiPolicy.Preparation.REQUESTED, NativeCallUiPolicy.Preparation.PENDING) -> "Waiting for customer"
            state == NativeCallUiPolicy.Preparation.TEMPLATE -> "Calling needs setup"
            state == NativeCallUiPolicy.Preparation.LIMITED -> "Calling unavailable"
            else -> "Call not started"
        }
        val phase = when {
            preparing || state == NativeCallUiPolicy.Preparation.READY -> "checking"
            state in setOf(NativeCallUiPolicy.Preparation.REQUESTED, NativeCallUiPolicy.Preparation.PENDING) -> "permission_pending"
            else -> "unavailable"
        }
        pendingCall?.takeIf { it.token == preparationToken }?.let {
            pendingCall = it.copy(phase = phase, message = message)
        }
        val explanation = message.ifBlank {
            when (state) {
                NativeCallUiPolicy.Preparation.TEMPLATE -> "Set up an approved call-permission template in Calling settings."
                NativeCallUiPolicy.Preparation.REQUESTED, NativeCallUiPolicy.Preparation.PENDING -> "A request is waiting on WhatsApp. You can cancel or check again."
                else -> "Check again before starting a call."
            }
        }
        screen.identity(caller, title, explanation)
        screen.controls(false)
        if (preparing || microphonePrompt) screen.primary()
        else screen.primary(if (state == NativeCallUiPolicy.Preparation.READY) "Call" else "Check again") {
            if (retryAt > System.currentTimeMillis() / 1000 && state == NativeCallUiPolicy.Preparation.LIMITED) {
                message = "Calling is temporarily limited. Please try again later."
                renderPreparation()
            } else {
                started = SystemClock.elapsedRealtime()
                autoStart = true
                checkReadiness(sendRequest = false)
            }
        }
    }

    private fun requestMicrophoneOrStart() {
        if (!canContinue()) return
        val permissions = mutableListOf(Manifest.permission.RECORD_AUDIO)
        if (Build.VERSION.SDK_INT >= 33) permissions.add(Manifest.permission.POST_NOTIFICATIONS)
        val missing = permissions.filter { checkSelfPermission(it) != PackageManager.PERMISSION_GRANTED }
        if (missing.isEmpty()) startCall()
        else {
            microphonePrompt = true
            screen.identity(caller, "Ready to call", "Allow microphone and call notifications to continue.")
            screen.primary()
            requestPermissions(missing.toTypedArray(), MICROPHONE_REQUEST)
        }
    }

    private fun startCall() {
        if (!canContinue() || state != NativeCallUiPolicy.Preparation.READY) return
        runCatching { NativeCallService.begin(this, connection, recipient, false, caller) }
            .onSuccess { cancelPreparation() }
            .onFailure {
                autoStart = false
                state = NativeCallUiPolicy.Preparation.UNAVAILABLE
                message = it.message ?: "Could not start the call. Please retry."
                renderPreparation()
            }
    }

    @Suppress("DEPRECATION")
    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<String>, results: IntArray) {
        super.onRequestPermissionsResult(requestCode, permissions, results)
        if (requestCode != MICROPHONE_REQUEST) return
        microphonePrompt = false
        if (results.isNotEmpty() && results.all { it == PackageManager.PERMISSION_GRANTED }) {
            if (visible) startCall() else startOnResume = true
        } else {
            autoStart = false
            message = "Microphone and notification access are needed for this call."
            renderPreparation()
        }
    }

    private fun cancelPreparation() {
        pending = false; autoStart = false; preparing = false; generation++
        main.removeCallbacks(checkAgain)
        if (pendingCall?.token == preparationToken) {
            pendingCall = null
            if (activePreparation?.get() === this) activePreparation = null
        }
    }

    override fun onResume() {
        super.onResume(); visible = true
        if (firstPreparation) { firstPreparation = false; checkReadiness(sendRequest = true) }
        if (startOnResume) { startOnResume = false; startCall() }
        main.post(update)
    }

    override fun onPause() {
        visible = false
        main.removeCallbacks(update); main.removeCallbacks(checkAgain)
        if (pending && !microphonePrompt) {
            autoStart = false; preparing = false; generation++
            message = "Tap Check again when you are ready to call."
        }
        super.onPause()
    }

    override fun onStop() {
        if (pending) {
            autoStart = false; preparing = false; startOnResume = false; generation++
            main.removeCallbacks(checkAgain)
        }
        super.onStop()
    }

    override fun onDestroy() {
        cancelPreparation(); main.removeCallbacksAndMessages(null); network.shutdown()
        super.onDestroy()
    }

    companion object {
        private const val MICROPHONE_REQUEST = 7302
        private data class PendingCall(val token: String, val connection: String, val recipient: String,
                                       val caller: String, val session: String, val phase: String = "checking",
                                       val message: String = "Checking call availability…") {
            fun json() = JSONObject().put("phase", phase).put("connectionId", connection)
                .put("recipient", recipient).put("displayName", caller).put("message", message)
                .put("muted", false).put("speaker", false).put("held", false)
        }
        @Volatile private var pendingCall: PendingCall? = null
        private var activePreparation: WeakReference<ActiveCallActivity>? = null

        @Synchronized internal fun startOutgoing(context: Context, connection: String, recipient: String, caller: String): JSONObject {
            check(NativeCallService.snapshot.phase == "idle") { "Another call is in progress" }
            require(NativeCallUiPolicy.validConnection(connection) && NativeCallUiPolicy.validNumber(recipient))
            val session = LocalWork.session(context)
            check(session.isNotBlank()) { "Sign in again to call" }
            val existing = pendingCall
            val owner = activePreparation?.get()
            if (existing != null && existing.session == session &&
                (owner == null || (!owner.isFinishing && !owner.isDestroyed))) {
                check(existing.connection == connection && existing.recipient == recipient) {
                    "Finish or cancel the current call attempt first"
                }
                // Rapid taps share one request and token. In particular, do not
                // replace a token when singleTop can deliver to the same screen.
                if (owner != null) context.startActivity(Intent(context, ActiveCallActivity::class.java)
                    .addFlags(Intent.FLAG_ACTIVITY_REORDER_TO_FRONT or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                return existing.json()
            }
            cancelPending()
            val current = PendingCall(UUID.randomUUID().toString(), connection, recipient,
                NativeCallUiPolicy.caller(caller, recipient), session)
            pendingCall = current
            try {
                context.startActivity(Intent(context, ActiveCallActivity::class.java).putExtra("prepare", true)
                    .putExtra("preparationToken", current.token))
            } catch (error: Exception) {
                if (pendingCall?.token == current.token) pendingCall = null
                throw error
            }
            return current.json()
        }

        internal fun pendingStatus(context: Context): JSONObject? {
            val current = pendingCall ?: return null
            if (current.session != LocalWork.session(context)) { cancelPending(); return null }
            return current.json()
        }

        @Synchronized internal fun cancelPending() {
            val current = pendingCall ?: return
            val activity = activePreparation?.get()
            pendingCall = null; activePreparation = null
            Handler(Looper.getMainLooper()).post {
                if (activity != null && activity.preparationToken == current.token) {
                    activity.cancelPreparation()
                    if (!activity.isFinishing) activity.finish()
                }
            }
        }
    }
}
