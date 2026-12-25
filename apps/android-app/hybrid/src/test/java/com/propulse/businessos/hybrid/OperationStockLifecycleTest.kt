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
class OperationStockLifecycleTest {
    private val f=StockFixture
    private val none=OperationStockCommands.Evidence()
    private fun token(entry:JSONObject,data:JSONObject,grant:OperationStockSources.Grant)=OperationStockDrafts.token(f.storage(entry),data,grant,none)
    @Test fun unfinishedRawFieldsSaveBeforeReviewAndRemainLossless() {
        val entry=f.preparation();val raw=f.values(entry).put("lot_id","").put("source_location_id","").put("movement_date","2026-").put("quantity","-.").put("reason","\ud800 exact \udc00 😀 \u0000")
        val data=f.raw(entry,raw,false);val grant=f.grant(entry,raw);val shown=OperationStockDrafts.view(f.storage(entry),data,grant,none)
        f.same(raw,shown.getJSONObject("values"));assertTrue(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canReview"));assertFalse(shown.getBoolean("canSubmit"));assertTrue(shown.isNull("review"));assertTrue(shown.isNull("source"));assertTrue(shown.isNull("target"))
        val restored=JSONObject(String(JsonUtf8.bytes(data),Charsets.UTF_8));assertEquals(raw.getString("reason"),restored.getJSONObject("slot").getJSONObject("values").getString("reason"));f.same(data,restored)
        val partial=OperationStockDrafts.review(f.storage(entry),data,grant,none,token(entry,data,grant),grant.review()!!)
        assertNotNull(partial.data.getJSONObject("slot").optJSONObject("review"));assertTrue(partial.data.getJSONObject("slot").isNull("source"));assertFalse(runCatching {f.pending(entry,partial.data)}.isSuccess)
    }
    @Test fun rawSelectionEditsPreserveEarlierReviewUntilExplicitCapture() {
        val entry=f.preparation();val data=f.raw(entry);val before=data.getJSONObject("slot").getJSONObject("review");val grant=f.grant(entry)
        val values=f.values(entry).put("lot_id","").put("quantity","2.")
        val saved=OperationStockDrafts.save(f.storage(entry),data,grant,none,token(entry,data,grant),values);val current=f.grant(entry,values)
        f.same(before,saved.getJSONObject("slot").getJSONObject("review"));assertTrue(saved.getJSONObject("slot").isNull("target"));assertTrue(OperationStockDrafts.view(f.storage(entry),saved,current,none).getBoolean("canReview"))
        val reviewed=OperationStockDrafts.review(f.storage(entry),saved,current,none,token(entry,saved,current),current.review()!!)
        val original=OperationStockDrafts.historyItem(reviewed.data,reviewed.archiveId,reviewed.data.getJSONObject("archives").getJSONObject(reviewed.archiveId),reviewed.archive!!)
        f.same(before,original.getJSONObject("review"));f.same(values,reviewed.data.getJSONObject("slot").getJSONObject("values"));assertTrue(reviewed.data.getJSONObject("slot").isNull("source"))
    }
    @Test fun staleDisplayedReviewOrReplayedTokenCannotCaptureDifferentBodies() {
        val entry=f.preparation();val data=f.raw(entry,review=false);val grant=f.grant(entry);val token=token(entry,data,grant);val wrong=grant.review()!!
        wrong.getJSONObject("fragments").put("lot",JSONObject.NULL)
        assertThrows(Exception::class.java) {OperationStockDrafts.review(f.storage(entry),data,grant,none,token,wrong)}
        val saved=OperationStockDrafts.review(f.storage(entry),data,grant,none,token,grant.review()!!)
        assertThrows(Exception::class.java) {OperationStockDrafts.review(f.storage(entry),saved.data,grant,none,token,grant.review()!!)}
    }
    @Test fun everyProjectCompanyAndSparseActionFixesRawSourceAndExactReceipt() {
        for(entry in f.entries) {
            val id=f.identity(entry);val raw=f.raw(entry);val pending=f.pending(entry,raw);val sent=OperationStockDrafts.claim(pending.data,pending.queue,entry.getString("submissionId"),f.claim,f.grant(entry))
            assertTrue(id.toString(),sent.claimed);assertTrue(OperationStockDrafts.receiptReady(sent.row));assertFalse(OperationStockCancellation.neverDispatched(sent.data,sent.row))
            val done=OperationStockDrafts.resolve(sent.data,sent.queue,entry.getString("submissionId"),f.claim,entry.getJSONObject("receipt"));assertTrue(id.toString(),done.acknowledged)
            f.same(raw.getJSONObject("slot").getJSONObject("values"),done.data.getJSONObject("slot").getJSONObject("values"));f.same(entry.getJSONObject("source"),done.data.getJSONObject("slot").getJSONObject("source"))
            val shown=OperationStockDrafts.view(f.storage(entry),done.data,f.grant(entry),none);assertEquals("done",shown.getString("status"));for(flag in listOf("canSave","canReview","canSubmit","canStartCurrent","canStartFresh"))assertFalse(flag,shown.getBoolean(flag));f.same(entry.getJSONObject("receipt"),shown.getJSONObject("receipt"))
        }
    }
    @Test fun lostDeliveryUsesOriginalReadOnlyReceiptTicketAndNeverRequeues() {
        val entry=f.preparation(OperationStockSources.ADJUSTMENT,true);val pending=f.pending(entry);val key=entry.getString("submissionId");val sent=OperationStockDrafts.claim(pending.data,pending.queue,key,f.claim,f.grant(entry));val lost=OperationStockDrafts.resolve(sent.data,sent.queue,key,f.claim,JSONObject().put("message","Reply lost"))
        assertEquals("review",lost.row.getString("state"));assertFalse(OperationStockDrafts.ready(lost.row));assertFalse(OperationStockCancellation.neverDispatched(lost.data,lost.row))
        val stamps=f.stamps(entry,lost.data,authorityMenu=f.otherMenu);val ticket=OperationStockDrafts.prepareReceipt(lost.data,lost.queue,key,stamps,f.otherMenu)
        val wrong=f.copy(entry.getJSONObject("receipt")).put("submissionId",f.request);val refused=OperationStockDrafts.reconcile(lost.data,lost.queue,key,ticket.getString("receiptProof"),wrong,stamps,f.otherMenu);assertFalse(refused.acknowledged);f.same(lost.data,refused.data)
        assertThrows(Exception::class.java) {OperationStockDrafts.reconcile(lost.data,lost.queue,key,ticket.getString("receiptProof"),entry.getJSONObject("receipt"),stamps+mapOf(stamps.keys.first() to "f".repeat(64)),f.otherMenu)}
        val done=OperationStockDrafts.reconcile(lost.data,lost.queue,key,ticket.getString("receiptProof"),entry.getJSONObject("receipt"),stamps,f.otherMenu);assertTrue(done.acknowledged);assertEquals("done",OperationStockDrafts.inspectOriginal(done.data,JSONObject()).getString("status"))
    }
    @Test fun sourceChangeHoldsUnsentOriginalAndRetainsSafeCancellation() {
        val entry=f.preparation();val pending=f.pending(entry);val context=f.copy(entry.getJSONObject("context"));context.getJSONObject("choices").getJSONArray("lots").getJSONObject(0).getJSONObject("proof").put("context",f.claim+":"+"d".repeat(32))
        val held=OperationStockDrafts.claim(pending.data,pending.queue,entry.getString("submissionId"),f.claim,f.grant(entry,context=context))
        assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertTrue(OperationStockCancellation.neverDispatched(held.data,held.row));assertFalse(OperationStockDrafts.receiptReady(held.row));f.same(pending.row.getJSONObject("input"),held.row.getJSONObject("input"))
    }
    @Test fun unrelatedChoiceRefreshDoesNotRewriteTheFrozenCommand() {
        val entry=f.preparation();val pending=f.pending(entry);val context=f.copy(entry.getJSONObject("context"));val areas=context.getJSONObject("choices").getJSONArray("areas");val extra=f.copy(areas.getJSONObject(0));extra.getJSONObject("proof").put("id",f.request);areas.put(extra)
        val sent=OperationStockDrafts.claim(pending.data,pending.queue,entry.getString("submissionId"),f.claim,f.grant(entry,context=context));assertTrue(sent.claimed);f.same(pending.row.getJSONObject("input"),sent.row.getJSONObject("input"));f.same(pending.data.getJSONObject("slot").getJSONObject("review"),sent.data.getJSONObject("slot").getJSONObject("review"))
    }
    @Test fun differentIndependentDraftIdentityNeedsItsOwnQueueProvenance() {
        val entry=f.preparation();val pending=f.pending(entry);val identity=f.identity(entry).copy(recordId=f.request);val target=OperationStockSources.selected(identity,entry.getJSONObject("command").getJSONObject("target"))
        val observed=ProtectedOriginals.Observation(pending.data,EditorRecovery.fingerprint(pending.data))
        assertFalse(OperationStockDrafts.queueEvidence(f.owner(entry),f.menu,pending.queue,target,load={observed}).evidence.pending)
        assertTrue(OperationStockDrafts.queueEvidence(f.owner(entry),f.menu,pending.queue,target,load={ProtectedOriginals.Observation(JSONObject(),"")}).evidence.pending)
        val own=OperationStockSources.selected(f.identity(entry),entry.getJSONObject("command").getJSONObject("target"));assertTrue(OperationStockDrafts.queueEvidence(f.owner(entry),f.menu,pending.queue,own,load={observed}).evidence.pending)
    }
    @Test fun unavailableAuthoringDoesNotPreventIndependentRawSave() {
        val entry=f.preparation();val context=f.copy(entry.getJSONObject("context")).put("authorityContext",JSONObject.NULL).put("bases",JSONArray()).put("reason","Current selections unavailable")
        context.put("choices",JSONObject().also {v->for(category in OperationStockFragments.categories)v.put(category,JSONObject.NULL)});context.getJSONObject("access").put("complete",false).put("view",true).put("submit",false)
        val data=f.raw(entry,review=false);val grant=f.grant(entry,context=context);val shown=OperationStockDrafts.view(f.storage(entry),data,grant,none);assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canReview"));assertFalse(shown.getBoolean("canSubmit"))
        val values=f.values(entry).put("reason"," Retain during independent read ");val saved=OperationStockDrafts.save(f.storage(entry),data,grant,none,shown.getString("token"),values);f.same(values,saved.getJSONObject("slot").getJSONObject("values"));assertTrue(saved.getJSONObject("slot").isNull("review"))
    }
}
