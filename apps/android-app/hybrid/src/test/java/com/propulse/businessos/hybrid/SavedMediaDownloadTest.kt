package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Context
import android.net.Uri
import android.webkit.CookieManager
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class SavedMediaDownloadTest {
    private val app get()=RuntimeEnvironment.getApplication()
    private val owner="00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002"
    private val id="00000000-0000-4000-8000-000000000003"
    private val origin get()=app.getString(R.string.business_os_origin)
    private val uri get()=Uri.parse("$origin/dashboard/quotations/$id/pdf")
    private val key get()=requireNotNull(SavedMedia.key(app,uri))
    private val pdf="%PDF-1.7\nSynthetic saved document\n%%EOF".toByteArray()

    @Before fun setup() {
        app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit()
        app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
        CookieManager.getInstance().removeAllCookies(null)
        CookieManager.getInstance().setCookie(origin,"session=media-fixture; Path=/")
        ChatFiles.bind(app,owner)
        app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu","a".repeat(64)).commit()
    }

    private class Reply(url:URL,private val body:ByteArray,private val status:()->Int={200}):HttpURLConnection(url) {
        var responses=0
        var streams=0
        var closed=false
        override fun connect() {}
        override fun disconnect() { closed=true }
        override fun usingProxy()=false
        override fun getResponseCode():Int { responses++;return status() }
        override fun getContentType()="application/pdf"
        override fun getContentLengthLong()=body.size.toLong()
        override fun getInputStream():java.io.InputStream { streams++;return body.inputStream() }
    }

    @Test fun defaultOffAndWrongOwnerMakeNoNetworkAttempt() {
        assertFalse(PhoneSync.enabled(app,owner))
        assertNull(SavedMedia.download(app,uri,key,"fixture",owner,
            {error("Sync-off read checked connectivity")},{error("Sync-off read opened a connection")}))
        assertTrue(PhoneSync.set(app,owner,true))
        assertNull(SavedMedia.download(app,uri,key,"fixture",owner.reversed(),
            {error("Wrong owner checked connectivity")},{error("Wrong owner opened a connection")}))
    }

    @Test fun queuedOptOutStopsBeforeHeadersAreDispatched() {
        assertTrue(PhoneSync.set(app,owner,true))
        val http=Reply(URL(uri.toString()),pdf)
        assertNull(SavedMedia.download(app,uri,key,"fixture",owner,{true}) {
            assertTrue(PhoneSync.set(app,owner,false));http
        })
        assertEquals(0,http.responses)
        assertEquals(0,http.streams)
        assertNull(http.getRequestProperty("Cookie"))
        assertTrue(http.closed)
    }

    @Test fun changedConsentStopsBeforeOpeningTheResponseBody() {
        assertTrue(PhoneSync.set(app,owner,true))
        val http=Reply(URL(uri.toString()),pdf) {
            assertTrue(PhoneSync.set(app,owner,false));200
        }
        assertNull(SavedMedia.download(app,uri,key,"fixture",owner,{true}) {http})
        assertEquals(1,http.responses)
        assertEquals(0,http.streams)
        assertTrue(http.closed)
    }

    @Test fun lateOldSessionDenialCannotDeleteTheCurrentSavedCopy() {
        assertTrue(PhoneSync.set(app,owner,true))
        val originalKey=key
        val cached=File(app.noBackupFilesDir,"workspace/media/${LocalWork.digest(originalKey)}")
        cached.parentFile!!.mkdirs()
        cached.writeBytes(byteArrayOf(1,2,3))
        val http=Reply(URL(uri.toString()),pdf) {
            CookieManager.getInstance().setCookie(origin,"session=renewed-media-fixture; Path=/")
            ChatFiles.bind(app,owner)
            403
        }
        assertNull(SavedMedia.download(app,uri,originalKey,"fixture",owner,{true}) {http})
        assertEquals(originalKey,key)
        assertEquals(0,http.streams)
        assertArrayEquals(byteArrayOf(1,2,3),cached.readBytes())
        assertTrue(http.closed)
    }

    @Test fun authorizedDownloadReturnsOnlyACompleteBodyAndClosesTheConnection() {
        assertTrue(PhoneSync.set(app,owner,true))
        val http=Reply(URL(uri.toString()),pdf)
        val result=requireNotNull(SavedMedia.download(app,uri,key,"fixture",owner,{true}) {http})
        assertEquals("application/pdf",result.first)
        assertArrayEquals(pdf,result.second)
        assertEquals(CookieManager.getInstance().getCookie(uri.toString()),http.getRequestProperty("Cookie"))
        assertFalse(http.instanceFollowRedirects)
        assertEquals(1,http.responses)
        assertEquals(1,http.streams)
        assertTrue(http.closed)
    }
}
