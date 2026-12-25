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
class ProjectProcurementDraftsTest {
    private val f=ProcurementFixture
    private fun view(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectProcurementSources.Grant=f.grant(f.selected(data)))=
        ProjectProcurementDrafts.view(f.storage(f.selected(data)),data,grant,f.evidence(data,queue,grant))
    private fun sending(data:JSONObject=f.raw()):ProjectProcurementDrafts.Transition {
        val pending=f.pending(data);return ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(f.selected(data)))
    }
    @Test fun readsNeverSeedOrSubmitAndUnfinishedRawFormsSurviveExplicitEdits() {
        for(operation in f.operations) {
            val target=f.target(operation=operation);val empty=f.empty(target);val grant=f.grant(target);val shown=view(empty,grant=grant)
            assertTrue(shown.isNull("values"));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertFalse(empty.has("slot"))
            assertEquals(operation,shown.getString("operation"));assertEquals(target.recordId,shown.getString("recordId"));f.same(grant.seed(),shown.getJSONObject("currentValues"))
            val invalid=if(operation==ProjectProcurementSources.PERMISSION)grant.seed().put("user_id","unfinished\u0000") else grant.seed().put("amount","-").put("supplier","  保留 😀\n ").put("paid_date","2026-")
            val raw=f.raw(invalid,target);f.same(invalid,view(raw).getJSONObject("values"));assertFalse(view(raw).getBoolean("canSubmit"))
            val next=ProjectProcurementDrafts.save(f.storage(target),target,raw,grant,f.evidence(raw),f.token(raw),f.values(operation))
            assertTrue(view(next).getBoolean("canSubmit"));f.same(invalid,raw.getJSONObject("slot").getJSONObject("values"))
        }
    }
    @Test fun sourceMemberAndPolicyReviewTokensRejectStaleEditsWithoutDestroyingTheLatestRawCopy() {
        val raw=f.raw();val token=f.token(raw);val changed=ProjectProcurementDrafts.save(f.storage(),f.target(),raw,f.grant(),f.evidence(raw),token,f.values().put("allowed","false"))
        val again=ProjectProcurementDrafts.save(f.storage(),f.target(),changed,f.grant(),f.evidence(changed),f.token(changed),f.values())
        assertNotEquals(token,f.token(again));assertThrows(Exception::class.java){ProjectProcurementDrafts.save(f.storage(),f.target(),again,f.grant(),f.evidence(again),token,f.values())}
        val renamed=f.grant().copy(members=f.members().map {it.copy(label="Current "+it.label)})
        assertNotEquals(f.token(raw),f.token(raw,grant=renamed));assertTrue(view(raw,grant=renamed).getBoolean("canSave"))
        assertThrows(Exception::class.java){ProjectProcurementDrafts.save(f.storage(),f.target(),raw,renamed,f.evidence(raw,grant=renamed),f.token(raw),f.values())}
    }
    @Test fun cashDatePolicyHoldsOnlySubmissionAndStillAllowsRawCorrection() {
        val target=f.target(operation=ProjectProcurementSources.CASH);val values=f.values(target.operation).put("paid_date","2026-12-24");val raw=f.raw(values,target);val today=f.grant(target)
        assertTrue(view(raw).getBoolean("canSave"));assertFalse(view(raw).getBoolean("canSubmit"));assertFalse(view(raw).getBoolean("canStartFresh"))
        val newer=today.copy(policy=f.policy("2026-12-25"));assertTrue(view(raw,grant=newer).getBoolean("canSave"));assertTrue(view(raw,grant=newer).getBoolean("canSubmit"))
        val saved=ProjectProcurementDrafts.save(f.storage(target),target,raw,today,f.evidence(raw),f.token(raw),f.copy(values).put("paid_date","2026-12-22"))
        assertTrue(view(saved).getBoolean("canSubmit"));f.same(values,raw.getJSONObject("slot").getJSONObject("values"))
        val pending=f.pending(saved);val held=ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,today.copy(policy=f.policy("2026-12-21")))
        assertFalse(held.claimed);assertTrue(ProjectProcurementCancellation.neverDispatched(held.data,held.row));assertFalse(ProjectProcurementDrafts.receiptReady(held.row))
    }
    @Test fun removedMemberBlocksDelegationWithoutDiscardingTheRawSelection() {
        val raw=f.raw();val removed=f.grant().copy(members=f.members().filter {it.userId!=f.member})
        assertTrue(view(raw,grant=removed).getBoolean("canSave"));assertFalse(view(raw,grant=removed).getBoolean("canSubmit"));f.same(f.values(),view(raw,grant=removed).getJSONObject("values"))
        val pending=f.pending(raw);val held=ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,removed)
        assertFalse(held.claimed);assertFalse(held.row.has("claim"));assertTrue(ProjectProcurementCancellation.neverDispatched(held.data,held.row))
    }
    @Test fun changedSourceRequiresExplicitArchiveAndStartsOnlyFromExactBlankCurrentValues() {
        for(operation in f.operations) {
            val old=f.target(operation=operation);val original=f.raw(f.values(operation),old);val current=f.target(4,operation);val grant=f.grant(current);val shown=view(original,grant=grant)
            assertFalse(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canStartFresh"));assertFalse(shown.getBoolean("canStartCurrent"))
            assertThrows(Exception::class.java){ProjectProcurementDrafts.restart(f.storage(old),current,original,grant,f.evidence(original,grant=grant),shown.getString("token"),f.request,f.values(operation),true)}
            val restart=ProjectProcurementDrafts.restart(f.storage(old),current,original,grant,f.evidence(original,grant=grant),shown.getString("token"),f.request,grant.seed(),true)
            f.same(grant.seed(),restart.data.getJSONObject("slot").getJSONObject("values"));assertEquals(original.getJSONObject("slot").toString(),restart.archive!!.getString("raw"))
            val history=ProjectProcurementDrafts.historyItem(restart.data,restart.archiveId,restart.data.getJSONObject("archives").getJSONObject(restart.archiveId),restart.archive)
            assertEquals("draft",history.getString("status"));assertTrue(history.isNull("submissionId"));assertTrue(history.isNull("receipt"));f.same(f.values(operation),history.getJSONObject("values"))
            assertTrue(ProjectProcurementDrafts.restart(f.storage(old),current,restart.data,grant,f.evidence(original,grant=grant),shown.getString("token"),f.request,grant.seed(),true).already)
        }
    }
    @Test fun removedSourcesRetainRawAndAcceptedReceiptsWithEveryMutationDisabled() {
        for(operation in f.operations) {
            val target=f.target(operation=operation);val raw=f.raw(f.values(operation),target);val sent=sending(raw);val done=ProjectProcurementDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,f.receipt(raw))
            val absent=ProjectProcurementSources.Grant(operation,null,false)
            assertThrows(Exception::class.java){view(f.empty(target),grant=absent)}
            for(data in listOf(raw,done.data)) {
                val shown=view(data,if(data===raw)JSONObject() else done.queue,absent);assertTrue(shown.isNull("currentTarget"));assertTrue(shown.isNull("policy"));assertEquals(0,shown.getJSONArray("members").length())
                for(flag in listOf("canSave","canSubmit","canStartCurrent","canStartFresh"))assertFalse(shown.getBoolean(flag))
                f.same(f.values(operation),shown.getJSONObject("values"))
            }
            assertTrue(ProjectProcurementDrafts.available(ProjectProcurementDrafts.retain(JSONObject(),f.project,target.id)))
        }
    }
    @Test fun duplicateSubmissionAndLostReplyNeverCreateASecondCommandOrClaim() {
        for(operation in f.operations) {
            val target=f.target(operation=operation);val raw=f.raw(f.values(operation),target);val pending=f.pending(raw);val original=pending.data.getJSONObject("slot").getJSONObject("submission")
            val again=ProjectProcurementDrafts.submit(f.storage(target),target,pending.data,ProjectProcurementSources.Grant(operation,null,false),original.getString("sourceToken"),f.operation,pending.queue)
            assertTrue(again.already);f.same(pending.queue,again.queue)
            assertThrows(Exception::class.java){ProjectProcurementDrafts.submit(f.storage(target),target,pending.data,f.grant(target),original.getString("sourceToken"),f.request,pending.queue)}
            val sent=sending(raw);val uncertain=ProjectProcurementDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject().put("message","Reply lost"))
            assertTrue(ProjectProcurementDrafts.receiptReady(uncertain.row));assertFalse(DocumentSync.ready(uncertain.row));assertFalse(ProjectProcurementCancellation.neverDispatched(uncertain.data,uncertain.row))
            assertThrows(Exception::class.java){ProjectProcurementDrafts.claim(uncertain.data,uncertain.queue,f.operation,f.request,f.grant(target))}
            assertEquals(f.operation,DocumentSync.receiptCandidates(JSONArray().put(uncertain.row)).single().getString("key"))
            f.same(raw.getJSONObject("slot").getJSONObject("values"),uncertain.data.getJSONObject("slot").getJSONObject("values"))
        }
    }
    @Test fun exactReceiptRecoveryBindsEveryOriginalStampAndIgnoresCurrentWritePolicy() {
        for(operation in f.operations) {
            val target=f.target(operation=operation);val raw=f.raw(f.values(operation),target);val sent=sending(raw);val uncertain=ProjectProcurementDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject())
            val stamps=f.stamps(uncertain.data);val ticket=ProjectProcurementDrafts.prepareReceipt(uncertain.data,uncertain.queue,f.operation,stamps)
            val miss=ProjectProcurementDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),JSONObject(),stamps)
            f.same(uncertain.data,miss.data);f.same(uncertain.queue,miss.queue)
            for(key in stamps.keys)assertThrows(Exception::class.java){ProjectProcurementDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(raw),stamps+mapOf(key to "f".repeat(64)))}
            val done=ProjectProcurementDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(raw),stamps)
            assertTrue(done.acknowledged);assertEquals(target.recordId,done.row.getString("remote"))
            f.same(f.receipt(raw),view(done.data,done.queue,ProjectProcurementSources.Grant(operation,null,false)).getJSONObject("receipt"))
            assertFalse(view(done.data,done.queue).getBoolean("canStartCurrent"))
            val current=f.target(4,operation);val grant=f.grant(current);val shown=view(done.data,done.queue,grant)
            assertTrue(shown.getBoolean("canStartCurrent"));assertFalse(shown.getBoolean("canStartFresh"))
            val restart=ProjectProcurementDrafts.restart(f.storage(current),current,done.data,grant,f.evidence(done.data,done.queue,grant),shown.getString("token"),f.request,grant.seed(),false)
            val history=ProjectProcurementDrafts.historyItem(restart.data,restart.archiveId,restart.data.getJSONObject("archives").getJSONObject(restart.archiveId),restart.archive!!)
            assertEquals(f.operation,history.getString("submissionId"));f.same(f.receipt(raw),history.getJSONObject("receipt"))
        }
    }
    @Test fun sourceGenerationAndProjectUncertaintyHoldBeforeDispatchWithoutChangingAnyInput() {
        val pending=f.pending()
        val grants=listOf(f.grant(f.target(4)),f.grant(f.target().copy(context=f.request+":"+"c".repeat(32))),f.grant().copy(target=null),f.grant().copy(submit=false),f.grant().copy(members=emptyList()))
        for(grant in grants) {val held=ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,grant);assertFalse(held.claimed);assertTrue(ProjectProcurementCancellation.neverDispatched(held.data,held.row));f.same(pending.row.getJSONObject("input"),held.row.getJSONObject("input"))}
        val other=JSONObject().put("kind","site").put("key",f.request).put("state","review").put("input",JSONObject().put("projectId",f.project).put("operation","cash").put("values",JSONObject().put("note","Original legacy cash")))
        val queue=f.copy(pending.queue).apply {getJSONArray("rows").put(other)}
        assertFalse(ProjectProcurementDrafts.claim(pending.data,queue,f.operation,f.claim,f.grant()).claimed)
        assertFalse(ProjectProcurementDrafts.view(f.storage(),f.raw(),f.grant(),f.evidence(f.raw(),queue)).getBoolean("canSubmit"))
    }
    @Test fun distinctOwnerMenuOperationAndRecordNeverShareAStoredDraft() {
        val permission=f.target();val cash=f.target(operation=ProjectProcurementSources.CASH)
        assertNotEquals(f.storage(permission),f.storage(cash))
        assertNotEquals(f.storage(permission),ProjectProcurementDrafts.key(f.claim+":"+f.owner.substringAfter(':'),f.menu,permission))
        assertNotEquals(f.storage(cash),ProjectProcurementDrafts.key(f.owner,"f".repeat(64),cash))
        assertNotEquals(f.storage(cash),f.storage(f.target(operation=ProjectProcurementSources.CASH,record=f.request)))
        for(target in listOf(cash,f.target(4,ProjectProcurementSources.CASH,f.request)))assertThrows(Exception::class.java){ProjectProcurementDrafts.document(f.owner,f.menu,target,f.raw())}
    }
}
