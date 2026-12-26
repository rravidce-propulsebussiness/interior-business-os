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
class OperationHandoverCommandsTest {
    private val f=HandoverFixture
    @Test fun unfinishedRawValuesStaySeparateFromSubmissionIncludingNulDatesAndPartialResults() {
        val target=f.target(OperationHandoverSources.SAVE);val raw=f.form().put("handover_date","2026-").put("customer_notes"," Unfinished\u0000 保留 😀 ")
        raw.getJSONArray("results").getJSONObject(0).put("result","pa");OperationHandoverCommands.validateValues(target.operation,raw)
        assertThrows(Exception::class.java){OperationHandoverCommands.derive(target,raw)}
        val original=JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.publicJson()).put("values",raw)
        assertTrue(OperationHandoverCommands.original(original));assertFalse(OperationHandoverCommands.valid(original))
        assertEquals("operation-handover-receipt",OperationHandoverCommands.envelope(f.owner,original,f.key,true).getString("kind"))
        assertThrows(Exception::class.java){OperationHandoverCommands.envelope(f.owner,original,f.key,false)}
    }
    @Test fun rawUtf16LimitsRejectIncompleteSurrogatesAndUnexpectedFieldsWithoutTrimming() {
        val raw=f.form().put("customer_notes","😀".repeat(8000));OperationHandoverCommands.validateValues(OperationHandoverSources.SAVE,raw)
        for(value in listOf(f.copy(raw).put("customer_notes","😀".repeat(8001)),f.form().put("internal_notes","\uD800"),f.form().put("extra","")))
            assertThrows(Exception::class.java){OperationHandoverCommands.validateValues(OperationHandoverSources.SAVE,value)}
        val original=f.values();f.same(original,OperationHandoverCommands.derive(f.target(),original).getJSONObject("values"))
    }
    @Test fun createRequiresMatchingPlanAndSelectedCurrentTemplateWithoutChangingRawCase() {
        val target=f.target();val raw=f.values().put("plan_id",f.plan.uppercase()).put("template_id",f.template.uppercase())
        assertTrue(f.grant().accepts(raw));assertEquals(f.plan.uppercase(),OperationHandoverCommands.derive(target,raw).getJSONObject("values").getString("plan_id"))
        assertFalse(f.grant().accepts(f.values().put("plan_id",f.plan2)));assertFalse(f.grant().accepts(f.values().put("template_id",f.plan2)))
        assertFalse(f.grant().copy(templatesRaw="[]").accepts(f.values()))
    }
    @Test fun saveRequiresExactFullFrozenKeysAndPreservesRawAnswerOrder() {
        val target=f.target(OperationHandoverSources.SAVE);val raw=f.form();val answers=raw.getJSONArray("results")
        raw.put("results",JSONArray().put(answers.getJSONObject(1)).put(answers.getJSONObject(0)));assertTrue(f.grant(target).accepts(raw))
        f.same(raw.getJSONArray("results"),OperationHandoverCommands.derive(target,raw).getJSONObject("values").getJSONArray("results"))
        for(rows in listOf(JSONArray(),JSONArray().put(answers.getJSONObject(0)),JSONArray().put(answers.getJSONObject(0)).put(answers.getJSONObject(0))))assertFalse(f.grant(target).accepts(f.form().put("results",rows)))
        val foreign=f.form();foreign.getJSONArray("results").getJSONObject(0).put("key","unknown");assertFalse(f.grant(target).accepts(foreign))
    }
    @Test fun approvalRequiresFrozenRequiredPassAndNoFailureAndRealReadiness() {
        val target=f.target(OperationHandoverSources.APPROVE);assertTrue(f.grant(target).accepts(f.form()))
        for(result in listOf("not_checked","na","fail")){val raw=f.form();raw.getJSONArray("results").getJSONObject(0).put("result",result);assertFalse(f.grant(target).accepts(raw))}
        val optional=f.form();optional.getJSONArray("results").getJSONObject(1).put("result","fail");assertFalse(f.grant(target).accepts(optional))
        val blocked=f.source(target,allowed=false,readiness=f.ready(false));assertFalse(f.grant(target,source=blocked,submit=false).accepts(f.form()))
        assertThrows(Exception::class.java){f.source(target,allowed=true,readiness=f.ready(false))}
    }
    @Test fun approvalReviewsCountCodePointsAfterAsciiSpacesOnly() {
        val target=f.target(OperationHandoverSources.APPROVE)
        assertTrue(f.grant(target).accepts(f.form().put("commercial_review","  😀😀😀  ")))
        assertFalse(f.grant(target).accepts(f.form().put("commercial_review","  😀😀  ")))
        assertTrue(f.grant(target).accepts(f.form().put("commercial_review","\t😀\t")))
        assertFalse(f.grant(target).accepts(f.form().put("materials_review","  a  ")))
    }
    @Test fun blankDatesKeepSavedDatesAndCannotBypassEffectiveWarrantyOrdering() {
        val target=f.target(OperationHandoverSources.SAVE)
        val raw=f.form().put("handover_date","").put("warranty_start","").put("warranty_end","");assertTrue(f.grant(target).accepts(raw));f.same(raw,OperationHandoverCommands.derive(target,raw).getJSONObject("values"))
        assertFalse(f.grant(target).accepts(f.form().put("warranty_start","").put("warranty_end","2026-12-22")))
        assertFalse(f.grant(target).accepts(f.form().put("warranty_start","2028-01-01").put("warranty_end","")))
        for(day in listOf("0000-01-01","2026-02-29","2026-2-01","2026-01-01T00:00:00Z"," 2026-12-23"))assertFalse(f.grant(target).accepts(f.form().put("handover_date",day)))
        assertTrue(OperationHandoverCommands.date("2028-02-29"));assertTrue(OperationHandoverCommands.date("0001-01-01"))
    }
    @Test fun originalEnvelopeLimitAndIndependentVersionCeilingsAreEnforcedOnSubmit() {
        val target=f.target(OperationHandoverSources.SAVE);assertFalse(f.grant(target).accepts(f.form().put("customer_notes","界".repeat(6000))))
        assertThrows(Exception::class.java){OperationHandoverCommands.derive(target.copy(version=2147483647),f.form())}
        assertTrue(f.grant(target.copy(planVersion=2147483647)).accepts(f.form()))
        val approve=f.target(OperationHandoverSources.APPROVE,planVersion=2147483647)
        assertThrows(Exception::class.java){OperationHandoverCommands.derive(approve,f.form())}
    }
    @Test fun exactReceiptsProveBothHandoverAndPlanVersionsAndEchoEveryRawString() {
        for(op in OperationHandoverSources.operations) {
            val raw=f.raw(f.target(op));val input=OperationHandoverCommands.derive(f.selected(raw),raw.getJSONObject("slot").getJSONObject("values"));val receipt=f.receipt(raw)
            assertTrue(OperationHandoverCommands.receipt(input,f.key,receipt))
            for(field in listOf("id","planId","entity","version","planVersion","status")) {
                val bad=f.copy(receipt);val result=bad.getJSONObject("result");result.put(field,if(field in setOf("version","planVersion"))result.getLong(field)+1 else "wrong")
                assertFalse(OperationHandoverCommands.receipt(input,f.key,bad))
            }
            assertFalse(OperationHandoverCommands.receipt(input,f.restart,receipt));val changed=f.copy(receipt);changed.getJSONObject("values").put(if(op==OperationHandoverSources.CREATE)"plan_id" else "acknowledgement","changed")
            assertFalse(OperationHandoverCommands.receipt(input,f.key,changed));assertFalse(OperationHandoverCommands.receipt(input,f.key,f.copy(receipt).put("extra",true)))
        }
    }
    @Test fun receiptLookupUsesStructuralOriginalWithoutCurrentTemplateDateOrReadinessValidation() {
        val target=f.target(OperationHandoverSources.APPROVE);val values=f.form().put("handover_date","unfinished original")
        val input=JSONObject().put("operation",target.operation).put("projectId",target.projectId).put("target",target.publicJson()).put("values",values)
        val result=f.receipt(f.raw(target));result.put("values",f.copy(values))
        assertFalse(OperationHandoverCommands.valid(input));assertTrue(OperationHandoverCommands.receipt(input,f.key,result))
        assertEquals("operation-handover-receipt",OperationHandoverCommands.envelope(f.owner,input,f.key,true).getString("kind"))
    }
}
