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
class OperationHandoverLegacyEditsTest {
    private val f=HandoverFixture
    @Test fun realGlobalOwnerKeyTokenAndExactPayloadArePreservedWithoutInventingAMenu() {
        val (key,value)=f.global();val original=OperationHandoverLegacyEdits.original(f.owner,key,value)
        assertEquals(key,original.key);assertEquals(f.owner,original.owner);assertEquals(f.restart,original.token);assertEquals(value.getJSONObject("body").getJSONObject("fields").getString("payload"),original.payload)
        assertFalse(original.raw.has("menu"));f.same(value,original.raw)
        assertThrows(Exception::class.java){OperationHandoverLegacyEdits.original(f.owner,key+"other",value)}
        assertThrows(Exception::class.java){OperationHandoverLegacyEdits.original(f.claim+":"+f.owner.substringAfter(':'),key,value)}
        assertThrows(Exception::class.java){OperationHandoverLegacyEdits.original(f.owner,key,f.copy(value).put("token","unproven"))}
    }
    @Test fun onlyCurrentCompleteIndexedHandoverIdentityCanProveTheProjectForLegacyInspection() {
        val (key,value)=f.global();val original=OperationHandoverLegacyEdits.original(f.owner,key,value)
        val module=f.module();val h=RecordStore.moduleHeader(module,false){error("inline")}
        assertTrue(OperationHandoverLegacyEdits.matches(original,h,f.project))
        assertFalse(OperationHandoverLegacyEdits.matches(original,h,f.plan2))
        val foreign=OperationHandoverLegacyEdits.original(f.owner,key,f.global(f.handover2).second);assertFalse(OperationHandoverLegacyEdits.matches(foreign,h,f.project))
        val incomplete=f.copy(h);incomplete.getJSONObject("operationHandoverAccess").put("complete",false);assertFalse(OperationHandoverLegacyEdits.matches(original,incomplete,f.project))
        val unproven=JSONObject().put("module",OperationHandoverWorkspaces.PREFIX+f.project).put("projectId",f.project);assertFalse(OperationHandoverLegacyEdits.matches(original,unproven,f.project))
    }
    @Test fun unknownPlanLineageHoldsCreationWhileKnownDifferentHandoverIdsRemainIndependent() {
        val (key,value)=f.global();val all=JSONObject().put(key,value)
        assertTrue(OperationHandoverCommands.legacyEditEvidence(f.owner,f.target(),all).pending)
        assertTrue(OperationHandoverCommands.legacyEditEvidence(f.owner,f.target(OperationHandoverSources.SAVE),all).pending)
        assertFalse(OperationHandoverCommands.legacyEditEvidence(f.owner,f.target(OperationHandoverSources.SAVE,record=f.handover2,planId=f.plan2),all).pending)
        val other=f.claim+":"+f.owner.substringAfter(':');assertFalse(OperationHandoverCommands.legacyEditEvidence(other,f.target(),all).pending)
        val missing=f.copy(value);missing.getJSONObject("body").getJSONObject("fields").put("payload","unreadable")
        assertTrue(OperationHandoverCommands.legacyEditEvidence(f.owner,f.target(OperationHandoverSources.SAVE,record=f.handover2),JSONObject().put(key,missing)).pending)
    }
    @Test fun everyGenericNativeLaneHoldsLegacyHandoversAndPreservesDoneAsWellAsUncertainRows() {
        for(creation in listOf(true,false))for(state in listOf("draft","pending","sending","review","done"))for(bundled in listOf(false,true)) {
            val row=f.legacy(creation,state);assertFalse(OperationHandoverCommands.genericAllowed(row,bundled));assertFalse(DocumentSync.ready(row))
            assertThrows(Exception::class.java){DocumentSync.resolve(f.copy(row),JSONObject().put("ok",true).put("id",f.handover))}
            val kept=OperationHandoverCommands.merge(JSONArray().put(row),JSONArray(),{true},bundled);assertEquals(1,kept.length());f.same(row,kept.getJSONObject(0))
            val altered=f.copy(row).put("state","pending").put("label","Changed")
            assertThrows(Exception::class.java){OperationHandoverCommands.merge(JSONArray().put(row),JSONArray().put(altered),{true},bundled)}
        }
        for(kind in OperationHandoverSources.operations.map {"cmd_op_$it"})for(bundled in listOf(false,true))assertFalse(PhoneForms.legacyCommandAllowed(kind,bundled))
    }
    @Test fun aProvenLegacyCreateAcknowledgementOnlyAllowsItsCurrentExistingRecordTransition() {
        val old=f.legacy(true,"done");val queue=JSONObject().put("rows",JSONArray().put(old))
        assertTrue(OperationHandoverCommands.evidence(queue,f.target()).pending)
        assertFalse(OperationHandoverCommands.evidence(queue,f.target(OperationHandoverSources.SAVE)).pending)
        val unproven=f.copy(old).put("operationCreation","unknown")
        assertTrue(OperationHandoverCommands.evidence(JSONObject().put("rows",JSONArray().put(unproven)),f.target(OperationHandoverSources.SAVE)).pending)
    }
    @Test fun protectedRawPreparationRemainsUsableWhileLegacyGlobalOutcomeHoldsDispatch() {
        val (key,value)=f.global();val target=f.target(OperationHandoverSources.SAVE);val raw=f.raw(target)
        val evidence=OperationHandoverCommands.legacyEditEvidence(f.owner,target,JSONObject().put(key,value));val view=OperationHandoverDrafts.view(f.storage(target),raw,f.grant(target),evidence)
        assertTrue(view.getBoolean("canSave"));assertFalse(view.getBoolean("canSubmit"));assertTrue(view.getString("message").contains("legacy"))
        val next=OperationHandoverDrafts.save(f.storage(target),target,raw,f.grant(target),evidence,view.getString("token"),f.form().put("internal_notes","Still unfinished"))
        assertEquals("Still unfinished",next.getJSONObject("slot").getJSONObject("values").getString("internal_notes"));f.same(value,JSONObject().put(key,value).getJSONObject(key))
    }
    @Test fun excessiveOwnerEvidenceHoldsDispatchWithoutDestroyingRawPreparationAccess() {
        val (key,value)=f.global();val all=JSONObject();repeat(251){all.put(key+it,value)}
        val target=f.target(OperationHandoverSources.SAVE);val raw=f.raw(target);val evidence=OperationHandoverCommands.legacyEditEvidence(f.owner,target,all)
        assertTrue(evidence.pending)
        val shown=OperationHandoverDrafts.view(f.storage(target),raw,f.grant(target),evidence)
        assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canSubmit"));f.same(f.form(),shown.getJSONObject("values"))
    }
    @Test fun unrecognizedGlobalPayloadFieldsCannotBorrowAnotherHandoverIdentityForInspectionOrDispatch() {
        val (key,value)=f.global(f.handover2);val payload=JSONObject(value.getJSONObject("body").getJSONObject("fields").getString("payload"))
        payload.getJSONObject("input").put("unrecognized_record",f.handover)
        value.getJSONObject("body").getJSONObject("fields").put("payload",payload.toString())
        assertThrows(Exception::class.java){OperationHandoverLegacyEdits.original(f.owner,key,value)}
        assertTrue(OperationHandoverCommands.legacyEditEvidence(f.owner,f.target(OperationHandoverSources.SAVE),JSONObject().put(key,value)).pending)
    }
}
