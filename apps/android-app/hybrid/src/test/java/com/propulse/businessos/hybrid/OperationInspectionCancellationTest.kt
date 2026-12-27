package com.propulse.businessos.hybrid

import android.app.Application
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationInspectionCancellationTest {
    private val f=InspectionFixture
    @Test fun neverDispatchedCancellationArchivesExactRawReviewSourceAndQueueEvidence() {
        for(op in OperationInspectionSources.operations) {val pending=f.pending(f.raw(f.identity(op)));val stamps=f.stamps(pending.data,true);val shown=OperationInspectionCancellation.inspect(pending.data,pending.row,stamps);assertTrue(op,shown.getBoolean("canCancel"));val cancelled=OperationInspectionCancellation.cancel(pending.data,pending.queue,f.submission,shown.getString("token"),f.request,stamps);assertEquals("cancelled",cancelled.reply.getString("status"));assertEquals(0,cancelled.queue.getJSONArray("rows").length());assertFalse(cancelled.data.has("slot"));assertTrue(OperationInspectionCancellation.retired(cancelled.queue,f.submission));val original=OperationInspectionDrafts.historyItem(cancelled.data,cancelled.archiveId,cancelled.data.getJSONObject("archives").getJSONObject(cancelled.archiveId),cancelled.archive);f.same(pending.data.getJSONObject("slot").getJSONObject("review"),original.getJSONObject("review"));f.same(f.values(op),original.getJSONObject("values"));assertTrue(original.isNull("receipt"))}
    }
    @Test fun anyAttemptEvidenceOrAmbiguousStatePermanentlyDisablesCancellation() {
        val pending=f.pending();for(field in listOf("claim","remote","receipt")) {val row=f.copy(pending.row).put(field,JSONObject.NULL);assertFalse(OperationInspectionCancellation.neverDispatched(pending.data,row))}
        val sent=f.sent();assertFalse(OperationInspectionCancellation.neverDispatched(sent.data,sent.row));val lost=OperationInspectionDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,JSONObject());assertFalse(OperationInspectionCancellation.neverDispatched(lost.data,lost.row))
        val changed=f.copy(pending.data);changed.getJSONObject("slot").getJSONObject("submission").put("receiptVersion",JSONObject.NULL);assertFalse(OperationInspectionCancellation.neverDispatched(changed,pending.row))
    }
    @Test fun reviewHeldBeforeClaimCanCancelButReceiptLookupCannotInventAnAttempt() {
        val pending=f.pending();val grant=f.grant().copy(submit=false);val held=OperationInspectionDrafts.claim(pending.data,pending.queue,f.submission,f.claim,grant);assertTrue(OperationInspectionCancellation.neverDispatched(held.data,held.row));assertFalse(OperationInspectionDrafts.receiptReady(held.row));assertThrows(Exception::class.java) {OperationInspectionDrafts.prepareReceipt(held.data,held.queue,f.submission,f.stamps(held.data))}
        val stamps=f.stamps(held.data,true);val shown=OperationInspectionCancellation.inspect(held.data,held.row,stamps);assertTrue(OperationInspectionCancellation.cancel(held.data,held.queue,f.submission,shown.getString("token"),f.request,stamps).reply.getString("status")=="cancelled")
    }
    @Test fun cancellationTokensBindRawQueueArchiveAndIndependentCurrentReadAuthority() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val token=OperationInspectionCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        for(key in stamps.keys) {val changed=stamps+mapOf(key to "1".repeat(64));assertThrows(Exception::class.java) {OperationInspectionCancellation.cancel(pending.data,pending.queue,f.submission,token,f.request,changed)}}
        val raw=f.copy(pending.data);raw.getJSONObject("slot").getJSONObject("values").put("notes","Changed original");assertFalse(OperationInspectionCancellation.neverDispatched(raw,pending.row))
    }
    @Test fun cancelledIdentityCannotBeReusedAndTamperedArchiveLabelsDoNotProveCancellation() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val shown=OperationInspectionCancellation.inspect(pending.data,pending.row,stamps);val cancelled=OperationInspectionCancellation.cancel(pending.data,pending.queue,f.submission,shown.getString("token"),f.request,stamps)
        assertThrows(Exception::class.java) {f.pending(queue=cancelled.queue)}
        val changed=f.copy(cancelled.archive);changed.getJSONObject("cancellation").put("queueFingerprint","0".repeat(64));assertThrows(Exception::class.java) {OperationInspectionCancellation.terminal(cancelled.data,cancelled.queue,f.submission,changed)}
        f.same(cancelled.reply,OperationInspectionCancellation.terminal(cancelled.data,cancelled.queue,f.submission,cancelled.archive))
    }
}
