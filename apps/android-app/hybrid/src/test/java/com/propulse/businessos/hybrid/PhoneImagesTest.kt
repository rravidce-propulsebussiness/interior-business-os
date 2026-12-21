package com.propulse.businessos.hybrid

import android.app.Application
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class PhoneImagesTest {
    @Test fun `saved raster photos preserve exact bytes and private inert response headers`() {
        val bytes=byteArrayOf(1,2,3,4)
        for(type in listOf("image/jpeg","image/png","image/webp","image/gif")) {
            val response=checkNotNull(PhoneImages.response(type,bytes))
            assertEquals(type,response.mimeType)
            assertArrayEquals(bytes,response.data.readBytes())
            assertEquals("nosniff",response.responseHeaders["X-Content-Type-Options"])
            assertEquals("private, no-store",response.responseHeaders["Cache-Control"])
            assertTrue(response.responseHeaders["Content-Security-Policy"].orEmpty().contains("sandbox"))
        }
    }
    @Test fun `active documents and unsupported media never render as phone images`() {
        for(type in listOf("text/html","image/svg+xml","application/javascript","application/pdf","video/mp4","audio/ogg"))
            assertNull(PhoneImages.response(type,byteArrayOf(1)))
        assertNull(PhoneImages.response("image/png",ByteArray(0)))
        assertNull(PhoneImages.response("image/png",ByteArray(16*1024*1024+1)))
    }

    @Test fun mediaPlayersCanReadRangesFromValidatedRecordings() {
        val audio="OggS012345".toByteArray()
        val response=checkNotNull(PhoneImages.playback("audio/ogg; codecs=opus",audio,"bytes=4-7"))
        assertEquals(206,response.statusCode)
        assertEquals("bytes 4-7/10",response.responseHeaders["Content-Range"])
        assertArrayEquals("0123".toByteArray(),response.data.readBytes())
        assertEquals(416,PhoneImages.playback("audio/ogg",audio,"bytes=12-")?.statusCode)
        assertNull(PhoneImages.playback("video/mp4",audio,null))
        assertNull(PhoneImages.playback("audio/ogg","<html>".toByteArray(),null))
        assertNull(PhoneImages.playback("text/html",audio,null))
        assertNotNull(PhoneImages.playback("video/mp4","0000ftypmp42".toByteArray(),null))
    }
}
