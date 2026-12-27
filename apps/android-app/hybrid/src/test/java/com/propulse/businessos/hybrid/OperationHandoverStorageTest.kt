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
class OperationHandoverStorageTest {
    private val f=HandoverFixture
    @Test fun indexedHandoverSourceOpensOnlyItsSelectedBodyAfterDatabaseReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"handover-source-$suffix.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"handover-source-$suffix-${LocalWork.digest(key)}"))
        val raw=f.raw(values=f.values().put("template_id"," Unfinished original 保留 😀\u0000 "))
        WorkspaceDb(app,path).use {db->
            db.saveJson(f.moduleKey,legacy(f.moduleKey),f.module()){_,bytes->bytes}
            db.saveJson(f.storage(),legacy(f.storage()),raw){_,bytes->bytes}
        }
        WorkspaceDb(app,path).use {db->
            var bodies=0
            val saved=db.operationHandover(f.moduleKey,legacy(f.moduleKey),f.target(OperationHandoverSources.SAVE).id,true){key,bytes->if(key.contains(":item:"))bodies++;bytes}
            assertEquals(1,bodies);assertEquals(f.handover,saved.value.getJSONObject("operationHandoverSource").getJSONObject("target").getString("handoverId"))
            f.same(raw,db.editorSnapshot(f.storage(),legacy(f.storage())){_,bytes->bytes}.value)
            val another=f.raw(f.target(record=f.plan2),f.values(f.target(record=f.plan2)).put("template_id","Second unfinished preparation"))
            db.saveJson(f.storage(f.selected(another)),legacy(f.storage(f.selected(another))),another){_,bytes->bytes}
            f.same(raw,db.editorSnapshot(f.storage(),legacy(f.storage())){_,bytes->bytes}.value)
        }
    }
    @Test fun queueClaimCancellationAndCrossMenuReceiptTransactionsPreserveIndependentFrozenOriginalsOnFailures() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"handover-atomic-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"handover-atomic-$suffix.sqlite")).use {db->
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val pending=f.pending();val source=f.storage();val another=f.raw(f.target(record=f.plan2),f.values(f.target(record=f.plan2)).put("template_id","Other original"));val anotherKey=f.storage(f.selected(another))
            val all=linkedMapOf(source to pending.data,f.queueKey to pending.queue,anotherKey to another)
            for(key in f.stamps(pending.data).keys)if(key !in all)all[key]=JSONObject().put("currentRead",true)
            for((key,value) in all)db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val archiveKey=f.stamps(pending.data,true).keys.single {it.contains(":archive:")}
            val stamps=f.stamps(pending.data,true).keys.associateWith {snapshot(it).stamp}
            val shown=OperationHandoverCancellation.inspect(pending.data,pending.row,stamps)
            val cancelled=OperationHandoverCancellation.cancel(pending.data,pending.queue,f.key,shown.getString("token"),f.restart,stamps)
            val writes=linkedMapOf(archiveKey to cancelled.archive,source to cancelled.data,f.queueKey to cancelled.queue)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==f.queueKey)throw android.database.sqlite.SQLiteFullException("interrupted cancellation");bytes}}
            assertEquals("",snapshot(archiveKey).stamp);f.same(pending.data,snapshot(source).value);f.same(pending.queue,snapshot(f.queueKey).value);f.same(another,snapshot(anotherKey).value)
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,writes,::legacy,{++checks<2}){_,bytes->bytes}}
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(another,snapshot(anotherKey).value)
            val sent=f.sent();db.saveJson(source,legacy(source),sent.data){_,bytes->bytes};db.saveJson(f.queueKey,legacy(f.queueKey),sent.queue){_,bytes->bytes}
            val activeQueue=EditorRecovery.store(f.owner,f.activeMenu);val current=JSONObject().put("currentPreparation","must remain untouched")
            db.saveJson(activeQueue,legacy(activeQueue),current){_,bytes->bytes}
            for(key in f.stamps(sent.data,active=f.activeMenu).keys)if(key !in setOf(source,f.queueKey))db.saveJson(key,legacy(key),JSONObject().put("proof",key)){_,bytes->bytes}
            val proofStamps=f.stamps(sent.data,active=f.activeMenu).keys.associateWith {snapshot(it).stamp};val ref=ProtectedOriginals.Handover(f.menu,OperationHandoverSources.CREATE,f.project,f.plan)
            val ticket=ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,f.key,proofStamps,f.activeMenu)
            val done=ProtectedOriginals.reconcile(ref,sent.data,sent.queue,f.key,ticket.getString("receiptProof"),f.receipt(),proofStamps,f.activeMenu)
            val authority=proofStamps.keys.first {it.contains(":module:")};db.saveJson(authority,legacy(authority),JSONObject().put("revoked",true)){_,bytes->bytes}
            assertFalse(db.editorTransaction(proofStamps,mapOf(source to done.data,f.queueKey to done.queue),::legacy,{true}){_,bytes->bytes})
            f.same(sent.data,snapshot(source).value);f.same(current,snapshot(activeQueue).value);f.same(another,snapshot(anotherKey).value)
        }
    }
    @Test fun everyHandoverBridgeActionRejectsMissingOrChangedGenerationBeforeOpeningStorage() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=handover-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"handover-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Must not decrypt a stale bridge")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for((field,actions) in listOf("operationHandoverDraft" to listOf("list","read","history","save","submit","start","startFresh","checkReceipt"),"operationHandoverCancellation" to listOf("list","inspect","cancel")))
                for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {
                    val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action));if(generation!=null)request.put("generation",generation)
                    val reply=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")))
                    assertFalse(reply.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",reply.getString("message"));assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp)
                }
        } finally {
            db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit();app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
    @Test fun globalLegacyFingerprintIsRecheckedAfterWaitsWithoutBroadeningEditorTransactionOwnership() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"handover-global-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"handover-global-$suffix.sqlite")).use {db->
            val pending=f.pending();val source=f.storage();val (legacyKey,original)=f.global()
            val global=JSONObject().put(legacyKey,original)
            db.saveJson("edits",legacy("edits"),global){_,bytes->bytes}
            db.saveJson(source,legacy(source),pending.data){_,bytes->bytes};db.saveJson(f.queueKey,legacy(f.queueKey),pending.queue){_,bytes->bytes}
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            fun fingerprint()=EditorRecovery.fingerprint(OperationHandoverCommands.legacyEdits(f.owner,db.readJson("edits",legacy("edits"),0,Int.MAX_VALUE){_,bytes->bytes}))
            val originalStamp=fingerprint();val expected=mapOf(source to snapshot(source).stamp,f.queueKey to snapshot(f.queueKey).stamp)
            val claimed=OperationHandoverDrafts.claim(pending.data,pending.queue,f.key,f.claim,f.grant())
            val writes=mapOf(source to claimed.data,f.queueKey to claimed.queue)
            val changed=f.copy(global);changed.getJSONObject(legacyKey).put("token",f.claim)
            db.saveJson("edits",legacy("edits"),changed){_,bytes->bytes}
            assertFalse(db.editorTransaction(expected,writes,::legacy,{fingerprint()==originalStamp}){_,bytes->bytes})
            f.same(pending.data,snapshot(source).value);f.same(pending.queue,snapshot(f.queueKey).value)
            db.saveJson("edits",legacy("edits"),JSONObject()){_,bytes->bytes}
            assertFalse(db.editorTransaction(expected,writes,::legacy,{fingerprint()==originalStamp}){_,bytes->bytes})
            db.saveJson("edits",legacy("edits"),global){_,bytes->bytes}
            var checks=0
            assertThrows(IllegalStateException::class.java){db.editorTransaction(expected,writes,::legacy,{++checks==1 && fingerprint()==originalStamp}){_,bytes->bytes}}
            f.same(pending.data,snapshot(source).value);f.same(pending.queue,snapshot(f.queueKey).value)
            assertThrows(IllegalArgumentException::class.java){db.editorTransaction(expected+mapOf("edits" to originalStamp),writes,::legacy,{true}){_,bytes->bytes}}
            assertEquals(originalStamp,fingerprint())
        }
    }
}
