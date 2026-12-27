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
class OperationStructureLifecycleTest {
    private val f=StructureFixture
    @Test fun unfinishedPreparationStaysRawWhileOnlyValidatedValuesCanEnterTheQueue() {
        val selected=f.selected();val grant=f.grant();val evidence=OperationStructureCommands.Evidence()
        val data=f.prepared(values=f.values().put("weight","-").put("planned_start","2027-0").put("notes"," Original\u0000 保留 😀 "))
        val shown=OperationStructureDrafts.view(f.storage(),data,grant,evidence)
        assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertEquals("-",shown.getJSONObject("values").getString("weight"))
        assertFalse(runCatching {f.pending(data)}.isSuccess)
        val ready=OperationStructureDrafts.save(f.storage(),selected,data,grant,evidence,shown.getString("token"),f.values())
        assertTrue(OperationStructureDrafts.view(f.storage(),ready,grant,evidence).getBoolean("canSubmit"))
        assertFalse(runCatching {OperationStructureDrafts.save(f.storage(),selected,ready,grant,evidence,shown.getString("token"),f.values().put("notes","stale"))}.isSuccess)
        assertEquals("-",data.getJSONObject("slot").getJSONObject("values").getString("weight"))
    }
    @Test fun eachCreationConfigurationAndDependencyCommandRetainsItsExactAcceptedOriginal() {
        for(action in OperationStructureSources.operations)for(mode in if(action in OperationStructureSources.saves)listOf(OperationStructureSources.CREATION,OperationStructureSources.RECORD) else listOf(OperationStructureSources.RECORD)) {
            val selected=f.selected(f.identity(action,mode));val prepared=f.prepared(selected);val sent=f.sent(prepared);val receipt=f.exactReceipt(prepared)
            assertTrue("$action $mode",sent.claimed);assertFalse(OperationStructureDrafts.ready(sent.row));assertTrue(OperationStructureDrafts.receiptReady(sent.row))
            assertFalse(OperationStructureCancellation.neverDispatched(sent.data,sent.row))
            val done=OperationStructureDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,receipt)
            assertTrue("$action $mode",done.acknowledged);assertEquals("done",done.row.getString("state"))
            f.same(prepared.getJSONObject("slot").getJSONObject("values"),done.data.getJSONObject("slot").getJSONObject("values"))
            f.same(receipt,OperationStructureDrafts.inspectOriginal(done.data,done.queue).getJSONObject("receipt"))
            assertFalse(OperationStructureDrafts.view(f.storage(selected),done.data,f.grant(selected),OperationStructureCommands.Evidence()).getBoolean("canSave"))
            assertFalse(runCatching {OperationStructureDrafts.claim(done.data,done.queue,f.submission,f.id(80),f.grant(selected))}.isSuccess)
            val originalToken=done.data.getJSONObject("slot").getJSONObject("submission").getString("sourceToken")
            assertTrue(OperationStructureDrafts.submit(f.storage(selected),selected,done.data,f.grant(selected),originalToken,f.submission,done.queue).already)
        }
    }
    @Test fun lostRepliesKeepTheSameCommandAndOnlyAnExactOriginalReceiptCanReconcileIt() {
        val prepared=f.prepared();val sent=f.sent(prepared);val lost=OperationStructureDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,JSONObject().put("message","reply lost"))
        assertEquals("review",lost.row.getString("state"));assertFalse(OperationStructureDrafts.ready(lost.row));assertFalse(OperationStructureCancellation.neverDispatched(lost.data,lost.row))
        val stamps=f.stamps(lost.data,active=f.activeMenu);val ticket=OperationStructureDrafts.prepareReceipt(lost.data,lost.queue,f.submission,stamps,f.activeMenu)
        val original=f.copy(lost.data);val queue=f.copy(lost.queue);val mismatch=f.exactReceipt(prepared).put("submissionId",f.id(81))
        val refused=OperationStructureDrafts.reconcile(lost.data,lost.queue,f.submission,ticket.getString("receiptProof"),mismatch,stamps,f.activeMenu)
        assertFalse(refused.acknowledged);f.same(original,refused.data);f.same(queue,refused.queue)
        val authority=stamps.keys.single {it.contains(":module:")};val changed=stamps+mapOf(authority to "e".repeat(64))
        assertFalse(runCatching {OperationStructureDrafts.reconcile(lost.data,lost.queue,f.submission,ticket.getString("receiptProof"),f.exactReceipt(prepared),changed,f.activeMenu)}.isSuccess)
        val done=OperationStructureDrafts.reconcile(lost.data,lost.queue,f.submission,ticket.getString("receiptProof"),f.exactReceipt(prepared),stamps,f.activeMenu)
        assertTrue(done.acknowledged);f.same(original,lost.data);f.same(queue,lost.queue)
        val readOnly=f.grant(submit=false)
        assertEquals("done",OperationStructureDrafts.view(f.storage(),done.data,readOnly,OperationStructureCommands.Evidence()).getString("status"))
    }
    @Test fun anIneligibleClaimStaysProvablyUnsentButAttemptEvidenceCanNeverBeCancelledOrReplayed() {
        val pending=f.pending();val held=OperationStructureDrafts.claim(pending.data,pending.queue,f.submission,f.claim,f.grant(submit=false))
        assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertTrue(OperationStructureCancellation.neverDispatched(held.data,held.row));assertFalse(OperationStructureDrafts.receiptReady(held.row))
        assertFalse(runCatching {OperationStructureDrafts.prepareReceipt(held.data,held.queue,f.submission,f.stamps(held.data))}.isSuccess)
        val sent=f.sent();val uncertain=OperationStructureDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,JSONObject().put("ok",false))
        assertFalse(OperationStructureCancellation.neverDispatched(uncertain.data,uncertain.row));assertTrue(OperationStructureDrafts.receiptReady(uncertain.row))
        assertFalse(runCatching {OperationStructureDrafts.claim(uncertain.data,uncertain.queue,f.submission,f.id(82),f.grant())}.isSuccess)
    }
    @Test fun independentCreationIdentityNeedsItsOwnRetainedProofBeforeAnotherPreparationMaySubmit() {
        val first=f.pending();val other=f.selected(f.identity(localId=f.id(83)))
        val proven=OperationStructureDrafts.queueEvidence(f.owner,f.menu,first.queue,other,load={key->
            assertEquals(f.storage(),key);f.observe(first.data)
        })
        assertFalse(proven.evidence.pending)
        val missing=OperationStructureDrafts.queueEvidence(f.owner,f.menu,first.queue,other,load={f.observe(JSONObject())})
        assertTrue(missing.evidence.pending)
        val same=OperationStructureDrafts.queueEvidence(f.owner,f.menu,first.queue,f.selected(),load={f.observe(first.data)})
        assertTrue(same.evidence.pending)
        val next=f.pending(f.prepared(other),f.id(84),first.queue,OperationStructureCommands.Evidence(proven.evidence.pending,proven.evidence.acknowledgedVersion))
        assertEquals(2,next.queue.getJSONArray("rows").length());f.same(first.row,next.queue.getJSONArray("rows").getJSONObject(0))
        assertEquals(2,OperationStructureDrafts.sourceIndex(next.queue).length())
    }
    @Test fun confirmedRecordEditsCanStartCurrentSourcesWhileTheirOriginalRemainsAnImmutableArchive() {
        val selected=f.selected(f.identity(mode=OperationStructureSources.RECORD));val prepared=f.prepared(selected);val sent=f.sent(prepared)
        val done=OperationStructureDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,f.exactReceipt(prepared))
        val current=OperationStructureSources.selected(selected.identity,selected.publicJson().put("recordVersion",4).put("context",f.id(85)+":"+"c".repeat(32)))
        val grant=f.grant(current);val evidence=OperationStructureCommands.Evidence(acknowledgedVersion=3)
        val token=OperationStructureDrafts.token(f.storage(selected),done.data,grant,evidence)
        val restart=OperationStructureDrafts.restart(f.storage(selected),current,done.data,grant,evidence,token,f.restart,grant.seed()!!,false)
        val archived=OperationStructureDrafts.historyItem(restart.data,restart.archiveId,restart.data.getJSONObject("archives").getJSONObject(restart.archiveId),restart.archive!!)
        assertEquals("done",archived.getString("status"));f.same(f.values(),archived.getJSONObject("values"));assertEquals(f.submission,archived.getString("submissionId"))
        assertTrue(OperationStructureDrafts.restart(f.storage(selected),current,restart.data,grant,evidence,token,f.restart,grant.seed()!!,false).already)
        val created=f.sent();val accepted=OperationStructureDrafts.resolve(created.data,created.queue,f.submission,f.claim,f.exactReceipt())
        assertFalse(OperationStructureDrafts.canStart(accepted.data,f.grant(),OperationStructureCommands.Evidence(),false))
    }
    @Test fun genericQueueReplacementCannotModifyOrDeleteTypedAndRecognizableLegacyOriginals() {
        val pending=f.pending();val prior=JSONArray().put(pending.row);val changed=f.copy(pending.row).put("label","replacement")
        assertFalse(runCatching {OperationStructureCommands.merge(prior,JSONArray().put(changed),{true},true)}.isSuccess)
        val retained=OperationStructureCommands.merge(prior,JSONArray(),{true},true);f.same(pending.row,retained.getJSONObject(0))
        val legacy=JSONObject().put("key",f.id(86)).put("kind","operation").put("state","done").put("input",JSONObject().put("action",OperationStructureSources.TASK).put("operation","unrelated").put("input",JSONObject().put("id",f.record)))
        assertTrue(OperationStructureCommands.legacy(legacy));assertFalse(OperationStructureCommands.genericAllowed(legacy,true))
        val originals=OperationStructureCommands.merge(JSONArray().put(legacy),JSONArray(),{true},true);f.same(legacy,originals.getJSONObject(0))
    }
}
