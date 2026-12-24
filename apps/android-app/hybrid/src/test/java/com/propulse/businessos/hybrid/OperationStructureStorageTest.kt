package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import android.webkit.CookieManager
import java.io.File
import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/** Requires Android SQLite. Pure local compilation does not execute these tests. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationStructureStorageTest {
    private val f=StructureFixture
    @Test fun selectedSourceAndIndependentUnfinishedCreationsSurviveDatabaseReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"structure-source-$suffix.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"structure-source-$suffix-${LocalWork.digest(key)}"))
        val raw=f.prepared(values=f.values().put("weight","-").put("notes"," Unfinished original 保留 😀\u0000 "))
        val other=f.selected(f.identity(localId=f.id(70)));val next=f.prepared(other,values=f.values().put("notes","Second unfinished creation"))
        WorkspaceDb(app,path).use {db->
            for((key,value) in mapOf(f.moduleKey() to f.module(),f.storage() to raw,f.storage(other) to next))db.saveJson(key,legacy(key),value){_,bytes->bytes}
        }
        WorkspaceDb(app,path).use {db->
            var bodies=0;val selected=db.operationStructure(f.moduleKey(),legacy(f.moduleKey()),f.selected().id,true){key,bytes->if(key.contains(":item:"))bodies++;bytes}
            assertEquals(1,bodies);assertTrue(requireNotNull(OperationStructureSources.grant(selected.value,f.owner,f.project,f.selected().id,f.now)).writable)
            f.same(raw,db.editorSnapshot(f.storage(),legacy(f.storage())){_,bytes->bytes}.value)
            f.same(next,db.editorSnapshot(f.storage(other),legacy(f.storage(other))){_,bytes->bytes}.value)
        }
    }
    @Test fun cancellationAndCrossGenerationReceiptWritesAreAtomicOnStorageAndAuthorityFailures() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"structure-atomic-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"structure-atomic-$suffix.sqlite")).use {db->
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val pending=f.pending();val source=f.storage();val other=f.selected(f.identity(localId=f.id(71)));val raw=f.prepared(other,values=f.values().put("weight","-"))
            val all=linkedMapOf(source to pending.data,f.queueKey() to pending.queue,f.storage(other) to raw)
            for(key in f.stamps(pending.data).keys)if(key !in all)all[key]=JSONObject().put("currentRead",true)
            for((key,value) in all)db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val archiveKey=f.stamps(pending.data,true).keys.single {it.contains(":archive:")};val stamps=f.stamps(pending.data,true).keys.associateWith {snapshot(it).stamp}
            val shown=OperationStructureCancellation.inspect(pending.data,pending.row,stamps)
            val cancelled=OperationStructureCancellation.cancel(pending.data,pending.queue,f.submission,shown.getString("token"),f.restart,stamps)
            val writes=linkedMapOf(archiveKey to cancelled.archive,source to cancelled.data,f.queueKey() to cancelled.queue)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==f.queueKey())throw android.database.sqlite.SQLiteFullException("interrupted cancellation");bytes}}
            assertEquals("",snapshot(archiveKey).stamp);f.same(pending.data,snapshot(source).value);f.same(pending.queue,snapshot(f.queueKey()).value)
            var checks=0;assertThrows(IllegalStateException::class.java){db.editorTransaction(stamps,writes,::legacy,{++checks<2}){_,bytes->bytes}}
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(raw,snapshot(f.storage(other)).value)
            val sent=f.sent();db.saveJson(source,legacy(source),sent.data){_,bytes->bytes};db.saveJson(f.queueKey(),legacy(f.queueKey()),sent.queue){_,bytes->bytes}
            val current=JSONObject().put("currentPreparation","Must remain unchanged");db.saveJson(f.queueKey(f.activeMenu),legacy(f.queueKey(f.activeMenu)),current){_,bytes->bytes}
            for(key in f.stamps(sent.data,active=f.activeMenu).keys)if(key !in setOf(source,f.queueKey()))db.saveJson(key,legacy(key),JSONObject().put("proof",key)){_,bytes->bytes}
            val proofStamps=f.stamps(sent.data,active=f.activeMenu).keys.associateWith {snapshot(it).stamp};val ref=ProtectedOriginals.Structure(f.menu,f.identity())
            val ticket=ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,f.submission,proofStamps,f.activeMenu)
            val done=ProtectedOriginals.reconcile(ref,sent.data,sent.queue,f.submission,ticket.getString("receiptProof"),f.exactReceipt(),proofStamps,f.activeMenu)
            val authority=proofStamps.keys.single {it.contains(":module:")};db.saveJson(authority,legacy(authority),JSONObject().put("revoked",true)){_,bytes->bytes}
            assertFalse(db.editorTransaction(proofStamps,mapOf(source to done.data,f.queueKey() to done.queue),::legacy,{true}){_,bytes->bytes})
            f.same(sent.data,snapshot(source).value);f.same(current,snapshot(f.queueKey(f.activeMenu)).value);f.same(raw,snapshot(f.storage(other)).value)
        }
    }
    @Test fun everyStructureBridgeActionRejectsMissingOrChangedGenerationBeforeOpeningAnyOriginal() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=structure-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"structure-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","A stale bridge must not decrypt this")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for((field,actions) in listOf("operationStructureDraft" to listOf("list","read","history","save","submit","start","startFresh","checkReceipt"),"operationStructureCancellation" to listOf("list","inspect","cancel")))
                for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {
                    val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action));if(generation!=null)request.put("generation",generation)
                    val reply=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")))
                    assertFalse(reply.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",reply.getString("message"));assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp)
                }
        } finally {
            db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit();app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
    @Test fun legacyEvidenceChangesDuringTheTransactionCannotDispatchAnOriginalStructureCommand() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString()
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"structure-global-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"structure-global-$suffix.sqlite")).use {db->
            val pending=f.pending();val source=f.storage();val kind="cmd_op_${OperationStructureSources.TASK}";val key="${f.owner}:$kind:${f.id(72)}"
            val original=JSONObject().put("token",f.claim).put("body",JSONObject().put("scope",f.owner).put("kind",kind).put("id",f.id(72)))
            val global=JSONObject().put(key,original)
            for((id,value) in mapOf("edits" to global,source to pending.data,f.queueKey() to pending.queue))db.saveJson(id,legacy(id),value){_,bytes->bytes}
            fun snapshot(id:String)=db.editorSnapshot(id,legacy(id)){_,bytes->bytes}
            fun fingerprint()=EditorRecovery.fingerprint(OperationStructureCommands.legacyEdits(f.owner,db.readJson("edits",legacy("edits"),0,Int.MAX_VALUE){_,bytes->bytes}))
            val before=fingerprint();val expected=mapOf(source to snapshot(source).stamp,f.queueKey() to snapshot(f.queueKey()).stamp)
            val sent=OperationStructureDrafts.claim(pending.data,pending.queue,f.submission,f.claim,f.grant());val writes=mapOf(source to sent.data,f.queueKey() to sent.queue)
            val changed=f.copy(global);changed.getJSONObject(key).put("token",f.restart);db.saveJson("edits",legacy("edits"),changed){_,bytes->bytes}
            assertFalse(db.editorTransaction(expected,writes,::legacy,{fingerprint()==before}){_,bytes->bytes});f.same(pending.data,snapshot(source).value)
            db.saveJson("edits",legacy("edits"),global){_,bytes->bytes};var checks=0
            assertThrows(IllegalStateException::class.java){db.editorTransaction(expected,writes,::legacy,{++checks==1 && fingerprint()==before}){_,bytes->bytes}}
            f.same(pending.data,snapshot(source).value);f.same(pending.queue,snapshot(f.queueKey()).value)
            assertThrows(IllegalArgumentException::class.java){db.editorTransaction(expected+mapOf("edits" to before),writes,::legacy,{true}){_,bytes->bytes}}
        }
    }
}
