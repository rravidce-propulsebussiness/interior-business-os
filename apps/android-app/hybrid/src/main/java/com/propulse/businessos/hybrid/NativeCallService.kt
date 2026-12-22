package com.propulse.businessos.hybrid

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.content.pm.ServiceInfo
import android.media.AudioManager
import android.media.AudioDeviceInfo
import android.os.Build
import android.os.IBinder
import android.os.SystemClock
import androidx.core.app.NotificationCompat
import androidx.core.app.Person
import androidx.core.app.ServiceCompat
import androidx.core.content.ContextCompat
import org.json.JSONObject
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/**
 * One user-initiated native audio call at a time. The foreground service,
 * not the WebView, owns the call, microphone, status polling and cleanup.
 */
class NativeCallService : Service() {
    private val worker = Executors.newSingleThreadScheduledExecutor()
    @Volatile private var held = false
    @Volatile private var media: NativeCallMedia? = null
    private var telecom: NativeTelecomCall? = null
    private var systemMuted = false
    private var userMuted = false
    private var preAccepted = false
    private var everStarted = false
    private var api: NativeCallApi? = null
    private var callId = ""
    private var claimed = false
    private var direction = ""
    private var started = 0L
    private var checkedPolicy = 0L
    private var doNotRestart = false
    private fun savePart(end:Boolean) {
        val client = api ?: return
        val id = callId
        val part = media?.capture?.drain(end) ?: return
        val app = applicationContext
        uploads.execute {
            val ok = runCatching { client.saveAudio(id,part) }.isSuccess
            part.fill(0)
            if (!ok) android.os.Handler(app.mainLooper).post {
                android.widget.Toast.makeText(app,"Call recording upload failed. This part was not saved.",android.widget.Toast.LENGTH_LONG).show()
            }
        }
    }
    private fun stopRecording() {
        doNotRestart = true
        media?.notice?.cancel()
        savePart(true)
        snapshot = snapshot.copy(announcing = false, recording = false)
        updatePhase("connected")
    }

    private fun checkRecording() {
        if (ending || finishing || snapshot.phase != "connected" || held || doNotRestart) return
        val client = api ?: return
        val peer = media ?: return
        checkedPolicy = SystemClock.elapsedRealtime()
        val policy = runCatching { client.recordingPolicy(callId) }.getOrNull()
        if (ending || finishing || held) return
        val allowed = policy != null && policy.optBoolean("record") && policy.optBoolean("autoStart")
        snapshot = snapshot.copy(recordAllowed = if (policy == null) null else allowed)
        if (!allowed) {
            if (snapshot.announcing || snapshot.recording) stopRecording()
            return
        }
        if (snapshot.announcing || snapshot.recording) return
        peer.notice.start {
            // Never allocate the recorder or call notification APIs from the audio thread.
            runCatching {
                worker.execute {
                    if (ending || finishing || doNotRestart || media !== peer || !snapshot.announcing) return@execute
                    peer.capture.begin()
                    snapshot = snapshot.copy(announcing = false, recording = true)
                    updatePhase("connected")
                }
            }
        }
        if (peer.notice.playing) {
            snapshot = snapshot.copy(announcing = true)
            updatePhase("connected")
        }
    }
    private var lastHeartbeat = 0L
    private var lastGoodPoll = 0L
    private var answerApplied = false
    private var negotiationSince = 0L
    private var mediaLostAt = 0L
    private var previousMode = AudioManager.MODE_NORMAL
    private var previousSpeaker = false
    private var audioConfigured = false
    @Volatile private var ending = false
    @Volatile private var finishing = false
    private lateinit var audio: AudioManager

