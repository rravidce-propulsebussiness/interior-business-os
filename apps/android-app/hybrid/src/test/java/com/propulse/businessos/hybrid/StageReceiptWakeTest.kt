package com.propulse.businessos.hybrid

import java.util.ArrayDeque
import java.util.concurrent.RejectedExecutionException
import org.junit.Assert.*
import org.junit.Test

class StageReceiptWakeTest {
    @Test fun requestAfterAnActiveJobsScanRunsOnTheSameSerialExecutorAfterThatJob() {
        val work=ArrayDeque<()->Unit>();val events=mutableListOf<String>();val wake=StageReceiptWake {work.add(it)}
        work.add {
            events.add("job receipt scan finished")
            wake.request("owner:menu:operation",{true}) {events.add("explicit receipt read")}
            assertEquals(listOf("job receipt scan finished"),events)
            events.add("job finished")
        }
        work.removeFirst().invoke()
        assertEquals(listOf("job receipt scan finished","job finished"),events)
        assertEquals(1,work.size);work.removeFirst().invoke()
        assertEquals(listOf("job receipt scan finished","job finished","explicit receipt read"),events)
        assertTrue(work.isEmpty())
    }
    @Test fun waitingTapsCoalesceAndATapAfterTheRunningScanGetsOneAdditionalTurn() {
        val work=ArrayDeque<()->Unit>();val wake=StageReceiptWake {work.add(it)};var reads=0
        repeat(8) {wake.request("operation",{true}) {
            reads++
            repeat(8) {wake.request("operation",{true}) {reads++}}
        }}
        assertEquals(1,work.size);work.removeFirst().invoke();assertEquals(1,reads)
        assertEquals(1,work.size);work.removeFirst().invoke();assertEquals(2,reads);assertTrue(work.isEmpty())
        wake.request("operation",{true}) {reads++};work.removeFirst().invoke();assertEquals(3,reads)
    }
    @Test fun changedOwnerMenuSessionSyncOrRetainedStorageCannotRunADeferredRead() {
        for(changed in 0..4) {
            val work=ArrayDeque<()->Unit>();val wake=StageReceiptWake {work.add(it)}
            val current=BooleanArray(5) {true};var reads=0
            wake.request("operation",{current.all {it}}) {reads++}
            current[changed]=false;work.removeFirst().invoke();assertEquals(0,reads)
            current[changed]=true;wake.request("operation",{current.all {it}}) {reads++}
            work.removeFirst().invoke();assertEquals(1,reads)
        }
    }
    @Test fun failedReadStillRetainsTheRequestThatArrivedAfterItsScan() {
        val work=ArrayDeque<()->Unit>();val wake=StageReceiptWake {work.add(it)};var reads=0
        wake.request("operation",{true}) {
            wake.request("operation",{true}) {reads++}
            error("Read unavailable")
        }
        assertThrows(IllegalStateException::class.java) {work.removeFirst().invoke()}
        assertEquals(1,work.size);work.removeFirst().invoke();assertEquals(1,reads)
        assertTrue(work.isEmpty())
    }
    @Test fun rejectedExecutorDoesNotKeepTheReceiptPermanentlyBusy() {
        val work=ArrayDeque<()->Unit>();var reject=true;var reads=0
        val wake=StageReceiptWake {if(reject)throw RejectedExecutionException() else work.add(it)}
        assertThrows(RejectedExecutionException::class.java) {wake.request("operation",{true}) {reads++}}
        reject=false;wake.request("operation",{true}) {reads++};work.removeFirst().invoke()
        assertEquals(1,reads);assertTrue(work.isEmpty())
    }
}
