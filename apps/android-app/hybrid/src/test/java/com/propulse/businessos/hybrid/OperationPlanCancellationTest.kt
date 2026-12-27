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
class OperationPlanCancellationTest {
    private val f=PlanFixture
    @Test fun neverDispatchedCancellationRetainsFullFrozenSourceManagersAndOriginalSubmission() {
        for(operation in OperationPlanSources.operations) {
            val pending=f.pending(f.raw(f.target(operation)));val stamps=f.stamps(pending.data,true)
            val inspected=OperationPlanCancellation.inspect(pending.data,pending.row,stamps);assertTrue(inspected.getBoolean("canCancel"))
            val plan=OperationPlanCancellation.cancel(pending.data,pending.queue,f.key,inspected.getString("token"),f.restart,stamps)
            assertEquals(0,plan.queue.getJSONArray("rows").length());assertFalse(plan.data.has("slot"));assertTrue(OperationPlanCancellation.retired(plan.queue,f.key))
            assertEquals(pending.data.getJSONObject("slot").toString(),plan.archive.getString("raw"));assertEquals("cancelled",plan.reply.getString("status"))
            val item=OperationPlanDrafts.originalHistory(plan.data,plan.archiveId,plan.data.getJSONObject("archives").getJSONObject(plan.archiveId),plan.archive)
            assertEquals(f.key,item.getString("submissionId"));assertTrue(item.isNull("receipt"));f.same(pending.data.getJSONObject("slot").getJSONObject("values"),item.getJSONObject("values"));f.same(pending.data.getJSONObject("slot").getJSONObject("source"),item.getJSONObject("source"));f.same(pending.data.getJSONObject("slot").getJSONArray("managers"),item.getJSONArray("managers"))
            f.same(plan.reply,OperationPlanCancellation.terminal(plan.data,plan.queue,f.key,plan.archive))
        }
    }
    @Test fun ambiguousAttemptOrUnknownFieldsCannotBeTreatedAsNeverSent() {
        val pending=f.pending()
        for(field in listOf("claim","receipt","remote","attempted"))assertFalse(OperationPlanCancellation.neverDispatched(pending.data,f.copy(pending.row).put(field,JSONObject.NULL)))
        val changed=f.copy(pending.data);changed.getJSONObject("slot").put("uploaded",false)
        assertFalse(OperationPlanCancellation.neverDispatched(changed,pending.row))
        val sending=f.sent();assertFalse(OperationPlanCancellation.neverDispatched(sending.data,sending.row))
        val uncertain=OperationPlanDrafts.resolve(sending.data,sending.queue,f.key,f.claim,JSONObject())
        assertFalse(OperationPlanCancellation.inspect(uncertain.data,uncertain.row,f.stamps(uncertain.data,true)).getBoolean("canCancel"))
    }
    @Test fun originalLocalIdentityAndCompleteRawSnapshotsCannotBeSubstituted() {
        val pending=f.pending();val altered=f.copy(pending.row);altered.getJSONObject("operationPlan").put("recordId",f.plan2)
        assertThrows(Exception::class.java){OperationPlanCancellation.original(pending.data,altered)}
        val source=f.copy(pending.data);source.getJSONObject("slot").getJSONObject("source").getJSONObject("target").put("context",f.restart+":"+"c".repeat(32))
        assertFalse(OperationPlanCancellation.neverDispatched(source,pending.row))
        val values=f.copy(pending.data);values.getJSONObject("slot").getJSONObject("values").put("manager_id","Different original")
        assertFalse(OperationPlanCancellation.neverDispatched(values,pending.row))
    }
    @Test fun cancellationTokenPinsQueueSourceArchiveAndCurrentReadAuthority() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val token=OperationPlanCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        for(key in stamps.keys)assertThrows(Exception::class.java){OperationPlanCancellation.cancel(pending.data,pending.queue,f.key,token,f.restart,stamps+mapOf(key to "7".repeat(64)))}
        val wrong=stamps.toMutableMap();val module=wrong.remove(f.moduleKey)!!;wrong["${f.queueKey}:quotation-options:module:${ProjectWorkspaces.PREFIX}${f.project}"]=module
        assertThrows(Exception::class.java){OperationPlanCancellation.inspect(pending.data,pending.row,wrong)}
        assertEquals(1,pending.queue.getJSONArray("rows").length());assertTrue(pending.data.has("slot"))
    }
    @Test fun cancellationArchiveRequiresOriginalPreclaimEvidenceAndCannotRetireAnotherIdentity() {
        val pending=f.pending();val stamps=f.stamps(pending.data,true);val token=OperationPlanCancellation.inspect(pending.data,pending.row,stamps).getString("token")
        val plan=OperationPlanCancellation.cancel(pending.data,pending.queue,f.key,token,f.restart,stamps)
        val forged=f.copy(plan.archive);forged.getJSONObject("cancellation").put("queueRaw",f.copy(pending.row).put("claim",f.claim).toString())
        assertThrows(Exception::class.java){OperationPlanCancellation.terminal(plan.data,plan.queue,f.key,forged)}
        assertThrows(Exception::class.java){OperationPlanCancellation.terminal(plan.data,plan.queue,f.claim,plan.archive)}
        assertThrows(Exception::class.java){OperationPlanDrafts.submit(f.storage(),f.target(),f.raw(),f.grant(),"a".repeat(64),f.key,plan.queue)}
    }
    @Test fun newerUnsentDraftRetainsThePriorPlanAcknowledgementDuringCancellation() {
        val target=f.target(OperationPlanSources.REVISE);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationPlanDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val current=target.copy(planVersion=8);val grant=f.grant(current);val evidence=f.evidence(done.data,done.queue,current)
        val token=OperationPlanDrafts.token(f.storage(target),done.data,grant,evidence)
        val next=OperationPlanDrafts.restart(f.storage(target),current,done.data,grant,evidence,token,f.restart,grant.seed(),false)
        val pending=f.pending(next.data,key=f.restart);assertTrue(OperationPlanCancellation.neverDispatched(pending.data,pending.row))
        val stamps=f.stamps(pending.data,true);val shown=OperationPlanCancellation.inspect(pending.data,pending.row,stamps)
        val cancelled=OperationPlanCancellation.cancel(pending.data,pending.queue,f.restart,shown.getString("token"),f.claim,stamps)
        f.same(f.receipt(raw),cancelled.archive.getJSONObject("cancellation").getJSONObject("sourceAcknowledgement").getJSONObject("acknowledgement").getJSONObject("receipt"))
        assertEquals("cancelled",OperationPlanCancellation.terminal(cancelled.data,cancelled.queue,f.restart,cancelled.archive).getString("status"))
    }
}
