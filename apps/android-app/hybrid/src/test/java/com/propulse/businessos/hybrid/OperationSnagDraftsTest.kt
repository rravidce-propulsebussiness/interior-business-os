package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationSnagDraftsTest {
    private val f=SnagFixture
    @Test fun rawPreparationIsIndependentOfCompleteCurrentChoicesAndRetainsAnEarlierReview() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val data=f.raw(e);val before=f.copy(data.getJSONObject("slot").getJSONObject("review"));val raw=f.values(e).put("vendor_id","").put("assigned_to","unfinished")
        val context=f.copy(e.getJSONObject("context")).put("creation",JSONObject.NULL).put("assignmentContext",JSONObject.NULL).put("records",JSONArray()).put("choices",OperationSnagSources.emptyChoices()).put("reason","Complete source unavailable");context.getJSONObject("access").put("complete",false).put("submit",false)
        val grant=f.grant(e,raw,context);val shown=OperationSnagDrafts.view(f.storage(e),data,grant,OperationSnagCommands.Evidence());assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canReview"));assertFalse(shown.getBoolean("canSubmit"))
        val saved=OperationSnagDrafts.save(f.storage(e),data,grant,OperationSnagCommands.Evidence(),shown.getString("token"),raw);f.same(before,saved.getJSONObject("slot").getJSONObject("review"));f.same(raw,saved.getJSONObject("slot").getJSONObject("values"));assertTrue(saved.getJSONObject("slot").isNull("target"));assertTrue(saved.getJSONObject("slot").isNull("source"))
    }
    @Test fun explicitReviewPinsExactlyTheDisplayedPartialReferencesAndArchivesPriorRaw() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val raw=f.values(e).put("assigned_to","").put("vendor_id","");val data=f.raw(e,raw,false);val grant=f.grant(e,raw);val token=OperationSnagDrafts.token(f.storage(e),data,grant,OperationSnagCommands.Evidence())
        val reviewed=OperationSnagDrafts.review(f.storage(e),data,grant,OperationSnagCommands.Evidence(),token,checkNotNull(grant.review()));assertTrue(reviewed.data.getJSONObject("slot").isNull("source"));f.same(raw,OperationSnagDrafts.historyItem(reviewed.data,reviewed.archiveId,reviewed.data.getJSONObject("archives").getJSONObject(reviewed.archiveId),checkNotNull(reviewed.archive)).getJSONObject("values"))
        val changed=f.copy(checkNotNull(grant.review()));changed.getJSONObject("base").getJSONObject("target").put("context",f.claim+":"+"e".repeat(32));assertThrows(Exception::class.java) {OperationSnagDrafts.review(f.storage(e),data,grant,OperationSnagCommands.Evidence(),token,changed)}
    }
    @Test fun allActionsFreezeOriginalInputsAcrossQueueClaimAndExactReceipt() {
        for(e in f.entries) {val pending=f.pending(e);val before=JsonUtf8.text(pending.data.getJSONObject("slot").getJSONObject("values"));assertTrue(OperationSnagDrafts.ready(pending.row));val sent=OperationSnagDrafts.claim(pending.data,pending.queue,pending.row.getString("key"),f.claim,f.grant(e),observed=OperationSnagCommands.Evidence());assertTrue(sent.claimed);assertTrue(OperationSnagDrafts.receiptReady(sent.row));val done=OperationSnagDrafts.resolve(sent.data,sent.queue,pending.row.getString("key"),f.claim,e.getJSONObject("receipt"));assertTrue(e.getString("tag"),done.acknowledged);assertFalse(done.data.has("acknowledgement"));assertEquals(before,JsonUtf8.text(done.data.getJSONObject("slot").getJSONObject("values")));assertEquals("done",OperationSnagDrafts.view(f.storage(e),done.data,f.grant(e),OperationSnagCommands.Evidence()).getString("status"))}
    }
    @Test fun aChangedSourceHoldsBeforeAttemptAndUnknownOutcomeNeverReplaysTheCommand() {
        val e=f.preparation();val pending=f.pending(e);val changed=f.copy(e.getJSONObject("context"));changed.getJSONObject("creation").put("context",f.claim+":"+"a".repeat(32));val held=OperationSnagDrafts.claim(pending.data,pending.queue,pending.row.getString("key"),f.claim,f.grant(e,context=changed),observed=OperationSnagCommands.Evidence());assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertTrue(OperationSnagCancellation.neverDispatched(held.data,held.row))
        val sent=OperationSnagDrafts.claim(pending.data,pending.queue,pending.row.getString("key"),f.claim,f.grant(e),observed=OperationSnagCommands.Evidence());val uncertain=OperationSnagDrafts.resolve(sent.data,sent.queue,pending.row.getString("key"),f.claim,JSONObject());assertFalse(uncertain.acknowledged);assertFalse(OperationSnagDrafts.ready(uncertain.row));assertTrue(OperationSnagDrafts.receiptReady(uncertain.row));assertFalse(OperationSnagCancellation.neverDispatched(uncertain.data,uncertain.row))
        assertThrows(Exception::class.java) {OperationSnagDrafts.claim(uncertain.data,uncertain.queue,pending.row.getString("key"),f.request,f.grant(e),observed=OperationSnagCommands.Evidence())}
    }
    @Test fun receiptLookupUsesExactOriginalDespiteCurrentWriteAuthorityBeingUnavailable() {
        val e=f.preparation("snag_verified");val pending=f.pending(e);val sent=OperationSnagDrafts.claim(pending.data,pending.queue,pending.row.getString("key"),f.claim,f.grant(e),observed=OperationSnagCommands.Evidence());val stamps=f.stamps(e,sent.data);val proof=OperationSnagDrafts.prepareReceipt(sent.data,sent.queue,pending.row.getString("key"),stamps)
        val done=OperationSnagDrafts.reconcile(sent.data,sent.queue,pending.row.getString("key"),proof.getString("receiptProof"),e.getJSONObject("receipt"),stamps);assertTrue(done.acknowledged);assertThrows(Exception::class.java) {OperationSnagDrafts.reconcile(sent.data,sent.queue,pending.row.getString("key"),proof.getString("receiptProof"),e.getJSONObject("receipt"),stamps.mapValues {"e".repeat(64)})}
    }
    @Test fun recordRestartArchivesOnceAndKeepsOnlyACompletelyBoundAcknowledgementReference() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val done=f.done(e);val context=f.after(e);val grant=f.grant(e,context=context);val shown=OperationSnagDrafts.view(f.storage(e),done.data,grant,OperationSnagCommands.Evidence());assertTrue(shown.getBoolean("canStartCurrent"))
        val next=OperationSnagDrafts.restart(f.storage(e),done.data,grant,OperationSnagCommands.Evidence(),shown.getString("token"),f.request,checkNotNull(grant.seed()),grant.review());val ack=next.data.getJSONObject("acknowledgement");assertEquals(setOf("format","family","owner","menu","identity","archive","fingerprint","submissionId","target"),OperationSnagSources.fields(ack));assertFalse(ack.has("receipt"));assertFalse(ack.has("source"));assertEquals("done",next.data.getJSONObject("archives").getJSONObject(next.archiveId).getString("status"))
        val target=OperationSnagSources.selection(done.data.getJSONObject("slot").getJSONObject("target"));val key=OperationSnagDrafts.archiveKey(f.storage(e),next.archiveId);assertEquals(target.version,OperationSnagDrafts.acknowledged(next.data,target){assertEquals(key,it);checkNotNull(next.archive)})
        assertThrows(Exception::class.java) {OperationSnagDrafts.acknowledged(next.data,target){JSONObject()}}
        for(field in listOf("owner","menu","fingerprint","submissionId")) {val tampered=f.copy(next.data);tampered.getJSONObject("acknowledgement").put(field,"bad");assertThrows(Exception::class.java) {OperationSnagDrafts.acknowledged(tampered,target){checkNotNull(next.archive)}}}
        val repeat=OperationSnagDrafts.restart(f.storage(e),next.data,grant,OperationSnagCommands.Evidence(),shown.getString("token"),f.request,checkNotNull(grant.seed()),grant.review());assertTrue(repeat.already);f.same(next.data,repeat.data)
    }
    @Test fun completedQueueRowsResolveTheirArchiveAfterRestartWithoutHoldingTheNewVersion() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val done=f.done(e);val context=f.after(e);val grant=f.grant(e,context=context);val next=OperationSnagDrafts.restart(f.storage(e),done.data,grant,OperationSnagCommands.Evidence(),OperationSnagDrafts.token(f.storage(e),done.data,grant,OperationSnagCommands.Evidence()),f.request,checkNotNull(grant.seed()),grant.review());val target=checkNotNull(grant.target(checkNotNull(grant.seed())))
        val files=mapOf(f.storage(e) to next.data,OperationSnagDrafts.archiveKey(f.storage(e),next.archiveId) to checkNotNull(next.archive))
        val evidence=OperationSnagDrafts.queueEvidence(f.owner(e),f.menu,done.queue,target){key->ProtectedOriginals.Observation(files.getValue(key),"e".repeat(64))};assertFalse(evidence.evidence.pending);assertTrue(evidence.evidence.allows(target.version));assertEquals(target.version-1,evidence.evidence.acknowledgedVersion)
        val missing=OperationSnagDrafts.queueEvidence(f.owner(e),f.menu,done.queue,target){key->ProtectedOriginals.Observation(files[key].takeIf {key==f.storage(e)}?:JSONObject(),"e".repeat(64))};assertTrue(missing.evidence.pending)
    }
    @Test fun restartAcceptsAnIneligibleAssignmentSeedWithoutInventingASelectionTarget() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val done=f.done(e);val context=f.after(e);context.getJSONObject("choices").put("members",JSONObject.NULL).put("vendors",JSONObject.NULL);val grant=f.grant(e,context=context);assertNotNull(grant.review());assertNull(grant.target(checkNotNull(grant.seed())))
        val next=OperationSnagDrafts.restart(f.storage(e),done.data,grant,OperationSnagCommands.Evidence(),OperationSnagDrafts.token(f.storage(e),done.data,grant,OperationSnagCommands.Evidence()),f.request,checkNotNull(grant.seed()),grant.review());assertTrue(next.data.getJSONObject("slot").isNull("target"));f.same(grant.seed(),next.data.getJSONObject("slot").getJSONObject("values"));assertTrue(OperationSnagDrafts.view(f.storage(e),next.data,grant,OperationSnagCommands.Evidence()).getBoolean("canSave"))
    }
    @Test fun exactStartRequestAllowsNullableReviewAndRejectsLegacyTargetOrCreationReuse() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val request=f.identity(e).json().put("action","start").put("token","a".repeat(64)).put("request",f.request).put("values",f.values(e)).put("expectedReview",JSONObject.NULL);assertEquals(f.identity(e),OperationSnagDrafts.requestIdentity(request));assertThrows(Exception::class.java) {OperationSnagDrafts.requestIdentity(f.copy(request).put("target",e.getJSONObject("command").getJSONObject("target")))}
        request.put("operation",OperationSnagSources.CREATE).put("mode",OperationSnagSources.CREATION).put("values",f.values());assertThrows(Exception::class.java) {OperationSnagDrafts.requestIdentity(request)}
    }
}
