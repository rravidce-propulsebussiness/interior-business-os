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
class ProjectStageLifecycleDraftsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val project="33333333-3333-4333-8333-333333333333"
    private val stage="44444444-4444-4444-8444-444444444444"
    private val operation="55555555-5555-4555-8555-555555555555"
    private val claim="66666666-6666-4666-8666-666666666666"
    private val request="77777777-7777-4777-8777-777777777777"
    private val menu="a".repeat(64)
    private val target=ProjectStageLifecycleSources.Target(project,stage,"Foundation",stage+":"+"a".repeat(32),0,"not_started")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun key(selected:ProjectStageLifecycleSources.Target=target)=ProjectStageLifecycleDrafts.key(owner,menu,selected)
    private fun grant(selected:ProjectStageLifecycleSources.Target=target)=ProjectStageLifecycleSources.Grant(selected,true,
        ProjectStageLifecycleSources.actions.filter {ProjectStageLifecycleCommands.resultingStatus(selected.status,it)!=null}.toSet())
    private fun raw(action:String="start")=JSONObject().put("action",action)
    private fun data(selected:ProjectStageLifecycleSources.Target=target)=ProjectStageLifecycleDrafts.document(owner,menu,selected,JSONObject())
    private fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),selected:ProjectStageLifecycleSources.Target=target)=ProjectStageLifecycleDrafts.evidence(data,queue,selected)
    private fun token(data:JSONObject,selected:ProjectStageLifecycleSources.Target=target,queue:JSONObject=JSONObject(),access:ProjectStageLifecycleSources.Grant=grant(selected))=
        ProjectStageLifecycleDrafts.token(key(selected),selected,data,access,evidence(data,queue,selected))
    private fun saved(selected:ProjectStageLifecycleSources.Target=target,values:JSONObject=raw()):JSONObject {
        val source=data(selected)
        return ProjectStageLifecycleDrafts.save(key(selected),selected,source,grant(selected),evidence(source,selected=selected),token(source,selected),values)
    }
    private fun pending(selected:ProjectStageLifecycleSources.Target=target,values:JSONObject=raw(),uuid:String=operation,queue:JSONObject=JSONObject()):ProjectStageLifecycleDrafts.Submission {
        val source=saved(selected,values)
        return ProjectStageLifecycleDrafts.submit(key(selected),selected,source,grant(selected),token(source,selected,queue),uuid,queue)
    }
    private fun receipt(selected:ProjectStageLifecycleSources.Target=target,action:String="start",uuid:String=operation)=JSONObject().put("ok",true)
        .put("operation","stage_execution").put("projectId",selected.projectId).put("stageId",selected.stageId).put("action",action)
        .put("context",selected.context).put("version",selected.version+1).put("status",ProjectStageLifecycleCommands.resultingStatus(selected.status,action)).put("submissionId",uuid)
    private fun sending(selected:ProjectStageLifecycleSources.Target=target):ProjectStageLifecycleDrafts.Transition {
        val pending=pending(selected)
        return ProjectStageLifecycleDrafts.claim(pending.data,pending.queue,operation,claim,grant(selected))
    }
    private fun done(selected:ProjectStageLifecycleSources.Target=target):ProjectStageLifecycleDrafts.Transition {
        val sending=sending(selected)
        return ProjectStageLifecycleDrafts.resolve(sending.data,sending.queue,operation,claim,receipt(selected))
    }
    private fun stamps(selected:ProjectStageLifecycleSources.Target=target)=linkedMapOf(key(selected) to "b".repeat(64),
        EditorRecovery.store(owner,menu) to "c".repeat(64),
        "editor:$owner:$menu:quotation-options:module:projects" to "d".repeat(64),
        "editor:$owner:$menu:quotation-options:module:project-workspaces:$project" to "e".repeat(64))

    @Test fun savingAnUnfinishedChoiceCreatesNoCommandAndDoesNotChangeAnotherStage() {
        val other=target.copy(stageId=request,title="Other stage")
        val first=saved(values=raw(""));val second=saved(other)
        val oldToken=token(first)
        val changed=ProjectStageLifecycleDrafts.save(key(),target,first,grant(),evidence(first),oldToken,raw())
        assertEquals("",first.getJSONObject("slot").getJSONObject("values").getString("action"))
        assertEquals("start",changed.getJSONObject("slot").getJSONObject("values").getString("action"))
        assertFalse(changed.getJSONObject("slot").has("submission"));assertFalse(second.getJSONObject("slot").has("submission"))
        assertNotEquals(key(),key(other))
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.save(key(),target,changed,grant(),evidence(changed),oldToken,raw("pause"))}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.submit(key(),target,first,grant(),token(first),operation,JSONObject())}
    }
    @Test fun currentVersionContextTitleStatusCapabilityAndOwnerGenerationArePinned() {
        val source=saved();val before=source.toString();val reviewed=token(source)
        for(access in listOf(grant(target.copy(version=1)),grant(target.copy(context=request+":"+"b".repeat(32))),
            grant(target.copy(title="Renamed foundation")),grant(target.copy(status="in_progress")),grant().copy(submit=false),grant().copy(actions=emptySet()))) {
            val shown=ProjectStageLifecycleDrafts.view(key(),target,source,access,evidence(source))
            assertTrue(shown.getBoolean("conflict"));assertEquals(target.publicJson().toString(),shown.getJSONObject("target").toString())
            assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.save(key(),target,source,access,evidence(source),reviewed,raw("pause"))}
        }
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.document("$claim:${owner.substringAfter(':')}",menu,target,source)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.document(owner,"c".repeat(64),target,source)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.document(owner,menu,target.copy(stageId=request),source)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.token(key().replace(menu,"c".repeat(64)),target,source,grant(),evidence(source))}
        assertEquals(before,source.toString())
    }
    @Test fun submissionRetainsOneExactCommandAndOnlyItsOriginalOperationIdCanRepeat() {
        val source=saved();val reviewed=token(source)
        val pending=ProjectStageLifecycleDrafts.submit(key(),target,source,grant(),reviewed,operation,JSONObject())
        assertTrue(ProjectStageLifecycleDrafts.ready(pending.row));assertTrue(DocumentSync.ready(pending.row))
        assertEquals(raw().toString(),pending.data.getJSONObject("slot").getJSONObject("values").toString())
        assertEquals(target.publicJson().toString(),pending.row.getJSONObject("input").getJSONObject("target").toString())
        val again=ProjectStageLifecycleDrafts.submit(key(),target,pending.data,grant(),reviewed,operation,pending.queue)
        assertTrue(again.already);assertEquals(1,again.queue.getJSONArray("rows").length())
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.submit(key(),target,pending.data,grant(),reviewed,request,pending.queue)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.submit(key(),target,pending.data,grant(),"stale",operation,pending.queue)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.save(key(),target,pending.data,grant(),evidence(pending.data),token(pending.data),raw("pause"))}
    }
    @Test fun allSixActionsRequireTheirCanonicalTransitionAndCurrentExplicitGrant() {
        for((status,action,next) in listOf(Triple("not_started","start","in_progress"),Triple("in_progress","pause","on_hold"),
            Triple("on_hold","resume","in_progress"),Triple("in_progress","submit_for_qc","ready_for_qc"),
            Triple("ready_for_qc","reopen","in_progress"),Triple("in_progress","mark_complete","completed"))) {
            val selected=target.copy(status=status);val source=saved(selected,raw(action));val access=grant(selected).copy(actions=setOf(action))
            val submitted=ProjectStageLifecycleDrafts.submit(key(selected),selected,source,access,token(source,selected,access=access),operation,JSONObject())
            assertTrue(ProjectStageLifecycleCommands.valid(submitted.row.getJSONObject("input")))
            assertEquals(next,receipt(selected,action).getString("status"))
            val revoked=access.copy(actions=emptySet())
            assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.submit(key(selected),selected,source,revoked,token(source,selected,access=revoked),operation,JSONObject())}
        }
        for(status in listOf("completed","certified"))for(action in ProjectStageLifecycleSources.actions)
            assertThrows(Exception::class.java) {ProjectStageLifecycleCommands.derive(target.copy(status=status),raw(action))}
        assertThrows(Exception::class.java) {ProjectStageLifecycleCommands.derive(target,raw("mark_complete"))}
        for(values in listOf(raw("unexpected"),JSONObject(),raw().put("note","Unsupported note"),JSONObject().put("action",true)))
            assertThrows(Exception::class.java) {ProjectStageLifecycleCommands.validateValues(values)}
    }
    @Test fun exactReceiptIncludesSubmissionActionContextStatusAndOnlyTheNextIntegerRevision() {
        val sending=sending();val original=sending.row.getJSONObject("input").toString()
        val bad=listOf(JSONObject(),JSONObject().put("ok",true),receipt().put("operation","schedule"),receipt().put("projectId",stage),
            receipt().put("stageId",project),receipt().put("action","resume"),receipt().put("context",request+":"+"a".repeat(32)),
            receipt().put("version",2),receipt().put("version","1"),receipt().put("version",1.0),receipt().put("status","completed"),
            receipt().put("submissionId",request),receipt().put("extra",true))
        for(result in bad) {
            val held=ProjectStageLifecycleDrafts.resolve(sending.data,sending.queue,operation,claim,result)
            assertFalse(held.acknowledged);assertEquals("review",held.row.getString("state"));assertEquals(original,held.row.getJSONObject("input").toString())
            assertEquals(raw().toString(),held.data.getJSONObject("slot").getJSONObject("values").toString())
            assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.claim(held.data,held.queue,operation,request,grant())}
        }
        val done=ProjectStageLifecycleDrafts.resolve(sending.data,sending.queue,operation,claim,receipt())
        assertTrue(done.acknowledged);assertEquals(1L,done.data.getLong("acknowledgedVersion"));assertEquals(target.context,done.data.getString("acknowledgedContext"))
        assertEquals(receipt().toString(),done.row.getJSONObject("receipt").toString());assertEquals(original,done.row.getJSONObject("input").toString())
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.resolve(sending.data,sending.queue,operation,request,receipt())}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.resolve(done.data,done.queue,operation,claim,receipt())}
    }
    @Test fun claimRechecksPermissionContextStatusAndExactOriginalPayload() {
        val pending=pending()
        for(access in listOf(grant().copy(submit=false),grant().copy(actions=emptySet()),grant(target.copy(version=1)),
            grant(target.copy(context=request+":"+"a".repeat(32))),grant(target.copy(status="in_progress")),grant(target.copy(title="Renamed")))) {
            val held=ProjectStageLifecycleDrafts.claim(pending.data,pending.queue,operation,claim,access)
            assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertFalse(held.row.has("claim"))
            assertFalse(ProjectStageLifecycleDrafts.receiptReady(held.row));assertEquals(pending.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
        }
        val altered=copy(pending.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("input").getJSONObject("values").put("action","pause")}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.claim(pending.data,altered,operation,claim,grant())}
    }
    @Test fun sameStageAndAnyUncertainProjectCommandHoldWhileIndependentPendingStagesDoNot() {
        val pending=pending();val earlier=copy(pending.row).put("key",request)
        assertTrue(ProjectStageLifecycleCommands.evidence(JSONObject().put("rows",JSONArray().put(earlier)),target).pending)
        val recreated=copy(earlier).apply {getJSONObject("input").getJSONObject("target").put("context",request+":"+"b".repeat(32))}
        assertTrue(ProjectStageLifecycleCommands.evidence(JSONObject().put("rows",JSONArray().put(recreated)),target).pending)
        val different=copy(earlier).apply {getJSONObject("input").getJSONObject("target").put("stageId",claim)}
        assertFalse(ProjectStageLifecycleCommands.evidence(JSONObject().put("rows",JSONArray().put(different)),target).pending)
        for(state in listOf("sending","review"))assertTrue(ProjectStageLifecycleCommands.evidence(JSONObject().put("rows",JSONArray().put(copy(different).put("state",state))),target).pending)
        val gate=JSONObject().put("key",request).put("kind","site").put("state","review").put("input",JSONObject().put("projectId",project).put("operation","gate_add"))
        assertTrue(ProjectStageLifecycleCommands.evidence(JSONObject().put("rows",JSONArray().put(gate)),target).pending)
        assertFalse(ProjectStageLifecycleCommands.evidence(JSONObject().put("rows",JSONArray().put(gate.put("state","pending"))),target).pending)
    }
    @Test fun genericStoreCannotCreateMutateDeleteRearmOrResolveTheNativeCommand() {
        val pending=pending();val unmarked=copy(pending.row).apply {remove("projectStageLifecycle")}
        val unrelated=JSONObject().put("key",operation).put("kind","crm").put("state","draft").put("input",JSONObject())
        for(bundled in listOf(true,false))for(row in listOf(pending.row,unmarked)) {
            assertThrows(Exception::class.java) {DocumentSync.resolve(copy(row),receipt())}
            assertThrows(Exception::class.java) {ProjectStageLifecycleCommands.merge(JSONArray(),JSONArray().put(row),{true},bundled)}
            assertThrows(Exception::class.java) {ProjectStageLifecycleCommands.merge(JSONArray().put(unrelated),JSONArray().put(row),{true},bundled)}
            for(state in listOf("sending","review","done"))assertThrows(Exception::class.java) {
                ProjectStageLifecycleCommands.merge(JSONArray().put(row),JSONArray().put(copy(row).put("state",state)),{true},bundled)
            }
            assertEquals(row.toString(),ProjectStageLifecycleCommands.merge(JSONArray().put(row),JSONArray(),{true},bundled).getJSONObject(0).toString())
            for(state in listOf("sending","review"))assertThrows(Exception::class.java) {
                ProjectStageLifecycleCommands.merge(JSONArray().put(copy(row).put("state",state)),JSONArray().put(row),{true},bundled)
            }
        }
        assertFalse(DocumentSync.ready(unmarked))
    }
    @Test fun lostResponseReceiptLookupDoesNotClaimRearmOrChangeRawInputOnWrongEvidence() {
        val sending=sending();val proof=ProjectStageLifecycleDrafts.prepareReceipt(sending.data,sending.queue,operation,stamps()).getString("receiptProof")
        for(result in listOf(JSONObject(),receipt().put("submissionId",request),receipt().put("context",request+":"+"b".repeat(32)))) {
            val priorData=sending.data.toString();val priorQueue=sending.queue.toString()
            val checked=ProjectStageLifecycleDrafts.reconcile(sending.data,sending.queue,operation,proof,result,stamps())
            assertFalse(checked.acknowledged);assertEquals(priorData,checked.data.toString());assertEquals(priorQueue,checked.queue.toString())
        }
        val checked=ProjectStageLifecycleDrafts.reconcile(sending.data,sending.queue,operation,proof,receipt(),stamps())
        assertTrue(checked.acknowledged);assertEquals("done",checked.row.getString("state"));assertEquals(sending.row.getJSONObject("input").toString(),checked.row.getJSONObject("input").toString())
        for(changed in stamps().keys)assertThrows(Exception::class.java) {
            ProjectStageLifecycleDrafts.reconcile(sending.data,sending.queue,operation,proof,receipt(),stamps()+mapOf(changed to "f".repeat(64)))
        }
        val held=ProjectStageLifecycleDrafts.resolve(sending.data,sending.queue,operation,claim,JSONObject())
        val heldProof=ProjectStageLifecycleDrafts.prepareReceipt(held.data,held.queue,operation,stamps()).getString("receiptProof")
        assertTrue(ProjectStageLifecycleDrafts.reconcile(held.data,held.queue,operation,heldProof,receipt(),stamps()).acknowledged)
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.prepareReceipt(pending().data,pending().queue,operation,stamps())}
    }
    @Test fun acknowledgedRestartArchivesReceiptAndOriginalChoiceButAlwaysStartsBlank() {
        val done=done();val current=target.copy(version=1,status="in_progress");val access=grant(current);val evidence=evidence(done.data,done.queue,current)
        val seed=ProjectStageLifecycleSources.seed();val shown=ProjectStageLifecycleDrafts.view(key(),current,done.data,access,evidence)
        assertTrue(shown.getBoolean("canStartCurrent"));assertFalse(shown.getBoolean("canStartFresh"))
        val next=ProjectStageLifecycleDrafts.restart(key(),current,done.data,access,evidence,shown.getString("token"),request,seed,seed,false)
        val archive=requireNotNull(next.archive)
        ProjectStageLifecycleDrafts.confirmArchive(key(),current,next.data,access,evidence,shown.getString("token"),next.archiveId,archive,false)
        val meta=next.data.getJSONObject("archives").getJSONObject(next.archiveId)
        val item=ProjectStageLifecycleDrafts.historyItem(next.data,next.archiveId,meta,archive)
        assertEquals("done",item.getString("status"));assertEquals(raw().toString(),item.getJSONObject("values").toString())
        assertEquals(target.publicJson().toString(),item.getJSONObject("target").toString())
        assertEquals(receipt().toString(),JSONObject(archive.getString("raw")).getJSONObject("submission").getJSONObject("receipt").toString())
        assertEquals("",next.data.getJSONObject("slot").getJSONObject("values").getString("action"));assertFalse(next.data.getJSONObject("slot").has("submission"))
        assertEquals(1,done.queue.getJSONArray("rows").length())
        assertTrue(ProjectStageLifecycleDrafts.restart(key(),current,next.data,access,evidence,shown.getString("token"),request,seed,seed,false).already)
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.restart(key(),current,done.data,access,evidence,shown.getString("token"),request,raw("pause"),raw("pause"),false)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.historyItem(next.data,next.archiveId,meta,copy(archive).put("owner","$claim:${owner.substringAfter(':')}"))}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.historyItem(next.data,next.archiveId,copy(meta).put("context",request+":"+"a".repeat(32)),archive)}
    }
    @Test fun unsentEarlierContextCanExplicitlyArchiveWithoutCopyingItsActionOrQueueing() {
        val old=saved(values=raw(""));val current=target.copy(version=2,title="Revised scope foundation");val access=grant(current);val evidence=evidence(old,selected=current)
        val shown=ProjectStageLifecycleDrafts.view(key(),current,old,access,evidence);val seed=ProjectStageLifecycleSources.seed()
        assertTrue(shown.getBoolean("canStartFresh"));assertTrue(shown.getBoolean("conflict"))
        val next=ProjectStageLifecycleDrafts.restart(key(),current,old,access,evidence,shown.getString("token"),request,seed,seed,true)
        val item=ProjectStageLifecycleDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),requireNotNull(next.archive))
        assertEquals("draft",item.getString("status"));assertEquals("",item.getJSONObject("values").getString("action"))
        assertFalse(next.data.getJSONObject("slot").has("submission"));assertEquals(current.publicJson().toString(),ProjectStageLifecycleDrafts.view(key(),current,next.data,access,evidence).getJSONObject("target").toString())
        assertFalse(ProjectStageLifecycleDrafts.canStart(old,target,grant(),evidence,true))
        for(value in listOf<Any>(JSONObject.NULL,"unknown",JSONObject().put("phase","review").put("key",operation)))
            assertFalse(ProjectStageLifecycleDrafts.canStart(copy(old).apply {getJSONObject("slot").put("submission",value)},current,access,evidence,true))
    }
    @Test fun acknowledgementHighWaterBelongsToItsContextAndCannotBlockRecreatedStageVersionZero() {
        val old=target.copy(version=30);val done=done(old)
        val current=target.copy(context=request+":"+"b".repeat(32));val access=grant(current)
        val proof=evidence(done.data,done.queue,current);assertEquals(0L,proof.acknowledgedVersion)
        assertTrue(ProjectStageLifecycleDrafts.canStart(done.data,current,access,proof,false))
        val shown=ProjectStageLifecycleDrafts.view(key(),current,done.data,access,proof);val seed=ProjectStageLifecycleSources.seed()
        val next=ProjectStageLifecycleDrafts.restart(key(),current,done.data,access,proof,shown.getString("token"),request,seed,seed,false)
        assertEquals(0L,next.data.getJSONObject("slot").getJSONObject("target").getLong("version"))
        val sameContext=old.copy(version=30,status="in_progress")
        assertFalse(ProjectStageLifecycleDrafts.canStart(done.data,sameContext,grant(sameContext),evidence(done.data,selected=sameContext),false))
        val uncertain=sending(old)
        assertFalse(ProjectStageLifecycleDrafts.canStart(uncertain.data,current,access,evidence(uncertain.data,selected=current),false))
        assertFalse(ProjectStageLifecycleDrafts.canStart(uncertain.data,current,access,evidence(uncertain.data,selected=current),true))
    }
    @Test fun maximumIntegerRevisionAcknowledgesOnceAndCannotQueuePastFinalVersion() {
        val maximum=target.copy(version=ProjectStageLifecycleSources.MAX_VERSION-1);val done=done(maximum)
        assertEquals(ProjectStageLifecycleSources.MAX_VERSION,done.row.getLong("acknowledgedVersion"))
        val current=maximum.copy(version=ProjectStageLifecycleSources.MAX_VERSION,status="in_progress")
        val view=ProjectStageLifecycleDrafts.view(key(),current,done.data,grant(current),evidence(done.data,selected=current))
        assertTrue(view.getBoolean("conflict"));assertFalse(view.getBoolean("canStartCurrent"));assertFalse(view.getBoolean("canStartFresh"))
        assertThrows(Exception::class.java) {ProjectStageLifecycleCommands.derive(current,raw("pause"))}
    }
    @Test fun dedicatedEnvelopesNeverFallBackToTheGenericSiteKind() {
        val input=pending().row.getJSONObject("input")
        assertEquals("project-stage-lifecycle",ProjectStageLifecycleCommands.envelope(owner,input,operation,false).getString("kind"))
        assertEquals("project-stage-lifecycle-receipt",ProjectStageLifecycleCommands.envelope(owner,input,operation,true).getString("kind"))
        assertThrows(Exception::class.java) {ProjectStageLifecycleCommands.envelope(stage,input,operation,false)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleCommands.envelope(owner,input,"invented",true)}
    }
    @Test fun sourceQueueAndArchiveRollbackTogetherWhenStorageOrCurrentGrantChanges() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"lifecycle-cas-${UUID.randomUUID()}.sqlite")
        fun legacy(id:String)=AtomicFile(File(app.noBackupFilesDir,"lifecycle-cas-${LocalWork.digest(id)}.legacy"))
        WorkspaceDb(app,path).use {db ->
            val other=target.copy(stageId=request,title="Other stage");val queueKey=EditorRecovery.store(owner,menu)
            val source=saved();val queue=JSONObject().put("rows",JSONArray());val unrelated=saved(other,raw(""))
            for((id,value) in mapOf(key() to source,key(other) to unrelated,queueKey to queue))db.saveJson(id,legacy(id),value){_,bytes->bytes}
            fun snapshot(id:String)=db.editorSnapshot(id,legacy(id)){_,bytes->bytes}
            val before=snapshot(key());val queued=snapshot(queueKey);val independent=snapshot(key(other))
            val current=target.copy(version=1);val access=grant(current);val proof=evidence(source,queue,current);val seed=ProjectStageLifecycleSources.seed()
            val next=ProjectStageLifecycleDrafts.restart(key(),current,source,access,proof,ProjectStageLifecycleDrafts.token(key(),current,source,access,proof),request,seed,seed,true)
            val archiveKey="${key()}:archive:${next.archiveId}";val expected=mapOf(key() to before.stamp,queueKey to queued.stamp,archiveKey to "")
            val values=linkedMapOf(key() to next.data,archiveKey to requireNotNull(next.archive))
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(expected,values,::legacy,{true}){id,bytes->if(id==archiveKey)error("Full disk") else bytes}}
            assertEquals(before.stamp,snapshot(key()).stamp);assertEquals("",snapshot(archiveKey).stamp);assertEquals(independent.stamp,snapshot(key(other)).stamp)
            var checks=0
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(expected,values,::legacy,{++checks==1}){_,bytes->bytes}}
            assertEquals(before.stamp,snapshot(key()).stamp);assertEquals("",snapshot(archiveKey).stamp)
            db.saveJson(queueKey,legacy(queueKey),JSONObject().put("rows",JSONArray()).put("version",1)){_,bytes->bytes}
            assertFalse(db.editorTransaction(expected,values,::legacy,{true}){_,bytes->bytes})
            assertEquals(before.stamp,snapshot(key()).stamp);assertEquals(independent.stamp,snapshot(key(other)).stamp)
        }
    }
}
