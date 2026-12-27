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
class OperationSnagInterlocksTest {
    private val f=SnagFixture
    private fun observe(v:JSONObject)=ProtectedOriginals.Observation(v,EditorRecovery.fingerprint(v))
    private fun observations(e:JSONObject,data:JSONObject,queue:JSONObject)=mapOf(
        "editor:${f.owner(e)}:menu-history" to observe(EditorLineage.extend(f.owner(e),JSONObject(),setOf(f.menu,f.otherMenu))),
        EditorRecovery.store(f.owner(e),f.menu) to observe(queue),f.storage(e) to observe(data))
    private fun scan(e:JSONObject,focus:OperationSnagInterlocks.Focus,docs:Map<String,ProtectedOriginals.Observation>,global:JSONObject=JSONObject())=
        OperationSnagInterlocks.scan(f.owner(e),f.otherMenu,focus,global) {docs[it]?:observe(JSONObject())}
    private fun plan(e:JSONObject=f.preparation()):OperationSnagInterlocks.Plan {val t=PlanFixture.target(OperationPlanSources.STATUS);return OperationSnagInterlocks.Plan(OperationPlanSources.selected(t.operation,f.identity(e).projectId,t.recordId,t.publicJson()))}
    private fun handover(e:JSONObject=f.preparation()):OperationSnagInterlocks.Handover {val t=HandoverFixture.target(OperationHandoverSources.APPROVE);return OperationSnagInterlocks.Handover(OperationHandoverSources.selected(t.operation,f.identity(e).projectId,t.recordId,t.publicJson()))}
    @Test fun everyPendingOrUncertainSnagHoldsPlanReadinessAndHandoverAcrossMenus() {
        for(e in f.entries) {val pending=f.pending(e);val sent=OperationSnagDrafts.claim(pending.data,pending.queue,pending.row.getString("key"),f.claim,f.grant(e),observed=OperationSnagCommands.Evidence());val uncertain=OperationSnagDrafts.resolve(sent.data,sent.queue,pending.row.getString("key"),f.claim,JSONObject())
            for(focus in listOf(plan(e),handover(e)))for((data,queue) in listOf(pending.data to pending.queue,sent.data to sent.queue,uncertain.data to uncertain.queue))assertTrue(e.getString("tag"),scan(e,focus,observations(e,data,queue)).evidence.pending)
        }
    }
    @Test fun rawPreparationsAndExactConfirmedSnagsDoNotCreatePendingReadiness() {
        val e=f.preparation();val raw=f.raw(e);val queue=OperationSnagDrafts.retain(JSONObject(),f.identity(e).projectId,f.identity(e).sourceId)
        assertFalse(scan(e,plan(e),observations(e,raw,queue)).evidence.pending)
        val done=f.done(e);assertFalse(scan(e,plan(e),observations(e,done.data,done.queue)).evidence.pending)
        val hints=OperationRefresh.recordSnag(JSONObject(),f.identity(e).projectId,f.claim)
        for(module in listOf(OperationSnagWorkspaces.PREFIX,OperationPlanWorkspaces.PREFIX,OperationHandoverWorkspaces.PREFIX,ProjectWorkspaces.PREFIX))assertEquals(f.claim,OperationRefresh.token(hints,module+f.identity(e).projectId))
        assertEquals(f.claim,OperationRefresh.token(hints,"project_snags"))
    }
    @Test fun canonicalRecordActionsInterlockButIndependentCreationIdsDoNot() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val pending=f.pending(e);val other=f.preparation("snag_in_progress");val target=OperationSnagSources.selected(f.identity(other),other.getJSONObject("source").getJSONObject("target"))
        assertTrue(OperationSnagDrafts.queueEvidence(f.owner(e),f.menu,pending.queue,target) {observe(pending.data)}.evidence.pending)
        val created=f.preparation();val creation=f.pending(created);val identity=f.identity(created).copy(recordId=f.request);val distinct=OperationSnagSources.selected(identity,created.getJSONObject("source").getJSONObject("target"))
        assertFalse(OperationSnagDrafts.queueEvidence(f.owner(created),f.menu,creation.queue,distinct) {observe(creation.data)}.evidence.pending)
        assertTrue(OperationSnagDrafts.queueEvidence(f.owner(created),f.menu,creation.queue,distinct) {observe(JSONObject())}.evidence.pending)
        val docs=observations(e,pending.data,pending.queue);val cross=ProtectedOriginals.scan(f.owner(e),f.otherMenu,ProtectedOriginals.Snag(f.otherMenu,f.identity(other)),target.json()) {docs[it]?:observe(JSONObject())};assertTrue(cross.evidence.pending)
    }
    @Test fun missingOrMalformedEvidenceHoldsWithoutRewritingTheOriginal() {
        val e=f.preparation();val pending=f.pending(e);val docs=observations(e,pending.data,pending.queue);val before=docs.mapValues {JsonUtf8.text(it.value.value)}
        assertTrue(scan(e,plan(e),docs-f.storage(e)).evidence.pending)
        assertTrue(scan(e,plan(e),docs-"editor:${f.owner(e)}:menu-history").evidence.pending)
        val duplicate=f.copy(pending.queue);duplicate.getJSONArray("rows").put(f.copy(pending.row));assertTrue(scan(e,plan(e),docs+mapOf(EditorRecovery.store(f.owner(e),f.menu) to observe(duplicate))).evidence.pending)
        val unmarked=f.copy(pending.queue);unmarked.remove("operationSnagSources");unmarked.getJSONArray("rows").getJSONObject(0).remove("operationSnag");assertTrue(scan(e,plan(e),docs+mapOf(EditorRecovery.store(f.owner(e),f.menu) to observe(unmarked))).evidence.pending)
        assertEquals(before,docs.mapValues {JsonUtf8.text(it.value.value)})
    }
    @Test fun reciprocalReadinessAndApprovalActionsHoldSnagsButOrdinaryPlanStatusDoesNot() {
        val p=PlanFixture;val target=p.target(OperationPlanSources.STATUS);val source=p.source(target).also {it.getJSONObject("plan").put("status","punch_list");it.getJSONObject("review").getJSONObject("plan").put("status","punch_list");it.put("allowedStatuses",JSONArray().put("ready_for_handover"))}
        val ready=p.pending(p.raw(target,p.values(target).put("status","ready_for_handover"),p.grant(target,source)));val e=f.preparation();val focus=OperationSnagInterlocks.Snag(OperationSnagSources.selected(f.identity(e).copy(projectId=p.project),e.getJSONObject("source").getJSONObject("target")),null)
        fun held(data:JSONObject,queue:JSONObject):Boolean {val docs=mapOf("editor:${p.owner}:menu-history" to observe(EditorLineage.extend(p.owner,JSONObject(),setOf(p.menu,p.activeMenu))),p.queueKey to observe(queue),p.storage(p.selected(data)) to observe(data));return OperationSnagInterlocks.scan(p.owner,p.activeMenu,focus,JSONObject()){docs[it]?:observe(JSONObject())}.evidence.pending}
        assertTrue(held(ready.data,ready.queue));val unrelated=p.pending(p.raw(target));assertFalse(held(unrelated.data,unrelated.queue))
        val h=HandoverFixture;val approval=h.pending(h.raw(h.target(OperationHandoverSources.APPROVE)));val docs=mapOf("editor:${h.owner}:menu-history" to observe(EditorLineage.extend(h.owner,JSONObject(),setOf(h.menu,h.activeMenu))),h.queueKey to observe(approval.queue),h.storage(h.selected(approval.data)) to observe(approval.data))
        assertTrue(OperationSnagInterlocks.scan(h.owner,h.activeMenu,focus,JSONObject()){docs[it]?:observe(JSONObject())}.evidence.pending)
    }
    @Test fun genuineLegacyCreationHoldsReadinessAndIdOnlyActionsHoldOnlyTheirKnownRecord() {
        val e=f.preparation();val owner=f.owner(e);val history=mapOf("editor:$owner:menu-history" to observe(EditorLineage.extend(owner,JSONObject(),setOf(f.otherMenu))))
        fun global(kind:String,payload:JSONObject)=JSONObject().put("$owner:$kind:${f.claim}",JSONObject().put("token",f.request).put("body",JSONObject().put("scope",owner).put("kind",kind).put("id",f.claim).put("fields",JSONObject().put("payload",payload.toString()))))
        val create=global("cmd_snag",f.values(e).put("kind","snag"));assertTrue(scan(e,plan(e),history,create).evidence.pending)
        val focus=OperationSnagInterlocks.Snag(OperationSnagSources.selected(f.identity(e),e.getJSONObject("source").getJSONObject("target")),null);assertFalse(scan(e,focus,history,create).evidence.pending)
        val record=f.preparation("snag_in_progress");val selected=OperationSnagInterlocks.Snag(OperationSnagSources.selected(f.identity(record),record.getJSONObject("source").getJSONObject("target")),null);val form=OperationSnagCommands.canonicalInput(record.getJSONObject("command"))
        assertTrue(scan(record,selected,history,global("cmd_op_snag_in_progress",JSONObject().put("action","snag_in_progress").put("input",form))).evidence.pending)
        form.put("id",f.request);assertFalse(scan(record,selected,history,global("cmd_op_snag_in_progress",JSONObject().put("action","snag_in_progress").put("input",form))).evidence.pending)
        val broken=f.copy(create);broken.getJSONObject("$owner:cmd_snag:${f.claim}").getJSONObject("body").getJSONObject("fields").put("payload","unknown old outcome");assertTrue(scan(e,plan(e),history,broken).evidence.pending)
    }
}
