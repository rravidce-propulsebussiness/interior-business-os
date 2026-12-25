package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import android.util.AtomicFile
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

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationDraftsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val id="33333333-3333-4333-8333-333333333333"
    private val project="44444444-4444-4444-8444-444444444444"
    private val operation="55555555-5555-4555-8555-555555555555"
    private val other="66666666-6666-4666-8666-666666666666"
    private val ticket="77777777-7777-4777-8777-777777777777"
    private val menu="a".repeat(64)
    private val storage=OperationDrafts.key(owner,menu,id)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun grant(version:Long=3,submit:Boolean=true)=OperationDrafts.Grant(version,project,"in_progress",submit)
    private fun empty()=OperationDrafts.document(owner,menu,id,JSONObject())
    private fun values(reason:String="Awaiting inspection",progress:String="33.25")=JSONObject().put("form",JSONObject()
        .put("status","in_progress").put("completion_percentage",progress).put("reason",reason))
    private fun token(data:JSONObject,version:Long=3,access:OperationDrafts.Grant=grant(version))=OperationDrafts.token(storage,version,data,access)
    private fun saved()=empty().let {OperationDrafts.save(storage,3,it,grant(),token(it),values())}
    private fun submitted()=saved().let {OperationDrafts.submit(storage,3,it,grant(),token(it),operation,JSONObject())}
    private fun receipt()=JSONObject().put("ok",true).put("id",id).put("entity",OperationWorkspaces.ENTITY).put("version",4)

    @Test fun rawTypingIsIndependentOfCommandsAndOldMountedTokensCannotOverwriteIt() {
        val blank=empty();val mounted=token(blank)
        val first=OperationDrafts.save(storage,3,blank,grant(),mounted,values(progress="33."))
        assertEquals("33.",OperationDrafts.view(storage,3,first,grant()).getJSONObject("values").getJSONObject("form").getString("completion_percentage"))
        assertFalse(first.getJSONObject("slot").has("submission"))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(storage,3,first,grant(),mounted,values("Stale view"))}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(storage,3,first,grant(),token(first),operation,JSONObject())}
        assertNotEquals(mounted,OperationDrafts.token(OperationDrafts.key(owner,"b".repeat(64),id),3,blank,grant()))
        assertNotEquals(mounted,OperationDrafts.token(OperationDrafts.key("$other:${owner.substringAfter(':')}",menu,id),3,blank,grant()))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.document("$other:${owner.substringAfter(':')}",menu,id,first)}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.document(owner,"b".repeat(64),id,first)}
    }
    @Test fun hiddenActivityCanOnlyFlushPinnedRawTextAfterNavigationAndCannotSubmitOrRebind() {
        val data=saved();val mounted=token(data)
        for(page in listOf(Uri.parse("/dashboard"),Uri.parse("${OperationWorkspaces.PATH}?id=$other&project=$other"),
            Uri.parse("/dashboard/operations/project_milestones?project=$other"))) {
            assertTrue(OperationDrafts.route(page,id,"save"))
            for(action in listOf("read","submit","start","history","unknown"))assertFalse(OperationDrafts.route(page,id,action))
            val saved=OperationDrafts.save(storage,3,data,grant(),mounted,values("Last typed text"))
            assertEquals("Last typed text",saved.getJSONObject("slot").getJSONObject("values").getJSONObject("form").getString("reason"))
            assertFalse(saved.getJSONObject("slot").has("submission"));assertFalse(saved.has("verified"));assertFalse(saved.has("leaseMs"))
        }
        assertFalse(OperationDrafts.route(Uri.parse("/login"),id,"save"))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(storage,3,data,grant(),"wrong-token",values())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(storage,4,data,grant(4),mounted,values())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(storage,3,data,grant(submit=false),mounted,values())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(OperationDrafts.key(owner,"b".repeat(64),id),3,data,grant(),mounted,values())}
        val differentSource=OperationDrafts.document(owner,menu,other,JSONObject())
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(OperationDrafts.key(owner,menu,other),3,differentSource,grant(),mounted,values())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.document(owner,menu,other,data)}
        assertEquals(values().toString(),data.getJSONObject("slot").getJSONObject("values").toString())
    }
    @Test fun freshVersionPermissionAndLegacyHoldsKeepOriginalTextReadableWithoutRebasing() {
        val data=saved();val before=data.toString()
        for(access in listOf(grant(4),grant(submit=false),grant().copy(project=other))) {
            val view=OperationDrafts.view(storage,3,data,access)
            assertTrue(view.getBoolean("conflict"));assertEquals(values().toString(),view.getJSONObject("values").toString())
            assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(storage,3,data,access,view.getString("token"),values("Overwrite"))}
            assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(storage,3,data,access,view.getString("token"),operation,JSONObject())}
        }
        assertTrue(OperationDrafts.view(storage,3,data,grant(),true).getBoolean("conflict"))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(storage,3,data,grant(),token(data),operation,JSONObject(),true)}
        assertEquals(before,data.toString())
    }
    @Test fun submissionRetryKeepsOneIdentityAndSourceWhileRejectingDivergentQueueEvidence() {
        val data=saved();val reviewed=token(data)
        val pending=OperationDrafts.submit(storage,3,data,grant(),reviewed,operation,JSONObject())
        assertEquals(values().toString(),pending.data.getJSONObject("slot").getJSONObject("values").toString())
        assertEquals(3,pending.row.getJSONObject("input").getJSONObject("input").getInt("version"))
        assertTrue(OperationDrafts.submit(storage,3,pending.data,grant(),reviewed,operation,pending.queue).already)
        assertEquals(1,pending.queue.getJSONArray("rows").length())
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(storage,3,pending.data,grant(),reviewed,other,pending.queue)}
        val tampered=copy(pending.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("input").getJSONObject("input").put("reason","Different text")}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(storage,3,pending.data,grant(),reviewed,operation,tampered)}
    }
    @Test fun claimIsDurableAndMissingOrWrongReceiptsHoldWithoutReplaying() {
        val pending=submitted();val sending=OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant())
        assertTrue(sending.claimed);assertEquals("sending",sending.row.getString("state"))
        assertNull(DocumentSync.next(sending.queue.getJSONArray("rows")))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.claim(sending.data,sending.queue,operation,other,grant())}
        for(result in listOf(JSONObject(),receipt().put("id",other),receipt().put("entity","project_tasks"),receipt().put("version",3),
            receipt().put("version","4"),receipt().put("ok","true"))) {
            val held=OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,result)
            assertFalse(held.acknowledged);assertEquals("review",held.row.getString("state"))
            assertEquals(sending.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
            assertEquals(values().toString(),held.data.getJSONObject("slot").getJSONObject("values").toString())
            assertNull(DocumentSync.next(held.queue.getJSONArray("rows")))
        }
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.resolve(sending.data,sending.queue,operation,other,receipt())}
    }
    @Test fun sameTargetAndLegacyCommandsPreventDispatchWhileOtherTargetsRemainIndependent() {
        val pending=submitted()
        assertFalse(OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant(),true).claimed)
        assertFalse(OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant(4)).claimed)
        val old=JSONObject().put("key",other).put("kind","record").put("state","review").put("input",JSONObject().put("section","operations")
            .put("values",JSONObject().put("action","milestone_progress").put("input",JSONObject().put("id",id))))
        val blocked=copy(pending.queue).apply {getJSONArray("rows").put(old)}
        assertNull(DocumentSync.next(blocked.getJSONArray("rows")))
        assertFalse(OperationDrafts.claim(pending.data,blocked,operation,ticket,grant()).claimed)
        old.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("id",project)
        assertTrue(OperationDrafts.claim(pending.data,blocked,operation,ticket,grant()).claimed)
    }
    @Test fun acknowledgedRestartArchivesOriginalAndDoesNotPermitResetOfPendingOrUncertainWork() {
        val pending=submitted();val sending=OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant())
        val done=OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,receipt())
        assertTrue(done.acknowledged);assertEquals(3,done.row.getJSONObject("input").getJSONObject("input").getInt("version"))
        assertEquals(4L,done.data.getLong("acknowledgedVersion"))
        val reviewed=token(done.data,4);val next=OperationDrafts.restart(storage,4,done.data,grant(4),reviewed,other,values("Current server seed"))
        val archive=requireNotNull(next.archive)
        val original=OperationDrafts.archived(owner,menu,id,archive.getString("fingerprint"),archive)
        assertEquals(operation,original.getJSONObject("submission").getString("key"));assertEquals(values().toString(),original.getJSONObject("values").toString())
        assertEquals(4L,next.data.getJSONObject("slot").getLong("version"));assertFalse(next.data.getJSONObject("slot").has("submission"))
        assertTrue(OperationDrafts.restart(storage,4,next.data,grant(4),reviewed,other,values("Current server seed")).already)
        for(data in listOf(pending.data,sending.data,OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,JSONObject()).data))
            assertThrows(IllegalArgumentException::class.java) {OperationDrafts.restart(storage,4,data,grant(4),token(data,4),other,values())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.archived(owner,menu,id,archive.getString("fingerprint"),copy(archive).put("raw",copy(original).put("version",2).toString()))}
        val nextSubmit=OperationDrafts.submit(storage,4,next.data,grant(4),token(next.data,4),other,done.queue)
        assertEquals(2,nextSubmit.queue.getJSONArray("rows").length())
        assertTrue(OperationDrafts.claim(nextSubmit.data,nextSubmit.queue,other,ticket,grant(4)).claimed)
    }
    @Test fun genericQueueEditorsCannotCreateRewriteOrDiscardUnconfirmedMilestoneEvidence() {
        val pending=submitted();val before=pending.queue.getJSONArray("rows")
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.merge(JSONArray(),before){true}}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.merge(before,JSONArray().put(copy(pending.row).put("state","done"))){true}}
        assertEquals(pending.row.toString(),OperationDrafts.merge(before,JSONArray()){true}.getJSONObject(0).toString())
        val quote=JSONObject().put("key",other).put("kind","quote").put("state","draft").put("input",JSONObject())
        val merged=OperationDrafts.merge(before,JSONArray().put(quote)){it.optString("kind")=="quote"}
        assertEquals(2,merged.length());assertEquals(pending.row.toString(),merged.getJSONObject(0).toString())
    }
    @Test fun acknowledgedVersionConflictExposesRestartOnlyWithoutALegacyOrPermissionHold() {
        val pending=submitted();val sending=OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant())
        val done=OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,receipt())
        val current=OperationDrafts.view(storage,4,done.data,grant(4))
        assertTrue(current.getBoolean("conflict"));assertTrue(current.getBoolean("canStartCurrent"))
        val legacy=OperationDrafts.view(storage,4,done.data,grant(4),true)
        assertTrue(legacy.getBoolean("conflict"));assertFalse(legacy.getBoolean("canStartCurrent"))
        assertEquals(values().toString(),legacy.getJSONObject("values").toString())
        assertFalse(OperationDrafts.view(storage,4,done.data,grant(4,false)).getBoolean("canStartCurrent"))
        assertFalse(OperationDrafts.view(storage,3,done.data,grant(4)).getBoolean("canStartCurrent"))
        assertFalse(OperationDrafts.view(storage,4,pending.data,grant(4)).getBoolean("canStartCurrent"))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.restart(storage,4,done.data,grant(4),legacy.getString("token"),other,values(),true)}
    }
    @Test fun sourceAndQueueCasRollBackTogetherOnFailureRevocationAndStaleSnapshot() {
        val app=RuntimeEnvironment.getApplication();val folder=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)))
        val queueKey=EditorRecovery.store(owner,menu);val unrelated=OperationDrafts.key(owner,menu,other)
        WorkspaceDb(app,File(folder,"milestones.sqlite")).use {db->
            val source=saved();val otherDraft=OperationDrafts.document(owner,menu,other,JSONObject()).put("note","Another target draft")
            assertTrue(db.editorTransaction(mapOf(storage to "",unrelated to ""),mapOf(storage to source,unrelated to otherDraft),::legacy,{true}){_,bytes->bytes})
            val before=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}
            val pending=OperationDrafts.submit(storage,3,source,grant(),token(source),operation,JSONObject())
            val expected=mapOf(storage to before.stamp,queueKey to "");val writes=linkedMapOf(storage to pending.data,queueKey to pending.queue)
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(expected,writes,::legacy,{true}){key,bytes->if(key==queueKey)error("Interrupted queue write") else bytes}}
            assertEquals(source.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertEquals(0,db.editorSnapshot(queueKey,legacy(queueKey)){_,bytes->bytes}.value.length())
            var allowed=true
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(expected,writes,::legacy,{allowed}){_,bytes->allowed=false;bytes}}
            assertEquals(source.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            val newer=OperationDrafts.save(storage,3,source,grant(),token(source),values("Newer mounted save"))
            assertTrue(db.editorTransaction(mapOf(storage to before.stamp),mapOf(storage to newer),::legacy,{true}){_,bytes->bytes})
            assertFalse(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            assertEquals(newer.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertEquals(otherDraft.toString(),db.editorSnapshot(unrelated,legacy(unrelated)){_,bytes->bytes}.value.toString())
        }
    }
    @Test fun restartCannotSwitchToANewDraftWithoutPreservingTheAcknowledgedArchive() {
        val pending=submitted();val sending=OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant())
        val done=OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,receipt())
        val next=OperationDrafts.restart(storage,4,done.data,grant(4),token(done.data,4),other,values("Current seed"))
        val app=RuntimeEnvironment.getApplication();val folder=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)))
        val archive="$storage:archive:${next.archiveId}"
        WorkspaceDb(app,File(folder,"restart.sqlite")).use {db->
            assertTrue(db.editorTransaction(mapOf(storage to ""),mapOf(storage to done.data),::legacy,{true}){_,bytes->bytes})
            val before=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}
            val expected=mapOf(storage to before.stamp,archive to "");val writes=linkedMapOf(storage to next.data,archive to requireNotNull(next.archive))
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(expected,writes,::legacy,{true}){key,bytes->if(key==archive)error("Archive interrupted") else bytes}}
            assertEquals(done.data.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertEquals(0,db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.value.length())
            assertTrue(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            assertFalse(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            val retained=db.editorSnapshot(archive,legacy(archive)){_,bytes->bytes}.value
            assertEquals(values().toString(),OperationDrafts.archived(owner,menu,id,retained.getString("fingerprint"),retained).getJSONObject("values").toString())
        }
    }
    @Test fun earlierMilestoneSourceAndQueueMarkersRemainCompatibleAtTheSameStorageKey() {
        val pending=submitted()
        val data=copy(pending.data).apply {remove("sourceEntity")}
        val queue=copy(pending.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("operationDraft").apply {remove("action");remove("sourceEntity")}}
        assertEquals(storage,OperationDrafts.key(owner,menu,id))
        assertEquals(data.toString(),OperationDrafts.document(owner,menu,id,data).toString())
        val sending=OperationDrafts.claim(data,queue,operation,ticket,grant())
        assertTrue(sending.claimed)
        val done=OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,receipt())
        assertTrue(done.acknowledged);assertEquals(values().toString(),done.data.getJSONObject("slot").getJSONObject("values").toString())
        val next=OperationDrafts.restart(storage,4,done.data,grant(4),token(done.data,4),other,values())
        val archive=requireNotNull(next.archive).apply {remove("sourceEntity")}
        assertEquals(values().toString(),OperationDrafts.archived(owner,menu,id,archive.getString("fingerprint"),archive).getJSONObject("values").toString())
    }
}
