package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class NativeCallUiPolicyTest {
    @Test fun onlyAConsistentReadyResponseCanStartMedia() {
        assertEquals(NativeCallUiPolicy.Preparation.READY, NativeCallUiPolicy.preparation("ready", true))
        assertEquals(NativeCallUiPolicy.Preparation.UNAVAILABLE, NativeCallUiPolicy.preparation("ready", false))
        for (state in listOf("permission_requested", "permission_pending", "template_required", "call_limited", "granted", "")) {
            assertNotEquals(NativeCallUiPolicy.Preparation.READY, NativeCallUiPolicy.preparation(state, false))
            assertEquals(NativeCallUiPolicy.Preparation.UNAVAILABLE, NativeCallUiPolicy.preparation(state, true))
        }
    }

    @Test fun requestAndPendingAreWaitingStatesRatherThanCallApproval() {
        assertEquals(NativeCallUiPolicy.Preparation.REQUESTED, NativeCallUiPolicy.preparation("permission_requested", false))
        assertEquals(NativeCallUiPolicy.Preparation.PENDING, NativeCallUiPolicy.preparation("permission_pending", false))
        assertEquals(NativeCallUiPolicy.Preparation.TEMPLATE, NativeCallUiPolicy.preparation("template_required", false))
        assertEquals(NativeCallUiPolicy.Preparation.LIMITED, NativeCallUiPolicy.preparation("call_limited", false))
    }

    @Test fun backgroundCancellationTimeoutAndAccountChangesStopPendingContinuation() {
        val start = 10_000L
        assertTrue(NativeCallUiPolicy.mayContinue(true, false, start, start + 5_000, "session", "session"))
        assertFalse(NativeCallUiPolicy.mayContinue(false, false, start, start + 5_000, "session", "session"))
        assertFalse(NativeCallUiPolicy.mayContinue(true, true, start, start + 5_000, "session", "session"))
        assertFalse(NativeCallUiPolicy.mayContinue(true, false, start, start + 120_001, "session", "session"))
        assertFalse(NativeCallUiPolicy.mayContinue(true, false, start, start - 1, "session", "session"))
        assertFalse(NativeCallUiPolicy.mayContinue(true, false, start, start + 1, "old", "new"))
        assertFalse(NativeCallUiPolicy.mayContinue(true, false, start, start + 1, "", ""))
    }

    @Test fun expiredStoppedAndBusyIncomingOffersCannotBeAnswered() {
        val now = 1_000_000L
        assertTrue(NativeCallUiPolicy.incomingAvailable(now + 60_000, now, 0, false))
        assertFalse(NativeCallUiPolicy.incomingAvailable(now, now, 0, false))
        assertFalse(NativeCallUiPolicy.incomingAvailable(now + 60_000, now, now + 1, false))
        assertFalse(NativeCallUiPolicy.incomingAvailable(now + 60_000, now, 0, true))
        assertFalse(NativeCallUiPolicy.incomingAvailable(now + 90_001, now, 0, false))
    }

    @Test fun privateNotificationTargetsRejectMalformedIdentifiers() {
        assertTrue(NativeCallUiPolicy.validConnection("12345678-abcd-4321-abcd-123456789012"))
        assertFalse(NativeCallUiPolicy.validConnection("-".repeat(36)))
        assertTrue(NativeCallUiPolicy.validCall("wamid.aB+C/def="))
        assertFalse(NativeCallUiPolicy.validCall("bad\ncall"))
        assertFalse(NativeCallUiPolicy.validCall("x".repeat(257)))
        assertTrue(NativeCallUiPolicy.validNumber("919000000000"))
        assertFalse(NativeCallUiPolicy.validNumber("+919000000000"))
    }

    @Test fun durationUsesOnlyActualConnectedTimeAndDoesNotCountDialing() {
        assertEquals("0:00", NativeCallUiPolicy.duration(-1))
        assertEquals("1:05", NativeCallUiPolicy.duration(65))
        assertEquals("1:01:05", NativeCallUiPolicy.duration(3665))
        assertEquals("Calling…", NativeCallUiPolicy.callStatus("dialing", false, 0, 100_000))
        assertEquals("Connecting…", NativeCallUiPolicy.callStatus("connecting", false, 0, 100_000))
        assertEquals("Reconnecting…", NativeCallUiPolicy.callStatus("connecting", false, 95_000, 100_000))
        assertEquals("0:05", NativeCallUiPolicy.callStatus("connected", false, 95_000, 100_000))
        assertEquals("0:05", NativeCallUiPolicy.callStatus("connected", false, 95_000, 100_000))
        assertEquals("On hold", NativeCallUiPolicy.callStatus("connected", true, 95_000, 100_000))
        assertEquals("0:00", NativeCallUiPolicy.callStatus("connected", false, 0, 100_000))
    }

    @Test fun callerFallbackDoesNotExposeProviderCallIds() {
        assertEquals("+919000000000", NativeCallUiPolicy.caller("", "919000000000"))
        assertEquals("WhatsApp caller", NativeCallUiPolicy.caller("", "wamid.private-call-id"))
        assertEquals("Ravi Team", NativeCallUiPolicy.caller("Ravi\u202e\nTeam", ""))
        assertEquals(80, NativeCallUiPolicy.caller("a".repeat(200), "").length)
    }

    @Test fun callCardsPreserveDirectionAndActualFailureStatus() {
        assertEquals("Missed voice call", NativeCallUiPolicy.historyLabel("inbound", "missed"))
        assertEquals("Incoming voice call", NativeCallUiPolicy.historyLabel("inbound", "ended"))
        assertEquals("Outgoing voice call", NativeCallUiPolicy.historyLabel("outbound", "ended"))
        assertEquals("Voice call · Failed", NativeCallUiPolicy.historyLabel("outbound", "failed"))
        assertEquals("Voice call · Declined", NativeCallUiPolicy.historyLabel("inbound", "declined"))
    }
}
