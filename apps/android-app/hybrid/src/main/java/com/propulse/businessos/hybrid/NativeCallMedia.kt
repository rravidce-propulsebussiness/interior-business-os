package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import org.webrtc.*
import org.webrtc.audio.JavaAudioDeviceModule
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

/**
 * Audio-only WebRTC peer. The service worker owns all media operations;
 * SDK callbacks only complete the corresponding bounded wait.
 */
internal class NativeCallMedia(context: Context, ice: JSONObject,
                               private val routeBudget: Long = 5000L,
                               private val cancelled: () -> Boolean = { false },
                               private val mediaChanged: () -> Unit = {}) : AutoCloseable {
    private val hasRelay = ice.optBoolean("relayConfigured")
    private val factory: PeerConnectionFactory
    private val source: AudioSource
    private val track: AudioTrack
    private val peer: PeerConnection
    private val route = CountDownLatch(1)
    private val relay = CountDownLatch(1)
    val capture = SalesAudio()
    val notice = RecordingNotice(runCatching {
        context.assets.open("quality-v1.txt").use {
            android.util.Base64.decode(it.readBytes(), android.util.Base64.DEFAULT).also { data ->
                require(data.size == 28400)
            }
        }
    }.getOrDefault(ByteArray(0)))
    @Volatile var failed = false
        private set
    @Volatile var connected = false
        private set

    init {
        synchronized(NativeCallMedia::class.java) {
            if (!initialized) {
                PeerConnectionFactory.initialize(PeerConnectionFactory.InitializationOptions
                    .builder(context.applicationContext).createInitializationOptions())
                initialized = true
            }
        }
        val servers = mutableListOf<PeerConnection.IceServer>()
        val entries = ice.getJSONArray("iceServers")
        for (i in 0 until entries.length()) {
            val entry = entries.getJSONObject(i)
            val raw = entry.get("urls")
            val urls = if (raw is JSONArray) (0 until raw.length()).map { raw.getString(it) } else listOf(raw.toString())
            val safe = urls.filter { it.matches(Regex("^(stun|turns?):[A-Za-z0-9.-]+(:[0-9]{1,5})?(\\?transport=(udp|tcp))?$")) }
            if (safe.isNotEmpty()) {
                servers.add(PeerConnection.IceServer.builder(safe)
                    .setUsername(entry.optString("username"))
                    .setPassword(entry.optString("credential"))
                    .createIceServer())
            }
        }
        require(servers.isNotEmpty()) { "No usable ICE servers" }
        val adm = JavaAudioDeviceModule.builder(context.applicationContext)
            .setAudioBufferCallback { buffer, format, channels, rate, bytes, timestamp ->
                if (notice.playing && !muted && !paused && !audioStopped && connected &&
                    format == android.media.AudioFormat.ENCODING_PCM_16BIT)
                    notice.write(buffer, channels, rate, bytes)
                timestamp
            }
            .setSamplesReadyCallback { sample ->
                if (capture.enabled && !muted && !paused && !audioStopped)
                    capture.append(true, sample.data, sample.sampleRate, sample.channelCount)
            }
            .setPlaybackSamplesReadyCallback { sample ->
                if (capture.enabled && !paused && !audioStopped)
                    capture.append(false, sample.data, sample.sampleRate, sample.channelCount)
            }
            .setUseHardwareAcousticEchoCanceler(true)
            .setUseHardwareNoiseSuppressor(true)
            .createAudioDeviceModule()
        factory = try {
            PeerConnectionFactory.builder().setAudioDeviceModule(adm).createPeerConnectionFactory()
        } finally { adm.release() }
        source = factory.createAudioSource(MediaConstraints())
        track = factory.createAudioTrack("business-os-audio", source)
        val config = PeerConnection.RTCConfiguration(servers).apply {
            sdpSemantics = PeerConnection.SdpSemantics.UNIFIED_PLAN
            // Gather STUN and relay candidates together. A configured TURN server
            // may not actually be reachable on this device.
            iceTransportsType = PeerConnection.IceTransportsType.ALL
            // Keep gathering candidates on Android's new network.
            continualGatheringPolicy = PeerConnection.ContinualGatheringPolicy.GATHER_CONTINUALLY
        }
        try {
            peer = factory.createPeerConnection(config, object : PeerConnection.Observer {
                override fun onSignalingChange(state: PeerConnection.SignalingState) {}
                override fun onIceConnectionChange(state: PeerConnection.IceConnectionState) {
                    connected = state == PeerConnection.IceConnectionState.CONNECTED || state == PeerConnection.IceConnectionState.COMPLETED
                    failed = state == PeerConnection.IceConnectionState.FAILED || state == PeerConnection.IceConnectionState.CLOSED
                    mediaChanged()
                }
                override fun onIceConnectionReceivingChange(receiving: Boolean) {}
                override fun onIceGatheringChange(state: PeerConnection.IceGatheringState) {
                    if (state == PeerConnection.IceGatheringState.COMPLETE) {
                        route.countDown()
                        relay.countDown()
                    }
                }
                override fun onIceCandidate(candidate: IceCandidate) {
                    if (CallRoutes.usable(candidate.sdp)) route.countDown()
                    if (CallRoutes.isRelay(candidate.sdp)) relay.countDown()
                }
                override fun onIceCandidatesRemoved(candidates: Array<out IceCandidate>) {}
                override fun onAddStream(stream: MediaStream) {}
                override fun onRemoveStream(stream: MediaStream) {}
                override fun onDataChannel(channel: DataChannel) {}
                override fun onRenegotiationNeeded() {}
                override fun onAddTrack(receiver: RtpReceiver, streams: Array<out MediaStream>) {}
            }) ?: error("Could not create native WebRTC peer")
            check(peer.addTrack(track, listOf("business-os-audio-stream")) != null)
        } catch (error: Throwable) {
            track.dispose()
            source.dispose()
            factory.dispose()
            throw error
        }
    }

    private inner class SdpWait : SdpObserver {
        private val completed = CountDownLatch(1)
        private var result: SessionDescription? = null
        private var error: String? = null
        override fun onCreateSuccess(sdp: SessionDescription) { result = sdp; completed.countDown() }
        override fun onSetSuccess() { completed.countDown() }
        override fun onCreateFailure(message: String) { error = message; completed.countDown() }
        override fun onSetFailure(message: String) { error = message; completed.countDown() }
        fun await(): SessionDescription? {
            check(waitFor(completed, 8000L)) { "WebRTC SDP timed out" }
            check(error == null) { "WebRTC negotiation failed" }
            return result
        }
    }

    // Cancel bounded waits promptly; never keep the worker waiting on a stopped call.
    private fun waitFor(latch: CountDownLatch, budget: Long): Boolean {
        val deadline = android.os.SystemClock.elapsedRealtime() + budget
        while (true) {
            check(!cancelled()) { "Call ended" }
            val remaining = deadline - android.os.SystemClock.elapsedRealtime()
            if (remaining <= 0) return latch.count == 0L
            if (latch.await(minOf(remaining, 100L), TimeUnit.MILLISECONDS)) return true
        }
    }

    private fun localDescription(offer: Boolean): String {
        val created = SdpWait()
        if (offer) peer.createOffer(created, MediaConstraints())
        else peer.createAnswer(created, MediaConstraints())
        val sdp = created.await() ?: error("Missing local SDP")
        val applied = SdpWait()
        peer.setLocalDescription(applied, sdp)
        applied.await()
        // Meta uses non-trickle SDP. Do not send a host-only candidate.
        if (waitFor(route, routeBudget) && hasRelay)
            waitFor(relay, 700L)
        check(!cancelled()) { "Call ended" }
        val description = peer.localDescription?.description ?: error("Missing local SDP")
        return CallRoutes.select(description, hasRelay)
    }

    fun offer(): String = localDescription(true)

    fun answer(remote: String): String {
        applyRemote(SessionDescription.Type.OFFER, remote)
        return localDescription(false)
    }

    fun applyAnswer(remote: String) = applyRemote(SessionDescription.Type.ANSWER, remote)

    private fun applyRemote(type: SessionDescription.Type, remote: String) {
        require(remote.length in 40..150000)
        val wait = SdpWait()
        peer.setRemoteDescription(wait, SessionDescription(type, remote))
        wait.await()
    }

    @Volatile private var paused = false
    @Volatile private var muted = false
    @Volatile private var audioStopped = false
    private var disposed = false

    @Synchronized fun mute(value: Boolean) {
        if (disposed) return
        muted = value
        track.setEnabled(!paused && !muted && !audioStopped)
    }

    // Telecom callbacks must silence both directions before returning, even
    // when the signaling worker is blocked in a network request.
    @Synchronized fun hold(value: Boolean) {
        if (disposed || audioStopped || paused == value) return
        paused = value
        track.setEnabled(!paused && !muted)
        peer.setAudioRecording(!paused)
        peer.setAudioPlayout(!paused)
    }

    // End is terminal even if a queued mute/hold callback races with network
    // cleanup. No subsequent callback may reopen recording or playout.
    @Synchronized fun stopAudio() {
        if (disposed || audioStopped) return
        audioStopped = true
        notice.cancel()
        paused = true
        track.setEnabled(false)
        peer.setAudioRecording(false)
        peer.setAudioPlayout(false)
    }

    @Synchronized override fun close() {
        if (disposed) return
        disposed = true
        runCatching { peer.close() }
        runCatching { peer.dispose() }
        runCatching { track.dispose() }
        runCatching { source.dispose() }
        runCatching { factory.dispose() }
    }

    companion object { private var initialized = false }
}
