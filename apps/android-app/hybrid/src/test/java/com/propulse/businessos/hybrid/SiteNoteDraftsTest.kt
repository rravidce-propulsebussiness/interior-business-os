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
class SiteNoteDraftsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val id="33333333-3333-4333-8333-333333333333"
    private val project="44444444-4444-4444-8444-444444444444"
    private val operation="55555555-5555-4555-8555-555555555555"
    private val other="66666666-6666-4666-8666-666666666666"
    private val ticket="77777777-7777-4777-8777-777777777777"
    private val menu="a".repeat(64)
    private val action=OperationWorkspaces.NOTE
    private val storage=OperationDrafts.key(owner,menu,id,action)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun grant(version:Long=3,submit:Boolean=true)=OperationDrafts.Grant(version,project,"done",submit,action,OperationWorkspaces.TASKS)
    private fun values(note:String="  Delivery checked on site.\n")=JSONObject().put("form",JSONObject().put("note",note))
    private fun empty()=OperationDrafts.document(owner,menu,id,JSONObject(),action)
    private fun token(data:JSONObject,version:Long=3,access:OperationDrafts.Grant=grant(version))=OperationDrafts.token(storage,version,data,access)
    private fun saved()=empty().let {OperationDrafts.save(storage,3,it,grant(),token(it),values())}
    private fun submitted()=saved().let {OperationDrafts.submit(storage,3,it,grant(),token(it),operation,JSONObject())}
    private fun receipt()=JSONObject().put("ok",true).put("id",id).put("entity",OperationWorkspaces.TASKS).put("version",4)

    @Test fun noteIdentityIsIndependentOfMilestoneAndCannotBeReboundByAMountedSave() {
        assertEquals("editor:$owner:$menu:operation-draft:milestone_progress:$id",OperationDrafts.key(owner,menu,id))
        assertNotEquals(storage,OperationDrafts.key(owner,menu,id))
        val data=saved();val mounted=token(data)
        for(page in listOf(Uri.parse("/dashboard"),Uri.parse("${OperationWorkspaces.PATH}?id=$id"),Uri.parse("/dashboard/operations/project_tasks"))) {
            assertTrue(OperationDrafts.route(page,id,"save",action))
            for(command in listOf("read","submit","start","history"))assertFalse(OperationDrafts.route(page,id,command,action))
            val next=OperationDrafts.save(storage,3,data,grant(),mounted,values("Final text after navigation"))
            assertEquals(action,next.getString("operation"));assertEquals(OperationWorkspaces.TASKS,next.getString("sourceEntity"))
            assertFalse(next.getJSONObject("slot").has("submission"));assertFalse(next.has("verified"));assertFalse(next.has("leaseMs"))
        }
        assertTrue(OperationDrafts.route(Uri.parse("/dashboard/operations/command/site_note?id=$id&project=$project"),id,"submit",action))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.document(owner,menu,id,data)}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.document(owner,"b".repeat(64),id,data,action)}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.document("$other:${owner.substringAfter(':')}",menu,id,data,action)}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(storage,3,data,grant().copy(action=OperationWorkspaces.ACTION,entity=OperationWorkspaces.ENTITY),mounted,values())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(OperationDrafts.key(owner,"b".repeat(64),id,action),3,data,grant(),mounted,values())}
        assertEquals(values().toString(),data.getJSONObject("slot").getJSONObject("values").toString())
    }
    @Test fun emptyRawNotePersistsButCannotBecomeACommandAndStaleMountedTextCannotReplaceIt() {
        val empty=empty();val mounted=token(empty)
        val blank=OperationDrafts.save(storage,3,empty,grant(),mounted,values(""))
        assertEquals("",OperationDrafts.view(storage,3,blank,grant()).getJSONObject("values").getJSONObject("form").getString("note"))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(storage,3,blank,grant(),token(blank),operation,JSONObject())}
        val next=OperationDrafts.save(storage,3,blank,grant(),token(blank),values())
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(storage,3,next,grant(),token(blank),values("Old text"))}
        val pending=OperationDrafts.submit(storage,3,next,grant(),token(next),operation,JSONObject())
        assertEquals(values().getJSONObject("form").getString("note"),pending.row.getJSONObject("input").getJSONObject("input").getString("note"))
        assertEquals(action,pending.row.getJSONObject("operationDraft").getString("action"))
        assertEquals(OperationWorkspaces.TASKS,pending.row.getJSONObject("operationDraft").getString("sourceEntity"))
    }
    @Test fun planClosureAtTheSameTaskVersionKeepsTextReadableButHoldsWriteAndDispatch() {
        val data=saved();val changed=grant(submit=false)
        val view=OperationDrafts.view(storage,3,data,changed)
        assertTrue(view.getBoolean("conflict"));assertEquals(3L,view.getLong("currentVersion"));assertEquals(values().toString(),view.getJSONObject("values").toString())
        assertNotEquals(token(data),view.getString("token"))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(storage,3,data,changed,token(data),values("Overwrite"))}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(storage,3,data,changed,view.getString("token"),operation,JSONObject())}
        val pending=submitted();val held=OperationDrafts.claim(pending.data,pending.queue,operation,ticket,changed)
        assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertNull(DocumentSync.next(held.queue.getJSONArray("rows")))
        assertEquals(pending.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
    }
    @Test fun noteClaimBindsActionEntityOriginalTextAndExactReceiptWithoutUncertainReplay() {
        val pending=submitted();val sending=OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant())
        assertTrue(sending.claimed)
        for(result in listOf(JSONObject(),receipt().put("entity",OperationWorkspaces.ENTITY),receipt().put("id",other),receipt().put("version",5),receipt().put("version","4"))) {
            val held=OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,result)
            assertFalse(held.acknowledged);assertEquals("review",held.row.getString("state"));assertNull(DocumentSync.next(held.queue.getJSONArray("rows")))
            assertEquals(values().toString(),held.data.getJSONObject("slot").getJSONObject("values").toString())
        }
        val changed=copy(pending.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("operationDraft").put("sourceEntity",OperationWorkspaces.ENTITY)}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.claim(pending.data,changed,operation,ticket,grant())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant().copy(action=OperationWorkspaces.ACTION,entity=OperationWorkspaces.ENTITY))}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.resolve(sending.data,sending.queue,operation,other,receipt())}
        assertTrue(OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,receipt()).acknowledged)
    }
    @Test fun taskUpdatesAndDependenciesHoldTheSameTargetButAMilestoneWithTheSameIdDoesNot() {
        val pending=submitted()
        for(action in listOf("site_note","save_project_tasks","dependency_add","dependency_remove")) {
            val old=JSONObject().put("key",other).put("kind","record").put("state","review").put("input",JSONObject().put("section","operations")
                .put("values",JSONObject().put("action",action).put("input",JSONObject().put("id",id))))
            val queue=copy(pending.queue).apply {getJSONArray("rows").put(old)}
            assertNull(DocumentSync.next(queue.getJSONArray("rows")))
            assertFalse(OperationDrafts.claim(pending.data,queue,operation,ticket,grant()).claimed)
            old.getJSONObject("input").getJSONObject("values").put("action","milestone_progress")
            assertEquals(operation,DocumentSync.next(queue.getJSONArray("rows"))!!.getString("key"))
            assertTrue(OperationDrafts.claim(pending.data,queue,operation,ticket,grant()).claimed)
        }
        assertFalse(OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant(),true).claimed)
    }
    @Test fun acknowledgedNoteRestartsOnlyWithItsOwnActionGrantAndPreservesReviewableHistory() {
        val pending=submitted();val sending=OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant())
        val done=OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,receipt())
        assertTrue(OperationDrafts.view(storage,4,done.data,grant(4)).getBoolean("canStartCurrent"))
        assertFalse(OperationDrafts.view(storage,4,done.data,grant(4),true).getBoolean("canStartCurrent"))
        assertFalse(OperationDrafts.view(storage,4,done.data,grant(4,false)).getBoolean("canStartCurrent"))
        val reviewed=token(done.data,4)
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.restart(storage,4,done.data,grant(4).copy(action=OperationWorkspaces.ACTION,entity=OperationWorkspaces.ENTITY),reviewed,other,values(""))}
        val next=OperationDrafts.restart(storage,4,done.data,grant(4),reviewed,other,values(""))
        val archive=requireNotNull(next.archive)
        val original=OperationDrafts.archived(owner,menu,id,archive.getString("fingerprint"),archive,action)
        assertEquals(values().toString(),original.getJSONObject("values").toString());assertEquals(operation,original.getJSONObject("submission").getString("key"))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.archived(owner,menu,id,archive.getString("fingerprint"),archive)}
        assertTrue(OperationDrafts.restart(storage,4,next.data,grant(4),reviewed,other,values("")).already)
        val second=OperationDrafts.save(storage,4,next.data,grant(4),token(next.data,4),values("Second note"))
        val queued=OperationDrafts.submit(storage,4,second,grant(4),token(second,4),other,done.queue)
        assertEquals(2,queued.queue.getJSONArray("rows").length());assertTrue(OperationDrafts.claim(queued.data,queued.queue,other,ticket,grant(4)).claimed)
        for(data in listOf(pending.data,sending.data,OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,JSONObject()).data))
            assertThrows(IllegalArgumentException::class.java) {OperationDrafts.restart(storage,4,data,grant(4),token(data,4),other,values(""))}
    }
    @Test fun taskSourceAndQueueRollbackTogetherWhileAnotherOperationDraftRemainsUntouched() {
        val app=RuntimeEnvironment.getApplication();val folder=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)))
        val queueKey=EditorRecovery.store(owner,menu);val milestone=OperationDrafts.key(owner,menu,id)
        WorkspaceDb(app,File(folder,"site-notes.sqlite")).use {db->
            val source=saved();val independent=OperationDrafts.document(owner,menu,id,JSONObject()).put("retained","Milestone draft")
            assertTrue(db.editorTransaction(mapOf(storage to "",milestone to ""),mapOf(storage to source,milestone to independent),::legacy,{true}){_,bytes->bytes})
            val before=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}
            val pending=OperationDrafts.submit(storage,3,source,grant(),token(source),operation,JSONObject())
            val expected=mapOf(storage to before.stamp,queueKey to "");val writes=linkedMapOf(storage to pending.data,queueKey to pending.queue)
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(expected,writes,::legacy,{true}){key,bytes->if(key==queueKey)error("Queue interrupted") else bytes}}
            assertEquals(source.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertEquals(0,db.editorSnapshot(queueKey,legacy(queueKey)){_,bytes->bytes}.value.length())
            val newer=OperationDrafts.save(storage,3,source,grant(),token(source),values("New mounted note"))
            assertTrue(db.editorTransaction(mapOf(storage to before.stamp),mapOf(storage to newer),::legacy,{true}){_,bytes->bytes})
            assertFalse(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            assertEquals(newer.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            assertEquals(independent.toString(),db.editorSnapshot(milestone,legacy(milestone)){_,bytes->bytes}.value.toString())
        }
    }
}
