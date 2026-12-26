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

/** Requires a genuine Android SQLite runtime; local pure harness compiles this
 * suite without claiming that its storage or device cases ran. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationRequestStorageTest {
    private val f=RequestFixture
    @Test fun indexedRequestSourceOpensOnlyItsSelectedBodyAfterDatabaseReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"request-source-$suffix.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"request-source-$suffix-${LocalWork.digest(key)}"))
        val raw=f.raw(values=f.values().put("reason"," Unfinished original 保留 😀\u0000 "))
        WorkspaceDb(app,path).use {db->
            db.saveJson(f.moduleKey,legacy(f.moduleKey),f.module()){_,bytes->bytes}
            db.saveJson(f.storage(),legacy(f.storage()),raw){_,bytes->bytes}
        }
        WorkspaceDb(app,path).use {db->
            var bodies=0
            val saved=db.operationRequest(f.moduleKey,legacy(f.moduleKey),f.request,true){key,bytes->if(key.contains(":item:"))bodies++;bytes}
            assertEquals(1,bodies);assertEquals(f.request,saved.value.getJSONObject("operationRequestSource").getJSONObject("target").getString("requestId"))
            f.same(raw,db.editorSnapshot(f.storage(),legacy(f.storage())){_,bytes->bytes}.value)
            val another=f.raw(f.target(record=f.local2),f.values().put("reason","Second unfinished preparation"))
            db.saveJson(f.storage(f.selected(another)),legacy(f.storage(f.selected(another))),another){_,bytes->bytes}
            f.same(raw,db.editorSnapshot(f.storage(),legacy(f.storage())){_,bytes->bytes}.value)
        }
    }
    @Test fun queueClaimCancellationAndCrossMenuReceiptTransactionsPreserveIndependentOriginalsOnFailures() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"request-atomic-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"request-atomic-$suffix.sqlite")).use {db->
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val pending=f.pending();val source=f.storage();val another=f.raw(f.target(record=f.local2),f.values().put("reason","Other original"));val anotherKey=f.storage(f.selected(another))
            val all=linkedMapOf(source to pending.data,f.queueKey to pending.queue,anotherKey to another)
            for(key in f.stamps(pending.data).keys)if(key !in all)all[key]=JSONObject().put("currentRead",true)
            for((key,value) in all)db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val archiveKey=f.stamps(pending.data,true).keys.single {it.contains(":archive:")}
            val stamps=f.stamps(pending.data,true).keys.associateWith {snapshot(it).stamp}
            val shown=OperationRequestCancellation.inspect(pending.data,pending.row,stamps)
            val cancelled=OperationRequestCancellation.cancel(pending.data,pending.queue,f.key,shown.getString("token"),f.restart,stamps)
            val writes=linkedMapOf(archiveKey to cancelled.archive,source to cancelled.data,f.queueKey to cancelled.queue)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==f.queueKey)throw android.database.sqlite.SQLiteFullException("interrupted cancellation");bytes}}
            assertEquals("",snapshot(archiveKey).stamp);f.same(pending.data,snapshot(source).value);f.same(pending.queue,snapshot(f.queueKey).value);f.same(another,snapshot(anotherKey).value)
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,writes,::legacy,{++checks<2}){_,bytes->bytes}}
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(another,snapshot(anotherKey).value)
            val sent=f.sent();db.saveJson(source,legacy(source),sent.data){_,bytes->bytes};db.saveJson(f.queueKey,legacy(f.queueKey),sent.queue){_,bytes->bytes}
            val activeQueue=EditorRecovery.store(f.owner,f.activeMenu);val current=JSONObject().put("currentPreparation","must remain untouched")
            db.saveJson(activeQueue,legacy(activeQueue),current){_,bytes->bytes}
            for(key in f.stamps(sent.data,active=f.activeMenu).keys)if(key !in setOf(source,f.queueKey))db.saveJson(key,legacy(key),JSONObject().put("proof",key)){_,bytes->bytes}
            val proofStamps=f.stamps(sent.data,active=f.activeMenu).keys.associateWith {snapshot(it).stamp};val ref=ProtectedOriginals.Request(f.menu,OperationRequestSources.CREATE,f.project,f.local)
            val ticket=ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,f.key,proofStamps,f.activeMenu)
            val done=ProtectedOriginals.reconcile(ref,sent.data,sent.queue,f.key,ticket.getString("receiptProof"),f.receipt(),proofStamps,f.activeMenu)
            val authority=proofStamps.keys.first {it.contains(":module:")};db.saveJson(authority,legacy(authority),JSONObject().put("revoked",true)){_,bytes->bytes}
            assertFalse(db.editorTransaction(proofStamps,mapOf(source to done.data,f.queueKey to done.queue),::legacy,{true}){_,bytes->bytes})
            f.same(sent.data,snapshot(source).value);f.same(current,snapshot(activeQueue).value);f.same(another,snapshot(anotherKey).value)
        }
    }
    @Test fun everyRequestBridgeActionRejectsMissingOrChangedGenerationBeforeOpeningStorage() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=request-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"request-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Must not decrypt a stale bridge")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for((field,actions) in listOf("operationRequestDraft" to listOf("list","read","history","save","submit","start","startFresh","checkReceipt"),"operationRequestCancellation" to listOf("list","inspect","cancel")))
                for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {
                    val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action));if(generation!=null)request.put("generation",generation)
                    val reply=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")))
                    assertFalse(reply.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",reply.getString("message"));assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp)
                }
        } finally {
            db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit();app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
