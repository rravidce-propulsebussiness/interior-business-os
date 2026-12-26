package com.propulse.businessos.hybrid

import android.app.Application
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
class ProjectScheduleReceiptsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val project="33333333-3333-4333-8333-333333333333"
    private val stage="44444444-4444-4444-8444-444444444444"
    private val operation="55555555-5555-4555-8555-555555555555"
    private val claim="66666666-6666-4666-8666-666666666666"
    private val menu="a".repeat(64)
    private val target=ProjectScheduleSources.Target(project,stage,"work",0,"Foundation work",0)
    private val storage=ProjectScheduleDrafts.key(owner,menu,target)
    private val queueKey=EditorRecovery.store(owner,menu)
    private val base="$queueKey:quotation-options"
    private val directoryKey="$base:module:projects"
    private val projectKey="$base:module:project-workspaces:$project"
    private val stamps=linkedMapOf(storage to "b".repeat(64),queueKey to "c".repeat(64),directoryKey to "d".repeat(64),projectKey to "e".repeat(64))
    private val now=10000L
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun raw()=JSONObject().put("form",JSONObject().put("planned_start","2027-03-03").put("planned_finish","2027-03-05").put("note","  Original note\n保留  "))
    private fun pending():ProjectScheduleDrafts.Submission {
        val data=ProjectScheduleDrafts.document(owner,menu,target,JSONObject());val grant=ProjectScheduleSources.Grant(target,true)
        val empty=ProjectScheduleDrafts.evidence(data,JSONObject(),target)
        val saved=ProjectScheduleDrafts.save(storage,target,data,grant,empty,ProjectScheduleDrafts.token(storage,target,data,grant,empty),raw())
        return ProjectScheduleDrafts.submit(storage,target,saved,grant,ProjectScheduleDrafts.token(storage,target,saved,grant,empty),operation,JSONObject())
    }
    private fun sending():ProjectScheduleDrafts.Transition {
        val prior=pending();return ProjectScheduleDrafts.claim(prior.data,prior.queue,operation,claim,ProjectScheduleSources.Grant(target,true))
    }
    private fun uncertain():ProjectScheduleDrafts.Transition {
        val prior=sending();return ProjectScheduleDrafts.resolve(prior.data,prior.queue,operation,claim,JSONObject())
    }
    private fun receipt()=JSONObject().put("ok",true).put("operation","schedule").put("projectId",project).put("stageId",stage)
        .put("kind","work").put("index",0).put("version",1)
    private fun proof(data:JSONObject,queue:JSONObject,expected:Map<String,String> = stamps)=
        ProjectScheduleDrafts.prepareReceipt(data,queue,operation,expected).getString("receiptProof")
    private fun projectHeader()=JSONObject().put("module","project-workspaces:$project").put("mobileScope",owner).put("version","b".repeat(64))
        .put("verified",now).put("leaseMs",OfflineGrant.DAY).put("projectAccess",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':')))
    private fun directoryHeader()=JSONObject().put("module","projects").put("mobileScope",owner).put("version","c".repeat(64))
        .put("verified",now).put("leaseMs",7*OfflineGrant.DAY).put("directoryIds",JSONArray().put(project))

    @Test fun distinctWireKindsCannotTurnAnOldServerReceiptProbeIntoAScheduleMutation() {
        val input=pending().row.getJSONObject("input")
        val first=ProjectScheduleCommands.envelope(owner,input,operation,false)
        val lookup=ProjectScheduleCommands.envelope(owner,input,operation,true)
        assertEquals("project-schedule",first.getString("kind"));assertEquals("project-schedule-receipt",lookup.getString("kind"))
        for(envelope in listOf(first,lookup)) {
            assertEquals(setOf("owner","kind","input","submissionId"),envelope.keys().asSequence().toSet())
            assertEquals(owner,envelope.getString("owner"));assertEquals(operation,envelope.getString("submissionId"))
            assertEquals(input.toString(),envelope.getJSONObject("input").toString());assertFalse(envelope.has("receiptOnly"))
        }
        assertThrows(Exception::class.java) {ProjectScheduleCommands.envelope(owner,input,"new-id",true)}
    }
    @Test fun onlyANewSuccessfulDurableClaimRecordsReceiptSupportInBothOriginals() {
        val prior=pending();assertFalse(prior.row.getJSONObject("projectSchedule").has("receiptVersion"))
        val held=ProjectScheduleDrafts.claim(prior.data,prior.queue,operation,claim,ProjectScheduleSources.Grant(target,false))
        assertFalse(held.claimed);assertFalse(ProjectScheduleDrafts.receiptReady(held.row))
        val claimed=sending();assertTrue(ProjectScheduleDrafts.receiptReady(claimed.row))
        assertEquals(1,claimed.data.getJSONObject("slot").getJSONObject("submission").getInt("receiptVersion"))
        assertEquals(prior.row.getJSONObject("input").toString(),claimed.row.getJSONObject("input").toString())
        val oldData=copy(claimed.data).apply {getJSONObject("slot").getJSONObject("submission").remove("receiptVersion")}
        val oldQueue=copy(claimed.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("projectSchedule").remove("receiptVersion")}
        assertFalse(ProjectScheduleDrafts.receiptReady(oldQueue.getJSONArray("rows").getJSONObject(0)))
        assertThrows(Exception::class.java) {proof(oldData,oldQueue)}
        assertThrows(Exception::class.java) {proof(oldData,claimed.queue)}
    }
    @Test fun aLostResponseCanOnlyRetireTheExactOriginalWithItsReceiptAndRetainsDurableEvidence() {
        val held=uncertain();val beforeData=held.data.toString();val beforeQueue=held.queue.toString()
        val prepared=proof(held.data,held.queue)
        assertEquals(beforeData,held.data.toString());assertEquals(beforeQueue,held.queue.toString())
        val done=ProjectScheduleDrafts.reconcile(held.data,held.queue,operation,prepared,receipt(),stamps)
        assertTrue(done.acknowledged);assertEquals("done",done.row.getString("state"));assertFalse(done.row.has("claim"));assertFalse(done.row.has("error"))
        assertEquals(held.row.getJSONObject("input").toString(),done.row.getJSONObject("input").toString())
        assertEquals(raw().toString(),done.data.getJSONObject("slot").getJSONObject("values").toString())
        assertEquals(1L,ProjectScheduleDrafts.evidence(done.data,JSONObject(),target).acknowledgedVersion)
        assertThrows(Exception::class.java) {proof(done.data,done.queue)}
        val current=target.copy(version=1);val grant=ProjectScheduleSources.Grant(current,true)
        assertTrue(ProjectScheduleDrafts.canStart(done.data,current,grant,ProjectScheduleDrafts.evidence(done.data,JSONObject(),current),false))
    }
    @Test fun aProcessDeathAfterClaimCanReconcileSendingWithoutClaimingOrRearmingIt() {
        val held=sending();val prepared=proof(held.data,held.queue)
        val done=ProjectScheduleDrafts.reconcile(held.data,held.queue,operation,prepared,receipt(),stamps)
        assertTrue(done.acknowledged);assertFalse(done.row.has("claim"));assertFalse(ProjectScheduleDrafts.ready(done.row))
        assertEquals(held.data.getJSONObject("slot").getString("epoch"),done.data.getJSONObject("slot").getString("epoch"))
    }
    @Test fun missingWrongAndMalformedReceiptsLeaveEveryOriginalByteAndPhaseUnchanged() {
        for(held in listOf(sending(),uncertain())) {
            val prepared=proof(held.data,held.queue);val data=held.data.toString();val queue=held.queue.toString()
            for(result in listOf(JSONObject(),JSONObject().put("ok",false).put("message","Not found"),receipt().put("projectId",stage),
                receipt().put("stageId",project),receipt().put("kind","check"),receipt().put("index",1),receipt().put("version",2),
                receipt().put("version","1"),receipt().put("ok","true"),receipt().put("extra",true))) {
                val miss=ProjectScheduleDrafts.reconcile(held.data,held.queue,operation,prepared,result,stamps)
                assertFalse(miss.acknowledged);assertEquals(data,miss.data.toString());assertEquals(queue,miss.queue.toString())
                assertEquals(prepared,proof(miss.data,miss.queue));assertFalse(ProjectScheduleDrafts.ready(miss.row))
            }
        }
    }
    @Test fun theReviewedProofPinsSourceQueueAndBothReadGrantStamps() {
        val held=uncertain();val prepared=proof(held.data,held.queue)
        for(key in stamps.keys) {
            val changed=stamps+mapOf(key to "f".repeat(64))
            assertThrows(Exception::class.java) {ProjectScheduleDrafts.reconcile(held.data,held.queue,operation,prepared,receipt(),changed)}
        }
        for(missing in stamps.keys)assertThrows(Exception::class.java) {proof(held.data,held.queue,stamps.filterKeys {it!=missing})}
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.reconcile(held.data,held.queue,operation,"0".repeat(64),receipt(),stamps)}
        val foreign=copy(held.data).put("owner","$claim:${owner.substringAfter(':')}")
        assertThrows(Exception::class.java) {proof(foreign,held.queue)}
        assertThrows(Exception::class.java) {proof(copy(held.data).put("menu","f".repeat(64)),held.queue)}
    }
    @Test fun retainedInputEpochAndSubmissionSupportCannotBeReplacedDuringInspection() {
        val held=uncertain()
        val rawChanged=copy(held.data).apply {getJSONObject("slot").getJSONObject("values").getJSONObject("form").put("note","Replacement")}
        val epochChanged=copy(held.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("projectSchedule").put("epoch",claim)}
        val inputChanged=copy(held.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("input").getJSONObject("values").put("note","Replacement")}
        assertThrows(Exception::class.java) {proof(rawChanged,held.queue)}
        assertThrows(Exception::class.java) {proof(held.data,epochChanged)}
        assertThrows(Exception::class.java) {proof(held.data,inputChanged)}
        val mismatched=copy(held.data).apply {getJSONObject("slot").getJSONObject("submission").put("phase","sending")}
        assertThrows(Exception::class.java) {proof(mismatched,held.queue)}
    }
    @Test fun projectReadAuthorizationDoesNotRequireTheOldItemOrPlanningWritePermission() {
        val directory=directoryHeader();val header=projectHeader()
        assertTrue(ProjectScheduleSources.projectMember(directory,owner,project,now))
        assertTrue(ProjectScheduleSources.readable(header,owner,project,now,true))
        header.put("projectAccess",header.getJSONObject("projectAccess").put("schedule",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",false)))
        header.put("scheduleMembers",JSONArray())
        assertTrue(ProjectScheduleSources.readable(header,owner,project,now,true))
        assertNull(ProjectScheduleSources.grant(header,owner,project,target.id,now,true))
        for(bad in listOf(copy(header).put("mobileScope","$claim:${owner.substringAfter(':')}"),copy(header).put("verified",now-OfflineGrant.DAY),
            copy(header).put("verified",now+1),copy(header).put("leaseMs",2*OfflineGrant.DAY),copy(header).put("version","missing"),
            copy(header).apply {getJSONObject("projectAccess").put("organizationId",stage)}))assertFalse(ProjectScheduleSources.readable(bad,owner,project,now,true))
        assertFalse(ProjectScheduleSources.readable(header,owner,project,now,false))
        assertFalse(ProjectScheduleSources.projectMember(copy(directory).put("directoryIds",JSONArray()),owner,project,now))
        assertFalse(ProjectScheduleSources.projectMember(copy(directory).put("verified",now-7*OfflineGrant.DAY),owner,project,now))
    }
    @Test fun aBroadSitesGrantCannotReplaceProjectReadAccessForRemovedItemReceiptInspection() {
        val held=uncertain();val header=projectHeader();val pending=pending().row.put("key",claim)
        fun policy(current:JSONObject,member:Boolean=true)=EditorAccess.Policy(owner,menu,"session",now,true,
            {if(it=="sites")JSONObject().put("module","sites").put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now) else current},
            {JSONObject()},{JSONObject()},{false},{member},{false})
        assertTrue(policy(header).allows(held.row));assertFalse(policy(header).allows(pending))
        assertFalse(policy(JSONObject()).allows(held.row));assertFalse(policy(header,false).allows(held.row))
        val old=copy(held.row).apply {getJSONObject("projectSchedule").remove("receiptVersion")}
        assertFalse(policy(header).allows(old))
        val retained=ProjectScheduleCommands.merge(JSONArray().put(held.row).put(pending),JSONArray(),policy(header,false)::allows,true)
        assertEquals(2,retained.length())
    }
    @Test fun uncertainReceiptChecksAreBoundedAndRotateWithoutMakingUncertainRowsPending() {
        val held=uncertain();val all=JSONArray()
        repeat(7) {i->all.put(copy(held.row).put("key","55555555-5555-4555-8555-${i.toString().padStart(12,'0')}"))}
        val legacy=copy(held.row).apply {getJSONObject("projectSchedule").remove("receiptVersion")};all.put(legacy)
        val first=DocumentSync.receiptCandidates(all);assertEquals(4,first.size)
        val second=DocumentSync.receiptCandidates(all,first.last().getString("key"));assertEquals(4,second.size)
        assertEquals(7,(first+second).map {it.getString("key")}.toSet().size)
        assertFalse(DocumentSync.hasPending(all));assertTrue((first+second).all {it.getString("state")=="review"})
    }
    @Test fun moduleReadStampsOpenNoUnrelatedBodiesAndReceiptCommitRollsBackOnAnyRaceOrFailure() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"schedule-receipt-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"schedule-receipt-${LocalWork.digest(key)}.legacy"))
        WorkspaceDb(app,path).use {db->
            val held=uncertain()
            val projectData=JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
                .put("options",JSONObject().put("module","project-workspaces:$project").put("props",JSONObject().put("access",projectHeader().getJSONObject("projectAccess"))
                    .put("details",JSONArray().put(JSONObject().put("id",project).put("data",JSONObject().put("large","Unrelated project body"))))))
            val directory=JSONObject().put("mobileScope",owner).put("version","c".repeat(64)).put("verified",now).put("leaseMs",7*OfflineGrant.DAY)
                .put("options",JSONObject().put("module","projects").put("props",JSONObject().put("projects",JSONArray().put(JSONObject().put("id",project).put("name","Unrelated directory body")))))
            val values=linkedMapOf(storage to held.data,queueKey to held.queue,directoryKey to directory,projectKey to projectData)
            for((key,value) in values)db.saveJson(key,legacy(key),value){_,bytes->bytes}
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            fun expected()=values.keys.associateWith {snapshot(it).stamp}
            var opened=0
            val module=db.moduleSnapshot(projectKey,legacy(projectKey)){id,bytes->assertEquals(projectKey,id);opened++;bytes}
            assertEquals(1,opened);assertEquals(snapshot(projectKey).stamp,module.stamp);assertFalse(module.value.has("details"))
            opened=0
            val membership=db.moduleSnapshot(directoryKey,legacy(directoryKey)){id,bytes->assertEquals(directoryKey,id);opened++;bytes}
            assertEquals(1,opened);assertEquals(snapshot(directoryKey).stamp,membership.stamp)
            assertTrue(ProjectScheduleSources.projectMember(membership.value,owner,project,now))
            for(changed in values.keys) {
                val before=expected();val current=snapshot(storage).value;val queued=snapshot(queueKey).value
                val next=ProjectScheduleDrafts.reconcile(current,queued,operation,proof(current,queued,before),receipt(),before)
                db.saveJson(changed,legacy(changed),snapshot(changed).value.put("race",UUID.randomUUID().toString())){_,bytes->bytes}
                val afterRace=expected()
                assertFalse(db.editorTransaction(before,mapOf(storage to next.data,queueKey to next.queue),::legacy,{true}){_,bytes->bytes})
                assertEquals(afterRace,expected())
            }
            val before=expected();val current=snapshot(storage).value;val queued=snapshot(queueKey).value
            val next=ProjectScheduleDrafts.reconcile(current,queued,operation,proof(current,queued,before),receipt(),before)
            val writes=linkedMapOf(storage to next.data,queueKey to next.queue)
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(before,writes,::legacy,{true}){id,bytes->if(id==queueKey)error("Full disk") else bytes}}
            assertEquals(before,expected())
            var checks=0
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(before,writes,::legacy,{++checks==1}){_,bytes->bytes}}
            assertEquals(before,expected())
            assertTrue(db.editorTransaction(before,writes,::legacy,{true}){_,bytes->bytes})
            assertEquals("done",snapshot(queueKey).value.getJSONArray("rows").getJSONObject(0).getString("state"))
            assertEquals(raw().toString(),snapshot(storage).value.getJSONObject("slot").getJSONObject("values").toString())
        }
    }
}
