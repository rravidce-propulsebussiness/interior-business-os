package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test
import java.nio.ByteBuffer
import java.nio.ByteOrder

class CallRoutesTest {
    @Test fun launchPreviewIsShortLivedAndSessionBound() {
        assertTrue(DashboardResume.fresh("one","one",100,110))
        assertFalse(DashboardResume.fresh("two","one",100,110))
        assertFalse(DashboardResume.fresh("","",100,110))
        assertFalse(DashboardResume.fresh("one","one",100,99))
        assertFalse(DashboardResume.fresh("one","one",100,120100))
    }
    @Test fun controlsReflectPermissionNoticeAndCapture() {
        assertEquals("Stop recording", NativeCallUiPolicy.recordAction(true,false,true))
        assertEquals("Cancel recording", NativeCallUiPolicy.recordAction(false,true,true))
        assertEquals("Start recording", NativeCallUiPolicy.recordAction(false,false,true))
        assertTrue(NativeCallUiPolicy.recordAction(false,false,false).contains("off"))
        assertFalse(NativeCallUiPolicy.recordAction(false,false,null).contains("Start"))
    }
    private val host = "a=candidate:1 1 udp 10 10.0.0.1 11000 typ host\r\n"
    private val publicRoute = "a=candidate:2 1 udp 20 192.0.2.2 12345 typ srflx\r\n"
    private val relay = "a=candidate:3 1 udp 30 192.0.2.3 12346 typ relay\r\n"
    @Test fun usesAvailableRoutes() {
        assertEquals("v=0\r\n"+publicRoute+relay, CallRoutes.select("v=0\r\n"+host+publicRoute+relay))
        assertEquals(publicRoute, CallRoutes.select(host+publicRoute))
        assertTrue(runCatching { CallRoutes.select(host) }.isFailure)
    }
    @Test fun oneFreshPeerBeforeSignalingAndNeverRetryCancellationOrOtherFailures() {
        val attempts = mutableListOf<Boolean>()
        assertEquals(relay, CallRoutes.gather({ false }) { retry ->
            attempts.add(retry)
            CallRoutes.select(if (retry) relay else host)
        })
        assertEquals(listOf(false, true), attempts)
        attempts.clear()
        assertTrue(runCatching { CallRoutes.gather({ false }) {
            attempts.add(it)
            CallRoutes.select(host, false)
        } }.exceptionOrNull() is CallRoutes.NoRoute)
        assertEquals(listOf(false, true), attempts)
        attempts.clear()
        assertTrue(runCatching { CallRoutes.gather({ attempts.isNotEmpty() }) {
            attempts.add(it)
            CallRoutes.select(host)
        } }.isFailure)
        assertEquals(listOf(false), attempts)
        attempts.clear()
        assertTrue(runCatching { CallRoutes.gather({ false }) {
            attempts.add(it)
            error("Bad remote SDP")
        } }.isFailure)
        assertEquals(listOf(false), attempts)
    }

    @Test fun boundedTwoWayVoice() {
        val c=SalesAudio()
        val samples=ByteArray(960) { if (it%2==0) 2 else 0 }
        c.append(true,samples,48000,1)
        assertNull(c.drain(true))
        c.begin()
        c.append(true,samples,48000,1)
        c.append(false,samples,48000,1)
        val wav=checkNotNull(c.drain(true))
        assertEquals("RIFF",String(wav,0,4))
        assertEquals(wav.size-44,ByteBuffer.wrap(wav).order(ByteOrder.LITTLE_ENDIAN).getInt(40))
        assertTrue(wav.size>=204)
        assertFalse(c.enabled)
        assertNull(c.drain(true))
    }
    @Test fun normalizesIndianAndInternationalNumbers() {
        assertEquals("919876543210",PhoneBook.number("09876543210"))
        assertEquals("919876543210",PhoneBook.number("+91 98765 43210"))
        assertEquals("12025550123",PhoneBook.number("001 202 555 0123"))
        assertNull(PhoneBook.number("123"))
        assertNull(PhoneBook.number("9876543210 ext 567"))
    }

    @Test fun announceOnceBeforeCaptureAndCancelWithoutStarting() {
        val notice = RecordingNotice(byteArrayOf(1, -2, 3, 4))
        val buffer = ByteBuffer.allocateDirect(48).order(ByteOrder.LITTLE_ENDIAN)
        var starts = 0
        notice.write(buffer, 2, 48000, 48)
        assertEquals(0, buffer.getShort(0).toInt())
        notice.start { starts++ }
        notice.write(buffer, 2, 48000, 48)
        assertEquals(256, buffer.getShort(0).toInt())
        assertEquals(-512, buffer.getShort(46).toInt())
        assertEquals(0, buffer.position())
        assertEquals(0, starts)
        notice.cancel()
        notice.write(buffer, 2, 48000, 48)
        assertEquals(0, starts)
        notice.start { starts++ }
        repeat(3) { notice.write(buffer, 2, 48000, 48) }
        assertEquals(1, starts)
        assertFalse(notice.playing)
    }
}
