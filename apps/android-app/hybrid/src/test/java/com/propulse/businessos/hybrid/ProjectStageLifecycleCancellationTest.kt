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

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectStageLifecycleCancellationTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val project="33333333-3333-4333-8333-333333333333"
    private val stage="44444444-4444-4444-8444-444444444444"
    private val operation="55555555-5555-4555-8555-555555555555"
    private val claim="66666666-6666-4666-8666-666666666666"
    private val request="77777777-7777-4777-8777-777777777777"
    private val menu="a".repeat(64)
    private val target=ProjectStageLifecycleSources.Target(project,stage,"  Original foundation 保留  ",stage+":"+"a".repeat(32),3,"not_started")
    private val grant=ProjectStageLifecycleSources.Grant(target,true,setOf("start"))
    private val storage=ProjectStageLifecycleDrafts.key(owner,menu,target)
    private val queueKey=EditorRecovery.store(owner,menu)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun pending(target:ProjectStageLifecycleSources.Target=this.target):ProjectStageLifecycleDrafts.Submission {
        val grant=ProjectStageLifecycleSources.Grant(target,true,setOf("start"))
        val empty=ProjectStageLifecycleDrafts.document(owner,menu,target,JSONObject())
        val evidence=ProjectStageLifecycleDrafts.evidence(empty,JSONObject(),target)
        val saved=ProjectStageLifecycleDrafts.save(storage,target,empty,grant,evidence,
            ProjectStageLifecycleDrafts.token(storage,target,empty,grant,evidence),JSONObject().put("action","start"))
        return ProjectStageLifecycleDrafts.submit(storage,target,saved,grant,ProjectStageLifecycleDrafts.token(storage,target,saved,grant,evidence),operation,JSONObject())
    }
    private fun held():ProjectStageLifecycleDrafts.Transition {
        val pending=pending();return ProjectStageLifecycleDrafts.claim(pending.data,pending.queue,operation,claim,grant.copy(submit=false))
    }
    private fun sending():ProjectStageLifecycleDrafts.Transition {
        val pending=pending();return ProjectStageLifecycleDrafts.claim(pending.data,pending.queue,operation,claim,grant)
    }
    private fun stamps(data:JSONObject):Map<String,String> {
        val archive=LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))
        return linkedMapOf(storage to "b".repeat(64),queueKey to "c".repeat(64),"$storage:archive:$archive" to "",
            "$queueKey:quotation-options:module:projects" to "d".repeat(64),"$queueKey:quotation-options:module:project-workspaces:$project" to "e".repeat(64))
    }
    private fun token(data:JSONObject,row:JSONObject,stamps:Map<String,String> = stamps(data))=
        ProjectStageLifecycleCancellation.inspect(data,row,stamps).getString("token")
    private fun receipt()=JSONObject().put("ok",true).put("operation","stage_execution").put("projectId",project).put("stageId",stage)
        .put("action","start").put("context",target.context).put("version",target.version+1).put("status","in_progress").put("submissionId",operation)

    @Test fun pendingAndNativePredispatchHoldCanOnlyCancelIntoACompleteTerminalArchive() {
        val pending=pending();val held=held()
        for((data,queue,row) in listOf(Triple(pending.data,pending.queue,pending.row),Triple(held.data,held.queue,held.row))) {
            val oldData=data.toString();val oldQueue=queue.toString();val oldSlot=data.getJSONObject("slot").toString();val oldRow=row.toString()
            val proof=stamps(data);val shown=ProjectStageLifecycleCancellation.inspect(data,row,proof)
            assertTrue(shown.getBoolean("canCancel"))
            val next=ProjectStageLifecycleCancellation.cancel(data,queue,operation,shown.getString("token"),request,proof)
            assertEquals(oldData,data.toString());assertEquals(oldQueue,queue.toString())
            assertFalse(next.data.has("slot"));assertEquals(0,next.queue.getJSONArray("rows").length())
            assertEquals(oldSlot,next.archive.getString("raw"));assertEquals(oldRow,next.archive.getJSONObject("cancellation").getString("queueRaw"))
            assertEquals("cancelled",next.reply.getString("status"));assertFalse(next.reply.getBoolean("canCancel"))
            assertEquals(request,next.reply.getString("cancellation"));assertEquals(shown.getString("token"),next.reply.getString("token"))
            assertEquals(target.publicJson().toString(),next.reply.getJSONObject("target").toString())
            assertTrue(ProjectStageLifecycleCancellation.available(next.queue));assertTrue(ProjectStageLifecycleCancellation.retired(next.queue,operation))
        }
    }
    @Test fun cancellationPreservesIndependentRowsOldHistoryAndPriorAcknowledgementsWithoutSeeding() {
        val held=held();val data=copy(held.data).put("acknowledgedVersion",2).put("acknowledgedContext",target.context)
            .put("archives",JSONObject().put("f".repeat(64),JSONObject().put("retained","Earlier history")))
        val other=JSONObject().put("key",request).put("kind","crm").put("state","review").put("input",JSONObject().put("raw","Unrelated original"))
        val queue=copy(held.queue).apply {getJSONArray("rows").put(other);put("contactDraft",JSONObject().put("name","Retained contact"))}
        val next=ProjectStageLifecycleCancellation.cancel(data,queue,operation,token(data,held.row),request,stamps(data))
        assertEquals(other.toString(),next.queue.getJSONArray("rows").getJSONObject(0).toString())
        assertEquals(queue.getJSONObject("contactDraft").toString(),next.queue.getJSONObject("contactDraft").toString())
        assertEquals(data.getJSONObject("archives").getJSONObject("f".repeat(64)).toString(),next.data.getJSONObject("archives").getJSONObject("f".repeat(64)).toString())
        assertEquals(2L,next.data.getLong("acknowledgedVersion"));assertEquals(target.context,next.data.getString("acknowledgedContext"))
        assertFalse(next.data.has("slot"));assertEquals(2,next.data.getJSONObject("archives").length())
        val item=ProjectStageLifecycleDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive)
        assertEquals("cancelled",item.getString("status"));assertEquals("start",item.getJSONObject("values").getString("action"))
    }
    @Test fun sendingUncertainAndAcknowledgedCommandsNeverBecomeCancellable() {
        val sending=sending();val uncertain=ProjectStageLifecycleDrafts.resolve(sending.data,sending.queue,operation,claim,JSONObject())
        val done=ProjectStageLifecycleDrafts.resolve(sending.data,sending.queue,operation,claim,receipt())
        for(value in listOf(sending,uncertain,done)) {
            val shown=ProjectStageLifecycleCancellation.inspect(value.data,value.row,stamps(value.data))
            assertFalse(shown.getBoolean("canCancel"))
            assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.cancel(value.data,value.queue,operation,shown.getString("token"),request,stamps(value.data))}
        }
    }
    @Test fun anyNullMalformedPartialOrUnknownAttemptMarkerHoldsBothOriginals() {
        val pending=pending()
        val variants=mutableListOf<Pair<JSONObject,JSONObject>>()
        for(field in listOf("claim","receipt","remote","recovery","file","acknowledgedVersion"))
            variants.add(copy(pending.data) to copy(pending.row).put(field,JSONObject.NULL))
        for(value in listOf<Any>(1,0,"1",JSONObject.NULL)) {
            variants.add(copy(pending.data) to copy(pending.row).apply {getJSONObject("projectStageLifecycle").put("receiptVersion",value)})
            variants.add(copy(pending.data).apply {getJSONObject("slot").getJSONObject("submission").put("receiptVersion",value)} to copy(pending.row))
        }
        variants.add(copy(pending.data).put("claim",claim) to copy(pending.row))
        variants.add(copy(pending.data).apply {getJSONObject("slot").put("claim",claim)} to copy(pending.row))
        variants.add(copy(pending.data).put("acknowledgedVersion",4).put("acknowledgedContext",target.context) to copy(pending.row))
        variants.add(copy(pending.data) to copy(pending.row).put("created","1000"))
        for((data,row) in variants)assertFalse(ProjectStageLifecycleCancellation.neverDispatched(data,row))
        val held=held()
        for(error in listOf("Delivery unconfirmed","",ProjectStageLifecycleDrafts.UNSENT_REVIEW_MESSAGE+" changed"))
            assertFalse(ProjectStageLifecycleCancellation.neverDispatched(held.data,copy(held.row).put("error",error)))
    }
    @Test fun wrongOwnerGenerationStageEpochRawActionAndSourceQueuePhasesAreDenied() {
        val pending=pending();val changed=mutableListOf<Pair<JSONObject,JSONObject>>()
        for(data in listOf(copy(pending.data).put("owner","$claim:${owner.substringAfter(':')}"),copy(pending.data).put("menu","c".repeat(64))))
            assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.inspect(data,pending.row,stamps(pending.data))}
        changed.add(copy(pending.data).put("sourceId",request) to pending.row)
        changed.add(copy(pending.data).apply {getJSONObject("slot").put("epoch",request)} to pending.row)
        changed.add(copy(pending.data).apply {getJSONObject("slot").getJSONObject("values").put("action","pause")} to pending.row)
        changed.add(copy(pending.data) to copy(pending.row).put("state","review"))
        for((data,row) in changed)assertFalse(ProjectStageLifecycleCancellation.neverDispatched(data,row))
        assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.storage(owner,"bad generation",project,stage)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.storage(owner,menu,project,"../other")}
    }
    @Test fun everySourceQueueArchiveAndProjectReadStampParticipatesInTheCancellationToken() {
        val pending=pending();val proof=stamps(pending.data);val reviewed=token(pending.data,pending.row,proof)
        for(key in proof.keys)assertThrows(Exception::class.java) {
            ProjectStageLifecycleCancellation.cancel(pending.data,pending.queue,operation,reviewed,request,proof+mapOf(key to "f".repeat(64)))
        }
        assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.inspect(pending.data,pending.row,proof.filterKeys {it!=storage})}
        assertFalse(ProjectStageLifecycleCancellation.inspect(pending.data,pending.row,proof.mapValues {(key,value)->if(key.contains(":archive:"))"f".repeat(64) else value}).getBoolean("canCancel"))
    }
    @Test fun deletedStageNeedsOnlyCurrentProjectReadAuthorityAndOriginalNeverSentProof() {
        val held=held();val now=10000L
        val header=JSONObject().put("module","project-workspaces:$project").put("mobileScope",owner).put("version","f".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
            .put("projectAccess",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':')))
        assertTrue(ProjectScheduleSources.readable(header,owner,project,now,true))
        assertNull(ProjectStageLifecycleSources.grant(header,owner,project,stage,now,true))
        val policy=EditorAccess.Policy(owner,menu,"current-session",now,true,
            {name->if(name=="project-workspaces:$project")header else JSONObject()},
            {JSONObject()},{JSONObject()},{false},{true},{false})
        assertTrue(policy.allows(held.row)) // Phone saves still exposes the original after its stage disappears.
        val next=ProjectStageLifecycleCancellation.cancel(held.data,held.queue,operation,token(held.data,held.row),request,stamps(held.data))
        assertEquals(target.publicJson().toString(),next.reply.getJSONObject("target").toString())
        assertFalse(ProjectScheduleSources.readable(header,owner,project,now+OfflineGrant.DAY,true))
        assertFalse(ProjectScheduleSources.readable(header,owner,project,now,false))
    }
    @Test fun terminalArchiveSurvivesReopenAndCannotHideAttemptEvidenceOrUnrelatedOriginals() {
        val pending=pending();val next=ProjectStageLifecycleCancellation.cancel(pending.data,pending.queue,operation,token(pending.data,pending.row),request,stamps(pending.data))
        val reopened=ProjectStageLifecycleCancellation.terminal(copy(next.data),copy(next.queue),operation,copy(next.archive))
        assertEquals(next.reply.toString(),reopened.toString())
        val variants=listOf(copy(next.archive).put("owner","$claim:${owner.substringAfter(':')}"),
            copy(next.archive).apply {getJSONObject("cancellation").put("key",request)},
            copy(next.archive).apply {getJSONObject("cancellation").put("queueRaw",copy(pending.row).put("claim",claim).toString())},
            copy(next.archive).apply {getJSONObject("cancellation").put("status","done")},
            copy(next.archive).put("raw",pending.data.getJSONObject("slot").toString()+" trailing"))
        for(archive in variants)assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.terminal(next.data,next.queue,operation,archive)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.terminal(next.data,copy(next.queue).put("rows",JSONArray().put(pending.row)),operation,next.archive)}
    }
    @Test fun cancelledSubmissionIdentityCannotBeReusedOrClaimedButANewExplicitChoiceCanBeSaved() {
        val pending=pending();val next=ProjectStageLifecycleCancellation.cancel(pending.data,pending.queue,operation,token(pending.data,pending.row),request,stamps(pending.data))
        val evidence=ProjectStageLifecycleDrafts.evidence(next.data,next.queue,target)
        val saved=ProjectStageLifecycleDrafts.save(storage,target,next.data,grant,evidence,ProjectStageLifecycleDrafts.token(storage,target,next.data,grant,evidence),JSONObject().put("action","start"))
        val reviewed=ProjectStageLifecycleDrafts.token(storage,target,saved,grant,evidence)
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.submit(storage,target,saved,grant,reviewed,operation,next.queue)}
        assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.claim(pending.data,copy(next.queue).put("rows",JSONArray().put(pending.row)),operation,claim,grant)}
        assertFalse(saved.getJSONObject("slot").has("submission"))
        val explicit=ProjectStageLifecycleDrafts.submit(storage,target,saved,grant,reviewed,request,next.queue)
        assertEquals(request,explicit.row.getString("key"));assertTrue(ProjectStageLifecycleCancellation.available(explicit.queue))
        assertEquals(next.reply.toString(),ProjectStageLifecycleCancellation.terminal(explicit.data,explicit.queue,operation,next.archive).toString())
    }
    @Test fun cancellationArchiveRemainsReadableAfterALaterAcknowledgedCommandAdvancesTheSameContext() {
        val originalTarget=target.copy(version=5)
        val pending=pending(originalTarget)
        for(previous in listOf<JSONObject>(copy(pending.data),copy(pending.data).put("acknowledgedVersion",3).put("acknowledgedContext",target.context))) {
            val next=ProjectStageLifecycleCancellation.cancel(previous,pending.queue,operation,token(previous,pending.row),request,stamps(previous))
            val current=target.copy(version=6,status="in_progress")
            val allowed=ProjectStageLifecycleSources.Grant(current,true,setOf("pause"))
            val evidence=ProjectStageLifecycleDrafts.evidence(next.data,next.queue,current)
            val saved=ProjectStageLifecycleDrafts.save(storage,current,next.data,allowed,evidence,
                ProjectStageLifecycleDrafts.token(storage,current,next.data,allowed,evidence),JSONObject().put("action","pause"))
            val queued=ProjectStageLifecycleDrafts.submit(storage,current,saved,allowed,
                ProjectStageLifecycleDrafts.token(storage,current,saved,allowed,evidence),request,next.queue)
            val sending=ProjectStageLifecycleDrafts.claim(queued.data,queued.queue,request,claim,allowed)
            val accepted=receipt().put("submissionId",request).put("action","pause").put("version",7).put("status","on_hold")
            val done=ProjectStageLifecycleDrafts.resolve(sending.data,sending.queue,request,claim,accepted)
            assertTrue(done.acknowledged);assertEquals(7L,done.data.getLong("acknowledgedVersion"))
            assertEquals(next.reply.toString(),ProjectStageLifecycleCancellation.terminal(done.data,done.queue,operation,next.archive).toString())
            val meta=done.data.getJSONObject("archives").getJSONObject(next.archiveId)
            assertEquals("cancelled",ProjectStageLifecycleDrafts.historyItem(done.data,next.archiveId,meta,next.archive).getString("status"))
            val corrupt=copy(next.archive).apply {getJSONObject("cancellation").put("sourceAcknowledgement",JSONObject().put("acknowledgedVersion",7).put("acknowledgedContext",target.context))}
            assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.terminal(done.data,done.queue,operation,corrupt)}
        }
    }
    @Test fun historyCapacityAndMalformedIndexNeverRemoveTheOriginal() {
        val pending=pending();val data=copy(pending.data);val history=JSONObject()
        repeat(128) {history.put(it.toString(16).padStart(64,'0'),JSONObject().put("old",it))};data.put("archives",history)
        assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.cancel(data,pending.queue,operation,token(data,pending.row),request,stamps(data))}
        assertTrue(data.has("slot"));assertEquals(1,pending.queue.getJSONArray("rows").length())
        assertThrows(Exception::class.java) {ProjectStageLifecycleCancellation.cancel(pending.data,copy(pending.queue).put("projectStageLifecycleCancelled",JSONArray()),operation,token(pending.data,pending.row),request,stamps(pending.data))}
    }
    @Test fun cancellationArchiveSourceAndQueueRollBackTogetherAcrossDiskPermissionOrConcurrentQueueChanges() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"stage-cancel-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"stage-cancel-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db ->
            val pending=pending();val projectKey="$queueKey:quotation-options:module:project-workspaces:$project";val directoryKey="$queueKey:quotation-options:module:projects"
            val other="editor:$owner:$menu:unrelated";val values=linkedMapOf(storage to pending.data,queueKey to pending.queue,projectKey to JSONObject().put("grant","current"),directoryKey to JSONObject().put("member",true),other to JSONObject().put("raw","Unrelated pending work"))
            for((key,value) in values)db.saveJson(key,legacy(key),value){_,bytes->bytes}
            fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            val archiveKey=stamps(pending.data).keys.single {it.contains(":archive:")}
            val proof=stamps(pending.data).keys.associateWith {snapshot(it).stamp}
            val next=ProjectStageLifecycleCancellation.cancel(pending.data,pending.queue,operation,token(pending.data,pending.row,proof),request,proof)
            val writes=linkedMapOf(archiveKey to next.archive,storage to next.data,queueKey to next.queue);val independent=snapshot(other).stamp
            for(fail in writes.keys) {
                assertThrows(IllegalStateException::class.java) {db.editorTransaction(proof,writes,::legacy,{true}){key,bytes->if(key==fail)error("Full disk") else bytes}}
                assertEquals(proof,proof.keys.associateWith {snapshot(it).stamp});assertEquals(independent,snapshot(other).stamp)
            }
            var checks=0
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(proof,writes,::legacy,{++checks==1}){_,bytes->bytes}}
            assertEquals(proof,proof.keys.associateWith {snapshot(it).stamp})
            db.saveJson(queueKey,legacy(queueKey),copy(pending.queue).put("changed",true)){_,bytes->bytes}
            assertFalse(db.editorTransaction(proof,writes,::legacy,{true}){_,bytes->bytes})
            assertEquals("",snapshot(archiveKey).stamp);assertEquals(pending.data.toString(),snapshot(storage).value.toString());assertEquals(independent,snapshot(other).stamp)
            val fresh=proof.keys.associateWith {snapshot(it).stamp};val activeQueue=snapshot(queueKey).value
            val committed=ProjectStageLifecycleCancellation.cancel(pending.data,activeQueue,operation,token(pending.data,pending.row,fresh),request,fresh)
            assertTrue(db.editorTransaction(fresh,linkedMapOf(archiveKey to committed.archive,storage to committed.data,queueKey to committed.queue),::legacy,{true}){_,bytes->bytes})
            assertFalse(snapshot(storage).value.has("slot"));assertEquals(0,snapshot(queueKey).value.getJSONArray("rows").length())
            assertTrue(snapshot(queueKey).value.getBoolean("changed"));assertEquals(independent,snapshot(other).stamp)
            assertEquals(committed.reply.toString(),ProjectStageLifecycleCancellation.terminal(snapshot(storage).value,snapshot(queueKey).value,operation,snapshot(archiveKey).value).toString())
        }
    }
    @Test fun everyCancellationBridgeActionRejectsMissingGenerationBeforeReadingRetainedData() {
        val app=RuntimeEnvironment.getApplication();val scoped="${UUID.randomUUID()}:${UUID.randomUUID()}";val scopedQueue=EditorRecovery.store(scoped,menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=stage-cancellation-generation; Path=/")
        ChatFiles.bind(app,scoped);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",menu).commit()
        val db=WorkspaceDb.open(app)
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"cancel-generation-${LocalWork.digest(key)}"))
        val original=JSONObject().put("rows",JSONArray()).put("raw","Must not decrypt this fixture")
        db.saveJson(scopedQueue,legacy(scopedQueue),original){_,bytes->bytes}
        val before=db.editorSnapshot(scopedQueue,legacy(scopedQueue)){_,bytes->bytes}.stamp
        try {
            for(action in listOf("inspect","cancel","list"))for(generation in listOf<String?>(null,"","f".repeat(64))) {
                val input=JSONObject().put("id",request).put("owner",scoped).put("projectStageLifecycleCancellation",JSONObject().put("action",action))
                if(generation!=null)input.put("generation",generation)
                val result=JSONObject(EditorStore.handle(app,scoped,input.toString(),Uri.parse("/dashboard")))
                assertFalse(result.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",result.getString("message"))
                assertEquals(before,db.editorSnapshot(scopedQueue,legacy(scopedQueue)){_,bytes->bytes}.stamp)
            }
        } finally {
            db.forget(scopedQueue,legacy(scopedQueue));app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
