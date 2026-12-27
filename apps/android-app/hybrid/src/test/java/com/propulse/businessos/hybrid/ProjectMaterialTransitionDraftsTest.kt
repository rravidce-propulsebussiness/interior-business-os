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
class ProjectMaterialTransitionDraftsTest {
    private val f=MaterialFixture
    private fun view(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectMaterialTransitionSources.Grant=f.grant())=
        ProjectMaterialTransitionDrafts.view(f.storage(),data,grant,f.evidence(data,queue,grant))
    private fun sending(data:JSONObject=f.raw()):ProjectMaterialTransitionDrafts.Transition {
        val pending=f.pending(data);return ProjectMaterialTransitionDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(ProjectMaterialTransitionCommands.target(pending.row.getJSONObject("input"))))
    }
    @Test fun readsNeverSeedOrSubmitAndInvalidRawValuesSurviveUntilExplicitCorrection() {
        val empty=f.empty();val shown=view(empty)
        assertTrue(shown.isNull("values"));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));assertFalse(empty.has("slot"))
        f.same(f.grant().seed(),shown.getJSONObject("currentValues"))
        val invalid=f.values("").put("decision_note","  保留 😀\n ").put("reference","raw\u0000draft").put("delivery_date","2026-").put("order_amount","-")
        val raw=f.raw(invalid);f.same(invalid,view(raw).getJSONObject("values"));assertFalse(view(raw).getBoolean("canSubmit"));assertFalse(raw.getJSONObject("slot").has("submission"))
        val corrected=ProjectMaterialTransitionDrafts.save(f.storage(),f.target(),raw,f.grant(),f.evidence(raw),f.token(raw),f.values())
        assertTrue(view(corrected).getBoolean("canSubmit"));f.same(invalid,raw.getJSONObject("slot").getJSONObject("values"))
    }
    @Test fun latestRevisionRejectsLateEditsEvenWhenVisibleTextReturnsToItsPriorValue() {
        val a=f.raw(f.values().put("reference","A"));val oldToken=f.token(a)
        val b=ProjectMaterialTransitionDrafts.save(f.storage(),f.target(),a,f.grant(),f.evidence(a),oldToken,f.values().put("reference","B"))
        val again=ProjectMaterialTransitionDrafts.save(f.storage(),f.target(),b,f.grant(),f.evidence(b),f.token(b),f.values().put("reference","A"))
        assertNotEquals(oldToken,f.token(again));assertThrows(Exception::class.java){ProjectMaterialTransitionDrafts.save(f.storage(),f.target(),again,f.grant(),f.evidence(again),oldToken,f.values().put("reference","late B"))}
    }
    @Test fun dateAgingBlocksOnlySendAndPreClaimHoldIsProvablyUnsent() {
        val target=f.target(status="ordered");val values=f.values("update_eta").put("delivery_date","2026-12-24").put("delivery_window","evening")
        val raw=f.raw(values,target);val today=f.grant(target);val aged=today.copy(policy=f.policy("2027-01-01"))
        assertTrue(view(raw,grant=today).getBoolean("canSubmit"));assertTrue(view(raw,grant=aged).getBoolean("canSave"));assertFalse(view(raw,grant=aged).getBoolean("canSubmit"));assertFalse(view(raw,grant=aged).getBoolean("canStartFresh"))
        val updated=ProjectMaterialTransitionDrafts.save(f.storage(),target,raw,aged,f.evidence(raw,grant=aged),f.token(raw,grant=aged),f.copy(values).put("delivery_date","2027-01-02"))
        assertTrue(view(updated,grant=aged).getBoolean("canSubmit"));f.same(values,raw.getJSONObject("slot").getJSONObject("values"))
        val pending=f.pending(raw);val held=ProjectMaterialTransitionDrafts.claim(pending.data,pending.queue,f.operation,f.claim,aged)
        assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertTrue(ProjectMaterialTransitionCancellation.neverDispatched(held.data,held.row));assertFalse(ProjectMaterialTransitionDrafts.receiptReady(held.row))
    }
    @Test fun changedSourceActionPermissionOrGenerationNeedsExplicitArchiveAndExactCurrentDefaults() {
        val original=f.raw();val originalRaw=EditorRecovery.fingerprint(original)
        for(grant in listOf(f.grant(f.target(4)),f.grant(f.target(0).copy(context=f.request+":"+"c".repeat(32))),f.grant().copy(actions=setOf("reject")))) {
            val seed=grant.seed().put("decision_note","Current review 保留");val current=grant.copy(rawSeed=seed.toString())
            val shown=view(original,grant=current);assertFalse(shown.getBoolean("canSave"));assertTrue(shown.getBoolean("canStartFresh"))
            assertThrows(Exception::class.java){ProjectMaterialTransitionDrafts.restart(f.storage(),requireNotNull(current.target),original,current,f.evidence(original,grant=current),f.token(original,grant=current),f.request,f.values(),true)}
            val restarted=ProjectMaterialTransitionDrafts.restart(f.storage(),requireNotNull(current.target),original,current,f.evidence(original,grant=current),f.token(original,grant=current),f.request,seed,true)
            f.same(seed,restarted.data.getJSONObject("slot").getJSONObject("values"));assertEquals(originalRaw,EditorRecovery.fingerprint(original))
            val archive=requireNotNull(restarted.archive);assertEquals(original.getJSONObject("slot").toString(),archive.getString("raw"))
            f.same(f.values(),ProjectMaterialTransitionDrafts.historyItem(restarted.data,restarted.archiveId,restarted.data.getJSONObject("archives").getJSONObject(restarted.archiveId),archive).getJSONObject("values"))
            assertTrue(ProjectMaterialTransitionDrafts.restart(f.storage(),requireNotNull(current.target),restarted.data,current,f.evidence(original,grant=current),f.token(original,grant=current),f.request,seed,true).already)
        }
    }
    @Test fun removedMaterialsRetainRawAndAcknowledgedHistoryWithEveryWriteDisabled() {
        val absent=f.grant().copy(target=null,policy=null,submit=false,actions=emptySet(),rawSeed=ProjectMaterialTransitionSources.seed().toString())
        assertThrows(Exception::class.java){view(f.empty(),grant=absent)}
        val raw=f.raw();val sent=sending(raw);val done=ProjectMaterialTransitionDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,f.receipt(raw))
        for(data in listOf(raw,done.data)) {
            val shown=view(data,if(data===raw)JSONObject() else done.queue,absent)
            assertTrue(shown.isNull("currentTarget"));assertTrue(shown.isNull("policy"));assertEquals(0,shown.getJSONArray("actions").length())
            for(flag in listOf("canSave","canSubmit","canStartCurrent","canStartFresh"))assertFalse(shown.getBoolean(flag))
            f.same(f.values(),shown.getJSONObject("values"))
        }
        assertTrue(ProjectMaterialTransitionDrafts.available(ProjectMaterialTransitionDrafts.retain(JSONObject(),f.project,f.material)))
    }
    @Test fun oneImmutableSubmissionSurvivesDuplicateTapsLostRepliesAndRefreshWithoutRearming() {
        val pending=f.pending();val original=pending.data.getJSONObject("slot").getJSONObject("submission")
        val again=ProjectMaterialTransitionDrafts.submit(f.storage(),f.target(),pending.data,f.grant().copy(target=null,submit=false),original.getString("sourceToken"),f.operation,pending.queue)
        assertTrue(again.already);f.same(pending.queue,again.queue)
        assertThrows(Exception::class.java){ProjectMaterialTransitionDrafts.submit(f.storage(),f.target(),pending.data,f.grant(),original.getString("sourceToken"),f.request,pending.queue)}
        assertThrows(Exception::class.java){ProjectMaterialTransitionDrafts.save(f.storage(),f.target(),pending.data,f.grant(),f.evidence(pending.data,pending.queue),f.token(pending.data,pending.queue),f.values())}
        val sent=sending();val uncertain=ProjectMaterialTransitionDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject().put("message","Reply lost"))
        assertTrue(ProjectMaterialTransitionDrafts.receiptReady(uncertain.row));assertFalse(DocumentSync.ready(uncertain.row));assertFalse(ProjectMaterialTransitionCancellation.neverDispatched(uncertain.data,uncertain.row))
        assertThrows(Exception::class.java){ProjectMaterialTransitionDrafts.claim(uncertain.data,uncertain.queue,f.operation,f.request,f.grant())}
        assertEquals(f.operation,DocumentSync.receiptCandidates(JSONArray().put(uncertain.row)).single().getString("key"))
    }
    @Test fun sourceStateActionAndGrantChangesHoldBeforeClaimWithoutAlteringInputs() {
        val pending=f.pending()
        for(grant in listOf(f.grant(f.target(4)),f.grant().copy(target=null),f.grant().copy(submit=false),f.grant().copy(policy=null),f.grant().copy(actions=setOf("reject")),
            f.grant(f.target().copy(state=f.state().copy(reference="Changed canonical reference"))))) {
            val held=ProjectMaterialTransitionDrafts.claim(pending.data,pending.queue,f.operation,f.claim,grant)
            assertFalse(held.claimed);assertFalse(held.row.has("claim"));assertFalse(held.row.getJSONObject("projectMaterialTransition").has("receiptVersion"))
            assertTrue(ProjectMaterialTransitionCancellation.neverDispatched(held.data,held.row));f.same(pending.row.getJSONObject("input"),held.row.getJSONObject("input"))
        }
    }
    @Test fun exactReceiptLookupIgnoresAgedPolicyButPinsEveryOriginalAndAuthorityStamp() {
        val target=f.target(status="ordered");val raw=f.raw(f.values("update_eta").put("delivery_date","2026-12-24").put("delivery_window","evening"),target)
        val sent=sending(raw);val uncertain=ProjectMaterialTransitionDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject())
        val stamps=f.stamps(uncertain.data);val ticket=ProjectMaterialTransitionDrafts.prepareReceipt(uncertain.data,uncertain.queue,f.operation,stamps)
        val miss=ProjectMaterialTransitionDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),JSONObject(),stamps)
        f.same(uncertain.data,miss.data);f.same(uncertain.queue,miss.queue)
        for(key in stamps.keys)assertThrows(Exception::class.java){ProjectMaterialTransitionDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(raw),stamps+mapOf(key to "f".repeat(64)))}
        val done=ProjectMaterialTransitionDrafts.reconcile(uncertain.data,uncertain.queue,f.operation,ticket.getString("receiptProof"),f.receipt(raw),stamps)
        assertTrue(done.acknowledged);f.same(f.receipt(raw),view(done.data,done.queue,f.grant(target).copy(policy=f.policy("2028-01-01"),submit=false)).getJSONObject("receipt"))
        assertFalse(view(done.data,done.queue,f.grant(target)).getBoolean("canStartCurrent"))
        val current=f.grant(target.copy(version=4,state=ProjectMaterialTransitionCommands.expected(target,raw.getJSONObject("slot").getJSONObject("values"))))
        assertTrue(view(done.data,done.queue,current).getBoolean("canStartCurrent"))
        val next=ProjectMaterialTransitionDrafts.restart(f.storage(),requireNotNull(current.target),done.data,current,f.evidence(done.data,done.queue,current),f.token(done.data,done.queue,current),f.request,current.seed(),false)
        f.same(current.seed(),next.data.getJSONObject("slot").getJSONObject("values"));f.same(f.receipt(raw),done.row.getJSONObject("receipt"))
    }
}
