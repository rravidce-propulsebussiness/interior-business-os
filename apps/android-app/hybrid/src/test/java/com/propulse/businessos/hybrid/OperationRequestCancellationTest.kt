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
class OperationRequestCancellationTest {
    private val f=RequestFixture
    @Test fun neverDispatchedCancellationRetainsFullSourceChoicesAndOriginalSubmission() {
        for(operation in OperationRequestSources.operations) {
            val pending=f.pending(f.raw(f.target(operation)));val stamps=f.stamps(pending.data,true)
            val inspected=OperationRequestCancellation.inspect(pending.data,pending.row,stamps);assertTrue(inspected.getBoolean("canCancel"))
            val plan=OperationRequestCancellation.cancel(pending.data,pending.queue,f.key,inspected.getString("token"),f.restart,stamps)
            assertEquals(0,plan.queue.getJSONArray("rows").length());assertFalse(plan.data.has("slot"));assertTrue(OperationRequestCancellation.retired(plan.queue,f.key))
            assertEquals(pending.data.getJSONObject("slot").toString(),plan.archive.getString("raw"));assertEquals("cancelled",plan.reply.getString("status"))
            val item=OperationRequestDrafts.originalHistory(plan.data,plan.archiveId,plan.data.getJSONObject("archives").getJSONObject(plan.archiveId),plan.archive)
            assertEquals(f.key,item.getString("submissionId"));assertTrue(item.isNull("receipt"));f.same(pending.data.getJSONObject("slot").getJSONObject("values"),item.getJSONObject("values"))
            f.same(plan.reply,OperationRequestCancellation.terminal(plan.data,plan.queue,f.key,plan.archive))
        }
    }
    @Test fun ambiguousAttemptOrUnknownFieldsCannotBeTreatedAsNeverSent() {
        val pending=f.pending()
        for(field in listOf("claim","receipt","remote","attempted"))assertFalse(OperationRequestCancellation.neverDispatched(pending.data,f.copy(pending.row).put(field,JSONObject.NULL)))
        val changed=f.copy(pending.data);changed.getJSONObject("slot").put("uploaded",false)
        assertFalse(OperationRequestCancellation.neverDispatched(changed,pending.row))
        val sending=f.sent();assertFalse(OperationRequestCancellation.neverDispatched(sending.data,sending.row))
        val uncertain=OperationRequestDrafts.resolve(sending.data,sending.queue,f.key,f.claim,JSONObject())
        assertFalse(OperationRequestCancellation.inspect(uncertain.data,uncertain.row,f.stamps(uncertain.data,true)).getBoolean("canCancel"))
    }
    @Test fun originalLocalIdentityAndCompleteRawSnapshotsCannotBeSubstituted() {
        val pending=f.pending();val altered=f.copy(pending.row);altered.getJSONObject("operationRequest").put("recordId",f.local2)
        assertThrows(Exception::class.java){OperationRequestCancellation.original(pending.data,altered)}
        val source=f.copy(pending.data);source.getJSONObject("slot").getJSONObject("source").getJSONObject("target").put("context",f.restart+":"+"c".repeat(32))
        assertFalse(OperationRequestCancellation.neverDispatched(source,pending.row))
        val values=f.copy(pending.data);values.getJSONObject("slot").getJSONObject("values").put("reason","Different original")
        assertFalse(OperationRequestCancellation.neverDispatched(values,pending.row))
    }
    @Test fun cancellationTokenPinsQueueSourceArchiveAndCurrentReadAuthority() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val token=OperationRequestCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        for(key in stamps.keys)assertThrows(Exception::class.java){OperationRequestCancellation.cancel(pending.data,pending.queue,f.key,token,f.restart,stamps+mapOf(key to "7".repeat(64)))}
        val wrong=stamps.toMutableMap();val module=wrong.remove(f.moduleKey)!!;wrong["${f.queueKey}:quotation-options:module:${ProjectWorkspaces.PREFIX}${f.project}"]=module
        assertThrows(Exception::class.java){OperationRequestCancellation.inspect(pending.data,pending.row,wrong)}
        assertEquals(1,pending.queue.getJSONArray("rows").length());assertTrue(pending.data.has("slot"))
    }
    @Test fun cancellationArchiveRequiresOriginalPreclaimEvidenceAndCannotRetireAnotherIdentity() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val token=OperationRequestCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        val plan=OperationRequestCancellation.cancel(pending.data,pending.queue,f.key,token,f.restart,stamps)
        val forged=f.copy(plan.archive);forged.getJSONObject("cancellation").put("queueRaw",f.copy(pending.row).put("claim",f.claim).toString())
        assertThrows(Exception::class.java){OperationRequestCancellation.terminal(plan.data,plan.queue,f.key,forged)}
        assertThrows(Exception::class.java){OperationRequestCancellation.terminal(plan.data,plan.queue,f.claim,plan.archive)}
        assertThrows(Exception::class.java){OperationRequestDrafts.submit(f.storage(),f.target(),f.raw(),f.grant(),"a".repeat(64),f.key,plan.queue)}
    }
}
