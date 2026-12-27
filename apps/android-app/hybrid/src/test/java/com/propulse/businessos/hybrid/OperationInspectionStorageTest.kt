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

/** Executed by Android/Robolectric CI; local compiler checks are not storage runs. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationInspectionStorageTest {
    private val f=InspectionFixture
    @Test fun selectedFragmentBodiesAndIndependentRawPreparationSurviveDatabaseReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();val path=File(app.noBackupFilesDir,"inspection-reopen-$suffix.sqlite");fun legacy(k:String)=AtomicFile(File(app.noBackupFilesDir,"inspection-$suffix-${LocalWork.digest(k)}"))
        val partial=f.raw(values=f.values().put("template_id","").put("inspection_date","2026-"),review=false);val other=f.identity().copy(recordId=f.claim);val independent=f.raw(other,values=f.values().put("notes"," Independent raw 😀 "),review=false)
        WorkspaceDb(app,path).use {db->for((k,v) in mapOf(f.moduleKey() to f.module(),f.storage() to partial,f.storage(other) to independent))db.saveJson(k,legacy(k),v){_,bytes->bytes}}
        WorkspaceDb(app,path).use {db->var bodies=0;val opened=db.operationInspection(f.moduleKey(),legacy(f.moduleKey()),f.identity().sourceId,f.values()){key,bytes->if(key.contains(":item:"))bodies++;bytes};assertEquals(3,bodies);assertTrue(OperationInspectionIndex.grant(opened.value,f.owner,f.identity(),f.now).accepts(f.values()));f.same(partial,db.editorSnapshot(f.storage(),legacy(f.storage())){_,bytes->bytes}.value);f.same(independent,db.editorSnapshot(f.storage(other),legacy(f.storage(other))){_,bytes->bytes}.value)}
    }
    @Test fun unfinishedUnicodePersistsExactlyAcrossDatabaseReopen() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString()
        val path=File(app.noBackupFilesDir,"inspection-unicode-$suffix.sqlite")
        fun legacy(k:String)=AtomicFile(File(app.noBackupFilesDir,"inspection-unicode-$suffix-${LocalWork.digest(k)}"))
        val raw=f.values().put("notes","\ud800 incomplete \udc00 😀 \u0000")
        val data=f.raw(values=raw,review=false);val source=f.storage()
        WorkspaceDb(app,path).use {it.saveJson(source,legacy(source),data){_,bytes->bytes}}
        WorkspaceDb(app,path).use {db->
            val restored=db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value
            assertEquals(raw.getString("notes"),restored.getJSONObject("slot").getJSONObject("values").getString("notes"))
            f.same(data,restored)
            assertEquals(OperationInspectionDrafts.rawToken(data),OperationInspectionDrafts.rawToken(restored))
        }
    }
    @Test fun reviewArchiveAndRawSlotCommitTogetherOrNeitherSurvives() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();fun legacy(k:String)=AtomicFile(File(app.noBackupFilesDir,"inspection-review-$suffix-${LocalWork.digest(k)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"inspection-review-$suffix.sqlite")).use {db->val raw=f.raw(review=false);val source=f.storage();db.saveJson(source,legacy(source),raw){_,bytes->bytes};val before=db.editorSnapshot(source,legacy(source)){_,bytes->bytes};val grant=f.grant();val next=OperationInspectionDrafts.review(source,raw,grant,OperationInspectionCommands.Evidence(),OperationInspectionDrafts.token(source,raw,grant,OperationInspectionCommands.Evidence()),grant.review()!!);val archive=OperationInspectionDrafts.archiveKey(source,next.archiveId);val stamps=mapOf(source to before.stamp,archive to "");val writes=linkedMapOf(archive to next.archive!!,source to next.data)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==source)throw android.database.sqlite.SQLiteFullException("interrupted review");bytes}};f.same(raw,db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value);assertEquals("",db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.stamp)
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(next.data,db.editorSnapshot(source,legacy(source)){_,bytes->bytes}.value);f.same(next.archive,db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.value)
        }
    }
    @Test fun cancellationAndReceiptWritesRejectStorageOrCurrentAuthorityChangesAtomically() {
        val app=RuntimeEnvironment.getApplication();val suffix=UUID.randomUUID().toString();fun legacy(k:String)=AtomicFile(File(app.noBackupFilesDir,"inspection-atomic-$suffix-${LocalWork.digest(k)}"))
        WorkspaceDb(app,File(app.noBackupFilesDir,"inspection-atomic-$suffix.sqlite")).use {db->
            fun snapshot(k:String)=db.editorSnapshot(k,legacy(k)){_,bytes->bytes}
            val pending=f.pending();val source=f.storage();val queue=EditorRecovery.store(f.owner,f.menu)
            val all=linkedMapOf(source to pending.data,queue to pending.queue,f.moduleKey() to f.module())
            assertEquals(f.stamps(pending.data).keys,all.keys)
            for((k,v) in all)db.saveJson(k,legacy(k),v){_,bytes->bytes}
            val stamps=f.stamps(pending.data,true).keys.associateWith {snapshot(it).stamp};val shown=OperationInspectionCancellation.inspect(pending.data,pending.row,stamps);val cancelled=OperationInspectionCancellation.cancel(pending.data,pending.queue,f.submission,shown.getString("token"),f.request,stamps);val archive=stamps.keys.single {it.contains(":archive:")};val writes=linkedMapOf(archive to cancelled.archive,source to cancelled.data,queue to cancelled.queue)
            assertThrows(android.database.sqlite.SQLiteFullException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){k,bytes->if(k==queue)throw android.database.sqlite.SQLiteFullException("interrupted cancellation");bytes}};assertEquals("",snapshot(archive).stamp);f.same(pending.data,snapshot(source).value);f.same(pending.queue,snapshot(queue).value)
            val authority=stamps.keys.single {it.contains(":module:")}
            val revoked=f.context().put("creation",JSONObject.NULL).put("records",JSONArray())
                .put("choices",JSONObject().also {choices->for(category in OperationInspectionSources.categories)choices.put(category,JSONObject.NULL)})
                .put("reason","Current inspection read permission was revoked.")
            revoked.getJSONObject("access").put("complete",false).put("view",false).put("submit",false)
            db.saveJson(authority,legacy(authority),f.module(revoked)){_,bytes->bytes}
            assertFalse(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});f.same(pending.data,snapshot(source).value)
        }
    }
    @Test fun everyInspectionBridgeActionRejectsAMissingOrChangedGenerationFirst() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu);CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=inspection-generation; Path=/");ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false));val db=WorkspaceDb.open(app)
        fun legacy(k:String)=AtomicFile(File(app.noBackupFilesDir,"inspection-generation-${LocalWork.digest(k)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Untouched original")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {for((field,actions) in listOf("operationInspectionDraft" to listOf("list","read","history","save","review","submit","start","checkReceipt"),"operationInspectionCancellation" to listOf("list","inspect","cancel")))for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action));if(generation!=null)request.put("generation",generation);val reply=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")));assertFalse(reply.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",reply.getString("message"));assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp)}} finally {db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit();app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)}
    }
}
