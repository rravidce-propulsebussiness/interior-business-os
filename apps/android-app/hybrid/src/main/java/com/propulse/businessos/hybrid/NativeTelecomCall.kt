package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import android.telecom.DisconnectCause
import androidx.core.telecom.CallAttributesCompat
import androidx.core.telecom.CallControlResult
import androidx.core.telecom.CallControlScope
import androidx.core.telecom.CallEndpointCompat
import androidx.core.telecom.CallsManager
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.flow.collect
import kotlinx.coroutines.launch
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import java.util.UUID

/**
 * Only created for a user-initiated call after the authenticated API
 * has accepted the company scope. Telecom coordinates system calls and
 * audio endpoints; Business OS remains responsible for Meta signaling.
 */
internal class NativeTelecomCall(
    context: Context,
    private val inbound: Boolean,
    private val onEnd: () -> Unit,
    private val onHold: (Boolean) -> Unit,
    private val onMute: (Boolean) -> Unit,
    private val onSpeaker: (Boolean) -> Unit,
) : AutoCloseable {
    private val manager = CallsManager(context.applicationContext)
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Default)
    private val ready = CompletableDeferred<CallControlScope>()
    @Volatile private var control: CallControlScope? = null
    @Volatile private var endpoints: List<CallEndpointCompat> = emptyList()
    @Volatile private var systemAnswered = false
    @Volatile private var closed = false

    fun open() {
        // A generic address keeps customer numbers and Meta IDs out of Telecom.
        val attributes = CallAttributesCompat(
            displayName = "Business OS WhatsApp",
            address = Uri.parse("sip:" + UUID.randomUUID() + "@business-os.invalid"),
            direction = if (inbound) CallAttributesCompat.DIRECTION_INCOMING
                else CallAttributesCompat.DIRECTION_OUTGOING,
            callType = CallAttributesCompat.CALL_TYPE_AUDIO_CALL,
            callCapabilities = CallAttributesCompat.SUPPORTS_SET_INACTIVE,
        )
        scope.launch {
            try {
                manager.registerAppWithTelecom(CallsManager.CAPABILITY_BASELINE)
                manager.addCall(
                    attributes,
                    onAnswer = {
                        // Incoming registration is only performed after the agent
                        // explicitly taps Answer. Do not place another Meta call.
                        check(inbound && !closed)
                        systemAnswered = true
                    },
                    onDisconnect = { if (!closed) onEnd() },
                    onSetActive = { check(!closed); onHold(false) },
                    onSetInactive = { check(!closed); onHold(true) },
                ) {
                    val current = this
                    control = current
                    ready.complete(current)
                    scope.launch {
                        current.availableEndpoints.collect { endpoints = it }
                    }
                    scope.launch {
                        current.currentCallEndpoint.collect {
                            if (!closed) onSpeaker(it.type == CallEndpointCompat.TYPE_SPEAKER)
                        }
                    }
                    scope.launch {
                        current.isMuted.collect { if (!closed) onMute(it) }
                    }
                }
                if (!closed) onEnd()
            } catch (error: Exception) {
                ready.completeExceptionally(error)
                if (!closed && control != null) onEnd()
            }
        }
        try {
            runBlocking { withTimeout(8_000) { ready.await() } }
        } catch (error: Exception) {
            close()
            throw IllegalStateException("Android Telecom could not add this call", error)
        }
    }

    fun active() {
        val call = control ?: error("Android Telecom call is unavailable")
        if (inbound && systemAnswered) return
        val result = runBlocking {
            withTimeout(5_000) {
                if (inbound) call.answer(CallAttributesCompat.CALL_TYPE_AUDIO_CALL)
                else call.setActive()
            }
        }
        check(result is CallControlResult.Success) { "Android Telecom could not activate the call" }
        systemAnswered = true
    }

    fun hold(held: Boolean): Boolean {
        val call = control ?: return false
        return runCatching {
            runBlocking { withTimeout(4_000) {
                if (held) call.setInactive() else call.setActive()
            } } is CallControlResult.Success
        }.getOrDefault(false)
    }

    fun speaker(on: Boolean): Boolean {
        val call = control ?: return false
        val candidate = if (on) endpoints.firstOrNull { it.type == CallEndpointCompat.TYPE_SPEAKER }
            else listOf(CallEndpointCompat.TYPE_BLUETOOTH, CallEndpointCompat.TYPE_WIRED_HEADSET, CallEndpointCompat.TYPE_EARPIECE)
                .firstNotNullOfOrNull { type -> endpoints.firstOrNull { it.type == type } }
        if (candidate == null) return false
        return runCatching {
            runBlocking { withTimeout(5_000) { call.requestEndpointChange(candidate) } } is CallControlResult.Success
        }.getOrDefault(false)
    }

    override fun close() {
        if (closed) return
        closed = true
        control?.let { call ->
            runCatching {
                runBlocking {
                    withTimeout(5_000) { call.disconnect(DisconnectCause(DisconnectCause.LOCAL)) }
                }
            }
        }
        control = null
        scope.cancel()
    }
}
