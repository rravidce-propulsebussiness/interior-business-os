package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import android.util.AtomicFile
import java.io.File
import java.util.UUID
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class TaskProgressDraftsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val id="33333333-3333-4333-8333-333333333333"
    private val project="44444444-4444-4444-8444-444444444444"
    private val operation="55555555-5555-4555-8555-555555555555"
    private val other="66666666-6666-4666-8666-666666666666"
    private val ticket="77777777-7777-4777-8777-777777777777"
    private val menu="a".repeat(64)
    private val progress=OperationWorkspaces.TASK_PROGRESS
    private val note=OperationWorkspaces.NOTE
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun key(action:String=progress)=OperationDrafts.key(owner,menu,id,action)
    private fun grant(action:String=progress,version:Long=3,complete:Boolean=true,submit:Boolean=true)=
        OperationDrafts.Grant(version,project,"in_progress",submit,action,OperationWorkspaces.TASKS,action==progress && complete)
    private fun values(status:String="in_progress",percentage:String="0033.25",reason:String="")=JSONObject().put("form",JSONObject()
        .put("status",status).put("completion_percentage",percentage).put("reason",reason))
    private fun raw(action:String)=if(action==note)JSONObject().put("form",JSONObject().put("note","  Retained site note\n")) else values()
    private fun empty(action:String=progress)=OperationDrafts.document(owner,menu,id,JSONObject(),action)
    private fun token(data:JSONObject,version:Long=3,access:OperationDrafts.Grant=grant(data.getString("operation"),version),related:OperationDrafts.Related=OperationDrafts.Related())=
        OperationDrafts.token(key(data.getString("operation")),version,data,access,related)
    private fun saved(action:String=progress,value:JSONObject=raw(action))=empty(action).let {OperationDrafts.save(key(action),3,it,grant(action),token(it),value)}
    private fun submitted(action:String=progress,key:String=operation)=saved(action).let {OperationDrafts.submit(this.key(action),3,it,grant(action),token(it),key,JSONObject())}
    private fun receipt()=JSONObject().put("ok",true).put("id",id).put("entity",OperationWorkspaces.TASKS).put("version",4)
    private fun done(action:String):OperationDrafts.Transition {
        val pending=submitted(action,other)
        val sending=OperationDrafts.claim(pending.data,pending.queue,other,ticket,grant(action))
        return OperationDrafts.resolve(sending.data,sending.queue,other,ticket,receipt())
    }

    @Test fun completionEligibilityChangesTheMountedTokenAndHoldsAnImmutableCompletionClaimAtTheSameVersion() {
        val data=saved(value=values("blocked","0100.00",""));val mounted=token(data)
        val pending=OperationDrafts.submit(key(),3,data,grant(),mounted,operation,JSONObject())
        val reduced=grant(complete=false)
        assertNotEquals(mounted,token(data,access=reduced))
        assertEquals(3L,reduced.version)
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(key(),3,data,reduced,mounted,values())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(key(),3,data,reduced,token(data,access=reduced),operation,JSONObject())}
        val held=OperationDrafts.claim(pending.data,pending.queue,operation,ticket,reduced)
        assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertNull(DocumentSync.next(held.queue.getJSONArray("rows")))
        assertEquals(values("blocked","0100.00","").toString(),held.data.getJSONObject("slot").getJSONObject("values").toString())
        assertEquals("blocked",held.row.getJSONObject("input").getJSONObject("input").getString("status"))
        assertEquals("0100.00",held.row.getJSONObject("input").getJSONObject("input").getString("completion_percentage"))
        val partial=saved()
        assertEquals("pending",OperationDrafts.submit(key(),3,partial,reduced,token(partial,access=reduced),operation,JSONObject()).row.getString("state"))
    }
    @Test fun taskProgressRawSaveRemainsPinnedAcrossNavigationAndCannotUseANoteToken() {
        val data=saved();val mounted=token(data)
        val destination=Uri.parse("/dashboard/operations/command/site_note?id=$id")
        assertTrue(OperationDrafts.route(destination,id,"save",progress))
        for(action in listOf("read","submit","start","history"))assertFalse(OperationDrafts.route(destination,id,action,progress))
        val next=OperationDrafts.save(key(),3,data,grant(),mounted,values(percentage="33."))
        assertEquals(progress,next.getString("operation"));assertFalse(next.getJSONObject("slot").has("submission"))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(key(),3,next,grant(),token(next),operation,JSONObject())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(key(),3,data,grant(),token(saved(note)),values())}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.document(owner,menu,id,data,note)}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.save(OperationDrafts.key(owner,"b".repeat(64),id,progress),3,data,grant(),mounted,values())}
        assertFalse(next.has("verified"));assertFalse(next.has("leaseMs"))
    }
    @Test fun eitherTaskSourceHoldsItsSiblingWhilePendingSendingOrUncertainEvenWithoutQueueSummaries() {
        for(action in listOf(note,progress)) {
            val sibling=if(action==note)progress else note
            val own=saved(action);val pending=submitted(sibling,other)
            val sending=OperationDrafts.claim(pending.data,pending.queue,other,ticket,grant(sibling))
            val review=OperationDrafts.resolve(sending.data,sending.queue,other,ticket,JSONObject())
            for(source in listOf(pending.data,sending.data,review.data)) {
                val related=OperationDrafts.related(own,listOf(source))
                assertTrue(related.pending)
                val view=OperationDrafts.view(key(action),3,own,grant(action),related=related)
                assertTrue(view.getBoolean("conflict"));assertEquals(raw(action).toString(),view.getJSONObject("values").toString())
                assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(key(action),3,own,grant(action),view.getString("token"),operation,JSONObject(),related=related)}
                val ownPending=submitted(action)
                assertFalse(OperationDrafts.claim(ownPending.data,ownPending.queue,operation,ticket,grant(action),related=related).claimed)
            }
        }
    }
    @Test fun eitherDurableTaskReceiptHoldsStaleSiblingTextAfterDoneRowsArePrunedAndAfterRestart() {
        for(action in listOf(note,progress)) {
            val sibling=if(action==note)progress else note
            val own=saved(action);val acknowledged=done(sibling)
            val related=OperationDrafts.related(own,listOf(acknowledged.data))
            assertFalse(related.pending);assertEquals(4L,related.acknowledgedVersion)
            val view=OperationDrafts.view(key(action),3,own,grant(action),related=related)
            assertTrue(view.getBoolean("conflict"));assertEquals(3L,view.getLong("version"));assertEquals(raw(action).toString(),view.getJSONObject("values").toString())
            assertThrows(IllegalArgumentException::class.java) {OperationDrafts.submit(key(action),3,own,grant(action),view.getString("token"),operation,JSONObject(),related=related)}
            val ownPending=submitted(action)
            assertFalse(OperationDrafts.claim(ownPending.data,ownPending.queue,operation,ticket,grant(action),related=related).claimed)
            val restarted=OperationDrafts.restart(key(sibling),4,acknowledged.data,grant(sibling,4),token(acknowledged.data,4),operation,raw(sibling))
            assertEquals(4L,OperationDrafts.related(own,listOf(restarted.data)).acknowledgedVersion)
            val fresh=OperationDrafts.view(key(action),4,own,grant(action,4),related=related)
            assertTrue(fresh.getBoolean("conflict"));assertFalse(fresh.getBoolean("canStartCurrent"))
            assertEquals(3L,own.getJSONObject("slot").getLong("version"))
        }
    }
    @Test fun siblingReceiptChecksCannotReadAnotherOwnerMenuTargetActionOrMalformedVersion() {
        val own=saved();val sibling=done(note).data
        for(changed in listOf(copy(sibling).put("owner","$other:${owner.substringAfter(':')}"),copy(sibling).put("menu","b".repeat(64)),
            copy(sibling).put("sourceId",other),copy(sibling).put("operation",progress),copy(sibling).put("acknowledgedVersion","4")))
            assertThrows(IllegalArgumentException::class.java) {OperationDrafts.related(own,listOf(changed))}
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.related(own,listOf(sibling,sibling))}
        assertEquals(OperationDrafts.Related(),OperationDrafts.related(own,listOf(empty(note))))
    }
    @Test fun exactProgressReceiptRetainsRawInputAndOnlyAnEligibleNonfinalReopenCanStartAgain() {
        val pending=submitted();val sending=OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant())
        for(result in listOf(JSONObject(),receipt().put("entity",OperationWorkspaces.ENTITY),receipt().put("version",5),receipt().put("version","4"))) {
            val held=OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,result)
            assertFalse(held.acknowledged);assertEquals("review",held.row.getString("state"));assertNull(DocumentSync.next(held.queue.getJSONArray("rows")))
        }
        val acknowledged=OperationDrafts.resolve(sending.data,sending.queue,operation,ticket,receipt())
        assertTrue(acknowledged.acknowledged);assertEquals("0033.25",acknowledged.row.getJSONObject("input").getJSONObject("input").getString("completion_percentage"))
        val finalGrant=grant(version=4,complete=false,submit=false).copy(status="done")
        assertFalse(OperationDrafts.view(key(),4,acknowledged.data,finalGrant).getBoolean("canStartCurrent"))
        assertThrows(IllegalArgumentException::class.java) {OperationDrafts.restart(key(),4,acknowledged.data,finalGrant,token(acknowledged.data,4,finalGrant),other,values())}
        val next=OperationDrafts.restart(key(),4,acknowledged.data,grant(version=4),token(acknowledged.data,4),other,values(percentage="40"))
        val archive=requireNotNull(next.archive)
        assertEquals(values().toString(),OperationDrafts.archived(owner,menu,id,archive.getString("fingerprint"),archive,progress).getJSONObject("values").toString())
        assertTrue(OperationDrafts.restart(key(),4,next.data,grant(version=4),token(acknowledged.data,4),other,values(percentage="40")).already)
    }
    @Test fun fixedSiblingSnapshotParticipatesInCasAndCannotBeOverwrittenByTheOtherTaskAction() {
        val app=RuntimeEnvironment.getApplication();val folder=File(app.noBackupFilesDir,UUID.randomUUID().toString()).apply {mkdirs()}
        fun legacy(key:String)=AtomicFile(File(folder,LocalWork.digest(key)))
        val queueKey=EditorRecovery.store(owner,menu)
        WorkspaceDb(app,File(folder,"task-siblings.sqlite")).use {db->
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val own=saved();val sibling=saved(note)
            assertTrue(db.editorTransaction(mapOf(key() to "",key(note) to ""),mapOf(key() to own,key(note) to sibling),::legacy,{true}){_,bytes->bytes})
            val before=snapshot(key());val sources=OperationDrafts.sources(own,::snapshot)
            assertEquals(setOf(key(note)),sources.expected.keys);assertEquals(OperationDrafts.Related(),sources.related)
            val pending=OperationDrafts.submit(key(),3,own,grant(),token(own,related=sources.related),operation,JSONObject(),related=sources.related)
            val expected=mapOf(key() to before.stamp,queueKey to "")+sources.expected
            val writes=linkedMapOf(key() to pending.data,queueKey to pending.queue)
            val ack=done(note).data
            assertTrue(db.editorTransaction(mapOf(key(note) to snapshot(key(note)).stamp),mapOf(key(note) to ack),::legacy,{true}){_,bytes->bytes})
            assertFalse(db.editorTransaction(expected,writes,::legacy,{true}){_,bytes->bytes})
            assertEquals(own.toString(),snapshot(key()).value.toString());assertEquals(ack.toString(),snapshot(key(note)).value.toString())
            assertEquals(0,snapshot(queueKey).value.length())
            val current=OperationDrafts.sources(own,::snapshot)
            assertEquals(4L,current.related.acknowledgedVersion)
            assertFalse(OperationDrafts.claim(pending.data,pending.queue,operation,ticket,grant(),related=current.related).claimed)
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(mapOf(key() to before.stamp,queueKey to "")+current.expected,writes,::legacy,{true}){key,bytes->if(key==queueKey)error("Interrupted queue write") else bytes}}
            assertEquals(own.toString(),snapshot(key()).value.toString());assertEquals(ack.toString(),snapshot(key(note)).value.toString())
        }
    }
    @Test fun bundledTaskProgressCannotBypassDedicatedStorageWhileHostedLegacyAndOtherActionsRemainAvailable() {
        for(kind in listOf("cmd_task","cmd_op_task_progress")) {
            assertFalse(PhoneForms.legacyCommandAllowed(kind,true));assertTrue(PhoneForms.legacyCommandAllowed(kind,false))
        }
        assertFalse(PhoneForms.legacyCommandAllowed("cmd_snag",true));assertFalse(PhoneForms.legacyCommandAllowed("cmd_snag",false))
        assertFalse(PhoneForms.legacyCommandAllowed("cmd_stock",true));assertFalse(PhoneForms.legacyCommandAllowed("cmd_stock",false))
        for(kind in listOf("cmd_op_save_project_tasks","cmd_op_dependency_add","cmd_op_dependency_remove")) {
            assertFalse(PhoneForms.legacyCommandAllowed(kind,true));assertFalse(PhoneForms.legacyCommandAllowed(kind,false))
        }
        val old=JSONObject().put("row",JSONObject().put("body",JSONObject().put("scope",owner).put("kind","cmd_task")
            .put("fields",JSONObject().put("payload",JSONObject().put("kind","task").put("id",id).put("version",3).toString()))))
        assertTrue(OperationCommands.legacy(old,owner,id,progress));assertTrue(OperationCommands.legacy(old,owner,id,note))
    }
}
