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
class OperationStructureEffectsTest {
    private val f=StructureFixture
    private fun record(operation:String=OperationStructureSources.TASK)=f.selected(f.identity(operation,OperationStructureSources.RECORD))
    private fun effect(selected:OperationStructureSources.Selection,raw:JSONObject=f.values(selected.operation),source:JSONObject=f.source(selected),choices:JSONObject=f.choices(selected))=
        OperationStructureCommands.effects(selected.target,raw,source,choices)
    @Test fun blankOptionalDatesDescriptionAndSequenceKeepTheEffectiveSavedValues() {
        val selected=record(OperationStructureSources.MILESTONE);val source=f.source(selected)
        source.getJSONObject("record").put("description"," Saved description \n").put("notes"," Saved note ").put("sequence",56).put("planned_start","2026-12-01").put("planned_end","2026-12-31")
        val raw=f.values(selected.operation).put("sequence","").put("description","").put("notes","")
        val effective=effect(selected,raw,source)
        assertEquals(" Saved description \n",effective.getString("description"));assertEquals(" Saved note ",effective.getString("notes"));assertEquals(56,effective.getInt("sequence"))
        assertEquals("2026-12-01",effective.getString("planned_start"));assertEquals("2026-12-31",effective.getString("planned_end"))
        raw.put("planned_start","2027-01-01")
        assertTrue(OperationStructureCommands.valid(OperationStructureCommands.original(selected.target,raw)))
        assertFalse(runCatching {effect(selected,raw,source)}.isSuccess);assertEquals("",raw.getString("planned_end"))
    }
    @Test fun creationDefaultsMatchPhysicalTablesWhileRawPaddingRemainsExact() {
        val selected=f.selected();val raw=f.values();val result=effect(selected,raw)
        assertEquals("  Original task  ",result.getString("title"));assertEquals("todo",result.getString("status"));assertEquals("0",result.getString("completion_percentage"))
        assertEquals("0.000001",result.getString("weight"));assertEquals("",result.getString("block_reason"))
        for(field in listOf("assigned_to","area_id","work_package_id","milestone_id","planned_start","planned_end","actual_start","actual_end","blocked_by","blocked_at"))assertTrue(result.isNull(field))
        assertEquals("  Original task  ",raw.getString("title"));assertFalse(result.has("id"));assertFalse(result.has("version"))
        val milestone=f.selected(f.identity(OperationStructureSources.MILESTONE));assertEquals(0,effect(milestone,f.values(milestone.operation).put("sequence","")).getInt("sequence"))
    }
    @Test fun unchangedHiddenReferencesNeedExactCurrentEligibilityAndCannotAuthorizeDifferentReferences() {
        val selected=record();val source=f.source(selected);val member=f.id(41)
        source.getJSONObject("record").put("assigned_to",member)
        source.getJSONArray("keptReferences").put(JSONObject().put("field","assigned_to").put("id",member).put("eligible",true))
        val choices=f.choices(selected).put("members",JSONObject.NULL)
        assertEquals(member,effect(selected,source=source,choices=choices).getString("assigned_to"))
        assertFalse(runCatching {effect(selected,f.values().put("assigned_to",f.id(42)),source,choices)}.isSuccess)
        source.getJSONArray("keptReferences").getJSONObject(0).put("eligible",false)
        assertFalse(runCatching {effect(selected,source=source,choices=choices)}.isSuccess)
        source.put("keptReferences",JSONArray());choices.put("members",JSONArray().put(JSONObject().put("id",member).put("label","Current member")))
        assertEquals(member,effect(selected,source=source,choices=choices).getString("assigned_to"))
    }
    @Test fun changedReferencesRequireCurrentChoicesInTheSamePlanAndNeverBorrowAnotherCategory() {
        val selected=record();val id=f.id(43);val raw=f.values().put("work_package_id",id)
        val choices=f.choices(selected).put("workPackages",JSONArray().put(JSONObject().put("id",id).put("label","Elsewhere").put("version",1).put("planId",f.id(44))))
        assertFalse(runCatching {effect(selected,raw,choices=choices)}.isSuccess)
        choices.getJSONArray("workPackages").getJSONObject(0).put("planId",f.plan)
        assertEquals(id,effect(selected,raw,choices=choices).getString("work_package_id"))
        choices.put("workPackages",JSONObject.NULL).put("members",JSONArray().put(JSONObject().put("id",id).put("label","Same UUID is not a package")))
        assertFalse(runCatching {effect(selected,raw,choices=choices)}.isSuccess)
    }
    @Test fun commercialScopeOverridesRawSourcePairUsingTheCanonicalScopeNormalization() {
        val selected=f.selected(f.identity(OperationStructureSources.WORK));val scope=f.id(45);val commercial=f.id(46)
        val choices=f.choices(selected).put("scopes",JSONArray().put(JSONObject().put("id",scope).put("label","Scope").put("contractId",f.contract).put("revisionId",f.id(47)).put("sourceType","quotation").put("sourceId",commercial)))
        val raw=f.values(selected.operation).put("scope_id",scope).put("source_type","manual").put("source_id","")
        val result=effect(selected,raw,choices=choices)
        assertEquals(scope,result.getString("scope_id"));assertEquals("quotation",result.getString("source_type"));assertEquals(commercial,result.getString("source_id"))
        assertEquals("manual",raw.getString("source_type"));assertEquals("",raw.getString("source_id"))
        choices.getJSONArray("scopes").getJSONObject(0).put("contractId",f.id(48))
        assertFalse(runCatching {effect(selected,raw,choices=choices)}.isSuccess)
    }
    @Test fun keptCommercialSourceProofBindsTheOriginalSourceTypeAsWellAsItsUuid() {
        val selected=record(OperationStructureSources.WORK);val source=f.source(selected);val commercial=f.id(49)
        source.getJSONObject("record").put("source_type","quotation").put("source_id",commercial)
        source.getJSONArray("keptReferences").put(JSONObject().put("field","source_id").put("id",commercial).put("sourceType","quotation").put("eligible",true))
        val raw=f.values(selected.operation).put("source_type","quotation");val choices=f.choices(selected).put("commercialSources",JSONObject.NULL)
        assertEquals(commercial,effect(selected,raw,source,choices).getString("source_id"))
        raw.put("source_type","change_order");assertFalse(runCatching {effect(selected,raw,source,choices)}.isSuccess)
        source.getJSONArray("keptReferences").getJSONObject(0).put("sourceType","change_order")
        assertFalse(runCatching {OperationStructureSources.source(source)}.isSuccess)
    }
    @Test fun keptScopeProofCannotSilentlyNormalizeToAnotherCommercialPair() {
        val selected=record(OperationStructureSources.WORK);val source=f.source(selected);val scope=f.id(50);val commercial=f.id(51)
        source.getJSONObject("record").put("scope_id",scope).put("source_type","quotation").put("source_id",commercial)
        val proof=JSONObject().put("field","scope_id").put("id",scope).put("sourceType","quotation").put("sourceId",commercial).put("eligible",true)
        source.getJSONArray("keptReferences").put(proof);val choices=f.choices(selected).put("scopes",JSONObject.NULL)
        val result=effect(selected,source=source,choices=choices);assertEquals(commercial,result.getString("source_id"));assertEquals("quotation",result.getString("source_type"))
        proof.put("sourceId",f.id(52));assertFalse(runCatching {effect(selected,source=source,choices=choices)}.isSuccess)
        proof.put("sourceId",commercial).put("eligible",false);assertFalse(runCatching {effect(selected,source=source,choices=choices)}.isSuccess)
    }
    private fun edge(task:String,predecessor:String,id:String=f.id(53))=JSONObject().put("id",id).put("planId",f.plan).put("taskId",task).put("predecessorId",predecessor).put("version",1)
    @Test fun dependenciesRequireCompleteSamePlanTaskAndGraphEvidenceAndRejectCycles() {
        val selected=record(OperationStructureSources.ADD);val choices=f.choices(selected)
        effect(selected,choices=choices)
        for(category in listOf("tasks","dependencies"))assertFalse(runCatching {effect(selected,choices=f.copy(choices).put(category,JSONObject.NULL))}.isSuccess)
        choices.put("dependencies",JSONArray().put(edge(f.predecessor,f.record)))
        assertFalse(runCatching {effect(selected,choices=choices)}.isSuccess)
        choices.put("dependencies",JSONArray());choices.getJSONArray("tasks").getJSONObject(0).put("planId",f.id(54))
        assertFalse(runCatching {effect(selected,choices=choices)}.isSuccess)
    }
    @Test fun dependencyAddExistingAndRemoveAbsentStillAcknowledgeExactlyOneTaskVersion() {
        for(operation in listOf(OperationStructureSources.ADD,OperationStructureSources.REMOVE)) {
            val selected=record(operation);val choices=f.choices(selected)
            if(operation==OperationStructureSources.ADD)choices.put("dependencies",JSONArray().put(edge(f.record,f.predecessor,f.id(11))))
            val data=f.prepared(selected,grant=f.grant(selected,choices=choices));val receipt=f.exactReceipt(data);val input=OperationStructureCommands.derive(selected,f.values(operation))
            assertTrue(OperationStructureCommands.receipt(f.owner,input,f.submission,receipt,f.source(selected),choices))
            assertEquals(4,receipt.getJSONObject("result").getInt("version"));assertEquals(7,receipt.getJSONObject("result").getInt("planVersion"));assertEquals(2,receipt.getJSONObject("result").getInt("revisionVersion"))
            receipt.getJSONObject("result").put("version",3).getJSONObject("record").put("version",3)
            assertFalse(OperationStructureCommands.receipt(f.owner,input,f.submission,receipt,f.source(selected),choices))
        }
    }
    @Test fun exactReceiptRejectsShapeValidButSourceSwappedEffectiveFieldsAndPreservesReadOnlyFields() {
        val selected=record();val source=f.source(selected);source.getJSONObject("record").put("status","blocked").put("block_reason","Await original inspection").put("blocked_by",f.user).put("blocked_at","2026-12-22T10:00:00Z")
        val data=f.prepared(selected,grant=f.grant(selected,source));val receipt=f.exactReceipt(data);val input=OperationStructureCommands.derive(selected,f.values())
        assertTrue(OperationStructureCommands.receipt(f.owner,input,f.submission,receipt,source,f.choices(selected)))
        for((field,value) in listOf("title" to "A similar task","status" to "todo","block_reason" to "","created_by" to f.id(55),"created_at" to "2026-12-21T10:00:00Z")) {
            val changed=f.copy(receipt);changed.getJSONObject("result").getJSONObject("record").put(field,value)
            assertFalse(field,OperationStructureCommands.receipt(f.owner,input,f.submission,changed,source,f.choices(selected)))
        }
    }
    @Test fun maxUnchangedParentVersionsRemainValidForAllSourceActionsAndExactReceipts() {
        for(operation in OperationStructureSources.operations) {
            val initial=record(operation);val selected=OperationStructureSources.selected(initial.identity,initial.publicJson().put("planVersion",2147483647L).put("revisionVersion",2147483647L))
            val data=f.prepared(selected);val receipt=f.exactReceipt(data);val slot=data.getJSONObject("slot")
            assertTrue(OperationStructureCommands.receipt(f.owner,OperationStructureCommands.derive(selected,slot.getJSONObject("values")),f.submission,receipt,slot.getJSONObject("source"),slot.getJSONObject("choices")))
        }
    }
    @Test fun sourceWithNoActionCanValidateAnOriginalReceiptButCannotAuthorizeASubmit() {
        val data=f.prepared();val selected=f.selection(data);val slot=data.getJSONObject("slot");val source=f.copy(slot.getJSONObject("source")).put("actions",JSONArray())
        assertFalse(f.grant(selected,source,submit=false).accepts(f.values()))
        assertTrue(OperationStructureCommands.receipt(f.owner,OperationStructureCommands.derive(selected,f.values()),f.submission,f.exactReceipt(data),source,f.choices(selected)))
    }
}
