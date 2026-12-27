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
class OperationPlanDraftsTest {
    private val f=PlanFixture
    private fun view(data:JSONObject,queue:JSONObject=JSONObject(),grant:OperationPlanSources.Grant=f.grant(f.selected(data)),evidence:OperationPlanCommands.Evidence=OperationPlanDrafts.evidence(data,queue,grant.target?:f.selected(data)))=OperationPlanDrafts.view(f.storage(grant.target?:f.selected(data)),data,grant,evidence)
    private fun local(queue:JSONObject,t:OperationPlanSources.Target,docs:Map<String,JSONObject>,exclude:String?=null)=OperationPlanDrafts.queueEvidence(f.owner,f.menu,queue,t,exclude) {docs[it]?.let(f::observed)?:ProtectedOriginals.Observation(JSONObject(),"")}
    @Test fun readsDoNotCreateDraftsAndRawSaveRetainsEveryOriginalInputAndSource() {
        for(op in OperationPlanSources.operations) {
            val t=f.target(op);val empty=f.empty(t);val shown=OperationPlanDrafts.view(f.storage(t),empty,f.grant(t),OperationPlanCommands.Evidence());assertTrue(shown.isNull("values"));assertFalse(empty.has("slot"));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"))
            val values=f.values(t);if(op==OperationPlanSources.CREATE)values.put("planned_start"," unfinished ")
            val raw=f.raw(t,values);f.same(values,view(raw).getJSONObject("values"));f.same(f.source(t),view(raw).getJSONObject("source"));f.same(f.grant(t).managers(),view(raw).getJSONArray("managers"))
        }
    }
    @Test fun staleTokensAndChangedEpochCannotOverwriteAnEarlierRawPreparation() {
        val raw=f.raw();val first=view(raw);val changed=OperationPlanDrafts.save(f.storage(),f.target(),raw,f.grant(),f.evidence(raw),first.getString("token"),f.values().put("notes","changed"))
        assertThrows(Exception::class.java){OperationPlanDrafts.save(f.storage(),f.target(),changed,f.grant(),f.evidence(changed),first.getString("token"),f.values())}
        assertThrows(Exception::class.java){OperationPlanDrafts.stamps(mapOf(f.storage() to "a".repeat(64)),mapOf(f.storage() to "b".repeat(64)))}
    }
    @Test fun explicitFreshReviewArchivesOriginalEstimateSnapshotAndManagerLabels() {
        val raw=f.raw();val managers=f.managers();managers.getJSONObject(0).put("label","Current changed manager");val grant=f.grant(managers=managers);val shown=view(raw,grant=grant)
        assertFalse(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canStartFresh"));val next=OperationPlanDrafts.restart(f.storage(),f.target(),raw,grant,f.evidence(raw),shown.getString("token"),f.restart,grant.seed(),true)
        assertEquals(raw.getJSONObject("slot").toString(),next.archive!!.getString("raw"));val history=OperationPlanDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive)
        f.same(f.managers(),history.getJSONArray("managers"));f.same(f.source(),history.getJSONObject("source"));f.same(managers,next.data.getJSONObject("slot").getJSONArray("managers"))
        assertTrue(OperationPlanDrafts.restart(f.storage(),f.target(),next.data,grant,f.evidence(next.data),shown.getString("token"),f.restart,grant.seed(),true).already)
    }
    @Test fun differentContractsAreIndependentOnlyWhenOriginalQueueAndEncryptedSourceAgree() {
        val first=f.pending();val target=f.target(contractId=f.contract2);val raw=f.raw(target);val evidence=local(first.queue,target,mapOf(f.storage() to first.data));assertFalse(evidence.evidence.pending)
        val second=f.pending(raw,f.restart,first.queue,OperationPlanCommands.Evidence(evidence.evidence.pending,evidence.evidence.acknowledgedVersion));assertEquals(2,second.queue.getJSONArray("rows").length());f.same(first.row,second.queue.getJSONArray("rows").getJSONObject(0))
        assertTrue(local(first.queue,target,emptyMap()).evidence.pending)
    }
    @Test fun allFiveActionsAndDifferentRevisionsShareAnUnresolvedContractInterlock() {
        for(op in OperationPlanSources.operations) {val target=f.target(op);val pending=f.pending(f.raw(target));for(next in OperationPlanSources.operations)assertTrue(local(pending.queue,f.target(next),mapOf(f.storage(target) to pending.data)).evidence.pending)}
        val pending=f.pending(f.raw(f.target(OperationPlanSources.REFRESH)));assertTrue(local(pending.queue,f.target(OperationPlanSources.APPROVE,revisionId=f.prior),mapOf(f.storage(f.target(OperationPlanSources.REFRESH)) to pending.data)).evidence.pending)
    }
    @Test fun pendingEvidenceBlocksSubmissionButLeavesUnfinishedRawPreparationEditable() {
        val raw=f.raw();val shown=view(raw,evidence=OperationPlanCommands.Evidence(true));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"))
        val pending=f.pending(raw);val held=OperationPlanDrafts.claim(pending.data,pending.queue,f.key,f.claim,f.grant(),ProtectedOriginals.Evidence(true));assertFalse(held.claimed);assertTrue(OperationPlanCancellation.neverDispatched(held.data,held.row));assertFalse(OperationPlanDrafts.receiptReady(held.row))
    }
    @Test fun lostQueueAcknowledgementReturnsTheSameImmutableSubmission() {
        for(op in OperationPlanSources.operations) {val raw=f.raw(f.target(op));val pending=f.pending(raw);val old=pending.data.getJSONObject("slot").getJSONObject("submission");val absent=OperationPlanSources.Grant(op,null,false,null,"[]")
            val again=OperationPlanDrafts.submit(f.storage(f.selected(raw)),f.selected(raw),pending.data,absent,old.getString("sourceToken"),f.key,pending.queue);assertTrue(again.already);f.same(pending.data,again.data);f.same(pending.queue,again.queue)
            assertThrows(Exception::class.java){OperationPlanDrafts.submit(f.storage(f.selected(raw)),f.selected(raw),pending.data,f.grant(f.selected(raw)),old.getString("sourceToken"),f.restart,pending.queue)}
        }
    }
    @Test fun permissionReadinessAndCompleteSnapshotChangesHoldBeforeFirstAttempt() {
        val t=f.target(OperationPlanSources.APPROVE);val pending=f.pending(f.raw(t));val source=f.source(t);source.getJSONObject("review").getJSONArray("tasks").getJSONObject(0).put("title","Changed original scope")
        for(grant in listOf(f.grant(t).copy(submit=false),f.grant(t,source),f.grant(t.copy(planVersion=8)),f.grant(t).copy(target=null,sourceRaw=null))) {val held=OperationPlanDrafts.claim(pending.data,pending.queue,f.key,f.claim,grant);assertFalse(held.claimed);assertTrue(OperationPlanCancellation.neverDispatched(held.data,held.row));f.same(pending.row.getJSONObject("input"),held.row.getJSONObject("input"))}
    }
    @Test fun uncertainDeliveryNeverReplaysAndOnlyExactOriginalReceiptReconciles() {
        for(op in OperationPlanSources.operations) {val raw=f.raw(f.target(op));val sent=f.sent(raw);val unknown=OperationPlanDrafts.resolve(sent.data,sent.queue,f.key,f.claim,JSONObject());assertFalse(DocumentSync.ready(unknown.row));assertTrue(OperationPlanDrafts.receiptReady(unknown.row));assertFalse(OperationPlanCancellation.neverDispatched(unknown.data,unknown.row))
            assertThrows(Exception::class.java){OperationPlanDrafts.claim(unknown.data,unknown.queue,f.key,f.restart,f.grant(f.selected(raw)))}
            val stamps=f.stamps(unknown.data);val ticket=OperationPlanDrafts.prepareReceipt(unknown.data,unknown.queue,f.key,stamps)
            val miss=OperationPlanDrafts.reconcile(unknown.data,unknown.queue,f.key,ticket.getString("receiptProof"),JSONObject(),stamps);f.same(unknown.data,miss.data)
            for(key in stamps.keys)assertThrows(Exception::class.java){OperationPlanDrafts.reconcile(unknown.data,unknown.queue,f.key,ticket.getString("receiptProof"),f.receipt(raw),stamps+mapOf(key to "8".repeat(64)))}
            val done=OperationPlanDrafts.reconcile(unknown.data,unknown.queue,f.key,ticket.getString("receiptProof"),f.receipt(raw),stamps);assertTrue(done.acknowledged);f.same(f.receipt(raw),done.row.getJSONObject("receipt"));f.same(raw.getJSONObject("slot").getJSONObject("source"),done.data.getJSONObject("slot").getJSONObject("source"))
        }
    }
    @Test fun acceptedCreationNeverRecyclesAContractEvenAfterSourceContextChanges() {
        val raw=f.raw();val sent=f.sent(raw);val done=OperationPlanDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw));val current=f.target(context=f.restart+":"+"c".repeat(32));val grant=f.grant(current);val shown=view(done.data,done.queue,grant)
        for(flag in listOf("canStartCurrent","canStartFresh","canSave","canSubmit"))assertFalse(shown.getBoolean(flag))
        assertThrows(Exception::class.java){OperationPlanDrafts.restart(f.storage(),current,done.data,grant,f.evidence(done.data,done.queue,current),shown.getString("token"),f.restart,grant.seed(),false)}
    }
    @Test fun repeatRevisionRequiresNewPlanVersionAndExplicitCurrentSourceReview() {
        val target=f.target(OperationPlanSources.REVISE);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationPlanDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw));val current=target.copy(planVersion=8);val grant=f.grant(current);val shown=view(done.data,done.queue,grant);assertTrue(shown.getBoolean("canStartCurrent"))
        val next=OperationPlanDrafts.restart(f.storage(target),current,done.data,grant,f.evidence(done.data,done.queue,current),shown.getString("token"),f.restart,grant.seed(),false)
        val history=OperationPlanDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive!!);f.same(f.source(target),history.getJSONObject("source"));f.same(f.receipt(raw),history.getJSONObject("receipt"));assertEquals(0,history.getJSONArray("managers").length())
    }
    @Test fun revisionAcknowledgementSurvivesQueueRemovalWithoutDeadlockingPlanAxis() {
        val target=f.target(OperationPlanSources.REFRESH);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationPlanDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw));val queue=f.copy(done.queue).put("rows",JSONArray());val docs=mapOf(f.storage(target) to done.data)
        assertFalse(local(queue,f.target(OperationPlanSources.APPROVE),docs).evidence.allows(3));assertTrue(local(queue,f.target(OperationPlanSources.APPROVE,revisionVersion=4),docs).evidence.allows(4));assertTrue(local(queue,f.target(OperationPlanSources.STATUS),docs).evidence.allows(7));assertFalse(local(queue,f.target(),docs).evidence.allows(0))
    }
    @Test fun removedCurrentSourceKeepsExactOriginalSnapshotAndReceiptReadable() {
        val target=f.target(OperationPlanSources.APPROVE);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationPlanDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw));val absent=OperationPlanSources.Grant(target.operation,null,false,null,"[]")
        for(data in listOf(raw,done.data)) {val shown=view(data,if(data===raw)JSONObject() else done.queue,absent);assertTrue(shown.isNull("currentSource"));assertTrue(shown.isNull("currentTarget"));f.same(f.source(target),shown.getJSONObject("source"));for(flag in listOf("canSave","canSubmit","canStartCurrent","canStartFresh"))assertFalse(shown.getBoolean(flag))}
    }
}
