package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class ModuleReplyGateTest {
    @Test fun onlyTheLatestNavigationCanReplyAfterRapidAtoBtoA() {
        val gate=ModuleReplyGate()
        val firstA=gate.begin(10)
        assertTrue(gate.current(firstA,10))
        val b=gate.begin(10)
        val latestA=gate.begin(10)
        assertFalse(gate.current(firstA,10))
        assertFalse(gate.current(b,10))
        assertTrue(gate.current(latestA,10))
    }

    @Test fun sameUrlReloadCannotReceiveAnEarlierReply() {
        val gate=ModuleReplyGate()
        val before=gate.begin(10)
        assertFalse(gate.current(before,11))
        assertTrue(gate.current(gate.begin(11),11))
    }

    @Test fun resumeSnapshotDoesNotCancelNavigationAndNewNavigationSupersedesResume() {
        val gate=ModuleReplyGate()
        val navigation=gate.begin(10)
        val resume=gate.snapshot(10)
        assertTrue(gate.current(navigation,10))
        assertTrue(gate.current(resume,10))
        val later=gate.begin(10)
        assertFalse(gate.current(resume,10))
        assertTrue(gate.current(later,10))
        assertFalse(gate.current(later,11))
    }
}
