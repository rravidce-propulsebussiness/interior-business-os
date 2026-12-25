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
class RetainedModuleIntegrationTest {
    private val f=SettingsFixture

    @Test fun indexedSettingsHeaderKeepsLegacyPreparationAndDedicatedSourceGrantsIndependent() {
        val module=f.module()
        module.getJSONObject("options").getJSONObject("props")
            .put("workflowSettings",JSONObject().put("canEdit",true))
        val (envelope,bodies)=RecordStore.split(f.moduleKey,module)
        val header=RecordStore.moduleHeader(envelope,false){error("Header must not open settings bodies")}
        assertTrue(header.getBoolean("workflowEdit"))
        assertTrue(CompanySettingsSources.readable(header,f.owner,f.org,"company",f.now))
        assertFalse(requireNotNull(CompanySettingsSources.grant(header,f.owner,f.org,"company",f.now,null)).writable)
        val selected=RecordStore.companySettings(envelope,"company",true){bodies.getValue(it)}
        assertTrue(requireNotNull(CompanySettingsSources.grant(selected,f.owner,f.org,"company",f.now,
            selected.getJSONObject("companySettingsSource"))).writable)
        header.getJSONObject("companySettingsAccess").put("readSections",JSONArray().put("workflow"))
        assertTrue(header.getBoolean("workflowEdit"))
        assertFalse(CompanySettingsSources.readable(header,f.owner,f.org,"company",f.now))
    }

    @Test fun legacyInspectionCreationEvidenceSurvivesSettingsRefreshWithoutGenericReplay() {
        val action="inspection_create"
        val grants=JSONObject().put(f.org,JSONArray().put(action))
        val module=JSONObject().put("options",JSONObject().put("module","operations")
            .put("props",JSONObject().put("creationAccess",grants)))
        val (envelope,bodies)=RecordStore.split("editor:${f.owner}:${f.menu}:quotation-options:module:operations",module)
        val header=RecordStore.moduleHeader(envelope,false){bodies.getValue(it)}
        val row=JSONObject().put("kind","record").put("key",f.operation).put("state","pending")
            .put("input",JSONObject().put("section","operation_create").put("projectId",f.org)
                .put("values",JSONObject().put("action",action).put("input",JSONObject()
                    .put("project_id",f.org).put("title","Prepare site"))))
        assertTrue(OperationCreation.allowed(header,row))
        assertThrows(IllegalArgumentException::class.java) {OperationCreation.admit(JSONArray(),JSONArray().put(row),true){OperationCreation.allowed(header,it)}}
        row.put("operationCreation",EditorRecovery.fingerprint(JSONObject().put("key",row.getString("key")).put("input",row.getJSONObject("input"))))
        OperationCreation.admit(JSONArray().put(row),JSONArray().put(row),true){true}
        assertTrue(OperationCreation.original(row));assertFalse(DocumentSync.ready(row))
        val hints=OperationRefresh.recordSettings(JSONObject().put("project_tasks",f.operation),f.claim)
        assertEquals(f.operation,OperationRefresh.token(hints,"project_tasks"))
        assertEquals(f.claim,OperationRefresh.token(hints,"settings"))
    }

    @Test fun retiredAmountAndPermissionInputsRemainHeldUnderTheirOriginalNativeIdentity() {
        fun draft(operation:String)=JSONObject().put("kind","site").put("key",f.operation).put("state","draft")
            .put("input",JSONObject().put("projectId",f.org).put("operation",operation).put("target",JSONObject())
                .put("values",if(operation=="order_amount")JSONObject().put("material_id",f.claim).put("order_amount"," 500.25 ")
                    else JSONObject().put("user_id",f.claim).put("allowed","false")))
        val amount=draft("order_amount")
        assertFalse(ProjectMaterialTransitionCommands.legacyAllowed(amount,true))
        f.same(amount,CutlistLocalDrafts.merge(JSONArray().put(amount),JSONArray(),{true},true).getJSONObject(0))
        val changed=f.copy(amount).put("state","pending")
        assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray().put(amount),JSONArray().put(changed),{true},true)}
        val permission=draft("material_permission")
        val pending=f.copy(permission).put("state","pending")
        assertTrue(ProjectMaterialTransitionCommands.legacyAllowed(pending,true))
        assertFalse(ProjectProcurementCommands.legacyAllowed(pending,true))
        assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray().put(permission),JSONArray().put(pending),{true},true)}
        f.same(permission,CutlistLocalDrafts.merge(JSONArray().put(permission),JSONArray(),{true},true).getJSONObject(0))
        val historical=JSONArray().put(pending)
        ReviewedProcurement.admit(JSONArray().put(permission),historical,true){true}
        assertTrue(ReviewedProcurement.ready(historical.getJSONObject(0)))
        assertFalse(DocumentSync.ready(historical.getJSONObject(0)))
    }

    @Test fun indexedSettingsViewBindsTheExactCurrentValuesHash() {
        val grant=f.grant()
        val data=f.raw()
        val view=CompanySettingsDrafts.view(f.storage(),data,grant,f.evidence(data))
        assertEquals(EditorRecovery.fingerprint(requireNotNull(grant.seed())),view.getString("currentValuesHash"))
        val absent=CompanySettingsSources.Grant(null,false)
        val held=CompanySettingsDrafts.view(f.storage(),data,absent,f.evidence(data,grant=absent))
        assertTrue(held.isNull("currentValuesHash"))
        f.same(data.getJSONObject("slot").getJSONObject("values"),held.getJSONObject("values"))
    }

    @Test fun olderWorkflowPreparationRemainsReadableButCannotBeChangedOrSubmitted() {
        val header=f.header().put("workflowEdit",true).apply {remove("companySettingsAccess")}
        fun access()=EditorAccess.Policy(f.owner,f.menu,"session",f.now,true,
            {header},{JSONObject()},{JSONObject()},{false},{false},{false})
        val original=JSONObject().put("kind","workflow").put("key",f.operation).put("state","draft")
            .put("input",JSONObject().put("industry","construction").put("rows",JSONArray())
                .put("localPreparation",true))
        assertTrue(access().allows(original))
        f.same(original,CutlistLocalDrafts.merge(JSONArray().put(original),JSONArray(),access()::allows,true).getJSONObject(0))
        val changed=f.copy(original);changed.getJSONObject("input").put("rows",JSONArray().put("another draft"))
        assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray().put(original),JSONArray().put(changed),access()::allows,true)}
        assertFalse(access().allows(f.copy(original).put("state","pending")))
        header.put("mobileScope",f.owner.reversed());assertFalse(access().allows(original))
    }
}
