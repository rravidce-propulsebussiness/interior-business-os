package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import android.webkit.CookieManager
import java.io.File
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Runs on the required Android JVM job: the pure runner must not substitute
 * mocked storage for these transaction, ciphertext and bridge checks. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectDailyReportStorageTest {
    private val f=DailyReportFixture
    // Indexed storage may reinsert object collections in another key order.
    // Canonical comparison still preserves every raw string and array order.
    private fun assertJson(expected:JSONObject,actual:JSONObject)=assertEquals(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
    @Test fun rawIndexAndChildMoveCommitAtomicallyAndConcurrentClaimKeepsBothOriginals() {
        val app=RuntimeEnvironment.getApplication();val prefix="daily-entries-"+UUID.randomUUID()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,prefix+"-"+LocalWork.digest(key)))
        WorkspaceDb(app,File(app.noBackupFilesDir,prefix+".sqlite")).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val unrelated=JSONObject().put("key",f.third).put("kind","quote").put("state","pending").put("input",JSONObject().put("raw","Other job"))
            val prior=JSONObject().put("version",1).put("rows",JSONArray().put(unrelated))
            for((key,value) in mapOf(f.queueKey to prior,f.moduleKey to f.header(),f.directoryKey to JSONObject().put("member",f.project)))
                db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val raw=f.raw();val retained=ProjectDailyReportDrafts.retain(prior,f.project)
            val writes=linkedMapOf(f.base to raw,f.indexKey to f.inventory(),f.queueKey to retained)
            val expected=(writes.keys+setOf(f.moduleKey,f.directoryKey)).associateWith {snap(it).stamp}
            for(fail in writes.keys) {
                assertThrows(IllegalStateException::class.java){db.editorTransaction(expected,writes,::legacy,{true}){key,bytes->if(key==fail)error("Disk full") else bytes}}
                assertEquals(expected,expected.keys.associateWith {snap(it).stamp})
            }
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(expected,writes,::legacy,{++checks==1}){_,bytes->bytes}}
            assertEquals(expected,expected.keys.associateWith {snap(it).stamp});assertTrue(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            val pending=f.pending(raw,queue=retained);val queueWrites=mapOf(f.base to pending.data,f.queueKey to pending.queue)
            assertTrue(db.editorTransaction(queueWrites.keys.associateWith {snap(it).stamp},queueWrites,::legacy,{true}){_,bytes->bytes})
            val next=f.next(pending.data,pending.queue);val child=ProjectDailyReportDrafts.childKey(f.base,f.operation)
            val move=linkedMapOf(f.base to next.data,f.indexKey to next.index,child to requireNotNull(next.child))
            val before=(move.keys+setOf(f.queueKey,f.moduleKey,f.directoryKey)).associateWith {snap(it).stamp}
            for(fail in move.keys) {
                assertThrows(IllegalStateException::class.java){db.editorTransaction(before,move,::legacy,{true}){key,bytes->if(key==fail)error("Interrupted migration") else bytes}}
                assertEquals(before,before.keys.associateWith {snap(it).stamp});assertEquals("",snap(child).stamp)
            }
            val claimed=ProjectDailyReportDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant())
            db.saveJson(f.queueKey,legacy(f.queueKey),claimed.queue){_,bytes->bytes}
            assertFalse(db.editorTransaction(before,move,::legacy,{true}){_,bytes->bytes})
            assertJson(pending.data,snap(f.base).value);assertEquals("",snap(child).stamp)
            db.saveJson(f.queueKey,legacy(f.queueKey),pending.queue){_,bytes->bytes}
            assertTrue(db.editorTransaction(before,move,::legacy,{true}){_,bytes->bytes})
            assertJson(pending.queue,snap(f.queueKey).value)
            assertEquals(child,ProjectDailyReportDrafts.locate(f.owner,f.menu,f.project,f.operation,::snap).storage)
            assertEquals("draft",ProjectDailyReportDrafts.view(f.base,snap(f.base).value,snap(f.indexKey).value,snap(f.queueKey).value,f.grant()).getString("status"))
        }
    }
    @Test fun acknowledgementAfterChildMoveDoesNotInvalidateOrReplaceAConcurrentlyEditedCurrentForm() {
        val app=RuntimeEnvironment.getApplication();val prefix="daily-late-receipt-"+UUID.randomUUID()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,prefix+"-"+LocalWork.digest(key)))
        WorkspaceDb(app,File(app.noBackupFilesDir,prefix+".sqlite")).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val pending=f.pending();val sent=ProjectDailyReportDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant())
            val next=f.next(sent.data,sent.queue);val child=ProjectDailyReportDrafts.childKey(f.base,f.operation)
            for((key,value) in mapOf(f.base to next.data,f.indexKey to next.index,child to requireNotNull(next.child),f.queueKey to sent.queue,
                f.moduleKey to f.header(),f.directoryKey to JSONObject().put("member",f.project)))db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val source=ProjectDailyReportDrafts.locate(f.owner,f.menu,f.project,f.operation,::snap);val queue=snap(f.queueKey)
            assertFalse(source.stamps.containsKey(f.base));val expected=source.stamps+mapOf(f.queueKey to queue.stamp)
            val current=f.raw(f.values().put("completed_work","New observations arrived during original request"),data=snap(f.base).value)
            db.saveJson(f.base,legacy(f.base),current){_,bytes->bytes};val currentStamp=snap(f.base).stamp;val token=f.token(current)
            val result=ProjectDailyReportDrafts.resolve(source.data,queue.value,f.operation,f.claim,f.receipt(source.data))
            assertTrue(db.editorTransaction(expected,mapOf(source.storage to result.data,f.queueKey to result.queue),::legacy,{true}){_,bytes->bytes})
            assertEquals(currentStamp,snap(f.base).stamp);assertJson(current,snap(f.base).value);assertEquals(token,f.token(snap(f.base).value))
            val retained=ProjectDailyReportDrafts.child(snap(f.base).value,snap(f.indexKey).value,f.operation,snap(child).value)
            assertEquals("done",retained.getJSONObject("slot").getJSONObject("submission").getString("phase"));assertJson(f.receipt(),retained.getJSONObject("slot").getJSONObject("submission").getJSONObject("receipt"))
            assertEquals("New observations arrived during original request",snap(f.base).value.getJSONObject("slot").getJSONObject("values").getString("completed_work"))
        }
    }
    @Test fun childCancellationIsOneTransactionAndNeverRewritesCurrentOrUnrelatedPendingWork() {
        val app=RuntimeEnvironment.getApplication();val prefix="daily-cancel-"+UUID.randomUUID()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,prefix+"-"+LocalWork.digest(key)))
        WorkspaceDb(app,File(app.noBackupFilesDir,prefix+".sqlite")).use {db->
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val pending=f.pending();val next=f.next(pending.data,pending.queue);val child=ProjectDailyReportDrafts.childKey(f.base,f.operation)
            val current=f.raw(f.values().put("blockers","New unsaved report observations"),data=next.data)
            val unrelated=JSONObject().put("key",f.third).put("kind","quote").put("state","pending").put("input",JSONObject().put("raw","Unrelated quotation"))
            pending.queue.getJSONArray("rows").put(unrelated)
            for((key,value) in mapOf(f.base to current,f.indexKey to next.index,child to requireNotNull(next.child),f.queueKey to pending.queue,
                f.moduleKey to f.header(),f.directoryKey to JSONObject().put("member",f.project)))db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val data=snap(child).value;val archive=ProjectDailyReportDrafts.archiveKey(child,LocalWork.digest(child+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot"))))
            val stamps=(ProjectDailyReportDrafts.proofKeys(data,f.operation)+archive).associateWith {snap(it).stamp}
            val proof=ProjectDailyReportCancellation.inspect(data,pending.row,stamps)
            val plan=ProjectDailyReportCancellation.cancel(data,next.index,pending.queue,f.operation,proof.getString("token"),f.request,stamps)
            val writes=linkedMapOf(archive to plan.archive,child to plan.data,f.queueKey to plan.queue,f.indexKey to plan.index)
            val currentStamp=snap(f.base).stamp
            for(fail in writes.keys) {
                assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==fail)error("Disk full") else bytes}}
                assertEquals(stamps,stamps.keys.associateWith {snap(it).stamp});assertEquals(currentStamp,snap(f.base).stamp)
            }
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,writes,::legacy,{++checks==1}){_,bytes->bytes}}
            assertEquals(stamps,stamps.keys.associateWith {snap(it).stamp});assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
            assertEquals(currentStamp,snap(f.base).stamp);assertJson(unrelated,snap(f.queueKey).value.getJSONArray("rows").getJSONObject(0))
            assertJson(plan.reply,ProjectDailyReportCancellation.terminal(snap(child).value,snap(f.indexKey).value,snap(f.queueKey).value,f.operation,snap(archive).value))
        }
    }
    @Test fun allDailyBridgeActionsRejectStaleInstallationGenerationBeforeDecryptingOrEnablingSync() {
        val app=RuntimeEnvironment.getApplication();val owner=UUID.randomUUID().toString()+":"+UUID.randomUUID();val queue=EditorRecovery.store(owner,f.menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=daily-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"daily-generation-"+LocalWork.digest(key)))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","A ciphertext fixture that must never be decrypted by a stale request")){_,bytes->bytes}
        val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for((field,actions) in listOf("projectDailyReportDraft" to listOf("list","read","save","submit","start","startFresh","history","inspectEntry","checkReceipt"),
                "projectDailyReportCancellation" to listOf("list","inspect","cancel")))for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {
                val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action))
                if(generation!=null)request.put("generation",generation)
                val result=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")))
                assertFalse(result.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",result.getString("message"))
                assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp);assertFalse(PhoneSync.enabled(app,owner))
            }
        } finally {
            db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
