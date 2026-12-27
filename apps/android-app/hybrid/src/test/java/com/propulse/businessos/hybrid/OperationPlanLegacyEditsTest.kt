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
class OperationPlanLegacyEditsTest {
    private val f=PlanFixture
    @Test fun originalGlobalEvidenceKeepsRealOwnerKindIdentityTokenAndExactPayload() {
        for(op in OperationPlanSources.operations) {val (key,raw)=f.global(op);val original=OperationPlanLegacyEdits.original(f.owner,key,raw);assertEquals("cmd_op_$op",original.kind);assertEquals(f.restart,original.token);assertEquals(raw.getJSONObject("body").getJSONObject("fields").getString("payload"),original.payload);f.same(raw,original.raw)
            assertThrows(Exception::class.java){OperationPlanLegacyEdits.original(f.owner,f.claim+key,raw)};assertThrows(Exception::class.java){OperationPlanLegacyEdits.original(f.claim+":"+f.project,key,raw)}
        }
    }
    @Test fun currentCompleteScopedIdentityIsRequiredToAssociateLegacyEvidenceWithAProject() {
        val (key,raw)=f.global();val original=OperationPlanLegacyEdits.original(f.owner,key,raw);val module=f.module();val header=RecordStore.moduleHeader(module,false){error("inline")}
        assertTrue(OperationPlanLegacyEdits.matches(original,header,f.project));assertFalse(OperationPlanLegacyEdits.matches(original,header,f.contract))
        header.getJSONObject("operationPlanAccess").put("complete",false);assertFalse(OperationPlanLegacyEdits.matches(original,header,f.project))
    }
    @Test fun unprovenLegacyRevisionLineageHoldsDispatchWhileKnownOtherContractsRemainIndependent() {
        val (key,raw)=f.global(OperationPlanSources.CREATE);val all=JSONObject().put(key,raw)
        assertTrue(OperationPlanCommands.legacyEditEvidence(f.owner,f.target(),all).pending);assertFalse(OperationPlanCommands.legacyEditEvidence(f.owner,f.target(contractId=f.contract2),all).pending)
        val (revisionKey,revision)=f.global(OperationPlanSources.REFRESH);assertTrue(OperationPlanCommands.legacyEditEvidence(f.owner,f.target(contractId=f.contract2),JSONObject().put(revisionKey,revision)).pending)
        val malformed=f.copy(raw);malformed.getJSONObject("body").put("scope",f.claim);assertTrue(OperationPlanCommands.legacyEditEvidence(f.owner,f.target(),JSONObject().put(key,malformed)).pending)
    }
    @Test fun globalOwnerFingerprintDetectsLaterWritesRemovalsAndCannotAdoptOtherOwners() {
        val (key,raw)=f.global();val all=JSONObject().put(key,raw);val selected=OperationPlanCommands.legacyEdits(f.owner,all);assertEquals(1,selected.length());assertEquals(0,OperationPlanCommands.legacyEdits(f.claim+":"+f.project,all).length())
        val changed=f.copy(all);changed.getJSONObject(key).put("token",f.claim);assertNotEquals(EditorRecovery.fingerprint(selected),EditorRecovery.fingerprint(OperationPlanCommands.legacyEdits(f.owner,changed)))
        assertNotEquals(EditorRecovery.fingerprint(selected),EditorRecovery.fingerprint(OperationPlanCommands.legacyEdits(f.owner,JSONObject())))
    }
    @Test fun conflictingActionAliasesRemainProtectedWithoutFabricatingValidProvenance() {
        val legacy=f.legacy();legacy.getJSONObject("input").getJSONObject("values").put("operation","unknown")
        assertTrue(OperationPlanCommands.legacy(legacy));assertFalse(OperationPlanCommands.genericAllowed(legacy,true));assertFalse(OperationPlanLegacyOriginals.proven(legacy));assertTrue(OperationPlanCommands.evidence(JSONObject().put("rows",JSONArray().put(legacy)),f.target()).pending)
        legacy.getJSONObject("input").put("projectId",f.contract2);assertTrue(OperationPlanCommands.evidence(JSONObject().put("rows",JSONArray().put(legacy)),f.target()).pending)
        val site=JSONObject().put("kind","site").put("input",JSONObject().put("operation","unknown").put("action",OperationPlanSources.STATUS));assertTrue(OperationPlanCommands.plan(site));assertFalse(DocumentSync.ready(site))
        for(action in listOf(OperationRequestSources.CREATE,OperationHandoverSources.CREATE)) {val row=JSONObject().put("kind","site").put("input",JSONObject().put("operation","unknown").put("action",action));assertFalse(DocumentSync.ready(row));assertFalse(if(action==OperationRequestSources.CREATE)OperationRequestCommands.genericAllowed(row,true) else OperationHandoverCommands.genericAllowed(row,true))}
    }
}
