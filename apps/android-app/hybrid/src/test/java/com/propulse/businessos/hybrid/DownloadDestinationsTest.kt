package com.propulse.businessos.hybrid

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.util.Collections
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import org.junit.Assert.*
import org.junit.Test

class DownloadDestinationsTest {
    private val uri="content://fixture/document/report.pdf"
    private class Provider {
        @Volatile var saved="Existing document"
        val events=Collections.synchronizedList(mutableListOf<String>())
        fun open(name:String,beforeWrite:()->Unit={})=object:ByteArrayOutputStream() {
            init {events.add("open:$name");saved=""}
            override fun write(bytes:ByteArray,offset:Int,length:Int) {
                beforeWrite()
                super.write(bytes,offset,length)
                events.add("write:$name")
            }
            override fun close() {
                events.add("close:$name")
                saved=toString(Charsets.UTF_8.name())
                super.close()
            }
        }
        fun remove(){events.add("delete");saved=""}
    }

    @Test fun staleLoginCannotOpenOrDeleteTheNewerProviderDocument() {
        val destinations=DownloadDestinations();val provider=Provider()
        var oldSession=true
        val old=destinations.claim(uri){oldSession}
        oldSession=false
        val current=destinations.claim(uri){true}
        current.open {provider.open("current")}.use {it.write("New document".toByteArray())}
        assertThrows(IllegalStateException::class.java){old.open {provider.open("old")}}
        assertFalse(old.discard {provider.remove()})
        old.release();current.release()
        assertEquals("New document",provider.saved)
        assertFalse(provider.events.contains("open:old"))
        assertFalse(provider.events.contains("delete"))
    }

    @Test fun replacementClosesTheOlderBufferedHandleBeforeItOpens() {
        val destinations=DownloadDestinations();val provider=Provider()
        val old=destinations.claim(uri){true}
        val first=old.open {provider.open("old")}
        first.write("Old buffer".toByteArray())
        val current=destinations.claim(uri){true}
        current.open {provider.open("current")}.use {it.write("New document".toByteArray())}
        assertThrows(IllegalStateException::class.java){first.write("late".toByteArray())}
        first.close()
        assertFalse(old.discard {provider.remove()})
        old.release();current.release()
        assertEquals("New document",provider.saved)
        assertTrue(provider.events.indexOf("close:old")<provider.events.indexOf("open:current"))
        assertEquals(1,provider.events.count {it=="close:old"})
    }

    @Test fun overlappingProviderWriteCannotRunAfterTheReplacementOpens() {
        val destinations=DownloadDestinations();val provider=Provider()
        val writing=CountDownLatch(1);val releaseWrite=CountDownLatch(1)
        val newStarted=CountDownLatch(1);val exitedWrite=AtomicBoolean(false)
        val threads=Executors.newFixedThreadPool(2)
        val old=destinations.claim(uri){true}
        val output=old.open {provider.open("old") {
            writing.countDown();check(releaseWrite.await(5,TimeUnit.SECONDS));exitedWrite.set(true)
        }}
        try {
            val earlier=threads.submit<Throwable?> {runCatching {output.write("Old buffer".toByteArray())}.exceptionOrNull()}
            assertTrue(writing.await(5,TimeUnit.SECONDS))
            // A new claim does not wait for the blocked provider write.
            val current=destinations.claim(uri){true}
            val replacement=threads.submit {
                newStarted.countDown()
                current.open {
                    check(exitedWrite.get())
                    provider.open("current")
                }.use {it.write("Replacement".toByteArray())}
                current.release()
            }
            assertTrue(newStarted.await(5,TimeUnit.SECONDS))
            releaseWrite.countDown()
            assertTrue(earlier.get(5,TimeUnit.SECONDS) is IllegalStateException)
            replacement.get(5,TimeUnit.SECONDS)
            output.close()
            assertFalse(old.discard {provider.remove()})
            assertEquals("Replacement",provider.saved)
            assertTrue(provider.events.indexOf("close:old")<provider.events.indexOf("open:current"))
        } finally {
            releaseWrite.countDown();old.release();threads.shutdownNow()
        }
    }

