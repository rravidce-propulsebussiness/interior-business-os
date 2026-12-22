package com.propulse.businessos.hybrid

/** Presentation and continuation rules only. The server remains authoritative
 * for Meta readiness, company access and whether a call can actually connect. */
internal object NativeCallUiPolicy {
    const val PREPARATION_WINDOW_MS = 120_000L
    private val connection = Regex("[a-fA-F0-9]{8}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{4}-[a-fA-F0-9]{12}")
    private val number = Regex("[1-9][0-9]{7,14}")
    private val call = Regex("[A-Za-z0-9._:+/=\\-]{5,256}")

    fun validConnection(value: String) = connection.matches(value)
    fun validNumber(value: String) = number.matches(value)
    fun validCall(value: String) = call.matches(value)

    fun clean(value: String, limit: Int = 80): String = value
        .replace(Regex("[\\p{Cntrl}\\u202a-\\u202e\\u2066-\\u2069]"), " ")
        .replace(Regex("\\s+"), " ").trim().take(limit)

    fun caller(name: String, phone: String): String = clean(name).ifBlank {
        if (validNumber(phone)) "+$phone" else "WhatsApp caller"
    }

    enum class Preparation { READY, REQUESTED, PENDING, TEMPLATE, LIMITED, UNAVAILABLE }

    fun preparation(state: String, ready: Boolean): Preparation {
        // A malformed or contradictory response must never initiate media.
        if (ready) return if (state == "ready") Preparation.READY else Preparation.UNAVAILABLE
        return when (state) {
            "permission_requested" -> Preparation.REQUESTED
            "permission_pending" -> Preparation.PENDING
            "template_required" -> Preparation.TEMPLATE
            "call_limited" -> Preparation.LIMITED
            else -> Preparation.UNAVAILABLE
        }
    }

    fun mayContinue(visible: Boolean, cancelled: Boolean, started: Long, now: Long,
                    originalSession: String, currentSession: String): Boolean =
        visible && !cancelled && originalSession.isNotBlank() && originalSession == currentSession &&
            now - started in 0..PREPARATION_WINDOW_MS

    fun incomingAvailable(expires: Long, now: Long, endedUntil: Long, busy: Boolean): Boolean =
        !busy && expires > now && expires - now <= 90_000 && endedUntil <= now

    fun recordAction(recording: Boolean, announcing: Boolean, allowed: Boolean?): String = when {
        recording -> "Stop recording"
        announcing -> "Cancel recording"
        allowed == true -> "Start recording"
        allowed == false -> "Recording off · Check again"
        else -> "Check recording permission"
    }

    fun duration(seconds: Long): String {
        val safe = seconds.coerceAtLeast(0)
        return if (safe >= 3600) "%d:%02d:%02d".format(safe / 3600, safe / 60 % 60, safe % 60)
        else "%d:%02d".format(safe / 60, safe % 60)
    }

    fun callStatus(phase: String, held: Boolean, connectedAt: Long, now: Long): String = when {
        held -> "On hold"
        phase == "connected" -> duration(if (connectedAt > 0) (now - connectedAt).coerceAtLeast(0) / 1000 else 0)
        phase == "dialing" -> "Calling…"
        phase == "connecting" && connectedAt > 0L -> "Reconnecting…"
        phase == "ending" || phase == "idle" -> "Call ended"
        else -> "Connecting…"
    }

    fun historyLabel(direction: String, status: String): String = when {
        direction == "inbound" && status in setOf("missed", "unanswered", "no_answer") -> "Missed voice call"
        status in setOf("failed", "rejected", "declined", "busy") -> "Voice call · ${status.replaceFirstChar { it.uppercase() }}"
        direction == "inbound" -> "Incoming voice call"
        else -> "Outgoing voice call"
    }
}
