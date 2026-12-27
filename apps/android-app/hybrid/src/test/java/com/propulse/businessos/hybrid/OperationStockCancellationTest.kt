package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationStockCancellationTest {
    private val f=StockFixture
    @Test fun everyUnsentActionArchivesItsExactCommandAndKeepsTheIdentityClosed() {
        for(entry in f.entries) {
            val pending=f.pending(entry);val key=entry.getString("submissionId");val stamps=f.stamps(entry,pending.data,true);val shown=OperationStockCancellation.inspect(pending.data,pending.row,stamps)
            assertTrue(shown.getBoolean("canCancel"));val next=OperationStockCancellation.cancel(pending.data,pending.queue,key,shown.getString("token"),f.request,stamps)
            assertFalse(next.data.has("slot"));assertEquals(0,next.queue.getJSONArray("rows").length());assertTrue(OperationStockCancellation.retired(next.queue,key));assertEquals("cancelled",next.reply.getString("status"));f.same(pending.row.getJSONObject("input").getJSONObject("values"),next.reply.getJSONObject("values"))
            val meta=next.data.getJSONObject("archives").getJSONObject(next.archiveId);val history=OperationStockDrafts.historyItem(next.data,next.archiveId,meta,next.archive);assertEquals(key,history.getString("submissionId"));assertTrue(history.isNull("receipt"));f.same(entry.getJSONObject("source"),history.getJSONObject("source"))
            val closed=OperationStockDrafts.view(f.storage(entry),next.data,f.grant(entry),OperationStockCommands.Evidence());for(flag in listOf("canSave","canReview","canSubmit","canStartCurrent","canStartFresh"))assertFalse(flag,closed.getBoolean(flag));assertTrue(closed.isNull("values"))
            assertThrows(Exception::class.java) {OperationStockDrafts.save(f.storage(entry),next.data,f.grant(entry),OperationStockCommands.Evidence(),closed.getString("token"),f.values(entry))}
            assertThrows(Exception::class.java) {OperationStockDrafts.replaceRaw(next.data,OperationStockDrafts.rawToken(next.data),f.values(entry),f.claim)}
        }
    }
    @Test fun uncertainAttemptMarkersOrDispatchMakeCancellationUnavailable() {
        val entry=f.preparation();val pending=f.pending(entry)
        for(field in listOf("claim","receipt","remote","attempt")) {
            val row=f.copy(pending.row).put(field,JSONObject.NULL);assertFalse(field,OperationStockCancellation.neverDispatched(pending.data,row))
        }
        val row=f.copy(pending.row);row.getJSONObject("operationStock").put("receiptVersion",JSONObject.NULL);assertFalse(OperationStockCancellation.neverDispatched(pending.data,row))
        val sent=OperationStockDrafts.claim(pending.data,pending.queue,entry.getString("submissionId"),f.claim,f.grant(entry));assertFalse(OperationStockCancellation.inspect(sent.data,sent.row,f.stamps(entry,sent.data,true)).getBoolean("canCancel"))
        assertThrows(Exception::class.java) {OperationStockCancellation.cancel(sent.data,sent.queue,entry.getString("submissionId"),OperationStockCancellation.inspect(sent.data,sent.row,f.stamps(entry,sent.data,true)).getString("token"),f.request,f.stamps(entry,sent.data,true))}
    }
    @Test fun cancellationTokenBindsQueueSourceAuthorityAndArchiveAbsence() {
        val entry=f.preparation(OperationStockSources.COUNT,true);val pending=f.pending(entry);val stamps=f.stamps(entry,pending.data,true);val token=OperationStockCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        for(key in stamps.keys)assertThrows(Exception::class.java) {OperationStockCancellation.cancel(pending.data,pending.queue,entry.getString("submissionId"),token,f.request,stamps+mapOf(key to "7".repeat(64)))}
        val occupied=stamps+mapOf(stamps.keys.single {it.contains(":archive:")} to "8".repeat(64));assertFalse(OperationStockCancellation.inspect(pending.data,pending.row,occupied).getBoolean("canCancel"))
    }
    @Test fun cancellationArchiveRejectsRelabelledAndChangedOriginalEvidence() {
        val entry=f.preparation();val pending=f.pending(entry);val stamps=f.stamps(entry,pending.data,true);val next=OperationStockCancellation.cancel(pending.data,pending.queue,entry.getString("submissionId"),OperationStockCancellation.inspect(pending.data,pending.row,stamps).getString("token"),f.request,stamps)
        val bad=f.copy(next.archive);bad.getJSONObject("cancellation").put("queueRaw",pending.row.put("state","sending").toString());assertThrows(Exception::class.java) {OperationStockCancellation.terminal(next.data,next.queue,entry.getString("submissionId"),bad)}
        val moved=f.copy(next.archive).put("projectId",f.request);assertThrows(Exception::class.java) {OperationStockCancellation.terminal(next.data,next.queue,entry.getString("submissionId"),moved)}
    }
}
