package com.propulse.businessos.hybrid

import android.app.Application
import android.util.AtomicFile
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config
import java.io.File
import java.util.UUID

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationAdminTest {
    private val entries:List<JSONObject> by lazy {val a=JSONArray(javaClass.classLoader!!.getResourceAsStream("operation-admin-shared-fixtures.json")!!.bufferedReader().use {it.readText()});(0 until a.length()).map(a::getJSONObject)}
    private fun copy(v:JSONObject)=JSONObject(v.toString())
    private fun owner(e:JSONObject)=e.getJSONObject("context").let {it.getString("actorId")+":"+it.getString("organizationId")}
    private fun scope(e:JSONObject)=e.getJSONObject("command").let {OperationAdminSources.Scope(it.getString("operation"),it.getJSONObject("target").optString("recordId").takeUnless {s->s=="null"||s.isEmpty()},it.optString("projectId").takeUnless {s->s=="null"||s.isEmpty()})}
    private fun saved(e:JSONObject,id:String,values:JSONObject=e.getJSONObject("command").getJSONObject("values")):JSONObject {
        val source=e.getJSONObject("context");return OperationAdminDrafts.save(JSONObject(),owner(e),id,source,scope(e),values,OperationAdminDrafts.view(null,source,owner(e),id).getString("token"))
    }
    private fun submit(e:JSONObject,id:String,data:JSONObject=saved(e,id)):JSONObject {val source=e.getJSONObject("context");return OperationAdminDrafts.transition(data,owner(e),id,source,OperationAdminDrafts.view(data.getJSONObject("items").getJSONObject(id),source,owner(e),id).getString("token"),"submit",e.getString("id"))}
    @Test fun allFiveCanonicalCreateAndEditReceiptsPassBothNativeFieldAndIdentityChecks(){
        assertEquals(10,entries.size)
        for(e in entries){val id=UUID.randomUUID().toString();val c=e.getJSONObject("context");OperationAdminSources.context(c,owner(e),scope(e));assertTrue(OperationAdminSources.receipt(owner(e),e.getJSONObject("command"),e.getString("id"),e.getJSONObject("receipt")))
            val queued=submit(e,id);val sent=OperationAdminDrafts.claim(queued,owner(e),id,c,UUID.randomUUID().toString());val frozen=copy(sent.getJSONObject("items").getJSONObject(id));val done=OperationAdminDrafts.resolve(sent,owner(e),id,frozen,e.getJSONObject("receipt"),false)
            val result=done.getJSONObject("items").getJSONObject(id);assertEquals("done",result.getString("status"));assertTrue(OperationAdminSources.exact(e.getJSONObject("command"),result.getJSONObject("command")));assertFalse(OperationAdminDrafts.view(result,c,owner(e),id).getBoolean("canCancel"))
        }
    }
    @Test fun nativeWireEnvelopeUsesTheEndpointOwnerAndDistinctReadOnlyKind(){
        val e=entries.first();val command=e.getJSONObject("command")
        for(readOnly in listOf(false,true)){
            val wire=OperationAdminSources.envelope(owner(e),command,e.getString("id"),readOnly)
            assertEquals(setOf("owner","kind","input","submissionId"),OperationAdminSources.keys(wire))
            assertEquals(owner(e),wire.getString("owner"));assertEquals(if(readOnly)"operation-admin-receipt" else "operation-admin",wire.getString("kind"))
            assertTrue(OperationAdminSources.exact(command,wire.getJSONObject("input")));assertEquals(e.getString("id"),wire.getString("submissionId"))
        }
        assertThrows(Exception::class.java){OperationAdminSources.envelope("invalid-owner",command,e.getString("id"),true)}
    }
    @Test fun unmatchedPhysicalFieldsFractionalVersionsOrOtherOwnersNeverAcknowledge(){
        for(e in entries){val receipt=e.getJSONObject("receipt");for(field in listOf("version","recordVersion","id","field","actor")){val bad=copy(receipt);when(field){"version"->bad.getJSONObject("result").put("version",1.5);"recordVersion"->bad.getJSONObject("result").getJSONObject("record").put("version",1.5);"id"->bad.getJSONObject("result").put("id",UUID.randomUUID().toString());"field"->bad.getJSONObject("result").getJSONObject("record").put("active",!bad.getJSONObject("result").getJSONObject("record").getBoolean("active"));"actor"->bad.put("actorId",UUID.randomUUID().toString())};assertFalse(field,OperationAdminSources.receipt(owner(e),e.getJSONObject("command"),e.getString("id"),bad))}}
        assertThrows(Exception::class.java){OperationAdminSources.target(JSONObject().put("recordId",UUID.randomUUID().toString()).put("version",1.5).put("source","a".repeat(64)))}
    }
    @Test fun rawIncompleteUnicodeAndChecklistSurviveDatabaseReopenButCannotQueue(){
        val e=entries.first {it.getJSONObject("command").getString("operation")=="save_inspection_templates"};val id=UUID.randomUUID().toString();val values=copy(e.getJSONObject("command").getJSONObject("values")).put("name","  unfinished\uD800\u0000\n").put("checklist",JSONArray().put(JSONObject().put("key","").put("label","\uDFFF").put("required",true)))
        val raw=saved(e,id,values);val app=RuntimeEnvironment.getApplication();val file=File(app.cacheDir,"admin-${UUID.randomUUID()}.db");val key=OperationAdminDrafts.storage(owner(e));fun legacy(name:String)=AtomicFile(File(app.filesDir,"missing-${name.hashCode()}"))
        WorkspaceDb(app,file).use {db->db.saveJson(key,legacy(key),raw){_,bytes->bytes}}
        WorkspaceDb(app,file).use {db->val read=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}.value;assertTrue(OperationAdminSources.exact(raw,read));assertEquals(values.getString("name"),read.getJSONObject("items").getJSONObject(id).getJSONObject("values").getString("name"));assertThrows(Exception::class.java){submit(e,id,read)}}
    }
    @Test fun reviewArchivesOriginalSourceAndCancelKeepsUnsentRawTombstone(){
        val e=entries.first();val id=UUID.randomUUID().toString();val source=e.getJSONObject("context");val raw=saved(e,id);val fresh=copy(source);fresh.getJSONObject("target").put("source","f".repeat(64));val before=raw.getJSONObject("items").getJSONObject(id)
        val v=OperationAdminDrafts.view(before,fresh,owner(e),id);assertTrue(v.getBoolean("canReview"));assertFalse(v.getBoolean("canSubmit"));val reviewed=OperationAdminDrafts.transition(raw,owner(e),id,fresh,v.getString("token"),"review");assertTrue(OperationAdminSources.exact(source,reviewed.getJSONObject("items").getJSONObject(id).getJSONArray("reviews").getJSONObject(0).getJSONObject("source")))
        val cancel=OperationAdminDrafts.transition(reviewed,owner(e),id,fresh,OperationAdminDrafts.view(reviewed.getJSONObject("items").getJSONObject(id),fresh,owner(e),id).getString("token"),"cancel");assertEquals("cancelled",cancel.getJSONObject("items").getJSONObject(id).getString("status"));assertTrue(OperationAdminSources.exact(before.getJSONObject("values"),cancel.getJSONObject("items").getJSONObject(id).getJSONObject("values")))
    }
    @Test fun changedSourceHoldsBeforeAttemptAndUncertainCommandsRemainReadOnly(){
        val e=entries.first();val id=UUID.randomUUID().toString();val source=e.getJSONObject("context");val pending=submit(e,id);val changed=copy(source);changed.getJSONObject("target").put("source","e".repeat(64));val never=OperationAdminDrafts.claim(pending,owner(e),id,changed,UUID.randomUUID().toString());assertTrue(OperationAdminDrafts.view(never.getJSONObject("items").getJSONObject(id),changed,owner(e),id).getBoolean("canCancel"))
        val sending=OperationAdminDrafts.claim(pending,owner(e),id,source,UUID.randomUUID().toString());val original=copy(sending.getJSONObject("items").getJSONObject(id));val held=OperationAdminDrafts.resolve(sending,owner(e),id,original,JSONObject(),false);val v=OperationAdminDrafts.view(held.getJSONObject("items").getJSONObject(id),source,owner(e),id);assertTrue(v.getBoolean("canCheckReceipt"));assertFalse(v.getBoolean("canSubmit"));assertFalse(v.getBoolean("canCancel"));assertThrows(Exception::class.java){OperationAdminDrafts.claim(held,owner(e),id,source,UUID.randomUUID().toString())}
        val recovered=OperationAdminDrafts.resolve(held,owner(e),id,copy(held.getJSONObject("items").getJSONObject(id)),e.getJSONObject("receipt"),true);assertEquals("done",recovered.getJSONObject("items").getJSONObject(id).getString("status"))
    }
    @Test fun uncertainLookupsCannotStarvePendingAndTheLookupBudgetRotates(){
        val e=entries.first();val combined=OperationAdminDrafts.document(JSONObject(),owner(e));val items=combined.getJSONObject("items");for(n in 0..8){val id=UUID.randomUUID().toString();val pending=submit(e,id);val sent=OperationAdminDrafts.claim(pending,owner(e),id,e.getJSONObject("context"),UUID.randomUUID().toString());items.put(id,sent.getJSONObject("items").getJSONObject(id))}
        val id=UUID.randomUUID().toString();items.put(id,submit(e,id).getJSONObject("items").getJSONObject(id));val first=OperationAdminDrafts.select(combined,owner(e),null);assertTrue(first.contains(id to false));assertEquals(4,first.count {it.second});val second=OperationAdminDrafts.select(combined,owner(e),first.last().first);assertTrue(second.contains(id to false));assertTrue(first.filter {it.second}.map {it.first}.intersect(second.filter {it.second}.map {it.first}.toSet()).isEmpty())
    }
    @Test fun aLostWriteOrChangedAuthorityCannotPartiallyAcknowledgeSqlite(){
        val e=entries.first();val id=UUID.randomUUID().toString();val source=e.getJSONObject("context");val pending=submit(e,id);val sending=OperationAdminDrafts.claim(pending,owner(e),id,source,UUID.randomUUID().toString());val done=OperationAdminDrafts.resolve(sending,owner(e),id,copy(sending.getJSONObject("items").getJSONObject(id)),e.getJSONObject("receipt"),false)
        val app=RuntimeEnvironment.getApplication();val key=OperationAdminDrafts.storage(owner(e));val grant="editor:${owner(e)}:${"a".repeat(64)}:quotation-options:module:${scope(e).module}";val hint="editor:${owner(e)}:${"a".repeat(64)}:quotation-options:operation-refresh";fun legacy(name:String)=AtomicFile(File(app.filesDir,"missing-${name.hashCode()}"))
        WorkspaceDb(app,File(app.cacheDir,"admin-atomic-${UUID.randomUUID()}.db")).use {db->db.saveJson(key,legacy(key),sending){_,bytes->bytes};db.saveJson(grant,legacy(grant),source){_,bytes->bytes};val stamps=mapOf(key to db.editorSnapshot(key,legacy(key)){_,bytes->bytes}.stamp,grant to db.editorSnapshot(grant,legacy(grant)){_,bytes->bytes}.stamp,hint to "");val writes=linkedMapOf(key to done,hint to JSONObject().put(scope(e).module,UUID.randomUUID().toString()))
            assertThrows(android.database.sqlite.SQLiteFullException::class.java){db.editorTransaction(stamps,writes,::legacy,{true}){name,bytes->if(name==hint)throw android.database.sqlite.SQLiteFullException("interrupted administration receipt");bytes}}
            assertTrue(OperationAdminSources.exact(sending,db.editorSnapshot(key,legacy(key)){_,bytes->bytes}.value));assertFalse(db.editorTransaction(stamps,writes,::legacy,{false}){_,bytes->bytes});assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
        }
    }
    @Test fun recoveryUsesIndependentCurrentReadScopeAndRejectsForeignProjects(){
        val e=entries.first {it.getJSONObject("command").getString("operation")=="save_project_execution_members"};val id=UUID.randomUUID().toString();val raw=saved(e,id).getJSONObject("items").getJSONObject(id);val access=JSONObject().put("organizationId",e.getJSONObject("context").getString("organizationId")).put("actorId",e.getJSONObject("context").getString("actorId")).put("actions",JSONArray().put(scope(e).operation)).put("projectIds",JSONArray().put(raw.getJSONObject("values").getString("project_id"))).put("inventoryAll",false)
        OperationAdminSources.recovery(access,owner(e));assertTrue(OperationAdminSources.canRecover(access,raw));access.put("projectIds",JSONArray());assertFalse(OperationAdminSources.canRecover(access,raw));assertThrows(Exception::class.java){OperationAdminSources.recovery(access,"${UUID.randomUUID()}:${UUID.randomUUID()}")}
    }
}
