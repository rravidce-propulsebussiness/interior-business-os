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

/** These durability cases execute with SQLite/Robolectric in Android CI.
 * Local current-source compilation is not counted as a database execution. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationSnagStorageTest {
    private val f=SnagFixture
    @Test fun partialAssignmentAndFullIndexedSourceSurviveDatabaseReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"snag-reopen-$suffix.sqlite");fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"snag-$suffix-${LocalWork.digest(key)}"))
        val e=f.preparation(OperationSnagSources.ASSIGN);val partial=f.raw(e,f.values(e).put("assigned_to","unfinished").put("vendor_id",""),false)
        WorkspaceDb(app,path).use {db->for((key,value) in mapOf(f.moduleKey(e) to f.module(e),f.storage(e) to partial))db.saveJson(key,legacy(key),value){_,bytes->bytes}}
        WorkspaceDb(app,path).use {db->
            var bodies=0;val selected=db.operationSnag(f.moduleKey(e),legacy(f.moduleKey(e)),f.identity(e).sourceId,f.values(e)){key,bytes->if(key.contains(":item:"))bodies++;bytes}
            assertTrue(bodies in 2..4);assertTrue(OperationSnagIndex.grant(selected.value,f.owner(e),f.identity(e),f.now).accepts(f.values(e)))
            f.same(partial,db.editorSnapshot(f.storage(e),legacy(f.storage(e))){_,bytes->bytes}.value)
        }
    }
    @Test fun unfinishedSurrogatesEmojiAndNulPersistExactlyAcrossReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"snag-unicode-$suffix.sqlite");fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"snag-unicode-$suffix-${LocalWork.digest(key)}"))
        val e=f.preparation();val values=f.values(e).put("description","\ud800 incomplete \udc00 😀 \u0000");val data=f.raw(e,values,false);val storage=f.storage(e)
        WorkspaceDb(app,path).use {it.saveJson(storage,legacy(storage),data){_,bytes->bytes}}
        WorkspaceDb(app,path).use {db->val restored=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value;assertEquals(values.getString("description"),restored.getJSONObject("slot").getJSONObject("values").getString("description"));f.same(data,restored);assertEquals(OperationSnagDrafts.rawToken(data),OperationSnagDrafts.rawToken(restored))}
    }
    @Test fun explicitReviewArchiveAndRawSlotCommitAtomically() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"snag-review-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"snag-review-$suffix.sqlite")).use {db->
            val e=f.preparation();val raw=f.raw(e,review=false);val source=f.storage(e);db.saveJson(source,legacy(source),raw){_,bytes->bytes};val before=db.editorSnapshot(source,legacy(source)){_,bytes->bytes};val grant=f.grant(e)
            val next=OperationSnagDrafts.review(source,raw,grant,OperationSnagCommands.Evidence(),OperationSnagDrafts.token(source,raw,grant,OperationSnagCommands.Evidence()),checkNotNull(grant.review()));val archive=OperationSnagDrafts.archiveKey(source,next.archiveId);val stamps=mapOf(source to before.stamp,archive to "");val writes=linkedMapOf(archive to checkNotNull(next.archive),source to next.data)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==source)throw android.database.sqlite.SQLiteFullException("interrupted snag review");bytes}}
            f.same(raw,db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value);assertEquals("",db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.stamp)
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(next.data,db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value);f.same(next.archive,db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.value)
        }
    }
    @Test fun restartCommitsOneFullArchiveAndCompactReferenceOrPreservesTheDoneSlot() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"snag-restart-$suffix.sqlite");fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"snag-restart-$suffix-${LocalWork.digest(key)}"))
        val e=f.preparation(OperationSnagSources.ASSIGN);val done=f.done(e);val source=f.storage(e);val grant=f.grant(e,context=f.after(e));val next=OperationSnagDrafts.restart(source,done.data,grant,OperationSnagCommands.Evidence(),OperationSnagDrafts.token(source,done.data,grant,OperationSnagCommands.Evidence()),f.request,checkNotNull(grant.seed()),grant.review());val archive=OperationSnagDrafts.archiveKey(source,next.archiveId)
        WorkspaceDb(app,path).use {db->
            db.saveJson(source,legacy(source),done.data){_,bytes->bytes};val stamp=db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.stamp;val writes=linkedMapOf(archive to checkNotNull(next.archive),source to next.data);val stamps=mapOf(source to stamp,archive to "")
            assertThrows(android.database.sqlite.SQLiteFullException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==source)throw android.database.sqlite.SQLiteFullException("interrupted snag restart");bytes}}
            f.same(done.data,db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value);assertEquals("",db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.stamp);assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
        }
        WorkspaceDb(app,path).use {db->
            val restored=db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value;val target=OperationSnagSources.selection(done.data.getJSONObject("slot").getJSONObject("target"));assertEquals(target.version,OperationSnagDrafts.acknowledged(restored,target){key->db.editorSnapshot(key,legacy(key)){_,bytes->bytes}.value});val ack=restored.getJSONObject("acknowledgement");assertFalse(ack.has("source"));assertFalse(ack.has("receipt"))
            db.forget(archive,legacy(archive));assertThrows(Exception::class.java) {OperationSnagDrafts.acknowledged(restored,target){key->db.editorSnapshot(key,legacy(key)){_,bytes->bytes}.value}};f.same(next.data,db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value)
        }
    }
    @Test fun cancellationRejectsPartialStorageAndChangedCurrentReadAuthority() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"snag-cancel-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"snag-cancel-$suffix.sqlite")).use {db->
            val e=f.preparation();val pending=f.pending(e);val source=f.storage(e);val queue=EditorRecovery.store(f.owner(e),f.menu);fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val values=linkedMapOf(source to pending.data,queue to pending.queue,f.moduleKey(e) to f.module(e));assertEquals(f.stamps(e,pending.data).keys,values.keys);for((key,value) in values)db.saveJson(key,legacy(key),value){_,bytes->bytes}
            val stamps=f.stamps(e,pending.data,true).keys.associateWith {snapshot(it).stamp};val shown=OperationSnagCancellation.inspect(pending.data,pending.row,stamps);val cancelled=OperationSnagCancellation.cancel(pending.data,pending.queue,pending.row.getString("key"),shown.getString("token"),f.request,stamps);val archive=stamps.keys.single {it.contains(":archive:")};val writes=linkedMapOf(archive to cancelled.archive,source to cancelled.data,queue to cancelled.queue)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==queue)throw android.database.sqlite.SQLiteFullException("interrupted snag cancellation");bytes}}
            assertEquals("",snapshot(archive).stamp);f.same(pending.data,snapshot(source).value);f.same(pending.queue,snapshot(queue).value)
            val revoked=f.module(e).put("verified",f.now-OfflineGrant.DAY);db.saveJson(f.moduleKey(e),legacy(f.moduleKey(e)),revoked){_,bytes->bytes};assertFalse(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(pending.data,snapshot(source).value);assertEquals("",snapshot(archive).stamp)
        }
    }
    @Test fun exactReceiptAndSourceCannotSurviveAnInterruptedQueueCommit() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"snag-receipt-$suffix-${LocalWork.digest(key)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"snag-receipt-$suffix.sqlite")).use {db->
            val e=f.preparation();val pending=f.pending(e);val key=pending.row.getString("key");val sent=OperationSnagDrafts.claim(pending.data,pending.queue,key,f.claim,f.grant(e),observed=OperationSnagCommands.Evidence());val source=f.storage(e);val queue=EditorRecovery.store(f.owner(e),f.menu);fun snapshot(name:String)=db.editorSnapshot(name,legacy(name)){_,bytes->bytes}
            for((name,value) in mapOf(source to sent.data,queue to sent.queue,f.moduleKey(e) to f.module(e)))db.saveJson(name,legacy(name),value){_,bytes->bytes}
            val stamps=f.stamps(e,sent.data).keys.associateWith {snapshot(it).stamp};val proof=OperationSnagDrafts.prepareReceipt(sent.data,sent.queue,key,stamps);val done=OperationSnagDrafts.reconcile(sent.data,sent.queue,key,proof.getString("receiptProof"),e.getJSONObject("receipt"),stamps);assertTrue(done.acknowledged)
            val writes=linkedMapOf(source to done.data,queue to done.queue);assertThrows(android.database.sqlite.SQLiteFullException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){name,bytes->if(name==queue)throw android.database.sqlite.SQLiteFullException("interrupted snag receipt");bytes}}
            f.same(sent.data,snapshot(source).value);f.same(sent.queue,snapshot(queue).value);assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(e.getJSONObject("receipt"),snapshot(source).value.getJSONObject("slot").getJSONObject("submission").getJSONObject("receipt"))
        }
    }
    @Test fun genuineGlobalCmdSnagUsesTheGlobalStoreAndPreservesPendingPayloadBytes() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"snag-legacy-$suffix.sqlite");fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"snag-legacy-$suffix-${LocalWork.digest(key)}"))
        val e=f.lettered(f.preparation());val owner=f.owner(e);val payload=f.values(e).put("kind","snag").put("title"," Keep legacy title 😀 ").put("project_id",f.identity(e).projectId.uppercase()).toString(2);assertNotEquals(f.identity(e).projectId,f.identity(e).projectId.uppercase());val key="$owner:cmd_snag:${f.claim}";val row=JSONObject().put("token",f.request).put("error","Original uncertain status").put("body",JSONObject().put("scope",owner).put("kind","cmd_snag").put("id",f.claim).put("fields",JSONObject().put("payload",payload)));val edits=JSONObject().put(key,row)
        WorkspaceDb(app,path).use {it.saveJson("edits",legacy("edits"),edits){_,bytes->bytes}}
        WorkspaceDb(app,path).use {db->val restored=db.readJson("edits",legacy("edits"),0,Int.MAX_VALUE){_,bytes->bytes};f.same(edits,restored);val original=OperationSnagLegacyEdits.original(owner,key,restored.getJSONObject(key));assertEquals(payload,original.payload);assertEquals("Original uncertain status",original.raw.getString("error"));assertEquals(f.claim,original.id);assertFalse(original.input.has("idempotency_key"));assertFalse(PhoneForms.legacyCommandAllowed("cmd_snag",true))}
    }
    @Test fun allSnagChannelsRejectMissingOrChangedGenerationBeforeAnyMutation() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu);CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=snag-generation; Path=/");ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false));val db=WorkspaceDb.open(app)
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"snag-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Exact prior snag")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {for((field,actions) in listOf("operationSnagDraft" to listOf("list","read","history","save","review","start","submit","checkReceipt"),"operationSnagCancellation" to listOf("list","inspect","cancel")))for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action));if(generation!=null)request.put("generation",generation);val reply=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")));assertFalse(reply.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",reply.getString("message"));assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp)}} finally {db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit();app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)}
    }
}
