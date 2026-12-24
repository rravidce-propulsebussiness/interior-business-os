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

    @Test fun queuedWorkerReadCanDiscardSupersededNavigation() {
        val gate=ModuleReplyGate()
        val executor=java.util.concurrent.Executors.newSingleThreadExecutor()
        val release=java.util.concurrent.CountDownLatch(1)
        try {
            val older=gate.begin(10)
            val obsolete=executor.submit<Boolean> {
                check(release.await(5,java.util.concurrent.TimeUnit.SECONDS))
                gate.current(older,10)
            }
            val latest=gate.begin(10)
            release.countDown()
            assertFalse(obsolete.get(5,java.util.concurrent.TimeUnit.SECONDS))
            assertTrue(executor.submit<Boolean> {gate.current(latest,10)}.get(5,java.util.concurrent.TimeUnit.SECONDS))
        } finally {
            release.countDown()
            executor.shutdownNow()
        }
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