    @Test fun lostSessionOrSyncConsentRetainsTheOwnedIncompleteOutput() {
        for(changeSession in listOf(false,true)) {
            val provider=Provider();val destinations=DownloadDestinations()
            var session=true;var sync=true
            val owner=destinations.claim(uri){session}
            val output=owner.open({sync}){provider.open("partial")}
            output.write("Partial document".toByteArray())
            if(changeSession)session=false else sync=false
            assertThrows(IllegalStateException::class.java){output.write("late".toByteArray())}
            output.close()
            assertFalse(owner.discard {provider.remove()})
            owner.release()
            assertEquals("Partial document",provider.saved)
            assertFalse(provider.events.contains("delete"))
        }
    }

    @Test fun failureBeforeOpeningNeverDeletesThePreviouslySelectedDocument() {
        val destinations=DownloadDestinations();val provider=Provider()
        val owner=destinations.claim(uri){true}
        assertThrows(IOException::class.java){owner.open {throw IOException("Provider unavailable")}}
        assertFalse(owner.discard {provider.remove()})
        owner.release()
        assertEquals("Existing document",provider.saved)
    }

    @Test fun currentFailedWriterCanRetireOnlyItsOwnOpenedOutput() {
        val destinations=DownloadDestinations();val provider=Provider()
        val owner=destinations.claim(uri){true}
        owner.open {provider.open("failed")}.use {it.write("Incomplete".toByteArray())}
        assertTrue(owner.discard {provider.remove()})
        owner.release()
        assertEquals("",provider.saved)
        assertEquals(1,provider.events.count {it=="delete"})
    }

    @Test fun sessionChangeDuringFinalCacheWriteDoesNotRetireTheCheckpoint() {
        val destinations=DownloadDestinations();var session=true;var checkpoint="Previous checkpoint"
        val owner=destinations.claim("billing-cache:invoice"){session}
        assertThrows(IllegalStateException::class.java) {
            owner.install(write={session=false},retire={checkpoint=""})
        }
        owner.release()
        assertEquals("Previous checkpoint",checkpoint)
    }

    @Test fun newBillingTransferKeepsItsCheckpointAfterTheOldInstallReturns() {
        val destinations=DownloadDestinations();val threads=Executors.newFixedThreadPool(2)
        val writing=CountDownLatch(1);val releaseWrite=CountDownLatch(1);val newStarted=CountDownLatch(1)
        var checkpoint="Previous checkpoint";var retired=false
        val old=destinations.claim("billing-cache:invoice"){true}
        try {
            val earlier=threads.submit<Throwable?> {runCatching {
                old.install(write={writing.countDown();check(releaseWrite.await(5,TimeUnit.SECONDS))},retire={retired=true;checkpoint=""})
            }.exceptionOrNull()}
            assertTrue(writing.await(5,TimeUnit.SECONDS))
            val current=destinations.claim("billing-cache:invoice"){true}
            val replacement=threads.submit {
                newStarted.countDown()
                current.perform {checkpoint="New session checkpoint"}
                current.release()
            }
            assertTrue(newStarted.await(5,TimeUnit.SECONDS))
            releaseWrite.countDown()
            assertTrue(earlier.get(5,TimeUnit.SECONDS) is IllegalStateException)
            replacement.get(5,TimeUnit.SECONDS)
            old.release()
            assertFalse(retired)
            assertEquals("New session checkpoint",checkpoint)
        } finally {releaseWrite.countDown();old.release();threads.shutdownNow()}
    }

    @Test fun retiredTicketsCannotMutateOrInvalidateTheirReplacement() {
        val destinations=DownloadDestinations()
        val old=destinations.claim(uri){true}
        val current=destinations.claim(uri){true}
        old.release()
        assertTrue(current.current())
        assertThrows(IllegalStateException::class.java){old.perform {error("Old callback executed")}}
        current.release()
        assertFalse(current.current())
        assertThrows(IllegalStateException::class.java){current.perform {error("Released callback executed")}}
    }
}
