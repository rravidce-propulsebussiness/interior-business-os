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
class OperationStructureInterlocksTest {
    private val f=StructureFixture
    private fun observations(data:JSONObject,queue:JSONObject)=mapOf("editor:${f.owner}:menu-history" to f.observe(f.history(f.menu,f.activeMenu)),
        f.queueKey() to f.observe(queue),f.storage(f.selection(data)) to f.observe(data))
    private fun scan(focus:OperationStructureInterlocks.Focus,values:Map<String,ProtectedOriginals.Observation>,global:JSONObject=JSONObject())=
        OperationStructureInterlocks.scan(f.owner,f.activeMenu,focus,global){values[it]?:ProtectedOriginals.Observation(JSONObject(),"")}
    private fun plan()=OperationPlanSources.selected(OperationPlanSources.STATUS,f.project,f.plan,JSONObject().put("contractId",f.contract).put("planId",f.plan).put("revisionId",JSONObject.NULL).put("planVersion",7).put("revisionVersion",0).put("context",f.context))
    @Test fun uncertainStructureCommandsHoldOverlappingProgressAndPlanChangesAcrossMenuGenerations() {
        val selected=f.selected(f.identity(mode=OperationStructureSources.RECORD));val pending=f.pending(f.prepared(selected));val values=observations(pending.data,pending.queue)
        assertTrue(scan(OperationStructureInterlocks.Operation("project_tasks",f.record,f.project,3),values).evidence.pending)
        assertFalse(scan(OperationStructureInterlocks.Operation("project_tasks",f.id(71),f.project,3),values).evidence.pending)
        assertTrue(scan(OperationStructureInterlocks.Plan(plan(),null),values).evidence.pending)
        assertTrue(scan(OperationStructureInterlocks.Plan(plan(),null),values-f.storage(selected)).evidence.pending)
        assertTrue(scan(OperationStructureInterlocks.Plan(plan(),null),values-"editor:${f.owner}:menu-history").evidence.pending)
    }
    @Test fun acknowledgedStructureWatermarksRequireProgressAndPhysicalReviewToObserveTheirRecordEffects() {
        val selected=f.selected(f.identity(mode=OperationStructureSources.RECORD));val data=f.prepared(selected);val sent=f.sent(data)
        val done=OperationStructureDrafts.resolve(sent.data,sent.queue,f.submission,f.claim,f.exactReceipt(data));val values=observations(done.data,f.copy(done.queue).put("rows",JSONArray()))
        assertEquals(4L,scan(OperationStructureInterlocks.Operation("project_tasks",f.record,f.project,3),values).evidence.acknowledgedVersion)
        assertEquals(7L,scan(OperationStructureInterlocks.Plan(plan(),JSONObject().put("review",JSONObject().put("tasks",JSONArray()))),values).evidence.acknowledgedVersion)
        val reviewed=JSONObject().put("review",JSONObject().put("tasks",JSONArray().put(JSONObject().put("id",f.record).put("version",4))))
        val current=scan(OperationStructureInterlocks.Plan(plan(),reviewed),values).evidence
        assertFalse(current.pending);assertEquals(-1L,current.acknowledgedVersion)
    }
    @Test fun separateCreationOnlyReleasesExistingProgressWhenItsCapturedInventoryProvesIndependence() {
        val independent=JSONObject().put("id",f.record).put("label","Already existing task").put("version",3).put("planId",f.plan).put("status","todo")
        val grant=f.grant(choices=f.choices().also {it.getJSONArray("tasks").put(independent)})
        val pending=f.pending(f.prepared(grant=grant));val values=observations(pending.data,pending.queue)
        assertFalse(scan(OperationStructureInterlocks.Operation("project_tasks",f.record,f.project,3),values).evidence.pending)
        assertTrue(scan(OperationStructureInterlocks.Operation("project_tasks",f.id(72),f.project,3),values).evidence.pending)
        assertTrue(scan(OperationStructureInterlocks.Plan(plan(),null),values).evidence.pending)
    }
    @Test fun uncertainPlanCommandsHoldNewStructureAndAcknowledgedPlanChangesRequireNewReview() {
        val p=PlanFixture;val raw=p.raw(p.target(OperationPlanSources.STATUS));val pending=p.pending(raw)
        val identity=OperationStructureSources.Identity(OperationStructureSources.TASK,p.project,p.plan,OperationStructureSources.CREATION,f.local)
        val target=OperationStructureSources.selected(identity,f.selected().publicJson().put("planId",p.plan).put("revisionId",p.revision).put("revisionVersion",3))
        val focus=OperationStructureInterlocks.Structure(target,JSONObject().put("plan",JSONObject().put("contractId",p.contract)))
        fun scan(data:JSONObject,queue:JSONObject):ProtectedOriginals.Evidence {
            val docs=mapOf("editor:${p.owner}:menu-history" to f.observe(EditorLineage.extend(p.owner,JSONObject(),setOf(p.menu,p.activeMenu))),p.queueKey to f.observe(queue),p.storage(p.selected(data)) to f.observe(data))
            return OperationStructureInterlocks.scan(p.owner,p.activeMenu,focus,JSONObject()){docs[it]?:ProtectedOriginals.Observation(JSONObject(),"")}.evidence
        }
        assertTrue(scan(pending.data,pending.queue).pending)
        val sent=p.sent(raw);val done=OperationPlanDrafts.resolve(sent.data,sent.queue,p.key,p.claim,p.receipt(raw))
        val evidence=scan(done.data,f.copy(done.queue).put("rows",JSONArray()));assertFalse(evidence.pending);assertEquals(0L,evidence.acknowledgedVersion)
        assertFalse(evidence.allows(0))
    }
    @Test fun malformedDuplicateOrUnboundedEvidenceHoldsWithoutChangingStoredOriginals() {
        val pending=f.pending();val values=observations(pending.data,pending.queue);val before=values.mapValues {it.value.value.toString()}
        val focus=OperationStructureInterlocks.Plan(plan(),null)
        val duplicate=f.copy(pending.queue).also {it.getJSONArray("rows").put(f.copy(pending.row))}
        assertTrue(scan(focus,values+mapOf(f.queueKey() to f.observe(duplicate))).evidence.pending)
        val generations=(0..64).map {LocalWork.digest("menu-$it")};val history=f.history(*(generations+f.activeMenu).toTypedArray())
        assertTrue(scan(focus,values+mapOf("editor:${f.owner}:menu-history" to f.observe(history))).evidence.pending)
        assertEquals(before,values.mapValues {it.value.value.toString()})
    }
    @Test fun globalLegacyOriginalsHoldTheirProvenRecordAndUnknownProvenanceDoesNotGainIndependence() {
        val kind="cmd_op_${OperationStructureSources.TASK}";val key="${f.owner}:$kind:${f.id(74)}"
        val input=JSONObject().put("project_id",f.project).put("plan_id",f.plan).put("id",f.record).put("version",3).put("title"," Original ")
        val original=JSONObject().put("token",f.id(75)).put("body",JSONObject().put("scope",f.owner).put("kind",kind).put("id",f.id(74)).put("fields",JSONObject().put("payload",JSONObject().put("action",OperationStructureSources.TASK).put("input",input).toString())))
        val global=JSONObject().put(key,original);val history=mapOf("editor:${f.owner}:menu-history" to f.observe(f.history(f.activeMenu)))
        assertTrue(scan(OperationStructureInterlocks.Operation("project_tasks",f.record,f.project,3),history,global).evidence.pending)
        assertFalse(scan(OperationStructureInterlocks.Operation("project_tasks",f.id(76),f.project,3),history,global).evidence.pending)
        val unknown=f.copy(global);unknown.getJSONObject(key).getJSONObject("body").getJSONObject("fields").put("payload","malformed")
        assertTrue(scan(OperationStructureInterlocks.Operation("project_tasks",f.id(76),f.project,3),history,unknown).evidence.pending)
        val structural=OperationStructureLegacyEdits.original(f.owner,key,original);assertEquals(input.toString(),structural.input.toString())
    }
}