    override fun onCreate() {
        super.onCreate()
        audio = getSystemService(AudioManager::class.java)
        getSystemService(NotificationManager::class.java).createNotificationChannel(
            NotificationChannel(CHANNEL, "Ongoing Business OS calls", NotificationManager.IMPORTANCE_LOW))
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            START -> {
                if (everStarted) return START_NOT_STICKY
                everStarted = true
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
                    finishCall("Microphone permission required")
                    return START_NOT_STICKY
                }
                try {
                    ServiceCompat.startForeground(this, NOTIFICATION_ID, notification(),
                        if (Build.VERSION.SDK_INT >= 30) ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE else 0)
                } catch (_: Exception) {
                    finishCall("Android could not start the call service")
                    return START_NOT_STICKY
                }
                val connection = intent.getStringExtra("connection") ?: ""
                val recipient = intent.getStringExtra("recipient") ?: ""
                val inbound = intent.getBooleanExtra("inbound", false)
                val owner = intent.getStringExtra("owner")
                worker.execute { startCall(connection, recipient, inbound, owner) }
            }
            END -> requestEnd("Call ended")
            RECORD -> worker.execute {
                if (intent.getLongExtra("callStart", 0L) == snapshot.connectedAtElapsed &&
                    snapshot.phase == "connected" && !ending && !finishing) {
                    // A delayed Stop must never become Start. Recheck owner permission
                    // and play the full notice again on every explicit restart.
                    if (intent.getBooleanExtra("stop", true)) {
                        if (snapshot.recording || snapshot.announcing) stopRecording()
                    } else if (!held && !snapshot.recording && !snapshot.announcing) {
                        doNotRestart = false
                        checkRecording()
                        if (!snapshot.announcing && !snapshot.recording) doNotRestart = true
                    }
                }
            }
            MUTE -> worker.execute {
                if (!finishing && media != null) {
                    userMuted = !userMuted
                    applyMute()
                }
            }
            HOLD -> worker.execute {
                if (!finishing && snapshot.phase == "connected") {
                    val target = !held
                    if (telecom?.hold(target) == true) setHeld(target)
                    else updatePhase("connected", "Android could not switch calls")
                }
            }
            SPEAKER -> worker.execute {
                if (!finishing && media != null) {
                    val target = !snapshot.speaker
                    val applied = telecom?.speaker(target) ?: routeSpeaker(target)
                    if (applied) snapshot = snapshot.copy(speaker = target)
                }
            }
            else -> stopSelf()
        }
        return START_NOT_STICKY
    }

    private fun notification(): android.app.Notification {
        val open = Intent(this, ActiveCallActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_REORDER_TO_FRONT)
        val content = PendingIntent.getActivity(this, 791, open, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        val end = PendingIntent.getService(this, 792, Intent(this, NativeCallService::class.java).setAction(END),
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
        return NotificationCompat.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_launcher)
            .setContentTitle(snapshot.displayName)
            .setContentText(if (held) "On hold" else if (snapshot.phase == "connecting" && snapshot.connectedAtElapsed > 0L) "Reconnecting call" else if (snapshot.announcing) "Recording notice" else if (snapshot.recording) "Recording call" else if (snapshot.phase == "connected") "Call in progress" else "Connecting call")
            .setContentIntent(content)
            .setStyle(NotificationCompat.CallStyle.forOngoingCall(Person.Builder().setName(snapshot.displayName).build(), end))
            .setUsesChronometer(snapshot.phase == "connected" && snapshot.connectedAtElapsed > 0)
            .setWhen(if (snapshot.connectedAtElapsed > 0)
                System.currentTimeMillis() - (SystemClock.elapsedRealtime() - snapshot.connectedAtElapsed) else System.currentTimeMillis())
            .setOngoing(true).setOnlyAlertOnce(true).setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
            .build()
    }

    private fun updatePhase(phase: String, message: String = "") {
        if (finishing || ending) return
        snapshot = snapshot.copy(phase = phase, message = message,
            connectedAtElapsed = if (phase == "connected" && snapshot.connectedAtElapsed == 0L)
                SystemClock.elapsedRealtime() else snapshot.connectedAtElapsed)
        getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification())
    }

    private fun applyMute() {
        val muted = systemMuted || userMuted || ending
        media?.mute(muted)
        snapshot = snapshot.copy(muted = muted)
    }

    private fun requestEnd(message: String) {
        ending = true
        // Signaling can be waiting on a network timeout. Stop recording and
        // playout immediately; the worker still owns remote termination/cleanup.
        runCatching { media?.stopAudio() }
        snapshot = snapshot.copy(phase = "ending", muted = true, message = message)
        runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification()) }
        if (!finishing) runCatching { worker.execute { terminate(message) } }
    }

    @Synchronized private fun setHeld(value: Boolean) {
        if (finishing || ending || held == value) return
        held = value
        media?.hold(value)
        snapshot = snapshot.copy(held = value, message = if (value) "On hold" else "Call resumed")
        runCatching { getSystemService(NotificationManager::class.java).notify(NOTIFICATION_ID, notification()) }
    }

    private fun openTelecom(inbound: Boolean) {
        val integration = NativeTelecomCall(this, inbound,
            onEnd = { requestEnd("Call ended by Android") },
            onHold = ::setHeld,
            onMute = { muted ->
                if (!finishing) runCatching { worker.execute {
                    systemMuted = muted
                    applyMute()
                } }
            },
            onSpeaker = { speaker ->
                if (!finishing) runCatching { worker.execute {
                    snapshot = snapshot.copy(speaker = speaker)
                } }
            })
        telecom = integration
        integration.open()
    }

    @Suppress("DEPRECATION")
    private fun configureAudio() {
        previousMode = audio.mode
        previousSpeaker = audio.isSpeakerphoneOn
        audioConfigured = true
        audio.mode = AudioManager.MODE_IN_COMMUNICATION
        routeSpeaker(false)
    }

    @Suppress("DEPRECATION")
    private fun routeSpeaker(on: Boolean): Boolean {
        if (Build.VERSION.SDK_INT >= 31) {
            if (!on) {
                audio.clearCommunicationDevice()
                return true
            }
            val speaker = audio.availableCommunicationDevices.firstOrNull { it.type == AudioDeviceInfo.TYPE_BUILTIN_SPEAKER }
            return speaker != null && audio.setCommunicationDevice(speaker)
        }
        audio.isSpeakerphoneOn = on
        return true
    }

    private fun prepareMedia(ice: JSONObject, offer: String?): String =
        CallRoutes.gather({ ending || finishing }) { retry ->
            if (retry) {
                updatePhase("connecting", "Trying another audio route")
                media?.close()
                media = null
            }
            check(!ending && !finishing)
            // Credentials just obtained for this call are still valid. Do not
            // block on a second TURN API request before trying another peer.
            val peer = NativeCallMedia(this, ice,
                routeBudget = if (retry) 7500L else 5000L,
                cancelled = { ending || finishing }) {
                if (!ending && !finishing) runCatching { worker.execute { checkMediaState() } }
            }
            media = peer
            if (ending) peer.stopAudio() else peer.hold(held)
            applyMute()
            check(!ending && !finishing)
            if (offer != null) peer.answer(offer) else peer.offer()
        }

    private fun startCall(connection: String, recipient: String, inbound: Boolean, owner: String?) {
        if (finishing) return
        if (ending) { terminate("Call ended"); return }
        try {
            require(connection.matches(Regex("[0-9a-fA-F-]{36}")))
            if (owner != null) check(inbound && AndroidAlertRegistration.incomingOwner(this) == owner) {
                "Call alerts changed. Reopen Business OS."
            }
            val client = NativeCallApi(this, connection, owner ?: ChatFiles.scope(this))
            api = client
            started = System.currentTimeMillis()
            direction = if (inbound) "USER_INITIATED" else "BUSINESS_INITIATED"
            // One authenticated read on new servers. Older deployments return ICE alone.
            val ice = if (inbound) client.get("ice", "incoming" to recipient) else client.get("ice")
            check(!ending)
            if (inbound) {
                require(recipient.matches(Regex("[A-Za-z0-9._:+/=\\-]{5,256}")))
                val events = ice.optJSONArray("incomingEvents") ?: client.get("events").getJSONArray("events")
                val match = (0 until events.length()).map { events.getJSONObject(it) }.firstOrNull {
                    it.optString("id") == recipient && it.optString("event") == "connect" &&
                        it.optString("direction") == direction && it.optJSONObject("session")?.optString("sdp_type") == "offer" &&
                        System.currentTimeMillis() - it.optLong("timestamp") * 1000 in -10_000L..90_000L
                } ?: error("Incoming call expired or unavailable")
                check((0 until events.length()).none {
                    val event = events.getJSONObject(it)
                    event.optString("id") == recipient && event.optString("event") == "terminate"
                }) { "Incoming call already ended" }
                val phone = match.optString("from").takeIf(NativeCallUiPolicy::validNumber).orEmpty()
                snapshot = snapshot.copy(number = phone,
                    displayName = NativeCallUiPolicy.caller(snapshot.displayName.takeUnless { it == "WhatsApp caller" }.orEmpty(), phone))
                check(!ending)
                check(client.post("claim", "callId" to recipient).optBoolean("claimed"))
                claimed = true
                callId = recipient
                openTelecom(true)
                check(!ending)
                val sdp = prepareMedia(ice, match.getJSONObject("session").getString("sdp"))
                check(!ending)
                preAccepted = true // Request may reach Meta even if its response is lost.
                client.post("pre_accept", "callId" to callId, "sdp" to sdp)
                check(!ending)
                client.post("accept", "callId" to callId, "sdp" to sdp)
                answerApplied = true
                negotiationSince = System.currentTimeMillis()
                updatePhase("connecting", "Waiting for audio")
            } else {
                require(recipient.matches(Regex("[1-9][0-9]{7,14}")))
                openTelecom(false)
                check(!ending)
                val sdp = prepareMedia(ice, null)
                check(!ending)
                // Server independently verifies Meta customer call permission.
                callId = client.post("connect", "waId" to recipient, "sdp" to sdp).getString("callId")
                check(callId.isNotBlank())
                claimed = true
                updatePhase("dialing", "Waiting for customer")
            }
            if (ending) { terminate("Call ended"); return }
            lastGoodPoll = System.currentTimeMillis()
            onAudioReady()
            if (!finishing && !ending)
                worker.scheduleWithFixedDelay({ poll() }, 0, 2500, TimeUnit.MILLISECONDS)
        } catch (error: Exception) {
            val message = if (ending) "Call ended" else when (error) {
                is NativeCallApi.Failure -> error.message ?: "Calling request failed"
                is IllegalStateException, is IllegalArgumentException -> error.message?.take(180) ?: "Call setup failed"
                else -> "Call setup failed. Check network and microphone."
            }
            terminate(message)
        }
    }

    private fun onAudioReady() {
        if (ending || finishing || held || !answerApplied || media?.connected != true ||
            snapshot.phase != "connecting") return
        val firstConnection = snapshot.connectedAtElapsed == 0L
        try {
            if (firstConnection) telecom?.active()
            mediaLostAt = 0L
            updatePhase("connected", if (firstConnection) "Call connected" else "Audio restored")
        } catch (_: Exception) {
            terminate("Android Telecom could not activate call audio")
            return
        }
        if (firstConnection) checkRecording()
    }

    // A temporary ICE interruption is not the end of a call. Preserve the
    // original call ID, hold/mute state and recorder while audio recovers.
    private fun checkMediaState() {
        if (ending || finishing || held || !answerApplied) return
        val peer = media ?: return
        if (peer.connected) {
            onAudioReady()
            return
        }
        if (snapshot.connectedAtElapsed > 0L && mediaLostAt == 0L) {
            mediaLostAt = SystemClock.elapsedRealtime()
            negotiationSince = System.currentTimeMillis()
            updatePhase("connecting", "Network changed or audio interrupted. Reconnecting…")
        }
    }

    private fun poll() {
        if (finishing) return
        if (ending) { terminate("Call ended"); return }
        val now = System.currentTimeMillis()
        if (now - started > 110 * 60_000L || (!answerApplied && now - started > 90_000L) ||
            (answerApplied && snapshot.phase == "connecting" && now - negotiationSince > 30_000L)) {
            terminate("Call timed out")
            return
        }
        val peer = media ?: return
        checkMediaState()
        if (peer.failed && snapshot.connectedAtElapsed == 0L) { terminate("Audio connection failed"); return }
        if (mediaLostAt > 0L && SystemClock.elapsedRealtime() - mediaLostAt >= 15_000L) {
            terminate("Audio connection could not recover. Please call again.")
            return
        }
        val client = api ?: return
        try {
            val events = client.get("events").getJSONArray("events")
            if (ending) { terminate("Call ended"); return }
            for (i in 0 until events.length()) {
                val event = events.getJSONObject(i)
                if (event.optString("id") == callId && event.optString("event") == "terminate") {
                    finishCall("Call ended")
                    return
                }
            }
            if (direction == "BUSINESS_INITIATED" && !answerApplied) {
                for (i in 0 until events.length()) {
                    val event = events.getJSONObject(i)
                    val session = event.optJSONObject("session")
                    if (event.optString("id") == callId && event.optString("event") == "connect" &&
                        event.optString("direction") == direction && session?.optString("sdp_type") == "answer") {
                        peer.applyAnswer(session.getString("sdp"))
                        answerApplied = true
                        negotiationSince = now
                        updatePhase("connecting", "Waiting for audio")
                        break
                    }
                }
            }
            onAudioReady()
            if (ending || finishing) return
            if (!held && snapshot.phase == "connected" &&
                (checkedPolicy == 0L || SystemClock.elapsedRealtime()-checkedPolicy >= 15000)) checkRecording()
            if (snapshot.recording) savePart(false)
            if (now - lastHeartbeat >= 20_000) {
                client.post("heartbeat", "status" to "busy")
                lastHeartbeat = now
            }
            lastGoodPoll = now
        } catch (error: Exception) {
            if ((error is NativeCallApi.Failure && error.status in listOf(401, 403)) || now - lastGoodPoll > 30_000L)
                terminate("Call signaling unavailable")
        }
    }

    private fun terminate(message: String) {
        if (finishing) return
        var finalMessage = message
        if (callId.isNotBlank() && claimed) {
            try {
                if (direction == "USER_INITIATED" && !preAccepted)
                    api?.post("release", "callId" to callId)
                else api?.post("terminate", "callId" to callId)
            }
            catch (error: Exception) {
                if (error !is NativeCallApi.Failure || error.status != 409) {
                    runCatching { api?.post("release", "callId" to callId) }
                    finalMessage = "$message. Remote termination not confirmed."
                }
            }
        }
        finishCall(finalMessage)
    }

    @Suppress("DEPRECATION")
    private fun finishCall(message: String) {
        if (finishing) return
        finishing = true
        savePart(true)
        media?.close()
        media = null
        telecom?.close()
        telecom = null
        if (audioConfigured) {
            if (Build.VERSION.SDK_INT >= 31) audio.clearCommunicationDevice()
            else audio.isSpeakerphoneOn = previousSpeaker
            audio.mode = previousMode
            audioConfigured = false
        }
        runCatching { api?.post("heartbeat", "status" to "offline") }
        snapshot = snapshot.copy(phase = "ending", message = message)
        worker.shutdown()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    override fun onDestroy() {
        ending = true
        runCatching { media?.stopAudio() }
        if (!finishing) {
            // Service teardown is best effort; never leave the microphone open.
            worker.execute { terminate("Call stopped") }
            worker.shutdown()
        }
        snapshot = Snapshot(message = snapshot.message)
        super.onDestroy()
    }

    internal data class Snapshot(
        val phase: String = "idle", val connection: String = "",
        val held: Boolean = false, val muted: Boolean = false, val speaker: Boolean = false, val message: String = "",
        val displayName: String = "WhatsApp caller", val number: String = "", val inbound: Boolean = false,
        val connectedAtElapsed: Long = 0L, val announcing:Boolean = false, val recording:Boolean = false,
        val recordAllowed: Boolean? = null
    ) {
        fun json() = JSONObject().put("phase", phase).put("connectionId", connection)
            .put("held", held).put("muted", muted).put("speaker", speaker).put("message", message)
            .put("displayName", displayName).put("number", number).put("inbound", inbound)
            .put("connectedSeconds", if (connectedAtElapsed > 0) (SystemClock.elapsedRealtime() - connectedAtElapsed).coerceAtLeast(0) / 1000 else 0)
    }

    companion object {
        private const val START = "com.propulse.businessos.START_CALL"
        private const val END = "com.propulse.businessos.END_CALL"
        private const val HOLD = "com.propulse.businessos.HOLD_CALL"
        private val uploads = Executors.newSingleThreadExecutor()
        private const val RECORD = "com.propulse.businessos.CONSENT_RECORD"
        internal fun recording(context:Context, call:Snapshot) {
            context.startService(Intent(context,NativeCallService::class.java).setAction(RECORD)
                .putExtra("callStart",call.connectedAtElapsed).putExtra("stop",call.announcing || call.recording))
        }
        private const val MUTE = "com.propulse.businessos.MUTE_CALL"
        private const val SPEAKER = "com.propulse.businessos.SPEAKER_CALL"
        private const val CHANNEL = "business_os_ongoing_calls"
        private const val NOTIFICATION_ID = 790
        @Volatile internal var snapshot = Snapshot()
            private set

        @Synchronized internal fun begin(context: Context, connection: String, recipient: String, inbound: Boolean,
                                         displayName: String = "", owner: String? = null): JSONObject {
            check(snapshot.phase == "idle") { "Another native call is in progress" }
            require(connection.matches(Regex("[0-9a-fA-F-]{36}")))
            if (inbound) ActiveCallActivity.cancelPending()
            snapshot = Snapshot(phase = "connecting", connection = connection,
                displayName = NativeCallUiPolicy.caller(displayName, if (inbound) "" else recipient),
                number = if (inbound) "" else recipient, inbound = inbound)
            try {
                ContextCompat.startForegroundService(context, Intent(context, NativeCallService::class.java)
                    .setAction(START).putExtra("connection", connection).putExtra("recipient", recipient).putExtra("inbound", inbound).putExtra("owner", owner))
            } catch (error: Exception) {
                snapshot = Snapshot(message = "Could not start Android call")
                throw error
            }
            return snapshot.json()
        }

        internal fun command(context: Context, action: String): JSONObject {
            if (snapshot.phase != "idle") {
                val operation = when (action) {
                    "native_call_end" -> END
                    "native_call_hold" -> HOLD
                    "native_call_mute" -> MUTE
                    "native_call_speaker" -> SPEAKER
                    else -> return snapshot.json()
                }
                context.startService(Intent(context, NativeCallService::class.java).setAction(operation))
            }
            return snapshot.json()
        }
    }
}
