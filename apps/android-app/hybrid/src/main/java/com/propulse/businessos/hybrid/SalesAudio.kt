package com.propulse.businessos.hybrid

import java.nio.ByteBuffer
import java.nio.ByteOrder

internal object CallRoutes {
    private val type = Regex("""\btyp\s+(relay|srflx)(?:\s|$)""", RegexOption.IGNORE_CASE)
    fun usable(candidate: String) = type.containsMatchIn(candidate)
    fun isRelay(candidate: String) = type.find(candidate)?.groupValues?.get(1).equals("relay", true)

    class NoRoute(val relayConfigured: Boolean) : IllegalStateException(
        if (relayConfigured) "Call audio could not connect. Switch between Wi-Fi and mobile data and try again."
        else "The call relay is unavailable. Check the TURN settings for this business number."
    )

    fun select(description: String, relayConfigured: Boolean = true): String {
        val lines = description.lineSequence().filter { it.isNotEmpty() }.toList()
        if (lines.none { it.startsWith("a=candidate:") && usable(it) }) throw NoRoute(relayConfigured)
        // A gathered relay can still fail its connectivity check. Keep all
        // public candidates in the single SDP sent to Meta, excluding local hosts.
        return lines.filter { !it.startsWith("a=candidate:") || usable(it) }
            .joinToString("\r\n", postfix = "\r\n")
    }

    // Only route gathering may be replayed. The agent's claim, permission
    // prompt and all Meta actions are outside this retry boundary.
    fun gather(cancelled: () -> Boolean, create: (Boolean) -> String): String {
        check(!cancelled()) { "Call ended" }
        return try { create(false) } catch (error: NoRoute) {
            check(!cancelled()) { "Call ended" }
            create(true)
        }
    }
}

/** Bounded mono PCM segments. Align the independent audio callbacks to a
 * monotonic clock, leaving silence for a muted microphone or held call. */
internal class SalesAudio {
    @Volatile var enabled = false
        private set
    private val rate = 8000
    private var frames = ShortArray(0)
    private var start = 0L
    private val cursor = IntArray(2)
    @Synchronized fun begin() {
        if (enabled) return
        frames = ShortArray(rate * 240)
        start = System.nanoTime()
        cursor.fill(0)
        enabled = true
    }
    @Synchronized fun append(local: Boolean, data: ByteArray, hz: Int, channels: Int) {
        if (!enabled || hz !in 8000..96000 || channels !in 1..2) return
        val position = if (local) 0 else 1
        val count = data.size / 2 / channels * rate / hz
        val at = ((System.nanoTime() - start) / 125000L).toInt()
        var offset = cursor[position]
        if (kotlin.math.abs(offset - at) > 800) offset = at
        val input = ByteBuffer.wrap(data).order(ByteOrder.LITTLE_ENDIAN)
        for (i in 0 until count) {
            if (offset >= frames.size) break
            val sample = input.getShort((i * hz / rate) * channels * 2).toInt()
            frames[offset] = (frames[offset] + sample / 2).toShort()
            offset++
        }
        cursor[position] = offset
    }
    @Synchronized fun drain(end: Boolean): ByteArray? {
        if (!enabled) return null
        val size = maxOf(cursor[0],cursor[1]) * 2
        if (!end && size < rate * 2 * 200) return null
        val old = frames
        enabled = false
        frames = ShortArray(0)
        if (!end) begin()
        if (size == 0) return null
        val bytes = ByteBuffer.allocate(size + 44).order(ByteOrder.LITTLE_ENDIAN)
        bytes.put("RIFF".toByteArray()).putInt(36 + size).put("WAVEfmt ".toByteArray())
            .putInt(16).putShort(1).putShort(1).putInt(rate).putInt(rate*2)
            .putShort(2).putShort(16).put("data".toByteArray()).putInt(size)
        bytes.asShortBuffer().put(old,0,size/2)
        return bytes.array()
    }
}

/** Signed mono 8 kHz notice. Replace only outgoing samples, before capture.
 * Leave buffer position and timestamps intact for WebRTC. */
internal class RecordingNotice(private val samples: ByteArray) {
    private var index = 0L
    @Volatile private var pending: (() -> Unit)? = null
    val playing get() = pending != null

    @Synchronized fun start(done: () -> Unit) {
        if (playing || samples.isEmpty()) return
        index = 0
        pending = done
    }

    @Synchronized fun cancel() { pending = null }

    @Synchronized fun write(buffer: ByteBuffer, channels: Int, hz: Int, bytes: Int) {
        val done = pending ?: return
        if (hz !in 8000..96000 || channels !in 1..2 || buffer.isReadOnly || bytes !in 1..buffer.limit()) return
        val pcm = buffer.duplicate().order(ByteOrder.LITTLE_ENDIAN)
        for (offset in 0 until bytes / (2 * channels)) {
            val value = (samples[(index / hz).toInt()].toInt() shl 8).toShort()
            for (channel in 0 until channels) pcm.putShort((offset * channels + channel) * 2, value)
            index += 8000L
            if (index >= samples.size.toLong() * hz) {
                pending = null
                done()
                return
            }
        }
    }
}
