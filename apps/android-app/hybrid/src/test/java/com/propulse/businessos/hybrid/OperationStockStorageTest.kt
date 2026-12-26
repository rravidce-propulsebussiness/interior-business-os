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

/** Real SQLite/Robolectric execution belongs to Android CI. Local compilation
 * checks these current sources but is not counted as a durability run. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationStockStorageTest {
    private val f=StockFixture
    @Test fun partialIndependentScopesAndSelectedFragmentsSurviveDatabaseReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"stock-reopen-$suffix.sqlite");fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"stock-$suffix-${LocalWork.digest(key)}"))
        val entry=f.preparation();val company=f.preparation(OperationStockSources.ADJUSTMENT,true);val partial=f.raw(entry,f.values(entry).put("lot_id","").put("quantity","-."),false);val independent=f.raw(company,f.values(company).put("reason"," Company raw 😀 "),false)
        WorkspaceDb(app,path).use {db->for((key,value) in mapOf(f.moduleKey(entry) to f.module(entry),f.storage(entry) to partial,f.moduleKey(company) to f.module(company),f.storage(company) to independent))db.saveJson(key,legacy(key),value){_,bytes->bytes}}
        WorkspaceDb(app,path).use {db->
            var bodies=0;val selected=db.operationStock(f.moduleKey(entry),legacy(f.moduleKey(entry)),f.identity(entry).sourceId,f.values(entry)){key,bytes->if(key.contains(":item:"))bodies++;bytes}
            assertTrue(bodies in 1..10);assertTrue(OperationStockIndex.grant(selected.value,f.owner(entry),f.identity(entry),f.now).accepts(f.values(entry)))
            f.same(partial,db.editorSnapshot(f.storage(entry),legacy(f.storage(entry))){_,bytes->bytes}.value);f.same(independent,db.editorSnapshot(f.storage(company),legacy(f.storage(company))){_,bytes->bytes}.value)
        }
    }
    @Test fun unfinishedSurrogatesEmojiAndNulPersistExactlyAcrossReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"stock-unicode-$suffix.sqlite");fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"stock-unicode-$suffix-${LocalWork.digest(key)}"))
        val entry=f.preparation();val values=f.values(entry).put("reason","\ud800 incomplete \udc00 😀 \u0000");val data=f.raw(entry,values,false);val storage=f.storage(entry)
        WorkspaceDb(app,path).use {it.saveJson(storage,legacy(storage),data){_,bytes->bytes}}
        WorkspaceDb(app,path).use {db->val restored=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value;assertEquals(values.getString("reason"),restored.getJSONObject("slot").getJSONObject("values").getString("reason"));f.same(data,restored);assertEquals(OperationStockDrafts.rawToken(data),OperationStockDrafts.rawToken(restored))}
    }
    @Test fun reviewArchiveAndRawSlotAreOneAtomicTransaction() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"stock-review-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"stock-review-$suffix.sqlite")).use {db->
            val entry=f.preparation();val raw=f.raw(entry,review=false);val source=f.storage(entry);db.saveJson(source,legacy(source),raw){_,bytes->bytes};val before=db.editorSnapshot(source,legacy(source)){_,bytes->bytes};val grant=f.grant(entry)
            val next=OperationStockDrafts.review(source,raw,grant,OperationStockCommands.Evidence(),OperationStockDrafts.token(source,raw,grant,OperationStockCommands.Evidence()),grant.review()!!);val archive=OperationStockDrafts.archiveKey(source,next.archiveId);val stamps=mapOf(source to before.stamp,archive to "");val writes=linkedMapOf(archive to next.archive!!,source to next.data)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==source)throw android.database.sqlite.SQLiteFullException("interrupted stock review");bytes}}
            f.same(raw,db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value);assertEquals("",db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.stamp)
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(next.data,db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value);f.same(next.archive,db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.value)
        }
    }
    @Test fun companyCancellationRejectsPartialStorageAndChangedCurrentAuthority() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"stock-cancel-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"stock-cancel-$suffix.sqlite")).use {db->
            val entry=f.preparation(OperationStockSources.COUNT,true);val pending=f.pending(entry);val source=f.storage(entry);val queue=EditorRecovery.store(f.owner(entry),f.menu);fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val values=linkedMapOf(source to pending.data,queue to pending.queue,f.moduleKey(entry) to f.module(entry));assertEquals(f.stamps(entry,pending.data).keys,values.keys)
            for((key,value) in values)db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val stamps=f.stamps(entry,pending.data,true).keys.associateWith {snapshot(it).stamp};val shown=OperationStockCancellation.inspect(pending.data,pending.row,stamps);val cancelled=OperationStockCancellation.cancel(pending.data,pending.queue,entry.getString("submissionId"),shown.getString("token"),f.request,stamps);val archive=stamps.keys.single {it.contains(":archive:")};val writes=linkedMapOf(archive to cancelled.archive,source to cancelled.data,queue to cancelled.queue)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==queue)throw android.database.sqlite.SQLiteFullException("interrupted stock cancellation");bytes}}
            assertEquals("",snapshot(archive).stamp);f.same(pending.data,snapshot(source).value);f.same(pending.queue,snapshot(queue).value)
            val revoked=f.copy(entry.getJSONObject("context")).put("authorityContext",JSONObject.NULL).put("bases",JSONArray()).put("choices",OperationStockSources.emptyChoices()).put("reason","Current inventory read was revoked.");revoked.getJSONObject("access").put("complete",false).put("view",false).put("submit",false)
            db.saveJson(f.moduleKey(entry),legacy(f.moduleKey(entry)),f.module(entry,revoked)){_,bytes->bytes}
            assertFalse(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(pending.data,snapshot(source).value);assertEquals("",snapshot(archive).stamp)
        }
    }
    @Test fun exactReceiptAndSourceWritesDoNotSurviveAnInterruptedQueueCommit() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"stock-receipt-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"stock-receipt-$suffix.sqlite")).use {db->
            val entry=f.preparation();val pending=f.pending(entry);val key=entry.getString("submissionId");val sent=OperationStockDrafts.claim(pending.data,pending.queue,key,f.claim,f.grant(entry));val source=f.storage(entry);val queue=EditorRecovery.store(f.owner(entry),f.menu);fun snapshot(name:String)=db.editorSnapshot(name,legacy(name)){_,bytes->bytes}
            for((name,value) in mapOf(source to sent.data,queue to sent.queue,f.moduleKey(entry) to f.module(entry)))db.saveJson(name,legacy(name),value){_,bytes->bytes}
            val stamps=f.stamps(entry,sent.data).keys.associateWith {snapshot(it).stamp};val proof=OperationStockDrafts.prepareReceipt(sent.data,sent.queue,key,stamps);val done=OperationStockDrafts.reconcile(sent.data,sent.queue,key,proof.getString("receiptProof"),entry.getJSONObject("receipt"),stamps);assertTrue(done.acknowledged)
            val writes=linkedMapOf(source to done.data,queue to done.queue);assertThrows(android.database.sqlite.SQLiteFullException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){name,bytes->if(name==queue)throw android.database.sqlite.SQLiteFullException("interrupted stock receipt");bytes}}
            f.same(sent.data,snapshot(source).value);f.same(sent.queue,snapshot(queue).value);assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(entry.getJSONObject("receipt"),snapshot(source).value.getJSONObject("slot").getJSONObject("submission").getJSONObject("receipt"))
        }
    }
    @Test fun realLegacyCmdStockStoreRetainsPendingBytesAcrossReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"stock-legacy-$suffix.sqlite");fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"stock-legacy-$suffix-${LocalWork.digest(key)}"))
        val entry=f.preparation(OperationStockSources.CONSUMPTION);val id=entry.getString("submissionId");val owner=f.owner(entry);val values=f.values(entry);val payload=JSONObject().put("kind","stock").put("operation","consumption").put("project_id",values.getString("project_id")).put("source_location_id",values.getString("source_location_id")).put("lot_id",values.getString("lot_id")).put("quantity","2.000000").put("reason"," Keep staged bytes 😀 ").put("idempotency_key",id).toString(2)
        val key="$owner:cmd_stock:$id";val row=JSONObject().put("token",f.claim).put("error","Legacy status retained").put("body",JSONObject().put("scope",owner).put("kind","cmd_stock").put("id",id).put("fields",JSONObject().put("payload",payload)));val edits=JSONObject().put(key,row)
        WorkspaceDb(app,path).use {it.saveJson("edits",legacy("edits"),edits){_,bytes->bytes}}
        WorkspaceDb(app,path).use {db->val restored=db.readJson("edits",legacy("edits"),0,Int.MAX_VALUE){_,bytes->bytes};f.same(edits,restored);val proof=OperationStockLegacyEdits.original(owner,key,restored.getJSONObject(key));assertEquals(payload,proof.payload);assertEquals("Legacy status retained",proof.raw.getString("error"))}
    }
    @Test fun everyStockBridgeActionRejectsMissingOrChangedGenerationBeforeWriting() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu);CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=stock-generation; Path=/");ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false));val db=WorkspaceDb.open(app)
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"stock-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Untouched original")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {for((field,actions) in listOf("operationStockDraft" to listOf("list","read","history","save","review","submit","checkReceipt"),"operationStockCancellation" to listOf("list","inspect","cancel")))for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action));if(generation!=null)request.put("generation",generation);val reply=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")));assertFalse(reply.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",reply.getString("message"));assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp)}} finally {db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit();app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)}
    }
}
