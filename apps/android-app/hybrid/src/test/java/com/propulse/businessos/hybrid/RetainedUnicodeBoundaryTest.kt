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
class RetainedUnicodeBoundaryTest {
    // Fits each independent canonical byte envelope, while exceeding 10,000 UTF-16 units.
    private val mixed="a".repeat(9000)+"😀".repeat(700)

    @Test fun requestAndPlanCanonicalNotesCountCodePointsWithoutChangingRawText() {
        val request=RequestFixture.target(OperationRequestSources.REJECT)
        val values=RequestFixture.values(request.operation).put("reason",mixed)
        assertEquals(mixed,OperationRequestCommands.derive(request,values).getJSONObject("values").getString("reason"))
        assertThrows(Exception::class.java){OperationRequestCommands.derive(request,RequestFixture.copy(values).put("reason","a".repeat(10001)))}
        for(operation in listOf(OperationPlanSources.CREATE,OperationPlanSources.REVISE,OperationPlanSources.STATUS)) {
            val target=PlanFixture.target(operation);val field=if(operation==OperationPlanSources.STATUS)"reason" else "notes"
            val raw=PlanFixture.values(target).put(field,mixed)
            assertEquals(mixed,OperationPlanCommands.derive(target,raw).getJSONObject("values").getString(field))
            assertThrows(Exception::class.java){OperationPlanCommands.derive(target,PlanFixture.copy(raw).put(field,"a".repeat(10001)))}
        }
    }
    @Test fun handoverAndStructureKeepCanonicalCodePointsAndIndependentEnvelopeCaps() {
        val target=HandoverFixture.target(OperationHandoverSources.SAVE);val raw=HandoverFixture.form().put("customer_notes",mixed)
        assertEquals(mixed,OperationHandoverCommands.derive(target,raw).getJSONObject("values").getString("customer_notes"))
        raw.put("customer_notes","");raw.getJSONArray("results").getJSONObject(0).put("note","😀".repeat(3000))
        OperationHandoverCommands.derive(target,raw)
        raw.getJSONArray("results").getJSONObject(0).put("note","😀".repeat(3000)+"a")
        assertThrows(Exception::class.java){OperationHandoverCommands.derive(target,raw)}
        for(operation in OperationStructureSources.saves) {
            val command=StructureFixture.command(operation);command.getJSONObject("values").put("notes",mixed)
            assertEquals(mixed,OperationStructureCommands.canonicalInput(command).getString("notes"))
            command.getJSONObject("values").put("notes","a".repeat(10001));assertFalse(OperationStructureCommands.valid(command))
        }
    }
    @Test fun rawBoundariesStayInUtf16UnitsAcrossSettingsAndOperationFamilies() {
        val exact="😀".repeat(8000)
        val settings=SettingsFixture.values("branding").put("defaultTerms",exact)
        CompanySettingsValues.raw("branding",settings)
        assertThrows(Exception::class.java){CompanySettingsValues.raw("branding",SettingsFixture.copy(settings).put("defaultTerms",exact+"a"))}
        val request=RequestFixture.values().put("reason",exact);OperationRequestCommands.validateValues(OperationRequestSources.CREATE,request)
        assertThrows(Exception::class.java){OperationRequestCommands.validateValues(OperationRequestSources.CREATE,RequestFixture.copy(request).put("reason",exact+"a"))}
        val plan=PlanFixture.values().put("notes",exact);OperationPlanCommands.validateValues(OperationPlanSources.CREATE,plan)
        assertThrows(Exception::class.java){OperationPlanCommands.validateValues(OperationPlanSources.CREATE,PlanFixture.copy(plan).put("notes",exact+"a"))}
        val handover=HandoverFixture.form().put("customer_notes",exact);OperationHandoverCommands.validateValues(OperationHandoverSources.SAVE,handover)
        assertThrows(Exception::class.java){OperationHandoverCommands.validateValues(OperationHandoverSources.SAVE,HandoverFixture.copy(handover).put("customer_notes",exact+"a"))}
        val structure=StructureFixture.command();structure.getJSONObject("values").put("notes",exact);assertTrue(OperationStructureCommands.original(structure))
        structure.getJSONObject("values").put("notes",exact+"a");assertFalse(OperationStructureCommands.original(structure))
    }
    @Test fun settingsWorkflowNamesAndGuideTextUseEstablishedCodePointLimits() {
        val raw=SettingsFixture.values("workflow");val row=raw.getJSONArray("rows").getJSONObject(0);val item=row.getJSONArray("items").getJSONObject(0)
        row.put("name","😀".repeat(100)).put("description","😀".repeat(300));item.put("title","😀".repeat(180)).put("guideText","😀".repeat(1800))
        val before=raw.toString();val result=CompanySettingsValues.canonical("workflow",raw) as JSONArray
        assertEquals("😀".repeat(100),result.getJSONObject(0).getString("name"));assertEquals(before,raw.toString())
        row.put("name",row.getString("name")+"a");assertThrows(Exception::class.java){CompanySettingsValues.canonical("workflow",raw)}
    }
    @Test fun historicalSettingsSourcesAndOriginalReceiptsRemainReadableWithoutNewDispatch() {
        val f=SettingsFixture;val target=f.target("branding");val values=f.values("branding").put("defaultTerms","😀".repeat(9000))
        CompanySettingsSources.metadata(f.source(target,values));CompanySettingsValues.raw("branding",values,historical=true)
        assertThrows(Exception::class.java){CompanySettingsValues.raw("branding",values)}
        val input=CompanySettingsCommands.original(target,values)
        assertTrue(CompanySettingsCommands.original(input));assertFalse(CompanySettingsCommands.valid(input))
        assertEquals("company-settings-receipt",CompanySettingsCommands.envelope(f.owner,input,f.operation,true).getString("kind"))
        assertThrows(Exception::class.java){CompanySettingsCommands.envelope(f.owner,input,f.operation,false)}
        val receipt=f.copy(input).put("ok",true).put("submissionId",f.operation).put("result",JSONObject().put("saved",true).put("recordId",target.recordId).put("version",target.version+1))
        assertTrue(CompanySettingsCommands.receipt(input,f.operation,receipt))
        val changed=f.copy(receipt);changed.getJSONObject("values").put("defaultTerms","different")
        assertFalse(CompanySettingsCommands.receipt(input,f.operation,changed))
    }
    @Test fun historicalPendingSettingsAreHeldBeforeAnAttemptAndAlreadyAttemptedSettingsCanRecoverExactly() {
        val f=SettingsFixture;val target=f.target("branding");val original=f.pending(f.raw(f.values("branding"),target))
        val values=f.values("branding").put("defaultTerms","😀".repeat(9000))
        // Rehydrate a consistent old persisted original; the new-save path above rejects this budget.
        fun historical(data:JSONObject,queue:JSONObject) {
            data.getJSONObject("slot").put("values",f.copy(values)).getJSONObject("submission").put("fingerprint",EditorRecovery.fingerprint(values))
            queue.getJSONArray("rows").getJSONObject(0).getJSONObject("input").put("values",f.copy(values))
        }
        historical(original.data,original.queue)
        val grant=f.grant(target,values);val held=CompanySettingsDrafts.claim(original.data,original.queue,f.operation,f.claim,grant)
        assertFalse(held.claimed);assertEquals("review",held.row.getString("state"));assertFalse(held.row.has("claim"));assertFalse(held.row.getJSONObject("companySettings").has("receiptVersion"))
        assertTrue(CompanySettingsCancellation.neverDispatched(held.data,held.row))
        f.same(values,CompanySettingsDrafts.slot(held.data)!!.getJSONObject("values"))
        val normal=f.pending(f.raw(f.values("branding"),target));val sent=CompanySettingsDrafts.claim(normal.data,normal.queue,f.operation,f.claim,f.grant(target))
        historical(sent.data,sent.queue)
        val input=sent.queue.getJSONArray("rows").getJSONObject(0).getJSONObject("input")
        val receipt=f.copy(input).put("ok",true).put("submissionId",f.operation).put("result",JSONObject().put("saved",true).put("recordId",target.recordId).put("version",target.version+1))
        val recovered=CompanySettingsDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,receipt)
        assertTrue(recovered.acknowledged);assertEquals("done",recovered.row.getString("state"));f.same(receipt,recovered.row.getJSONObject("receipt"))
        f.same(values,CompanySettingsDrafts.slot(recovered.data)!!.getJSONObject("values"))
    }
}
