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
class ProjectStageFieldCommandsTest {
    private val f=FieldFixture
    @Test fun actionSpecificValidationPreservesUnusedInvalidRawFieldsAndSelectedPhoto() {
        val raw=f.values().put("note","\u00a0\ufeff Observation 😀 \u2029").put("userId","invalid assignment")
            .put("reason","x".repeat(16000)).put("title","x".repeat(16000)).put("changeOrderId","unfinished")
            .put("measurements",JSONArray().put(JSONObject().put("label","").put("value","unfinished-number").put("unit","unknown")))
        val before=raw.toString();val command=ProjectStageFieldCommands.derive(f.target(),raw)
        assertEquals(before,command.getJSONObject("values").toString());assertEquals(before,raw.toString())
        assertEquals("Observation 😀",ProjectStageFieldCommands.payload(f.target(),raw).getString("note"))
        assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(),f.copy(raw).put("action","measure"))}
        assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(),f.copy(raw).put("action","assign"))}
        assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(),f.copy(raw).put("action","add_optional"))}
    }
    @Test fun canonicalMeasurementsFollowJavascriptTrimCodePointsAndExactDecimalGrammar() {
        fun row(label:String="\ufeff Span \u202f",value:String="\u00a0-00012.300\u3000",unit:String="m")=JSONObject().put("label",label).put("value",value).put("unit",unit)
        val raw=f.values("measure").put("measurements",JSONArray().put(row()).put(row("irrelevant","\u2003","unknown")))
        val result=ProjectStageFieldCommands.payload(f.target(),raw).getJSONArray("measurements")
        assertEquals(1,result.length());assertEquals("Span",result.getJSONObject(0).getString("label"));assertEquals("-00012.300",result.getJSONObject(0).getString("value"))
        for(value in listOf("+1","1e2","1.",".1","12345678","1.0000","1\u0085","1\u180e"))
            assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(),f.copy(raw).put("measurements",JSONArray().put(row(value=value))))}
        assertEquals("😀".repeat(80),ProjectStageFieldCommands.payload(f.target(),f.copy(raw).put("measurements",JSONArray().put(row(label="😀".repeat(80))))).getJSONArray("measurements").getJSONObject(0).getString("label"))
        assertThrows(Exception::class.java){ProjectStageFieldCommands.payload(f.target(),f.copy(raw).put("measurements",JSONArray().put(row(label="😀".repeat(81)))))}
        assertThrows(Exception::class.java){ProjectStageFieldCommands.payload(f.target(),f.copy(raw).put("measurements",JSONArray().put(row(label="😀"))))}
        assertThrows(Exception::class.java){ProjectStageFieldCommands.payload(f.target(),f.values("measure"))}
    }
    @Test fun assignmentSkipAndOptionalWorkApplyOnlyTheirCanonicalFields() {
        val assign=f.values("assign").put("note","x".repeat(16000)).put("crew","\ufeff Crew \u00a0").put("userId",f.field)
        assertEquals("Crew",ProjectStageFieldCommands.payload(f.target(),assign).getString("crew"))
        assertEquals(f.field,ProjectStageFieldCommands.payload(f.target(),assign).getString("user_id"))
        assertTrue(ProjectStageFieldCommands.payload(f.target(),f.copy(assign).put("userId","")).isNull("user_id"))
        for(value in listOf(" "," ${f.field}",f.field.uppercase()))assertThrows(Exception::class.java){ProjectStageFieldCommands.payload(f.target(),f.copy(assign).put("userId",value))}
        val skip=f.values("skip").put("reason","\u00a0 Approved removal \ufeff").put("changeOrderId","  ${f.field}  ")
        assertEquals(f.field,ProjectStageFieldCommands.payload(f.target(),skip).getString("change_order_id"))
        assertThrows(Exception::class.java){ProjectStageFieldCommands.payload(f.target(),f.copy(skip).put("changeOrderId",""))}
        assertFalse(ProjectStageFieldCommands.payload(f.target(index=1000),f.copy(skip).put("changeOrderId","")).has("change_order_id"))
        val add=f.values("add_optional").put("reason"," New optional task ").put("title","\u00a0Extra work\ufeff").put("note","x".repeat(16000))
        assertEquals("Extra work",ProjectStageFieldCommands.payload(f.target(),add).getString("title"))
        assertFalse(ProjectStageFieldCommands.payload(f.target(),add).has("note"))
    }
    @Test fun workCompletionCanUseBoundEvidenceWhilePassedCheckRequiresExplicitSelection() {
        val bound=f.target().copy(photo=f.photo());assertFalse(ProjectStageFieldCommands.payload(bound,f.values("complete")).has("photo_id"))
        assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(),f.values("complete"))}
        val check=f.target(kind="check").copy(recordId=f.field,status="passed",photo=f.photo())
        assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(check,f.values("done"))}
        assertEquals("  Observation 保留 😀  ",ProjectStageFieldCommands.payload(check,f.values("done",f.photo().json().put("kind","existing"))).getString("note"))
        assertTrue(ProjectStageFieldCommands.valid(ProjectStageFieldCommands.derive(check,f.values("failed"))))
        assertTrue(ProjectStageFieldCommands.valid(ProjectStageFieldCommands.derive(check,f.values("reopen"))))
        assertTrue(ProjectStageFieldCommands.valid(ProjectStageFieldCommands.derive(f.target(kind="activity"),f.values("done"))))
        assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(kind="activity"),f.values("failed"))}
        assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(kind="check"),f.values("complete"))}
    }
    @Test fun invalidUnicodeAndJsonbBudgetsBlockOnlySubmissionWithoutChangingRawInput() {
        val retained=f.values().put("title","a\u0000b");ProjectStageFieldCommands.validateValues(retained)
        assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(),retained)}
        assertThrows(Exception::class.java){ProjectStageFieldCommands.validateValues(f.values().put("note","unpaired\uD800"))}
        assertEquals(32,ProjectStageFieldCommands.jsonbSize(JSONObject().put("a",JSONArray().put("😀").put("\n")).put("b",true)))
        val huge=f.values().put("note","x".repeat(16000)).put("crew","保".repeat(16000)).put("reason","保".repeat(16000)).put("title","保".repeat(16000))
            .put("measurements",JSONArray((0 until 20).map {JSONObject().put("label","保".repeat(320)).put("value","保".repeat(128)).put("unit","保".repeat(128))}))
        ProjectStageFieldCommands.validateValues(huge);assertTrue(ProjectStageFieldCommands.jsonbSize(huge)<=262144)
        assertTrue(ProjectStageFieldCommands.valid(ProjectStageFieldCommands.derive(f.target(),f.copy(huge).put("note","valid"))))
        val oversized=f.values("measure").put("note","保".repeat(2000)).put("measurements",JSONArray((0 until 20).map {JSONObject().put("label","保".repeat(80)).put("value","1.000").put("unit","m")}))
        assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(),oversized)}
        val hugeEscapes=f.copy(huge).put("note","\u0001".repeat(16000)).put("crew","\u0001".repeat(16000)).put("reason","\u0001".repeat(16000)).put("title","\u0001".repeat(16000))
        assertTrue(ProjectStageFieldCommands.jsonbSize(hugeEscapes)>262144);assertThrows(Exception::class.java){ProjectStageFieldCommands.derive(f.target(),hugeEscapes)}
    }
    @Test fun everyCanonicalActionHasAnExactWriterStatusAndOriginalReceipt() {
        for(kind in listOf("work","activity","check"))for(action in ProjectStageFieldSources.actionsForKind(kind)) {
            val target=f.target(kind=kind,index=if(kind=="work")1000 else 0).copy(status=if(kind=="check")"pending" else "on_hold")
            val values=f.values(action,f.photo().json().put("kind","existing")).put("reason","Approved optional scope").put("title","Extra work")
                .put("measurements",JSONArray().put(JSONObject().put("label","Span").put("value","2.5").put("unit","m")))
            val data=f.raw(values,target);val input=ProjectStageFieldCommands.derive(target,values);val receipt=f.receipt(data)
            assertTrue("$kind $action",ProjectStageFieldCommands.receipt(input,f.operation,receipt))
            for(bad in listOf(f.copy(receipt).put("kind",if(kind=="work")"activity" else "work"),f.copy(receipt).put("submissionId",f.request),
                f.copy(receipt).put("resultIndex",if(action=="add_optional")1000 else 1),f.copy(receipt).put("extra",true),
                f.copy(receipt).apply {getJSONObject("values").put("note","changed")},f.copy(receipt).apply {getJSONObject("target").put("version",4)}))
                assertFalse("$kind $action altered receipt",ProjectStageFieldCommands.receipt(input,f.operation,bad))
            if(action in setOf("assign","measure"))assertEquals("on_hold",receipt.getString("status"))
            if(kind=="check")assertFalse(ProjectStageFieldCommands.receipt(input,f.operation,f.copy(receipt).put("recordId",JSONObject.NULL)))
            else assertFalse(ProjectStageFieldCommands.receipt(input,f.operation,f.copy(receipt).put("recordId",f.field)))
        }
    }
    @Test fun irrelevantUploadNeverBecomesReceiptEvidenceAndExactExistingCheckIdentityCannotMove() {
        val imported=f.imported(complete=false,action="start",parts=1);val input=ProjectStageFieldCommands.derive(f.target(),imported.data.getJSONObject("slot").getJSONObject("values"));val receipt=f.receipt(imported.data)
        assertTrue(receipt.isNull("photoId"));assertTrue(ProjectStageFieldCommands.receipt(input,f.operation,receipt))
        assertFalse(ProjectStageFieldCommands.receipt(input,f.operation,f.copy(receipt).put("photoId",f.media)))
        val target=f.target(kind="check").copy(recordId=f.field,status="passed",photo=f.photo());val raw=f.raw(f.values("reopen"),target)
        assertTrue(ProjectStageFieldCommands.receipt(ProjectStageFieldCommands.derive(target,f.values("reopen")),f.operation,f.receipt(raw)))
        assertFalse(ProjectStageFieldCommands.receipt(ProjectStageFieldCommands.derive(target,f.values("reopen")),f.operation,f.receipt(raw).put("recordId",f.request)))
        assertEquals("project-stage-field",ProjectStageFieldCommands.envelope(f.owner,input,f.operation,false).getString("kind"))
        assertEquals("project-stage-field-receipt",ProjectStageFieldCommands.envelope(f.owner,input,f.operation,true).getString("kind"))
    }
}
