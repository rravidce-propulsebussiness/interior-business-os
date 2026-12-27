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
class ProjectProcurementCancellationTest {
    private val f=ProcurementFixture
    private fun token(data:JSONObject,row:JSONObject,stamps:Map<String,String> = f.stamps(data,true))=ProjectProcurementCancellation.inspect(data,row,stamps).getString("token")
    private fun cancel(data:JSONObject,queue:JSONObject,row:JSONObject)=ProjectProcurementCancellation.cancel(data,queue,f.operation,token(data,row),f.request,f.stamps(data,true))
    @Test fun pendingAndPredispatchReviewArchiveBothExactOriginalsBeforeRemovingOnlyTheirActiveCopies() {
        val pending=f.pending();val held=ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant().copy(submit=false))
        for((data,queue,row) in listOf(Triple(pending.data,pending.queue,pending.row),Triple(held.data,held.queue,held.row))) {
            val before=data.toString();val originalQueue=queue.toString();val next=cancel(data,queue,row)
            assertEquals(before,data.toString());assertEquals(originalQueue,queue.toString());assertFalse(next.data.has("slot"));assertEquals(0,next.queue.getJSONArray("rows").length())
            assertEquals(data.getJSONObject("slot").toString(),next.archive.getString("raw"));assertEquals(row.toString(),next.archive.getJSONObject("cancellation").getString("queueRaw"))
            f.same(f.values(),next.reply.getJSONObject("values"));assertEquals("cancelled",next.reply.getString("status"));assertFalse(next.reply.getBoolean("canCancel"))
            assertTrue(ProjectProcurementCancellation.available(next.queue));assertTrue(ProjectProcurementDrafts.available(next.queue))
            f.same(next.reply,ProjectProcurementCancellation.terminal(f.copy(next.data),f.copy(next.queue),f.operation,f.copy(next.archive)))
        }
    }
    @Test fun cashCancellationKeepsExactEvidenceAndNeverCreatesPaymentOrDelegationReceipt() {
        val target=f.target(operation=ProjectProcurementSources.CASH);val raw=f.raw(f.values(target.operation),target);val pending=f.pending(raw)
        val next=cancel(pending.data,pending.queue,pending.row)
        assertEquals(ProjectProcurementSources.CASH,next.reply.getString("operation"));assertEquals(target.recordId,next.reply.getString("recordId"))
        f.same(f.values(target.operation),next.reply.getJSONObject("values"));assertFalse(next.reply.has("receipt"));assertFalse(next.reply.has("paid"))
        val history=ProjectProcurementDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive)
        assertEquals(f.operation,history.getString("submissionId"));assertTrue(history.isNull("receipt"));assertEquals("cancelled",history.getString("status"))
        val sent=ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(target))
        assertFalse(ProjectProcurementCancellation.inspect(sent.data,sent.row,f.stamps(sent.data,true)).getBoolean("canCancel"))
    }
    @Test fun materialChoicesCanBeReviewedWithoutCurrentSourceOrActionPermission() {
        val pending=f.pending();val header=f.header(f.module(permission=null,team=JSONArray(),permissionSubmit=false))
        assertTrue(ProjectScheduleSources.readable(header,f.owner,f.project,f.now,true))
        assertFalse(requireNotNull(ProjectProcurementSources.grant(header,f.owner,f.project,f.target().id,f.now,true)).writable)
        val policy=EditorAccess.Policy(f.owner,f.menu,"session",f.now,true,{header},{JSONObject()},{JSONObject()},{false},{true},{false})
        assertTrue(policy.allows(pending.row));assertTrue(ProjectProcurementCancellation.inspect(pending.data,pending.row,f.stamps(pending.data,true)).getBoolean("canCancel"))
        assertFalse(ProjectScheduleSources.readable(header,f.owner,f.project,f.now+OfflineGrant.DAY,true));assertFalse(ProjectScheduleSources.readable(header,f.owner,f.project,f.now,false))
    }
    @Test fun claimAttemptUncertainResponseAndAcceptedReceiptNeverOfferCancellation() {
        val pending=f.pending();val sending=ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant())
        val uncertain=ProjectProcurementDrafts.resolve(sending.data,sending.queue,f.operation,f.claim,JSONObject())
        val accepted=ProjectProcurementDrafts.resolve(sending.data,sending.queue,f.operation,f.claim,f.receipt())
        for(value in listOf(sending,uncertain,accepted)) {
            assertFalse(ProjectProcurementCancellation.neverDispatched(value.data,value.row))
            assertFalse(ProjectProcurementCancellation.inspect(value.data,value.row,f.stamps(value.data,true)).getBoolean("canCancel"))
            assertThrows(Exception::class.java) {cancel(value.data,value.queue,value.row)}
        }
    }
    @Test fun unknownNullOrPartialAttemptEvidenceCannotBeCancelledOrClaimedAgain() {
        val pending=f.pending();val variants=mutableListOf<Pair<JSONObject,JSONObject>>()
        for(field in listOf("claim","receipt","remote","recovery","file","acknowledgedVersion","attempted"))variants.add(f.copy(pending.data) to f.copy(pending.row).put(field,JSONObject.NULL))
        for(value in listOf<Any>(1,0,"1",JSONObject.NULL)) {
            variants.add(f.copy(pending.data) to f.copy(pending.row).apply {getJSONObject("projectProcurement").put("receiptVersion",value)})
            variants.add(f.copy(pending.data).apply {getJSONObject("slot").getJSONObject("submission").put("receiptVersion",value)} to f.copy(pending.row))
        }
        variants.add(f.copy(pending.data).put("attempted",false) to f.copy(pending.row))
        variants.add(f.copy(pending.data).put("acknowledgedVersion",3).put("acknowledgedContext",f.target().context) to f.copy(pending.row))
        variants.add(f.copy(pending.data).apply {getJSONObject("slot").put("claim",f.claim)} to f.copy(pending.row))
        for((data,row) in variants) {
            assertFalse(ProjectProcurementCancellation.neverDispatched(data,row))
            val queue=f.copy(pending.queue).put("rows",JSONArray().put(row))
            assertThrows(Exception::class.java) {ProjectProcurementDrafts.claim(data,queue,f.operation,f.claim,f.grant())}
        }
        val held=ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant().copy(submit=false))
        assertFalse(ProjectProcurementCancellation.neverDispatched(held.data,f.copy(held.row).put("error","Delivery unconfirmed")))
    }
    @Test fun anotherOwnerMenuMaterialEpochRawInputsOrSourceQueuePhaseCannotUseThisReview() {
        val pending=f.pending()
        for(data in listOf(f.copy(pending.data).put("owner",f.claim+":"+f.owner.substringAfter(':')),f.copy(pending.data).put("menu","f".repeat(64))))
            assertThrows(Exception::class.java) {ProjectProcurementCancellation.inspect(data,pending.row,f.stamps(pending.data,true))}
        for((data,row) in listOf(f.copy(pending.data).put("sourceId",f.request) to pending.row,
            f.copy(pending.data).apply {getJSONObject("slot").put("epoch",f.request)} to pending.row,
            f.copy(pending.data).apply {getJSONObject("slot").getJSONObject("values").put("allowed","Changed original")} to pending.row,
            f.copy(pending.data) to f.copy(pending.row).put("state","review")))assertFalse(ProjectProcurementCancellation.neverDispatched(data,row))
        assertThrows(Exception::class.java) {ProjectProcurementCancellation.storage(f.owner,f.menu,f.project,"../material")}
    }
    @Test fun cancellationTokenBindsSourceQueueArchiveDirectoryAndProjectReadStamps() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val expected=token(pending.data,pending.row,stamps)
        for(key in stamps.keys)assertThrows(Exception::class.java) {
            ProjectProcurementCancellation.cancel(pending.data,pending.queue,f.operation,expected,f.request,stamps+mapOf(key to "f".repeat(64)))
        }
        assertThrows(Exception::class.java) {ProjectProcurementCancellation.inspect(pending.data,pending.row,stamps.filterKeys {it!=f.moduleKey})}
        val occupied=stamps.mapValues {(key,value)->if(key.contains(":archive:"))"f".repeat(64) else value}
        assertFalse(ProjectProcurementCancellation.inspect(pending.data,pending.row,occupied).getBoolean("canCancel"))
    }
    @Test fun oldCancellationStillVerifiesAfterLaterMaterialAcknowledgementsAdvanceTheSource() {
        val pending=f.pending(f.raw(target=f.target(5)));val original=f.copy(pending.data).put("acknowledgedVersion",0).put("acknowledgedContext",f.target().context)
        val next=cancel(original,pending.queue,pending.row);val current=f.target(7);val grant=f.grant(current)
        val evidence=ProjectProcurementDrafts.evidence(next.data,next.queue,current)
        val saved=ProjectProcurementDrafts.save(f.storage(),current,next.data,grant,evidence,ProjectProcurementDrafts.token(f.storage(),next.data,grant,evidence),f.values())
        val queued=ProjectProcurementDrafts.submit(f.storage(),current,saved,grant,ProjectProcurementDrafts.token(f.storage(),saved,grant,evidence),f.request,next.queue)
        val sending=ProjectProcurementDrafts.claim(queued.data,queued.queue,f.request,f.claim,grant)
        val done=ProjectProcurementDrafts.resolve(sending.data,sending.queue,f.request,f.claim,f.receipt(f.raw(target=current),operation=f.request))
        assertTrue(done.acknowledged);assertEquals(7L,done.data.getLong("acknowledgedVersion"))
        f.same(next.reply,ProjectProcurementCancellation.terminal(done.data,done.queue,f.operation,next.archive))
        assertEquals("cancelled",ProjectProcurementDrafts.historyItem(done.data,next.archiveId,done.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive).getString("status"))
        val corrupt=f.copy(next.archive).apply {getJSONObject("cancellation").getJSONObject("sourceAcknowledgement").put("acknowledgedVersion",7)}
        assertThrows(Exception::class.java) {ProjectProcurementCancellation.terminal(done.data,done.queue,f.operation,corrupt)}
    }
    @Test fun terminalProofCannotBeRelabelledAsAnAcknowledgmentOrHideChangedOriginalBytes() {
        val pending=f.pending();val next=cancel(pending.data,pending.queue,pending.row)
        val altered=listOf(f.copy(next.archive).put("owner",f.claim+":"+f.owner.substringAfter(':')),
            f.copy(next.archive).apply {getJSONObject("cancellation").put("key",f.request)},f.copy(next.archive).apply {getJSONObject("cancellation").put("status","done")},
            f.copy(next.archive).apply {getJSONObject("cancellation").put("queueRaw",f.copy(pending.row).put("claim",f.claim).toString())},
            f.copy(next.archive).put("raw",pending.data.getJSONObject("slot").toString()+" trailing"))
        for(archive in altered)assertThrows(Exception::class.java) {ProjectProcurementCancellation.terminal(next.data,next.queue,f.operation,archive)}
        assertThrows(Exception::class.java) {ProjectProcurementCancellation.terminal(next.data,f.copy(next.queue).put("rows",JSONArray().put(pending.row)),f.operation,next.archive)}
    }
    @Test fun retiredSubmissionCannotBeReusedAndUnrelatedRowsContactDraftsLocatorsAndHistorySurvive() {
        val pending=f.pending();val other=JSONObject().put("key",f.request).put("kind","crm").put("state","review").put("input",JSONObject().put("raw","Other original"))
        val queue=f.copy(pending.queue).apply {getJSONArray("rows").put(other);put("contactDraft",JSONObject().put("name","Saved contact"))}
        val next=cancel(pending.data,queue,pending.row)
        f.same(other,next.queue.getJSONArray("rows").getJSONObject(0));assertEquals("Saved contact",next.queue.getJSONObject("contactDraft").getString("name"))
        f.same(queue.getJSONObject("projectProcurementSources"),next.queue.getJSONObject("projectProcurementSources"))
        val evidence=ProjectProcurementDrafts.evidence(next.data,next.queue,f.target());val token=ProjectProcurementDrafts.token(f.storage(),next.data,f.grant(),evidence)
        val saved=ProjectProcurementDrafts.save(f.storage(),f.target(),next.data,f.grant(),evidence,token,f.values())
        assertThrows(Exception::class.java) {ProjectProcurementDrafts.submit(f.storage(),f.target(),saved,f.grant(),ProjectProcurementDrafts.token(f.storage(),saved,f.grant(),evidence),f.operation,next.queue)}
        assertThrows(Exception::class.java) {ProjectProcurementDrafts.claim(pending.data,f.copy(next.queue).put("rows",JSONArray().put(pending.row)),f.operation,f.claim,f.grant())}
        assertFalse(next.data.has("slot"));assertEquals("cancelled",next.reply.getString("status"))
    }
    @Test fun fullArchiveCapacityAndMalformedHistoryCannotRemoveAnyOriginal() {
        val pending=f.pending();val data=f.copy(pending.data);val archives=JSONObject()
        repeat(128) {archives.put(it.toString(16).padStart(64,'0'),JSONObject().put("old",it))};data.put("archives",archives)
        assertThrows(Exception::class.java) {cancel(data,pending.queue,pending.row)}
        assertTrue(data.has("slot"));assertEquals(1,pending.queue.getJSONArray("rows").length())
        assertThrows(Exception::class.java) {cancel(pending.data,f.copy(pending.queue).put("projectProcurementCancelled",JSONArray()),pending.row)}
    }
    @Test fun archiveSourceAndQueueCommitTogetherAndPreserveOriginalsOnDiskFailureRevocationOrConcurrentWrites() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"market-cancel-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"market-cancel-${LocalWork.digest(key)}"))
        WorkspaceDb(app,path).use {db->
            val pending=f.pending();val source=f.storage();val queue=f.queueKey;val expected=f.stamps(pending.data,true);val archiveKey=expected.keys.single {it.contains(":archive:")}
            fun snap(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
            for(key in expected.keys.filterNot {it==archiveKey})db.saveJson(key,legacy(key),when(key) {source->pending.data;queue->pending.queue;else->JSONObject().put("currentReadGrant",true)}){_,bytes->bytes}
            val stamps=expected.keys.associateWith {snap(it).stamp};val next=ProjectProcurementCancellation.cancel(pending.data,pending.queue,f.operation,token(pending.data,pending.row,stamps),f.request,stamps)
            val writes=linkedMapOf(archiveKey to next.archive,source to next.data,queue to next.queue)
            for(fail in writes.keys) {
                assertThrows(IllegalStateException::class.java) {db.editorTransaction(stamps,writes,::legacy,{true}){key,bytes->if(key==fail)error("Full disk") else bytes}}
                assertEquals(stamps,stamps.keys.associateWith {snap(it).stamp})
            }
            var checks=0;assertThrows(IllegalStateException::class.java) {db.editorTransaction(stamps,writes,::legacy,{++checks==1}){_,bytes->bytes}}
            assertEquals(stamps,stamps.keys.associateWith {snap(it).stamp})
            db.saveJson(f.moduleKey,legacy(f.moduleKey),JSONObject().put("revoked",true)){_,bytes->bytes}
            assertFalse(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes});assertEquals("",snap(archiveKey).stamp);f.same(pending.data,snap(source).value)
            db.saveJson(f.moduleKey,legacy(f.moduleKey),JSONObject().put("currentReadGrant",true)){_,bytes->bytes}
            assertTrue(db.editorTransaction(stamps,writes,::legacy,{true}){_,bytes->bytes})
            f.same(next.reply,ProjectProcurementCancellation.terminal(snap(source).value,snap(queue).value,f.operation,snap(archiveKey).value))
        }
    }
}
