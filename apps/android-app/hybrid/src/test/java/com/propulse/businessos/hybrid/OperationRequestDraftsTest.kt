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
class OperationRequestDraftsTest {
    private val f=RequestFixture
    private fun view(data:JSONObject,queue:JSONObject=JSONObject(),grant:OperationRequestSources.Grant=f.grant(f.selected(data)),evidence:OperationRequestCommands.Evidence=OperationRequestDrafts.evidence(data,queue,grant.target?:f.selected(data)))=
        OperationRequestDrafts.view(f.storage(grant.target?:f.selected(data)),data,grant,evidence)
    private fun local(queue:JSONObject,target:OperationRequestSources.Target,docs:Map<String,JSONObject>,exclude:String?=null,input:JSONObject?=null)=
        OperationRequestDrafts.queueEvidence(f.owner,f.menu,queue,target,exclude,input) {key->docs[key]?.let(f::observed)?:ProtectedOriginals.Observation(JSONObject(),"")}
    private fun ProtectedOriginals.Evidence.raw()=OperationRequestCommands.Evidence(pending,acknowledgedVersion)
    @Test fun firstReadDoesNotPersistAndRawPreparationKeepsFullOriginalSourceChoices() {
        for(operation in OperationRequestSources.operations) {
            val target=f.target(operation);val empty=f.empty(target);val grant=f.grant(target)
            val shown=OperationRequestDrafts.view(f.storage(target),empty,grant,OperationRequestCommands.Evidence())
            assertTrue(shown.isNull("values"));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertFalse(empty.has("slot"))
            f.same(f.source(target),shown.getJSONObject("source"));f.same(f.choices(),shown.getJSONObject("choices"))
            val values=if(operation==OperationRequestSources.SUBMIT)JSONObject() else if(operation==OperationRequestSources.APPROVE)JSONObject().put("items",JSONArray()) else f.values(operation).put("reason"," unfinished\u0000 ")
            val saved=f.raw(target,values);f.same(values,view(saved).getJSONObject("values"));f.same(grant.seed(),view(saved).getJSONObject("currentValues"))
            assertEquals(operation==OperationRequestSources.SUBMIT,view(saved).getBoolean("canSubmit"))
        }
    }
    @Test fun repeatedOriginalReadsCannotReplaceTheEarlierTransactionStamp() {
        val old=mapOf(f.storage() to "a".repeat(64));val newer=mapOf(f.storage() to "b".repeat(64))
        assertThrows(Exception::class.java){OperationRequestDrafts.stamps(old,newer)}
        assertEquals(old,OperationRequestDrafts.stamps(old,old))
    }
    @Test fun staleSaveTokenCannotOverwriteANewerRawEpochEvenAfterTextIsRestored() {
        val raw=f.raw();val shown=view(raw);val changed=OperationRequestDrafts.save(f.storage(),f.target(),raw,f.grant(),f.evidence(raw),shown.getString("token"),f.values().put("reason","Changed reason"))
        val restored=OperationRequestDrafts.save(f.storage(),f.target(),changed,f.grant(),f.evidence(changed),view(changed).getString("token"),f.values())
        assertNotEquals(shown.getString("token"),view(restored).getString("token"));f.same(f.values(),view(restored).getJSONObject("values"))
        assertThrows(Exception::class.java){OperationRequestDrafts.save(f.storage(),f.target(),restored,f.grant(),f.evidence(restored),shown.getString("token"),f.values().put("reason","Stale edit"))}
    }
    @Test fun sourceAndChoiceReviewArchivesTheExactOriginalBeforeStartingBlankCurrentValues() {
        val raw=f.raw();val choices=f.choices();choices.getJSONArray("materials").getJSONObject(0).put("label","Revised current catalog label")
        val grant=f.grant(choices=choices);val shown=view(raw,grant=grant)
        assertFalse(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canStartFresh"));assertFalse(shown.getBoolean("canStartCurrent"))
        val next=OperationRequestDrafts.restart(f.storage(),f.target(),raw,grant,f.evidence(raw),shown.getString("token"),f.restart,grant.seed(),true)
        assertEquals(raw.getJSONObject("slot").toString(),next.archive!!.getString("raw"));f.same(choices,next.data.getJSONObject("slot").getJSONObject("choices"))
        f.same(grant.seed(),next.data.getJSONObject("slot").getJSONObject("values"));assertTrue(OperationRequestDrafts.restart(f.storage(),f.target(),next.data,grant,f.evidence(next.data),shown.getString("token"),f.restart,grant.seed(),true).already)
        val history=OperationRequestDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive)
        f.same(f.values(),history.getJSONObject("values"));assertEquals("draft",history.getString("status"));assertTrue(history.isNull("receipt"))
    }
    @Test fun twoIndependentLocalCreationsKeepSeparateUnfinishedAndPendingOriginals() {
        val first=f.pending();val target=f.target(record=f.local2);val raw=f.raw(target,f.values().put("reason","Independent delivery demand"))
        assertNotEquals(f.storage(),f.storage(target));val originals=mapOf(f.storage() to first.data)
        val proof=local(first.queue,target,originals,input=OperationRequestDrafts.candidate(raw,target));assertFalse(proof.evidence.pending)
        val second=f.pending(raw,f.restart,first.queue,proof.evidence.raw());assertEquals(2,second.queue.getJSONArray("rows").length())
        assertEquals(2,OperationRequestDrafts.sourceIndex(second.queue).length());f.same(first.row,second.queue.getJSONArray("rows").getJSONObject(0))
        val checked=local(second.queue,target,originals+mapOf(f.storage(target) to second.data),f.restart,OperationRequestDrafts.candidate(second.data,target))
        assertFalse(checked.evidence.pending);assertTrue(checked.expected.containsKey(f.storage()))
        val claimed=OperationRequestDrafts.claim(second.data,second.queue,f.restart,f.claim,f.grant(target),observed=checked.evidence.raw())
        assertTrue(claimed.claimed);assertEquals(f.local2,claimed.row.getJSONObject("operationRequest").getString("recordId"));assertEquals(f.local,first.row.getJSONObject("operationRequest").getString("recordId"))
        f.same(first.data,originals.getValue(f.storage()))
    }
    @Test fun duplicateInputsOrMissingOriginalProofHoldOnlyDispatchAndKeepRawEditable() {
        val first=f.pending();val target=f.target(record=f.local2);val raw=f.raw(target)
        val duplicate=local(first.queue,target,mapOf(f.storage() to first.data),input=OperationRequestDrafts.candidate(raw,target))
        assertTrue(duplicate.evidence.pending);val shown=view(raw,first.queue,f.grant(target),duplicate.evidence.raw())
        assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"))
        val distinct=f.raw(target,f.values().put("reason","Independent demand"));assertTrue(local(first.queue,target,emptyMap(),input=OperationRequestDrafts.candidate(distinct,target)).evidence.pending)
        assertThrows(Exception::class.java){f.pending(raw,f.restart,first.queue,duplicate.evidence.raw())}
    }
    @Test fun differentProvenRequestsAreIndependentButEveryActionOnOneRequestInterlocks() {
        val old=f.target(OperationRequestSources.APPROVE);val first=f.pending(f.raw(old))
        val same=f.target(OperationRequestSources.CANCEL);assertTrue(OperationRequestCommands.evidence(first.queue,same,independent={true}).pending)
        val other=f.target(OperationRequestSources.CANCEL,f.request2)
        assertFalse(local(first.queue,other,mapOf(f.storage(old) to first.data),input=OperationRequestCommands.derive(other,f.values(other.operation))).evidence.pending)
        val create=f.sent();val unknown=f.target(OperationRequestSources.SUBMIT)
        assertTrue(local(create.queue,unknown,mapOf(f.storage() to create.data),input=OperationRequestCommands.derive(unknown,JSONObject())).evidence.pending)
    }
    @Test fun lostQueueReplyReturnsTheSameOriginalWithoutAnotherSubmission() {
        for(operation in OperationRequestSources.operations) {
            val raw=f.raw(f.target(operation));val pending=f.pending(raw);val original=pending.data.getJSONObject("slot").getJSONObject("submission")
            val absent=OperationRequestSources.Grant(operation,null,false,null,OperationRequestSources.emptyChoices().toString())
            val again=OperationRequestDrafts.submit(f.storage(f.selected(raw)),f.selected(raw),pending.data,absent,original.getString("sourceToken"),f.key,pending.queue)
            assertTrue(again.already);f.same(pending.data,again.data);f.same(pending.queue,again.queue)
            assertThrows(Exception::class.java){OperationRequestDrafts.submit(f.storage(f.selected(raw)),f.selected(raw),pending.data,f.grant(f.selected(raw)),original.getString("sourceToken"),f.restart,pending.queue)}
        }
    }
    @Test fun changedAuthoritySourceOrItemTotalsHoldBeforeClaimWithoutAnAttemptMarker() {
        val target=f.target(OperationRequestSources.APPROVE);val pending=f.pending(f.raw(target))
        val choices=f.choices();choices.getJSONArray("materials").getJSONObject(0).put("version",2)
        for(grant in listOf(f.grant(target).copy(submit=false),f.grant(target.copy(version=4)),f.grant(target,choices=choices),f.grant(target).copy(target=null,sourceRaw=null))) {
            val held=OperationRequestDrafts.claim(pending.data,pending.queue,f.key,f.claim,grant)
            assertFalse(held.claimed);assertTrue(OperationRequestCancellation.neverDispatched(held.data,held.row));assertFalse(OperationRequestDrafts.receiptReady(held.row));f.same(pending.row.getJSONObject("input"),held.row.getJSONObject("input"))
        }
        val hold=ProtectedOriginals.Evidence(pending=true);val held=OperationRequestDrafts.claim(pending.data,pending.queue,f.key,f.claim,f.grant(target),hold)
        assertFalse(held.claimed);assertTrue(OperationRequestCancellation.neverDispatched(held.data,held.row))
    }
    @Test fun uncertainAttemptsNeverReplayAndExactReceiptRecoveryUsesOriginalAuthorityStamps() {
        for(operation in OperationRequestSources.operations) {
            val raw=f.raw(f.target(operation));val sent=f.sent(raw);val uncertain=OperationRequestDrafts.resolve(sent.data,sent.queue,f.key,f.claim,JSONObject())
            assertTrue(OperationRequestDrafts.receiptReady(uncertain.row));assertFalse(DocumentSync.ready(uncertain.row));assertFalse(OperationRequestCancellation.neverDispatched(uncertain.data,uncertain.row))
            assertEquals(f.key,DocumentSync.receiptCandidates(JSONArray().put(uncertain.row)).single().getString("key"))
            assertThrows(Exception::class.java){OperationRequestDrafts.claim(uncertain.data,uncertain.queue,f.key,f.restart,f.grant(f.selected(raw)))}
            val stamps=f.stamps(uncertain.data);val ticket=OperationRequestDrafts.prepareReceipt(uncertain.data,uncertain.queue,f.key,stamps)
            val miss=OperationRequestDrafts.reconcile(uncertain.data,uncertain.queue,f.key,ticket.getString("receiptProof"),JSONObject(),stamps);f.same(uncertain.data,miss.data);f.same(uncertain.queue,miss.queue)
            for(key in stamps.keys)assertThrows(Exception::class.java){OperationRequestDrafts.reconcile(uncertain.data,uncertain.queue,f.key,ticket.getString("receiptProof"),f.receipt(raw),stamps+mapOf(key to "8".repeat(64)))}
            val done=OperationRequestDrafts.reconcile(uncertain.data,uncertain.queue,f.key,ticket.getString("receiptProof"),f.receipt(raw),stamps)
            assertTrue(done.acknowledged);assertEquals(f.request,done.row.getString("remote"));f.same(f.receipt(raw),done.row.getJSONObject("receipt"))
            f.same(raw.getJSONObject("slot").getJSONObject("source"),done.data.getJSONObject("slot").getJSONObject("source"));f.same(raw.getJSONObject("slot").getJSONObject("choices"),done.data.getJSONObject("slot").getJSONObject("choices"))
        }
    }
    @Test fun submittedCreationCanNeverRecycleItsLocalIdentityIntoAnotherCurrentDraft() {
        val raw=f.raw();val sent=f.sent(raw);val done=OperationRequestDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val current=f.target(context=f.restart+":"+"c".repeat(32));val grant=f.grant(current);val shown=view(done.data,done.queue,grant)
        assertFalse(shown.getBoolean("canStartCurrent"));assertFalse(shown.getBoolean("canStartFresh"));assertFalse(shown.getBoolean("canSave"))
        assertThrows(Exception::class.java){OperationRequestDrafts.restart(f.storage(),current,done.data,grant,f.evidence(done.data,done.queue,current),shown.getString("token"),f.restart,grant.seed(),false)}
        val another=f.raw(f.target(record=f.local2));assertEquals(f.local2,f.selected(another).recordId);f.same(raw.getJSONObject("slot").getJSONObject("values"),done.data.getJSONObject("slot").getJSONObject("values"))
    }
    @Test fun acknowledgedExistingRequestNeedsExplicitCurrentVersionReviewAndExactHistory() {
        val target=f.target(OperationRequestSources.APPROVE);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationRequestDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val current=target.copy(version=4);val grant=f.grant(current);val shown=view(done.data,done.queue,grant)
        assertTrue(shown.getBoolean("canStartCurrent"));val next=OperationRequestDrafts.restart(f.storage(target),current,done.data,grant,f.evidence(done.data,done.queue,current),shown.getString("token"),f.restart,grant.seed(),false)
        val history=OperationRequestDrafts.historyItem(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive!!)
        f.same(f.receipt(raw),history.getJSONObject("receipt"));assertEquals(f.key,history.getString("submissionId"));f.same(grant.seed(),next.data.getJSONObject("slot").getJSONObject("values"))
    }
    @Test fun removedCurrentSourceStillExposesExactRawAndDoneOriginals() {
        val target=f.target(OperationRequestSources.APPROVE);val raw=f.raw(target);val sent=f.sent(raw);val done=OperationRequestDrafts.resolve(sent.data,sent.queue,f.key,f.claim,f.receipt(raw))
        val absent=OperationRequestSources.Grant(target.operation,null,false,null,OperationRequestSources.emptyChoices().toString())
        for(data in listOf(raw,done.data)) {
            val shown=view(data,if(data===raw)JSONObject() else done.queue,absent)
            assertTrue(shown.isNull("currentSource"));assertTrue(shown.isNull("currentTarget"));assertEquals(0,shown.getJSONObject("currentChoices").getJSONArray("materials").length())
            f.same(f.source(target),shown.getJSONObject("source"));f.same(f.values(target.operation),shown.getJSONObject("values"))
            for(flag in listOf("canSave","canSubmit","canStartCurrent","canStartFresh"))assertFalse(shown.getBoolean(flag))
        }
    }
}
