package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Context
import android.net.Uri
import android.webkit.CookieManager
import java.io.ByteArrayInputStream
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class DownloadIdentityTest {
    private val app get()=RuntimeEnvironment.getApplication()
    private val owner="00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002"
    private val id="00000000-0000-4000-8000-000000000003"
    private val origin get()=app.getString(R.string.business_os_origin)
    private val url get()="$origin/dashboard/quotations/$id/pdf"

    @Before fun setup() {
        app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit()
        app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
        CookieManager.getInstance().removeAllCookies(null)
        CookieManager.getInstance().setCookie(origin,"session=download-first; Path=/")
        ChatFiles.bind(app,owner)
        app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu","a".repeat(64)).commit()
        assertTrue(PhoneSync.set(app,owner,true))
    }

    private fun rotate() {
        CookieManager.getInstance().setCookie(origin,"session=download-renewed; Path=/")
        ChatFiles.bind(app,owner)
        assertEquals(owner,ChatFiles.scope(app))
    }

    @Test fun sameOwnerReauthenticationCannotCommitAnAlreadyQueuedMediaCacheWrite() {
        val uri=Uri.parse(url);val key=requireNotNull(SavedMedia.key(app,uri));val ticket=WorkspaceDownload.capture(app,url)
        val body="%PDF-1.7\nSynthetic queued cache\n%%EOF".toByteArray()
        val started=CountDownLatch(1);val release=CountDownLatch(1);var writes=0
        LocalWork.io.execute {started.countDown();check(release.await(5,TimeUnit.SECONDS))}
        try {
            assertTrue(started.await(5,TimeUnit.SECONDS))
            SavedMedia.remember(app,uri,key,"application/pdf",body,ticket) {_,_->writes++}
            rotate()
            assertEquals(key,SavedMedia.key(app,uri));assertFalse(ticket.current(app))
        } finally {release.countDown()}
        LocalWork.io.submit<Boolean> {true}.get(5,TimeUnit.SECONDS)
        assertEquals(0,writes)
        val refreshed=WorkspaceDownload.capture(app,url)
        SavedMedia.remember(app,uri,key,"application/pdf",body,refreshed) {stored,packed->
            assertEquals(key,stored);assertArrayEquals("application/pdf\n".toByteArray()+body,packed);writes++
        }
        LocalWork.io.submit<Boolean> {true}.get(5,TimeUnit.SECONDS)
        assertEquals(1,writes)
    }

    @Test fun syncOptOutOrNewMenuStopsQueuedMediaAdmission() {
        val uri=Uri.parse(url);val key=requireNotNull(SavedMedia.key(app,uri));val ticket=WorkspaceDownload.capture(app,url)
        val body="%PDF-1.7\nSynthetic saved cache\n%%EOF".toByteArray();var writes=0
        assertTrue(PhoneSync.set(app,owner,false))
        SavedMedia.remember(app,uri,key,"application/pdf",body,ticket) {_,_->writes++}
        assertTrue(PhoneSync.set(app,owner,true))
        app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu","b".repeat(64)).commit()
        SavedMedia.remember(app,uri,key,"application/pdf",body,ticket) {_,_->writes++}
        LocalWork.io.submit<Boolean> {true}.get(5,TimeUnit.SECONDS)
        assertEquals(0,writes)
    }

    @Test fun interruptedAttachmentAfterSessionRotationPreservesItsPriorCheckpoint() {
        val ticket=WorkspaceDownload.capture(app,url)
        val data=ByteArray(900000) {(it%251).toByte()};val hash=LocalWork.digest(data)
        val prior=hash.toByteArray()+data.copyOf(100);var stored=prior;var discarded=false
        val input=object:ByteArrayInputStream(data.copyOfRange(100,data.size)) {
            override fun read(buffer:ByteArray,offset:Int,length:Int):Int {
                if(pos>=65536) {rotate();throw IOException("Synthetic interrupted old session")}
                return super.read(buffer,offset,minOf(length,32768))
            }
        }
        assertThrows(IOException::class.java) {
            AttachmentTransfer.receive(input,206,data.size-100L,"bytes 100-${data.lastIndex}/${data.size}",hash,prior,
                {ticket.current(app)},{stored=it},{discarded=true})
        }
        assertFalse(ticket.current(app));assertArrayEquals(prior,stored);assertFalse(discarded)
        val resumed=WorkspaceDownload.capture(app,url)
        val bytes=AttachmentTransfer.receive(data.copyOfRange(100,data.size).inputStream(),206,data.size-100L,
            "bytes 100-${data.lastIndex}/${data.size}",hash,stored,{resumed.current(app)},{stored=it},{discarded=true})
        assertArrayEquals(data,bytes);assertFalse(discarded)
    }

    @Test fun interruptedInvoiceAfterSessionRotationPreservesItsPriorCheckpoint() {
        val ticket=WorkspaceDownload.capture(app,url)
        val data=ByteArray(300000) {(it%251).toByte()};val hash=LocalWork.digest(data)
        val prior=hash.toByteArray()+data.copyOf(100);var stored=prior
        val input=object:ByteArrayInputStream(data.copyOfRange(100,data.size)) {
            override fun read(buffer:ByteArray,offset:Int,length:Int):Int {
                if(pos>=65536) {rotate();throw IOException("Synthetic interrupted old session")}
                return super.read(buffer,offset,minOf(length,32768))
            }
        }
        assertThrows(IOException::class.java) {
            BillingTransfer.read(input,206,"bytes 100-${data.lastIndex}/${data.size}",hash,data.size,data.size-100L,prior,
                {ticket.current(app)}){stored=it}
        }
        assertArrayEquals(prior,stored);assertFalse(ticket.current(app))
        val resumed=WorkspaceDownload.capture(app,url)
        assertArrayEquals(data,BillingTransfer.read(data.copyOfRange(100,data.size).inputStream(),206,
            "bytes 100-${data.lastIndex}/${data.size}",hash,data.size,data.size-100L,stored,{resumed.current(app)}){stored=it})
    }
}
