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
class OperationSnagCancellationTest {
    private val f=SnagFixture
    @Test fun everyUnsentActionArchivesExactRawAndSubmissionAndClosesTheCurrentSlot() {
        for(e in f.entries) {val pending=f.pending(e);val key=pending.row.getString("key");val stamps=f.stamps(e,pending.data,true);val shown=OperationSnagCancellation.inspect(pending.data,pending.row,stamps);assertTrue(shown.getBoolean("canCancel"));val next=OperationSnagCancellation.cancel(pending.data,pending.queue,key,shown.getString("token"),f.request,stamps)
            assertFalse(next.data.has("slot"));assertEquals(0,next.queue.getJSONArray("rows").length());assertTrue(OperationSnagCancellation.retired(next.queue,key));val history=OperationSnagDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive);assertEquals(key,history.getString("submissionId"));assertTrue(history.isNull("receipt"));f.same(e.getJSONObject("source"),history.getJSONObject("source"));f.same(f.values(e),history.getJSONObject("values"))
            val grant=f.grant(e);val closed=OperationSnagDrafts.view(f.storage(e),next.data,grant,OperationSnagCommands.Evidence());assertEquals("draft",closed.getString("status"));for(flag in listOf("canSave","canReview","canSubmit","canStartFresh"))assertFalse(flag,closed.getBoolean(flag));assertEquals(f.identity(e).mode==OperationSnagSources.RECORD,closed.getBoolean("canStartCurrent"));assertTrue(closed.isNull("values"))
            assertThrows(Exception::class.java) {OperationSnagDrafts.replaceRaw(next.data,OperationSnagDrafts.rawToken(next.data),f.values(e),f.claim)}
            if(f.identity(e).mode==OperationSnagSources.RECORD) {val restarted=OperationSnagDrafts.restart(f.storage(e),next.data,grant,OperationSnagCommands.Evidence(),closed.getString("token"),f.claim,checkNotNull(grant.seed()),grant.review());assertEquals(next.archiveId,restarted.archiveId);assertNull(restarted.archive);assertTrue(OperationSnagDrafts.view(f.storage(e),restarted.data,grant,OperationSnagCommands.Evidence()).getBoolean("canSave"))}
        }
    }
    @Test fun anyAttemptOrUnknownMarkerMakesCancellationUnavailable() {
        val e=f.preparation();val pending=f.pending(e)
        for(field in listOf("claim","receipt","remote","attempt"))assertFalse(OperationSnagCancellation.neverDispatched(pending.data,f.copy(pending.row).put(field,JSONObject.NULL)))
        val marker=f.copy(pending.row);marker.getJSONObject("operationSnag").put("receiptVersion",JSONObject.NULL);assertFalse(OperationSnagCancellation.neverDispatched(pending.data,marker))
        val sent=OperationSnagDrafts.claim(pending.data,pending.queue,pending.row.getString("key"),f.claim,f.grant(e),observed=OperationSnagCommands.Evidence());assertFalse(OperationSnagCancellation.inspect(sent.data,sent.row,f.stamps(e,sent.data,true)).getBoolean("canCancel"))
    }
    @Test fun cancellationTokenBindsCurrentReadSourceQueueAndEmptyArchive() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val pending=f.pending(e);val key=pending.row.getString("key");val stamps=f.stamps(e,pending.data,true);val token=OperationSnagCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        for(k in stamps.keys)assertThrows(Exception::class.java) {OperationSnagCancellation.cancel(pending.data,pending.queue,key,token,f.request,stamps+mapOf(k to "7".repeat(64)))}
        val occupied=stamps+mapOf(stamps.keys.single {it.contains(":archive:")} to "8".repeat(64));assertFalse(OperationSnagCancellation.inspect(pending.data,pending.row,occupied).getBoolean("canCancel"))
    }
    @Test fun cancelledArchivesRejectRelabelledOrRewrittenOriginals() {
        val e=f.preparation();val pending=f.pending(e);val key=pending.row.getString("key");val stamps=f.stamps(e,pending.data,true);val next=OperationSnagCancellation.cancel(pending.data,pending.queue,key,OperationSnagCancellation.inspect(pending.data,pending.row,stamps).getString("token"),f.request,stamps)
        val bad=f.copy(next.archive);bad.getJSONObject("cancellation").put("queueRaw",f.copy(pending.row).put("state","sending").toString());assertThrows(Exception::class.java) {OperationSnagCancellation.terminal(next.data,next.queue,key,bad)}
        assertThrows(Exception::class.java) {OperationSnagCancellation.terminal(next.data,next.queue,key,f.copy(next.archive).put("projectId",f.claim))}
    }
}
