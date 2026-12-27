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
class OperationHandoverDraftsTest {
    private val f=HandoverFixture
    private fun view(data:JSONObject,queue:JSONObject=JSONObject(),grant:OperationHandoverSources.Grant=f.grant(f.selected(data)),evidence:OperationHandoverCommands.Evidence=OperationHandoverDrafts.evidence(data,queue,grant.target?:f.selected(data)))=
        OperationHandoverDrafts.view(f.storage(grant.target?:f.selected(data)),data,grant,evidence)
    private fun local(queue:JSONObject,target:OperationHandoverSources.Target,docs:Map<String,JSONObject>,exclude:String?=null,input:JSONObject?=null)=
        OperationHandoverDrafts.queueEvidence(f.owner,f.menu,queue,target,exclude,input) {key->docs[key]?.let(f::observed)?:ProtectedOriginals.Observation(JSONObject(),"")}
    private fun ProtectedOriginals.Evidence.raw()=OperationHandoverCommands.Evidence(pending,acknowledgedVersion)
    @Test fun firstReadDoesNotWriteAndEveryRawFormRetainsOriginalSourceAndTemplates() {
        for(op in OperationHandoverSources.operations) {
            val target=f.target(op);val empty=f.empty(target);val grant=f.grant(target)
            val shown=OperationHandoverDrafts.view(f.storage(target),empty,grant,OperationHandoverCommands.Evidence())
            assertTrue(shown.isNull("values"));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertFalse(empty.has("slot"))
            val values=if(op==OperationHandoverSources.CREATE)f.values().put("template_id","unfinished") else f.form().put("handover_date","unfinished").put("customer_notes"," Raw\u0000 保留 😀 ")
            val saved=f.raw(target,values);f.same(values,view(saved).getJSONObject("values"));assertFalse(view(saved).getBoolean("canSubmit"))
            f.same(grant.source(),view(saved).getJSONObject("source"));f.same(grant.templates(),view(saved).getJSONArray("templates"))
        }
    }
    @Test fun staleTokensCannotOverwriteAnEpochEvenWhenRawTextReturnsToItsOldValue() {
        val raw=f.raw();val shown=view(raw);val changed=OperationHandoverDrafts.save(f.storage(),f.target(),raw,f.grant(),f.evidence(raw),shown.getString("token"),f.values().put("template_id",""))
        val restored=OperationHandoverDrafts.save(f.storage(),f.target(),changed,f.grant(),f.evidence(changed),view(changed).getString("token"),f.values())
        assertNotEquals(shown.getString("token"),view(restored).getString("token"));assertThrows(Exception::class.java){OperationHandoverDrafts.save(f.storage(),f.target(),restored,f.grant(),f.evidence(restored),shown.getString("token"),f.values())}
        assertThrows(Exception::class.java){OperationHandoverDrafts.stamps(mapOf(f.storage() to "a".repeat(64)),mapOf(f.storage() to "b".repeat(64)))}
    }
    @Test fun explicitFreshSourceReviewArchivesFrozenLabelsAndRequiredWithoutReplacingSiblings() {
        val raw=f.raw();val templates=f.templates();templates.getJSONObject(0).put("version",3).getJSONArray("checklist").getJSONObject(0).put("label","Current changed label")
        val grant=f.grant(templates=templates);val shown=view(raw,grant=grant);assertFalse(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canStartFresh"))
        val next=OperationHandoverDrafts.restart(f.storage(),f.target(),raw,grant,f.evidence(raw),shown.getString("token"),f.restart,grant.seed(),true)
        assertEquals(raw.getJSONObject("slot").toString(),next.archive!!.getString("raw"));f.same(templates,next.data.getJSONObject("slot").getJSONArray("templates"))
        val history=OperationHandoverDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive)
        f.same(f.templates(),history.getJSONArray("templates"));f.same(f.source(),history.getJSONObject("source"));f.same(f.values(),history.getJSONObject("values"))
        assertTrue(OperationHandoverDrafts.restart(f.storage(),f.target(),next.data,grant,f.evidence(next.data),shown.getString("token"),f.restart,grant.seed(),true).already)
    }
    @Test fun differentPlansRemainIndependentOnlyWhenEachQueuedOriginalIsProved() {
        val first=f.pending();val target=f.target(record=f.plan2);val raw=f.raw(target)
        val proof=local(first.queue,target,mapOf(f.storage() to first.data),input=OperationHandoverDrafts.candidate(raw,target));assertFalse(proof.evidence.pending)
        val second=f.pending(raw,f.restart,first.queue,proof.evidence.raw());assertEquals(2,second.queue.getJSONArray("rows").length());assertEquals(2,OperationHandoverDrafts.sourceIndex(second.queue).length())
        val checked=local(second.queue,target,mapOf(f.storage() to first.data,f.storage(target) to second.data),f.restart,OperationHandoverDrafts.candidate(second.data,target))
        assertFalse(checked.evidence.pending);assertTrue(OperationHandoverDrafts.claim(second.data,second.queue,f.restart,f.claim,f.grant(target),observed=checked.evidence.raw()).claimed)
        assertTrue(local(first.queue,target,emptyMap()).evidence.pending);f.same(first.row,second.queue.getJSONArray("rows").getJSONObject(0))
    }
    @Test fun createSaveAndApproveShareOnePlanInterlockEvenAcrossDistinctRecordAndSourceIds() {
        val create=f.pending();val save=f.target(OperationHandoverSources.SAVE);assertTrue(OperationHandoverCommands.evidence(create.queue,save,independent={true}).pending)
        val saved=f.pending(f.raw(save));val approve=f.target(OperationHandoverSources.APPROVE)
        assertTrue(local(saved.queue,approve,mapOf(f.storage(save) to saved.data)).evidence.pending)
        val different=f.target(OperationHandoverSources.APPROVE,record=f.handover2,planId=f.plan2)
        assertFalse(local(saved.queue,different,mapOf(f.storage(save) to saved.data)).evidence.pending)
    }
    @Test fun pendingOrUnknownEarlierEvidenceHoldsDispatchButLeavesUnfinishedRawEditable() {
        val raw=f.raw(f.target(OperationHandoverSources.SAVE));val evidence=OperationHandoverCommands.Evidence(pending=true);val shown=view(raw,evidence=evidence)
        assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertTrue(shown.getString("message").contains("earlier"))
        val pending=f.pending(raw);val held=OperationHandoverDrafts.claim(pending.data,pending.queue,f.key,f.claim,f.grant(f.selected(raw)),ProtectedOriginals.Evidence(pending=true))
        assertFalse(held.claimed);assertTrue(OperationHandoverCancellation.neverDispatched(held.data,held.row));assertFalse(OperationHandoverDrafts.receiptReady(held.row))
    }
    @Test fun lostQueueReplyReturnsTheExactOriginalWithoutAllocatingAnotherCommand() {
        for(op in OperationHandoverSources.operations) {
            val raw=f.raw(f.target(op));val pending=f.pending(raw);val previous=pending.data.getJSONObject("slot").getJSONObject("submission")
            val absent=OperationHandoverSources.Grant(op,null,false,null,"[]")
            val again=OperationHandoverDrafts.submit(f.storage(f.selected(raw)),f.selected(raw),pending.data,absent,previous.getString("sourceToken"),f.key,pending.queue)
            assertTrue(again.already);f.same(pending.data,again.data);f.same(pending.queue,again.queue)
            assertThrows(Exception::class.java){OperationHandoverDrafts.submit(f.storage(f.selected(raw)),f.selected(raw),pending.data,f.grant(f.selected(raw)),previous.getString("sourceToken"),f.restart,pending.queue)}
        }
    }
    @Test fun permissionPlanReadinessOrOriginalChecklistChangeHoldsBeforeTheFirstAttempt() {
        val target=f.target(OperationHandoverSources.APPROVE);val pending=f.pending(f.raw(target))
        val changed=f.source(target);changed.getJSONArray("checklist").getJSONObject(0).put("label","Different saved label")
        for(grant in listOf(f.grant(target).copy(submit=false),f.grant(target.copy(planVersion=8)),f.grant(target,source=changed),f.grant(target).copy(target=null,sourceRaw=null))) {
            val held=OperationHandoverDrafts.claim(pending.data,pending.queue,f.key,f.claim,grant)
            assertFalse(held.claimed);assertTrue(OperationHandoverCancellation.neverDispatched(held.data,held.row));f.same(pending.row.getJSONObject("input"),held.row.getJSONObject("input"))
        }
    }
    @Test fun unknownAttemptsCannotReplayAndOnlyExactOriginalReceiptReconcilesUnderPinnedStamps() {
        for(op in OperationHandoverSources.operations) {
            val raw=f.raw(f.target(op));val sent=f.sent(raw);val unknown=OperationHandoverDrafts.resolve(sent.data,sent.queue,f.key,f.claim,JSONObject())
            assertFalse(DocumentSync.ready(unknown.row));assertTrue(OperationHandoverDrafts.receiptReady(unknown.row));assertFalse(OperationHandoverCancellation.neverDispatched(unknown.data,unknown.row))
            assertEquals(f.key,DocumentSync.receiptCandidates(JSONArray().put(unknown.row)).single().getString("key"))
            assertThrows(Exception::class.java){OperationHandoverDrafts.claim(unknown.data,unknown.queue,f.key,f.restart,f.grant(f.selected(raw)))}
            val stamps=f.stamps(unknown.data);val ticket=OperationHandoverDrafts.prepareReceipt(unknown.data,unknown.queue,f.key,stamps)
            val miss=OperationHandoverDrafts.reconcile(unknown.data,unknown.queue,f.key,ticket.getString("receiptProof"),JSONObject(),stamps);f.same(unknown.data,miss.data);f.same(unknown.queue,miss.queue)
            for(key in stamps.keys)assertThrows(Exception::class.java){OperationHandoverDrafts.reconcile(unknown.data,unknown.queue,f.key,ticket.getString("receiptProof"),f.receipt(raw),stamps+mapOf(key to "8".repeat(64)))}
            val done=OperationHandoverDrafts.reconcile(unknown.data,unknown.queue,f.key,ticket.getString("receiptProof"),f.receipt(raw),stamps)
            assertTrue(done.acknowledged);f.same(f.receipt(raw),done.row.getJSONObject("receipt"));f.same(raw.getJSONObject("slot").getJSONObject("source"),done.data.getJSONObject("slot").getJSONObject("source"))
        }
    }
    @Test fun anAcknowledgedCreationNeverRecyclesThePlanIntoASecondCreation() {
        val raw=f.raw();val sent=f.sent(raw);val done=OperationHandoverDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val current=f.target(context=f.restart+":"+"c".repeat(32));val grant=f.grant(current);val shown=view(done.data,done.queue,grant)
        for(flag in listOf("canStartCurrent","canStartFresh","canSave","canSubmit"))assertFalse(shown.getBoolean(flag))
        assertThrows(Exception::class.java){OperationHandoverDrafts.restart(f.storage(),current,done.data,grant,f.evidence(done.data,done.queue,current),shown.getString("token"),f.restart,grant.seed(),false)}
    }
    @Test fun aNewerExistingVersionRequiresExplicitReviewAndCarriesFrozenHistoryProvenance() {
        val target=f.target(OperationHandoverSources.SAVE);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationHandoverDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val current=target.copy(version=4);val grant=f.grant(current);val shown=view(done.data,done.queue,grant);assertTrue(shown.getBoolean("canStartCurrent"))
        val next=OperationHandoverDrafts.restart(f.storage(target),current,done.data,grant,f.evidence(done.data,done.queue,current),shown.getString("token"),f.restart,grant.seed(),false)
        val history=OperationHandoverDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive!!)
        f.same(f.source(target),history.getJSONObject("source"));assertEquals(0,history.getJSONArray("templates").length());f.same(f.receipt(raw),history.getJSONObject("receipt"));assertEquals(f.key,history.getString("submissionId"))
    }
    @Test fun acknowledgedPlanWatermarkSurvivesQueueRemovalAndContextChanges() {
        val target=f.target(OperationHandoverSources.SAVE);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationHandoverDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val retained=f.copy(done.queue).put("rows",JSONArray());val different=f.target(OperationHandoverSources.APPROVE,context=f.restart+":"+"c".repeat(32))
        assertEquals(3L,local(retained,different,mapOf(f.storage(target) to done.data)).evidence.acknowledgedVersion)
        assertFalse(local(retained,different,mapOf(f.storage(target) to done.data)).evidence.allows(3));assertTrue(local(retained,different.copy(version=4),mapOf(f.storage(target) to done.data)).evidence.allows(4))
    }
    @Test fun removedCurrentSourceKeepsOriginalValuesFrozenLabelsAndReceiptVisibleReadOnly() {
        val target=f.target(OperationHandoverSources.APPROVE);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationHandoverDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val absent=OperationHandoverSources.Grant(target.operation,null,false,null,"[]")
        for(data in listOf(raw,done.data)) {
            val shown=view(data,if(data===raw)JSONObject() else done.queue,absent)
            assertTrue(shown.isNull("currentSource"));assertTrue(shown.isNull("currentTarget"));assertEquals(0,shown.getJSONArray("currentTemplates").length())
            f.same(f.source(target),shown.getJSONObject("source"));f.same(f.form(),shown.getJSONObject("values"));for(flag in listOf("canSave","canSubmit","canStartCurrent","canStartFresh"))assertFalse(shown.getBoolean(flag))
        }
    }
}
