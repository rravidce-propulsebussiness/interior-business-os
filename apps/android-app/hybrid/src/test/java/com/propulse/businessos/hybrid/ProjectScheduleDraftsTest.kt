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
class ProjectScheduleDraftsTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val project="33333333-3333-4333-8333-333333333333"
    private val stage="44444444-4444-4444-8444-444444444444"
    private val operation="55555555-5555-4555-8555-555555555555"
    private val claim="66666666-6666-4666-8666-666666666666"
    private val request="77777777-7777-4777-8777-777777777777"
    private val menu="a".repeat(64)
    private val target=ProjectScheduleSources.Target(project,stage,"work",0,"Foundation work",0)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun key(selected:ProjectScheduleSources.Target=target)=ProjectScheduleDrafts.key(owner,menu,selected)
    private fun grant(selected:ProjectScheduleSources.Target=target)=ProjectScheduleSources.Grant(selected,true)
    private fun raw(start:String="2027-03-03",finish:String="2027-03-05",note:String="  Original note\n保留  ")=JSONObject().put("form",JSONObject().put("planned_start",start).put("planned_finish",finish).put("note",note))
    private fun data(selected:ProjectScheduleSources.Target=target)=ProjectScheduleDrafts.document(owner,menu,selected,JSONObject())
    private fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),selected:ProjectScheduleSources.Target=target)=ProjectScheduleDrafts.evidence(data,queue,selected)
    private fun token(data:JSONObject,selected:ProjectScheduleSources.Target=target,queue:JSONObject=JSONObject())=ProjectScheduleDrafts.token(key(selected),selected,data,grant(selected),evidence(data,queue,selected))
    private fun saved(selected:ProjectScheduleSources.Target=target,values:JSONObject=raw()):JSONObject {
        val source=data(selected)
        return ProjectScheduleDrafts.save(key(selected),selected,source,grant(selected),evidence(source,selected=selected),token(source,selected),values)
    }
    private fun pending(selected:ProjectScheduleSources.Target=target,values:JSONObject=raw(),uuid:String=operation,queue:JSONObject=JSONObject()):ProjectScheduleDrafts.Submission {
        val source=saved(selected,values)
        return ProjectScheduleDrafts.submit(key(selected),selected,source,grant(selected),token(source,selected,queue),uuid,queue)
    }
    private fun receipt(selected:ProjectScheduleSources.Target=target)=JSONObject().put("ok",true).put("operation","schedule").put("projectId",selected.projectId)
        .put("stageId",selected.stageId).put("kind",selected.kind).put("index",selected.index).put("version",selected.version+1)
    private fun sending(selected:ProjectScheduleSources.Target=target):ProjectScheduleDrafts.Transition {
        val pending=pending(selected)
        return ProjectScheduleDrafts.claim(pending.data,pending.queue,operation,claim,grant(selected))
    }
    private fun done(selected:ProjectScheduleSources.Target=target):ProjectScheduleDrafts.Transition {
        val sending=sending(selected)
        return ProjectScheduleDrafts.resolve(sending.data,sending.queue,operation,claim,receipt(selected))
    }

    @Test fun unfinishedDateCopiesAreIndependentAndDoNotCreateAQueueCommand() {
        val second=target.copy(index=1,title="Other work")
        val first=saved(values=raw(finish=""));val other=saved(second,raw(note="Independent second item"))
        val firstToken=token(first)
        val changed=ProjectScheduleDrafts.save(key(),target,first,grant(),evidence(first),firstToken,raw(finish="",note="Latest first note"))
        assertEquals("Independent second item",other.getJSONObject("slot").getJSONObject("values").getJSONObject("form").getString("note"))
        assertEquals("Latest first note",changed.getJSONObject("slot").getJSONObject("values").getJSONObject("form").getString("note"))
        assertFalse(changed.getJSONObject("slot").has("submission"));assertFalse(other.getJSONObject("slot").has("submission"))
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.save(key(),target,changed,grant(),evidence(changed),firstToken,raw())}
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.submit(key(),target,changed,grant(),token(changed),operation,JSONObject())}
    }
    @Test fun currentVersionTitlePermissionAndOwnerGenerationArePinnedWithoutLosingRawValues() {
        val original=saved();val before=original.toString();val reviewed=token(original)
        for(access in listOf(grant(target.copy(version=1)),grant().copy(submit=false),grant(target.copy(title="Renamed work")))) {
            val view=ProjectScheduleDrafts.view(key(),target,original,access,evidence(original))
            assertTrue(view.getBoolean("conflict"));assertEquals("Foundation work",view.getJSONObject("target").getString("title"))
            assertThrows(Exception::class.java) {ProjectScheduleDrafts.save(key(),target,original,access,evidence(original),reviewed,raw(note="Overwrite"))}
        }
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.document("$claim:${owner.substringAfter(':')}",menu,target,original)}
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.document(owner,"c".repeat(64),target,original)}
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.token(key().replace(menu,"c".repeat(64)),target,original,grant(),evidence(original))}
        assertEquals(before,original.toString())
    }
    @Test fun submitRetainsTheRawSourceAndFixedCommandAndRetriesOnlyTheOriginalOperationId() {
        val source=saved();val expected=token(source);val pending=ProjectScheduleDrafts.submit(key(),target,source,grant(),expected,operation,JSONObject())
        assertTrue(ProjectScheduleDrafts.ready(pending.row));assertEquals("site",pending.row.getString("kind"))
        assertEquals(raw().toString(),pending.data.getJSONObject("slot").getJSONObject("values").toString())
        assertEquals(0L,pending.row.getJSONObject("input").getJSONObject("target").getLong("version"))
        val again=ProjectScheduleDrafts.submit(key(),target,pending.data,grant(),expected,operation,pending.queue)
        assertTrue(again.already);assertEquals(1,again.queue.getJSONArray("rows").length())
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.submit(key(),target,pending.data,grant(),expected,request,pending.queue)}
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.submit(key(),target,pending.data,grant(),"another token",operation,pending.queue)}
    }
    @Test fun onlyAnExactTupleAndNextVersionReceiptCompletesThePersistedClaim() {
        val sending=sending();val original=sending.row.getJSONObject("input").toString()
        val bad=listOf(JSONObject(),JSONObject().put("ok",true),receipt().put("operation","work"),receipt().put("projectId",stage),
            receipt().put("stageId",project),receipt().put("kind","check"),receipt().put("index",1),receipt().put("version",2),receipt().put("version","1"))
        for(result in bad) {
            val held=ProjectScheduleDrafts.resolve(sending.data,sending.queue,operation,claim,result)
            assertFalse(held.acknowledged);assertEquals("review",held.row.getString("state"));assertEquals(original,held.row.getJSONObject("input").toString())
            assertEquals(raw().toString(),held.data.getJSONObject("slot").getJSONObject("values").toString())
            assertThrows(Exception::class.java) {ProjectScheduleDrafts.claim(held.data,held.queue,operation,request,grant())}
        }
        val done=ProjectScheduleDrafts.resolve(sending.data,sending.queue,operation,claim,receipt())
        assertTrue(done.acknowledged);assertEquals(1L,done.data.getLong("acknowledgedVersion"));assertEquals(original,done.row.getJSONObject("input").toString())
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.resolve(sending.data,sending.queue,operation,request,receipt())}
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.resolve(done.data,done.queue,operation,claim,receipt())}
    }
    @Test fun claimRechecksSourceVersionAndCapabilityEvenWhenThePendingCommandWasPreviouslyValid() {
        val pending=pending()
        for(access in listOf(grant().copy(submit=false),grant(target.copy(version=1)),grant(target.copy(title="Renamed work")))) {
            val held=ProjectScheduleDrafts.claim(pending.data,pending.queue,operation,claim,access)
            assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertFalse(held.row.has("claim"))
            assertEquals(pending.row.getJSONObject("input").toString(),held.row.getJSONObject("input").toString())
        }
        val altered=copy(pending.queue).apply {getJSONArray("rows").getJSONObject(0).getJSONObject("input").getJSONObject("values").put("note","Forged payload")}
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.claim(pending.data,altered,operation,claim,grant())}
    }
    @Test fun sameTargetLegacyAndProjectUncertaintyHoldButOtherPendingItemCopiesStayIndependent() {
        val legacy=copy(pending().row).apply {remove("projectSchedule");put("key",request)}
        val same=JSONObject().put("rows",JSONArray().put(legacy))
        assertTrue(ProjectScheduleCommands.evidence(same,target).pending)
        val different=copy(legacy).apply {getJSONObject("input").getJSONObject("target").put("index",1)}
        assertFalse(ProjectScheduleCommands.evidence(JSONObject().put("rows",JSONArray().put(different)),target).pending)
        for(state in listOf("sending","review"))assertTrue(ProjectScheduleCommands.evidence(JSONObject().put("rows",JSONArray().put(copy(different).put("state",state))),target).pending)
        val malformed=copy(legacy).apply {getJSONObject("input").remove("target")}
        assertTrue(ProjectScheduleCommands.evidence(JSONObject().put("rows",JSONArray().put(malformed)),target).pending)
        val source=saved();assertThrows(Exception::class.java) {ProjectScheduleDrafts.submit(key(),target,source,grant(),token(source,target,same),operation,same)}
    }
    @Test fun markedCommandsCannotUseGenericResolutionMutationDeletionOrAnUnrelatedExistingKey() {
        val pending=pending();val before=JSONArray().put(pending.row)
        assertThrows(Exception::class.java) {DocumentSync.resolve(copy(pending.row),receipt())}
        assertThrows(Exception::class.java) {ProjectScheduleCommands.merge(JSONArray(),before,{true},true)}
        assertThrows(Exception::class.java) {ProjectScheduleCommands.merge(before,JSONArray().put(copy(pending.row).put("state","done")),{true},true)}
        assertEquals(pending.row.toString(),ProjectScheduleCommands.merge(before,JSONArray(),{true},true).getJSONObject(0).toString())
        val unrelated=JSONObject().put("key",operation).put("kind","crm").put("state","draft").put("input",JSONObject())
        val unmarked=copy(pending.row).apply {remove("projectSchedule")}
        assertThrows(Exception::class.java) {ProjectScheduleCommands.merge(JSONArray().put(unrelated),JSONArray().put(unmarked),{true},true)}
        val retargeted=copy(unmarked).apply {getJSONObject("input").getJSONObject("target").put("index",1)}
        assertThrows(Exception::class.java) {ProjectScheduleCommands.merge(JSONArray().put(unmarked),JSONArray().put(retargeted),{true},true)}
    }
    @Test fun legacyPendingDrainKeepsOriginalInputsAndCannotRearmReviewOrDoneEvidence() {
        val pending=copy(pending().row).apply {remove("projectSchedule")}
        val sending=copy(pending).put("state","sending")
        assertEquals("sending",ProjectScheduleCommands.merge(JSONArray().put(pending),JSONArray().put(sending),{true},true).getJSONObject(0).getString("state"))
        val reviewed=copy(sending).put("state","review")
        assertEquals("review",ProjectScheduleCommands.merge(JSONArray().put(sending),JSONArray().put(reviewed),{true},true).getJSONObject(0).getString("state"))
        for(old in listOf(reviewed,copy(pending).put("state","done")))assertThrows(Exception::class.java) {
            ProjectScheduleCommands.merge(JSONArray().put(old),JSONArray().put(pending),{true},true)
        }
        assertEquals(1,ProjectScheduleCommands.merge(JSONArray().put(pending),JSONArray(),{true},true).length())
        assertEquals(1,ProjectScheduleCommands.merge(JSONArray().put(reviewed),JSONArray(),{true},true).length())
        assertTrue(DocumentSync.ready(pending))
    }
    @Test fun acknowledgedRestartArchivesTheFullOriginalAndUsesCurrentServerSeedWithoutEnqueueing() {
        val done=done();val current=target.copy(version=1);val access=grant(current);val evidence=evidence(done.data,done.queue,current)
        val seed=raw("2027-04-01","2027-04-07","Current saved server note")
        val view=ProjectScheduleDrafts.view(key(),current,done.data,access,evidence,seed)
        assertTrue(view.getBoolean("canStartCurrent"));assertFalse(view.getBoolean("canStartFresh"))
        val next=ProjectScheduleDrafts.restart(key(),current,done.data,access,evidence,view.getString("token"),request,seed,seed,false)
        val archive=requireNotNull(next.archive)
        ProjectScheduleDrafts.confirmArchive(key(),current,next.data,access,evidence,view.getString("token"),next.archiveId,archive,false)
        val item=ProjectScheduleDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),archive)
        assertEquals("done",item.getString("status"));assertEquals(raw().toString(),item.getJSONObject("values").toString())
        assertEquals(0L,item.getLong("version"));assertEquals("Foundation work",item.getJSONObject("target").getString("title"))
        assertEquals(seed.toString(),next.data.getJSONObject("slot").getJSONObject("values").toString())
        assertFalse(next.data.getJSONObject("slot").has("submission"));assertEquals(1,done.queue.getJSONArray("rows").length())
        val again=ProjectScheduleDrafts.restart(key(),current,next.data,access,evidence,view.getString("token"),request,seed,seed,false)
        assertTrue(again.already)
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.restart(key(),current,next.data,access,evidence,view.getString("token"),request,seed,seed,true)}
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.confirmArchive(key(),current,next.data,access,evidence,"stale selection",next.archiveId,archive,false)}
        val broken=copy(archive).put("raw",JSONObject().put("lost","Original").toString())
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.confirmArchive(key(),current,next.data,access,evidence,view.getString("token"),next.archiveId,broken,false)}
    }
    @Test fun staleUnsubmittedRestartPreservesBlankDatesAndDeniesAnySubmissionPropertyOrRenamedTarget() {
        val old=saved(values=raw(finish=""));val current=target.copy(version=2);val access=grant(current);val seed=raw("2027-05-01","2027-05-03","Server note")
        val evidence=evidence(old,selected=current);val view=ProjectScheduleDrafts.view(key(),current,old,access,evidence,seed)
        assertTrue(view.getBoolean("canStartFresh"));assertTrue(view.getBoolean("conflict"))
        val next=ProjectScheduleDrafts.restart(key(),current,old,access,evidence,view.getString("token"),request,seed,seed,true)
        val item=ProjectScheduleDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),requireNotNull(next.archive))
        assertEquals("draft",item.getString("status"));assertEquals("",item.getJSONObject("values").getJSONObject("form").getString("planned_finish"))
        for(value in listOf<Any>(JSONObject.NULL,"unknown",JSONObject().put("phase","review").put("key",operation))) {
            val altered=copy(old).apply {getJSONObject("slot").put("submission",value)}
            assertFalse(ProjectScheduleDrafts.canStart(altered,current,access,evidence,true))
        }
        assertFalse(ProjectScheduleDrafts.canStart(old,target,grant(),evidence,true))
        assertFalse(ProjectScheduleDrafts.canStart(old,current.copy(title="Renamed work"),grant(current.copy(title="Renamed work")),evidence,true))
        assertThrows(Exception::class.java) {ProjectScheduleDrafts.restart(key(),current,old,access,evidence,view.getString("token"),request,raw(),seed,true)}
    }
    @Test fun pendingUncertainAndNewerDurableReceiptsPreventRestartEvenAfterQueuePruning() {
        val current=target.copy(version=1);val access=grant(current);val seed=raw()
        val pending=pending();val sending=sending();val uncertain=ProjectScheduleDrafts.resolve(sending.data,sending.queue,operation,claim,JSONObject())
        for(item in listOf(pending.data,sending.data,uncertain.data)) {
            val view=ProjectScheduleDrafts.view(key(),current,item,access,evidence(item,selected=current),seed)
            assertFalse(view.getBoolean("canStartCurrent"));assertFalse(view.getBoolean("canStartFresh"))
        }
        val done=done();val newer=copy(done.data).put("acknowledgedVersion",2)
        val held=ProjectScheduleDrafts.view(key(),current,newer,access,evidence(newer,selected=current),seed)
        assertFalse(held.getBoolean("canStartCurrent"))
        val legacy=copy(pending.row).apply {remove("projectSchedule");put("key",request)}
        val blocked=ProjectScheduleDrafts.view(key(),current,done.data,access,evidence(done.data,JSONObject().put("rows",JSONArray().put(legacy)),current),seed)
        assertFalse(blocked.getBoolean("canStartCurrent"))
    }
    @Test fun maximumValidBaseAcknowledgesExactlyOnceAndFinalVersionNeverStartsAnotherWrite() {
        val maximum=target.copy(version=ProjectScheduleSources.MAX_VERSION-1);val done=done(maximum)
        assertEquals(ProjectScheduleSources.MAX_VERSION,done.row.getLong("acknowledgedVersion"))
        val current=maximum.copy(version=ProjectScheduleSources.MAX_VERSION)
        val view=ProjectScheduleDrafts.view(key(),current,done.data,grant(current),evidence(done.data,selected=current),raw())
        assertFalse(view.getBoolean("canStartCurrent"));assertFalse(view.getBoolean("canStartFresh"));assertTrue(view.getBoolean("conflict"))
        assertThrows(Exception::class.java) {ProjectScheduleCommands.derive(current,raw())}
    }
    @Test fun sourceQueueAndArchiveWritesRollbackTogetherWithoutDeletingAnIndependentItem() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"schedule-cas-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"schedule-cas-${LocalWork.digest(key)}.legacy"))
        WorkspaceDb(app,path).use {db ->
            val second=target.copy(index=1,title="Other work");val secondKey=key(second);val queueKey=EditorRecovery.store(owner,menu)
            val source=saved();val queue=JSONObject().put("rows",JSONArray());val unrelated=saved(second,raw(note="Keep independent note"))
            for((id,value) in mapOf(key() to source,secondKey to unrelated,queueKey to queue))db.saveJson(id,legacy(id),value){_,bytes->bytes}
            fun snapshot(id:String)=db.editorSnapshot(id,legacy(id)){_,bytes->bytes}
            val before=snapshot(key());val queued=snapshot(queueKey);val other=snapshot(secondKey)
            val current=target.copy(version=1);val access=grant(current);val proof=evidence(source,queue,current);val seed=raw()
            val next=ProjectScheduleDrafts.restart(key(),current,source,access,proof,ProjectScheduleDrafts.token(key(),current,source,access,proof),request,seed,seed,true)
            val archiveKey="${key()}:archive:${next.archiveId}"
            val stamps=mapOf(key() to before.stamp,queueKey to queued.stamp,archiveKey to "")
            val values=linkedMapOf(key() to next.data,archiveKey to requireNotNull(next.archive))
            assertThrows(IllegalStateException::class.java) {db.editorTransaction(stamps,values,::legacy,{true}){id,bytes->if(id==archiveKey)error("Full disk") else bytes}}
            assertEquals(before.stamp,snapshot(key()).stamp);assertEquals(queued.stamp,snapshot(queueKey).stamp);assertEquals("",snapshot(archiveKey).stamp)
            assertEquals(other.stamp,snapshot(secondKey).stamp)
            db.saveJson(queueKey,legacy(queueKey),JSONObject().put("rows",JSONArray()).put("version",1)){_,bytes->bytes}
            assertFalse(db.editorTransaction(stamps,values,::legacy,{true}){_,bytes->bytes})
            assertEquals(before.stamp,snapshot(key()).stamp);assertEquals("",snapshot(archiveKey).stamp)
        }
    }
}
