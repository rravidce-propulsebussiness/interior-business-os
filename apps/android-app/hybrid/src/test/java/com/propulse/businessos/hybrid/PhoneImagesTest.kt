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
}
