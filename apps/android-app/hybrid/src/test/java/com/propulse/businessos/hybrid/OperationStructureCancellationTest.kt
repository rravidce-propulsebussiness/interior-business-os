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
class OperationStructureCancellationTest {
    private val f=StructureFixture
    @Test fun provenUnsentCancellationArchivesTheOriginalAndPreservesEveryUnrelatedQueuedAction() {
        val pending=f.pending();val unrelated=JSONObject().put("key",f.id(70)).put("kind","unrelated").put("state","pending")
        pending.queue.getJSONArray("rows").put(unrelated);val stamps=f.stamps(pending.data,true)
        val shown=OperationStructureCancellation.inspect(pending.data,pending.row,stamps);assertTrue(shown.getBoolean("canCancel"))
        val cancelled=OperationStructureCancellation.cancel(pending.data,pending.queue,f.submission,shown.getString("token"),f.restart,stamps)
        assertFalse(cancelled.data.has("slot"));assertEquals(1,cancelled.queue.getJSONArray("rows").length());f.same(unrelated,cancelled.queue.getJSONArray("rows").getJSONObject(0))
        assertEquals("cancelled",cancelled.reply.getString("status"));assertTrue(OperationStructureCancellation.retired(cancelled.queue,f.submission))
        val original=OperationStructureDrafts.archived(cancelled.data,cancelled.archiveId,cancelled.data.getJSONObject("archives").getJSONObject(cancelled.archiveId),cancelled.archive)
        f.same(pending.data.getJSONObject("slot"),original)
        f.same(cancelled.reply,OperationStructureCancellation.terminal(cancelled.data,cancelled.queue,f.submission,cancelled.archive))
        assertFalse(runCatching {f.pending(key=f.submission,queue=cancelled.queue)}.isSuccess)
    }
    @Test fun attemptedAcknowledgedAndUnknownAttemptShapesCannotBeProvenUnsent() {
        val sent=f.sent();assertFalse(OperationStructureCancellation.neverDispatched(sent.data,sent.row))
        val done=OperationStructureDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,f.exactReceipt())
        assertFalse(OperationStructureCancellation.neverDispatched(done.data,done.row))
        for(field in listOf("claim","receipt","remote","attempt","recovery")) {
            val pending=f.pending();pending.row.put(field,JSONObject.NULL)
            assertFalse(field,OperationStructureCancellation.neverDispatched(pending.data,pending.row))
        }
        val pending=f.pending();pending.row.getJSONObject("operationStructure").put("receiptVersion",JSONObject.NULL)
        assertFalse(OperationStructureCancellation.neverDispatched(pending.data,pending.row))
    }
    @Test fun cancellationRequiresTheDisplayedSourceQueueAuthorityAndEmptyArchiveStamps() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val shown=OperationStructureCancellation.inspect(pending.data,pending.row,stamps)
        for(key in stamps.keys) {
            val changed=stamps+mapOf(key to "f".repeat(64))
            assertFalse(key,runCatching {OperationStructureCancellation.cancel(pending.data,pending.queue,f.submission,shown.getString("token"),f.restart,changed)}.isSuccess)
        }
        assertTrue(OperationStructureCancellation.neverDispatched(pending.data,pending.row));assertFalse(pending.data.has("archives"))
    }
    @Test fun anyTamperedArchiveOrQueueEvidencePreventsTerminalConfirmation() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val token=OperationStructureCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        val cancelled=OperationStructureCancellation.cancel(pending.data,pending.queue,f.submission,token,f.restart,stamps)
        for(field in listOf("raw","fingerprint")) {
            val corrupt=f.copy(cancelled.archive).put(field,"replaced")
            assertFalse(runCatching {OperationStructureCancellation.terminal(cancelled.data,cancelled.queue,f.submission,corrupt)}.isSuccess)
        }
        val corrupt=f.copy(cancelled.archive);corrupt.getJSONObject("cancellation").put("queueRaw",f.copy(pending.row).put("claim",f.claim).toString())
        assertFalse(runCatching {OperationStructureCancellation.terminal(cancelled.data,cancelled.queue,f.submission,corrupt)}.isSuccess)
        val live=f.copy(cancelled.queue).put("rows",JSONArray().put(pending.row))
        assertFalse(runCatching {OperationStructureCancellation.terminal(cancelled.data,live,f.submission,cancelled.archive)}.isSuccess)
    }
    @Test fun fullHistoryOrContradictoryUnsentReviewDoesNotRemoveAnyOriginal() {
        val pending=f.pending();val archives=JSONObject();for(i in 0 until 128)archives.put(LocalWork.digest("older-$i"),JSONObject())
        pending.data.put("archives",archives);val before=f.copy(pending.data);val queue=f.copy(pending.queue);val stamps=f.stamps(pending.data,true)
        val token=OperationStructureCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        assertFalse(runCatching {OperationStructureCancellation.cancel(pending.data,pending.queue,f.submission,token,f.restart,stamps)}.isSuccess)
        f.same(before,pending.data);f.same(queue,pending.queue)
        val next=f.pending();val held=OperationStructureDrafts.claim(next.data,next.queue,f.submission,f.claim,f.grant(submit=false))
        held.row.put("error","unknown dispatch status")
        assertFalse(OperationStructureCancellation.neverDispatched(held.data,held.row))
    }
}
