package com.propulse.businessos.hybrid

import android.app.Application
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationInspectionLifecycleTest {
    private val f=InspectionFixture
    private val none=OperationInspectionCommands.Evidence()
    @Test fun unfinishedRawFieldsSaveBeforeAnyReviewAndDoNotBorrowCurrentFragments() {
        val values=f.values().put("template_id","").put("inspector_id","").put("inspection_date","2026-").put("notes"," Keep\u0000 raw 😀 ");val data=f.raw(values=values,review=false);val grant=f.grant(values=values);val shown=OperationInspectionDrafts.view(f.storage(),data,grant,none)
        f.same(values,shown.getJSONObject("values"));assertTrue(shown.isNull("review"));assertTrue(shown.isNull("source"));assertTrue(shown.isNull("target"));assertTrue(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canReview"));assertFalse(shown.getBoolean("canSubmit"));assertFalse(runCatching {f.pending(data)}.isSuccess)
    }
    @Test fun everyRawEditPreservesThePriorReviewVerbatimUntilExplicitReview() {
        val data=f.raw();val before=data.getJSONObject("slot").getJSONObject("review");val grant=f.grant();val values=f.values().put("template_id","").put("area_id",f.ids.getString("area"));val saved=OperationInspectionDrafts.save(f.storage(),data,grant,none,OperationInspectionDrafts.token(f.storage(),data,grant,none),values);val current=f.grant(values=values)
        f.same(before,saved.getJSONObject("slot").getJSONObject("review"));assertTrue(saved.getJSONObject("slot").isNull("source"));assertTrue(OperationInspectionDrafts.view(f.storage(),saved,current,none).getBoolean("canReview"));assertFalse(OperationInspectionDrafts.view(f.storage(),saved,current,none).getBoolean("canSubmit"))
        val reviewed=OperationInspectionDrafts.review(f.storage(),saved,current,none,OperationInspectionDrafts.token(f.storage(),saved,current,none),current.review()!!)
        f.same(values,reviewed.data.getJSONObject("slot").getJSONObject("values"));f.same(before,OperationInspectionDrafts.historyItem(reviewed.data,reviewed.archiveId,reviewed.data.getJSONObject("archives").getJSONObject(reviewed.archiveId),reviewed.archive!!).getJSONObject("review"))
    }
    @Test fun staleOrDifferentDisplayedReviewCannotCaptureNewFragmentsSilently() {
        val data=f.raw(review=false);val grant=f.grant();val token=OperationInspectionDrafts.token(f.storage(),data,grant,none);val wrong=grant.review()!!;wrong.getJSONObject("fragments").put("template",JSONObject.NULL)
        assertThrows(Exception::class.java) {OperationInspectionDrafts.review(f.storage(),data,grant,none,token,wrong)}
        val reviewed=OperationInspectionDrafts.review(f.storage(),data,grant,none,token,grant.review()!!);assertThrows(Exception::class.java) {OperationInspectionDrafts.review(f.storage(),reviewed.data,grant,none,token,grant.review()!!)};f.same(f.values(),reviewed.data.getJSONObject("slot").getJSONObject("values"))
    }
    @Test fun eachCanonicalActionFixesItsRawSourceAndAcknowledgesOnlyItsExactReceipt() {
        for(op in OperationInspectionSources.operations) {val id=f.identity(op);val prepared=f.raw(id);val sent=f.sent(prepared);assertTrue(op,sent.claimed);assertTrue(OperationInspectionDrafts.receiptReady(sent.row));assertFalse(OperationInspectionCancellation.neverDispatched(sent.data,sent.row));val done=OperationInspectionDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,f.receipt(op));assertTrue(op,done.acknowledged);assertEquals("done",done.row.getString("state"));f.same(prepared.getJSONObject("slot").getJSONObject("values"),done.data.getJSONObject("slot").getJSONObject("values"));val shown=OperationInspectionDrafts.view(f.storage(id),done.data,f.grant(id,f.values(op)),none);assertFalse(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canReview"));assertFalse(shown.getBoolean("canSubmit"));f.same(f.receipt(op),shown.getJSONObject("receipt"))}
    }
    @Test fun lostDeliveryNeverRequeuesAndReadOnlyReceiptRecoveryKeepsItsExactTicket() {
        val sent=f.sent();val lost=OperationInspectionDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,JSONObject().put("message","Reply lost"));assertEquals("review",lost.row.getString("state"));assertFalse(OperationInspectionDrafts.ready(lost.row));assertFalse(OperationInspectionCancellation.neverDispatched(lost.data,lost.row))
        val stamps=f.stamps(lost.data,active=f.activeMenu);val ticket=OperationInspectionDrafts.prepareReceipt(lost.data,lost.queue,f.submission,stamps,f.activeMenu);val mismatch=f.receipt().put("submissionId",f.claim);val refused=OperationInspectionDrafts.reconcile(lost.data,lost.queue,f.submission,ticket.getString("receiptProof"),mismatch,stamps,f.activeMenu);assertFalse(refused.acknowledged);f.same(lost.data,refused.data)
        val changed=stamps+mapOf(stamps.keys.first() to "6".repeat(64));assertThrows(Exception::class.java) {OperationInspectionDrafts.reconcile(lost.data,lost.queue,f.submission,ticket.getString("receiptProof"),f.receipt(),changed,f.activeMenu)}
        val done=OperationInspectionDrafts.reconcile(lost.data,lost.queue,f.submission,ticket.getString("receiptProof"),f.receipt(),stamps,f.activeMenu);assertTrue(done.acknowledged);assertEquals("done",OperationInspectionDrafts.inspectOriginal(done.data,JSONObject()).getString("status"))
    }
    @Test fun sourceChangesHoldTheOriginalClaimWithoutDestroyingRawOrReview() {
        val pending=f.pending();val context=f.context();context.getJSONObject("choices").getJSONArray("templates").getJSONObject(0).getJSONObject("proof").put("context",f.claim+":"+"d".repeat(32));val changed=f.grant(context=context);val held=OperationInspectionDrafts.claim(pending.data,pending.queue,f.submission,f.claim,changed)
        assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertTrue(OperationInspectionCancellation.neverDispatched(held.data,held.row));assertFalse(OperationInspectionDrafts.receiptReady(held.row));f.same(pending.data.getJSONObject("slot").getJSONObject("review"),held.data.getJSONObject("slot").getJSONObject("review"));assertThrows(Exception::class.java) {OperationInspectionDrafts.prepareReceipt(held.data,held.queue,f.submission,f.stamps(held.data))}
    }
    @Test fun unrelatedInventoryRefreshCanStillProveTheIdenticalFrozenTarget() {
        val pending=f.pending();val context=f.context();val extra=f.copy(context.getJSONArray("records").getJSONObject(0));extra.getJSONObject("record").put("id",f.claim);for(k in listOf("save","approve"))extra.getJSONObject(k).getJSONObject("target").put("inspectionId",f.claim);context.getJSONArray("records").put(extra)
        val claim=OperationInspectionDrafts.claim(pending.data,pending.queue,f.submission,f.claim,f.grant(context=context));assertTrue(claim.claimed);f.same(pending.row.getJSONObject("input"),claim.row.getJSONObject("input"));f.same(pending.data.getJSONObject("slot").getJSONObject("review"),claim.data.getJSONObject("slot").getJSONObject("review"))
    }
    @Test fun independentCreationsRequireTheirOwnRetainedProvenance() {
        val first=f.pending();val other=f.identity().copy(recordId=f.claim);val target=OperationInspectionSources.selected(other,f.selected(first.data).publicJson());val proof=OperationInspectionDrafts.queueEvidence(f.owner,f.menu,first.queue,target,load={f.observe(first.data)});assertFalse(proof.evidence.pending)
        assertTrue(OperationInspectionDrafts.queueEvidence(f.owner,f.menu,first.queue,target,load={f.observe(JSONObject())}).evidence.pending)
        assertTrue(OperationInspectionDrafts.queueEvidence(f.owner,f.menu,first.queue,f.selected(first.data),load={f.observe(first.data)}).evidence.pending)
    }
    @Test fun rawAndStrictCommandsObserveSeparateCharacterAndByteBoundaries() {
        val value=f.values().put("notes","😀".repeat(10000));val grant=f.grant(values=value);assertTrue(grant.accepts(value));value.put("notes","😀".repeat(10001));OperationInspectionCommands.validateValues(OperationInspectionSources.CREATE,value);assertFalse(f.grant(values=value).accepts(value))
        val save=f.values(OperationInspectionSources.SAVE);save.getJSONArray("results").getJSONObject(0).put("note","😀".repeat(3000));assertTrue(f.grant(f.identity(OperationInspectionSources.SAVE),save).accepts(save));save.getJSONArray("results").getJSONObject(0).put("note","😀".repeat(3001));OperationInspectionCommands.validateValues(OperationInspectionSources.SAVE,save);assertFalse(f.grant(f.identity(OperationInspectionSources.SAVE),save).accepts(save))
    }
    @Test fun frozenChecklistKeysAndAllDecisionsKeepCanonicalRequiredItemRules() {
        for(status in OperationInspectionRecords.decisions) {val values=f.values(OperationInspectionSources.APPROVE).put("status",status);values.getJSONArray("results").getJSONObject(0).put("result","not_checked");assertFalse(f.grant(f.identity(OperationInspectionSources.APPROVE),values).accepts(values));values.getJSONArray("results").getJSONObject(0).put("result","fail");assertEquals(status!="passed",f.grant(f.identity(OperationInspectionSources.APPROVE),values).accepts(values))}
        val duplicate=f.values(OperationInspectionSources.SAVE);duplicate.getJSONArray("results").getJSONObject(1).put("key","finish");assertFalse(f.grant(f.identity(OperationInspectionSources.SAVE),duplicate).accepts(duplicate))
        val empty=f.values(OperationInspectionSources.SAVE).put("results",JSONArray());OperationInspectionCommands.validateValues(OperationInspectionSources.SAVE,empty);assertFalse(f.grant(f.identity(OperationInspectionSources.SAVE),empty).accepts(empty))
    }
}
