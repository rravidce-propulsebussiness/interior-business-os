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
class OperationInspectionInterlocksTest {
    private val f=InspectionFixture
    private fun observations(data:JSONObject,queue:JSONObject):Map<String,ProtectedOriginals.Observation> = mapOf(
        "editor:${f.owner}:menu-history" to f.observe(EditorLineage.extend(f.owner,JSONObject(),setOf(f.menu,f.activeMenu))),
        EditorRecovery.store(f.owner,f.menu) to f.observe(queue),
        f.storage(OperationInspectionDrafts.identity(data)) to f.observe(data))
    private fun scan(focus:OperationInspectionInterlocks.Focus,docs:Map<String,ProtectedOriginals.Observation>,global:JSONObject=JSONObject())=
        OperationInspectionInterlocks.scan(f.owner,f.activeMenu,focus,global) {docs[it]?:f.observe(JSONObject())}
    private fun plan():OperationInspectionInterlocks.Plan {
        val t=PlanFixture.target(OperationPlanSources.STATUS)
        return OperationInspectionInterlocks.Plan(OperationPlanSources.selected(t.operation,f.project,t.recordId,t.publicJson()))
    }
    private fun handover():OperationInspectionInterlocks.Handover {
        val t=HandoverFixture.target(OperationHandoverSources.APPROVE)
        return OperationInspectionInterlocks.Handover(OperationHandoverSources.selected(t.operation,f.project,t.recordId,t.publicJson()))
    }
    @Test fun everyPendingOrUncertainInspectionHoldsReadinessAcrossMenus() {
        for(op in OperationInspectionSources.operations) {
            val raw=f.raw(f.identity(op));val pending=f.pending(raw)
            for(focus in listOf(plan(),handover())) {
                assertTrue(scan(focus,observations(pending.data,pending.queue)).evidence.pending)
                val sent=f.sent(raw)
                assertTrue(scan(focus,observations(sent.data,sent.queue)).evidence.pending)
                val uncertain=OperationInspectionDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,JSONObject())
                assertTrue(scan(focus,observations(uncertain.data,uncertain.queue)).evidence.pending)
            }
        }
    }
    @Test fun rawPreparationsAndConfirmedOutcomesDoNotInventPendingInterlocks() {
        val raw=f.raw();val queue=OperationInspectionDrafts.retain(JSONObject(),f.project,f.identity().sourceId)
        assertFalse(scan(plan(),observations(raw,queue)).evidence.pending)
        val sent=f.sent(raw);val done=OperationInspectionDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,f.receipt())
        assertFalse(scan(plan(),observations(done.data,done.queue)).evidence.pending)
        val hints=OperationRefresh.recordInspection(JSONObject(),f.project,f.submission)
        for(module in listOf(OperationInspectionWorkspaces.PREFIX+f.project,OperationPlanWorkspaces.PREFIX+f.project,OperationHandoverWorkspaces.PREFIX+f.project))assertEquals(f.submission,OperationRefresh.token(hints,module))
    }
    @Test fun separateOrdinaryPreparationsStayIndependentEvenWithIdenticalCanonicalInput() {
        val pending=f.pending();val other=f.identity().copy(recordId=f.claim)
        val target=OperationInspectionSources.selected(other,f.selected(pending.data).publicJson())
        val input=OperationInspectionCommands.derive(target,f.values())
        val evidence=OperationInspectionDrafts.queueEvidence(f.owner,f.menu,pending.queue,target,input=input) {f.observe(pending.data)}
        assertFalse(evidence.evidence.pending)
        assertTrue(OperationInspectionDrafts.queueEvidence(f.owner,f.menu,pending.queue,target,input=input) {f.observe(JSONObject())}.evidence.pending)
    }
    @Test fun twoLocalReinspectionPreparationsForOnePredecessorAreNeverIndependent() {
        val values=f.values().put("predecessor_id",f.ids.getString("predecessor"))
        val pending=f.pending(f.raw(values=values));val other=f.identity().copy(recordId=f.claim)
        val target=OperationInspectionSources.selected(other,f.selected(pending.data).publicJson())
        assertTrue(OperationInspectionDrafts.queueEvidence(f.owner,f.menu,pending.queue,target,input=OperationInspectionCommands.derive(target,values)) {f.observe(pending.data)}.evidence.pending)
        val ordinary=OperationInspectionSources.selected(other,f.preparation().getJSONObject("source").getJSONObject("target"))
        assertFalse(OperationInspectionDrafts.queueEvidence(f.owner,f.menu,pending.queue,ordinary,input=OperationInspectionCommands.derive(ordinary,f.values())) {f.observe(pending.data)}.evidence.pending)
    }
    @Test fun incompleteMalformedOrUnboundedLineageHoldsWithoutChangingOriginals() {
        val pending=f.pending();val docs=observations(pending.data,pending.queue);val before=docs.mapValues {it.value.value.toString()}
        assertTrue(scan(plan(),docs-f.storage()).evidence.pending)
        assertTrue(scan(plan(),docs-"editor:${f.owner}:menu-history").evidence.pending)
        val duplicate=f.copy(pending.queue).also {it.getJSONArray("rows").put(f.copy(pending.row))}
        assertTrue(scan(plan(),docs+mapOf(EditorRecovery.store(f.owner,f.menu) to f.observe(duplicate))).evidence.pending)
        val menus=(0..64).map {LocalWork.digest("inspection-menu-$it")}.toSet()+f.activeMenu
        val overflow=EditorLineage.extend(f.owner,JSONObject(),menus)
        assertTrue(scan(plan(),docs+mapOf("editor:${f.owner}:menu-history" to f.observe(overflow))).evidence.pending)
        assertEquals(before,docs.mapValues {it.value.value.toString()})
    }
    @Test fun readinessPlanAndApprovalOriginalsHoldInspectionButOtherStatusDoesNot() {
        val p=PlanFixture;val t=p.target(OperationPlanSources.STATUS)
        val source=p.source(t).also {it.getJSONObject("plan").put("status","punch_list");it.getJSONObject("review").getJSONObject("plan").put("status","punch_list");it.put("allowedStatuses",JSONArray().put("ready_for_handover"))}
        val values=p.values(t).put("status","ready_for_handover")
        val pending=p.pending(p.raw(t,values,p.grant(t,source)))
        val focus=OperationInspectionInterlocks.Inspection(OperationInspectionSources.selected(f.identity().copy(projectId=p.project),f.preparation().getJSONObject("source").getJSONObject("target")),null)
        fun scanPlan(data:JSONObject,queue:JSONObject):Boolean {
            val docs=mapOf("editor:${p.owner}:menu-history" to f.observe(EditorLineage.extend(p.owner,JSONObject(),setOf(p.menu,p.activeMenu))),p.queueKey to f.observe(queue),p.storage(p.selected(data)) to f.observe(data))
            return OperationInspectionInterlocks.scan(p.owner,p.activeMenu,focus,JSONObject()) {docs[it]?:f.observe(JSONObject())}.evidence.pending
        }
        assertTrue(scanPlan(pending.data,pending.queue))
        val unrelated=p.pending(p.raw(t));assertFalse(scanPlan(unrelated.data,unrelated.queue))
        val h=HandoverFixture;val approval=h.pending(h.raw(h.target(OperationHandoverSources.APPROVE)))
        val docs=mapOf("editor:${h.owner}:menu-history" to f.observe(EditorLineage.extend(h.owner,JSONObject(),setOf(h.menu,h.activeMenu))),h.queueKey to f.observe(approval.queue),h.storage(h.selected(approval.data)) to f.observe(approval.data))
        assertTrue(OperationInspectionInterlocks.scan(h.owner,h.activeMenu,focus,JSONObject()) {docs[it]?:f.observe(JSONObject())}.evidence.pending)
    }
    @Test fun legacyIdOnlyOriginalsAndUnknownProvenanceRemainHeldWithinTheirScope() {
        val kind="cmd_op_inspection_save";val key="${f.owner}:$kind:${f.submission}"
        val form=f.values(OperationInspectionSources.SAVE).put("id",f.ids.getString("inspection")).put("version",1)
        val original=JSONObject().put("token",f.claim).put("body",JSONObject().put("scope",f.owner).put("kind",kind).put("id",f.submission).put("fields",JSONObject().put("payload",JSONObject().put("action",OperationInspectionSources.SAVE).put("input",form).toString())))
        val global=JSONObject().put(key,original)
        val history=mapOf("editor:${f.owner}:menu-history" to f.observe(EditorLineage.extend(f.owner,JSONObject(),setOf(f.activeMenu))))
        assertTrue(scan(plan(),history,global).evidence.pending)
        val broken=f.copy(global);broken.getJSONObject(key).getJSONObject("body").getJSONObject("fields").put("payload","not-json")
        assertTrue(scan(plan(),history,broken).evidence.pending)
        val unproven=f.copy(global);unproven.getJSONObject(key).getJSONObject("body").getJSONObject("fields").put("payload",JSONObject().put("action",OperationInspectionSources.SAVE).put("input",f.copy(form).put("project_id",f.claim)).toString())
        assertTrue(scan(plan(),history,unproven).evidence.pending)
        val createKind="cmd_op_inspection_create";val createKey="${f.owner}:$createKind:${f.submission}"
        val create=f.copy(original);create.getJSONObject("body").put("kind",createKind).getJSONObject("fields").put("payload",JSONObject().put("action",OperationInspectionSources.CREATE).put("input",f.values().put("project_id",f.claim)).toString())
        assertFalse(scan(plan(),history,JSONObject().put(createKey,create)).evidence.pending)
    }
}
