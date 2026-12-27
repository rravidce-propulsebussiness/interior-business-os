package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationSnagCommandsTest {
    private val f=SnagFixture
    @Test fun rawAstralTextAndShortFieldsUseExactUtf16BudgetsBeforeCanonicalValidation() {
        val create=f.preparation();val text=f.values(create).put("description","😀".repeat(16384));assertEquals(32768,text.getString("description").length);OperationSnagCommands.validateValues(OperationSnagSources.CREATE,text)
        val saved=f.raw(create,text,false);assertEquals(text.getString("description"),saved.getJSONObject("slot").getJSONObject("values").getString("description"))
        assertThrows(Exception::class.java) {OperationSnagCommands.validateValues(OperationSnagSources.CREATE,f.copy(text).put("description",text.getString("description")+"x"))}
        val assign=f.preparation(OperationSnagSources.ASSIGN);val short=f.values(assign).put("assigned_to","😀".repeat(64));assertEquals(128,short.getString("assigned_to").length);OperationSnagCommands.validateValues(OperationSnagSources.ASSIGN,short);assertTrue(f.raw(assign,short,false).getJSONObject("slot").isNull("source"))
        assertThrows(Exception::class.java) {OperationSnagCommands.validateValues(OperationSnagSources.ASSIGN,f.copy(short).put("assigned_to",short.getString("assigned_to")+"x"))}
    }
    @Test fun canonicalTransitionEvidencePreservesTheEstablishedCodepointLimit() {
        val e=f.preparation("snag_ready_for_review");val command=f.copy(e.getJSONObject("command"));val evidence="a".repeat(9900)+"😀".repeat(100);assertEquals(10100,evidence.length);assertEquals(10000,evidence.codePointCount(0,evidence.length));command.getJSONObject("values").put("resolution",evidence)
        val canonical=OperationSnagCommands.canonicalInput(command);assertEquals(evidence,canonical.getString("resolution"));assertTrue(OperationSnagCommands.jsonbBytes(canonical)<=20000)
        assertThrows(Exception::class.java) {OperationSnagCommands.canonicalInput(f.copy(command).also {it.getJSONObject("values").put("resolution",evidence+"a")})}
    }
    @Test fun allSevenCommandsAndExactPhysicalReceiptsMatchTheSharedFixtures() {
        for(e in f.entries) {val command=e.getJSONObject("command");assertTrue(e.getString("tag"),OperationSnagCommands.valid(command));assertTrue(e.getString("tag"),OperationSnagCommands.receipt(f.owner(e),command,e.getJSONObject("receipt").getString("submissionId"),e.getJSONObject("receipt"),e.getJSONObject("source")));f.same(command,OperationSnagCommands.derive(OperationSnagSources.selected(f.identity(e),command.getJSONObject("target")),f.values(e)))}
    }
    @Test fun creationUsesExactJavascriptTrimAndUtf16LimitsWithoutRewritingRawInputs() {
        val e=f.preparation();val raw=f.values(e).put("title","\uFEFF\u00a0"+"😀".repeat(100)+"\u2029");val command=f.copy(e.getJSONObject("command")).put("values",raw);assertEquals("😀".repeat(100),OperationSnagCommands.canonicalInput(command).getString("title"));assertEquals("\uFEFF\u00a0"+"😀".repeat(100)+"\u2029",command.getJSONObject("values").getString("title"))
        raw.put("title","😀".repeat(100)+"x");assertFalse(OperationSnagCommands.valid(command));raw.put("title","\u001cDoor\u001c");assertEquals("\u001cDoor\u001c",OperationSnagCommands.canonicalInput(command).getString("title"));raw.put("description","😀".repeat(1501));assertFalse(OperationSnagCommands.valid(command))
    }
    @Test fun unfinishedNulAndLoneSurrogateRawValuesRemainLosslessUntilQueueConversion() {
        val e=f.preparation();val raw=f.values(e).put("title","\uD800 unfinished\u0000😀");OperationSnagCommands.validateValues(f.identity(e).operation,raw);val restored=JSONObject(String(JsonUtf8.bytes(raw),Charsets.UTF_8));f.same(raw,restored);assertEquals(raw.getString("title"),restored.getString("title"));assertFalse(OperationSnagCommands.valid(f.copy(e.getJSONObject("command")).put("values",raw)))
    }
    @Test fun assignmentCanKeepBothReferencesOrExplicitlyClearOneWithExactReviewedProofs() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val raw=f.values(e).put("vendor_id","");val grant=f.grant(e,raw);val source=checkNotNull(OperationSnagCommands.submission(f.identity(e),raw,grant.review()));assertTrue(source.getJSONObject("target").getJSONObject("selection").isNull("vendor"));val input=OperationSnagCommands.canonicalInput(OperationSnagCommands.derive(checkNotNull(grant.target(raw)),raw));assertFalse(input.has("vendor_id"));assertEquals(f.ids.getString("actor"),input.getString("assigned_to"))
        assertNull(OperationSnagCommands.submission(f.identity(e),raw,e.getJSONObject("review")));assertNull(OperationSnagCommands.submission(f.identity(e),raw.put("assigned_to",""),f.grant(e,raw).review()))
    }
    @Test fun rawUuidCasingSurvivesCanonicalTransportButMatchesOnlyCanonicalProofIds() {
        val e=f.lettered(f.preparation(OperationSnagSources.ASSIGN));val raw=f.values(e).put("vendor_id",f.values(e).getString("vendor_id").uppercase()).put("assigned_to",f.values(e).getString("assigned_to").uppercase());assertNotEquals(f.values(e).getString("assigned_to"),raw.getString("assigned_to"));val grant=f.grant(e,raw);assertTrue(grant.accepts(raw));val input=OperationSnagCommands.canonicalInput(OperationSnagCommands.derive(checkNotNull(grant.target(raw)),raw));assertEquals(raw.getString("assigned_to"),input.getString("assigned_to"))
    }
    @Test fun requiredEvidenceChecksBothGenericTrimAndPostgresSpaceTrimCodepoints() {
        val e=f.preparation("snag_ready_for_review");val command=f.copy(e.getJSONObject("command"));val raw=command.getJSONObject("values")
        for(bad in listOf("","  ","\t\n\u00a0"," 😀 ","😀😀")) {raw.put("resolution",bad);assertFalse(bad,OperationSnagCommands.valid(command))}
        raw.put("resolution","😀😀😀");assertTrue(OperationSnagCommands.valid(command));raw.put("status","verified");assertFalse(OperationSnagCommands.valid(command))
    }
    @Test fun optionalBlankEvidencePreservesHistoricalTextInTheFullRowReceipt() {
        val e=f.preparation("snag_in_progress");val source=f.copy(e.getJSONObject("source"));val historical="Historical😀 ".repeat(1800);source.getJSONObject("record").put("resolution",historical).put("verification",historical)
        val command=f.copy(e.getJSONObject("command"));command.getJSONObject("values").put("resolution","").put("verification","");val receipt=f.copy(e.getJSONObject("receipt")).put("values",command.getJSONObject("values"));receipt.getJSONObject("result").getJSONObject("record").put("resolution",historical).put("verification",historical)
        val input=OperationSnagCommands.canonicalInput(command);assertFalse(input.has("resolution"));assertFalse(input.has("verification"));assertTrue(OperationSnagCommands.receipt(f.owner(e),command,receipt.getString("submissionId"),receipt,source));receipt.getJSONObject("result").getJSONObject("record").put("title","Changed unrelated title");assertFalse(OperationSnagCommands.receipt(f.owner(e),command,receipt.getString("submissionId"),receipt,source))
    }
    @Test fun aggregateCanonicalByteBudgetRejectsLargeAcceptedIndividualTextFields() {
        val e=f.preparation("snag_in_progress");val command=f.copy(e.getJSONObject("command"));command.getJSONObject("values").put("resolution","x".repeat(10000)).put("verification","y".repeat(10000));assertTrue(OperationSnagCommands.original(command));assertFalse(OperationSnagCommands.valid(command))
    }
    @Test fun creationWitnessBindsOnlyTheHiddenBooleanAndRejectsEveryChangedInput() {
        for(tag in listOf(OperationSnagSources.CREATE,"post_handover_true")) {val e=f.preparation(tag);val receipt=e.getJSONObject("receipt");val result=receipt.getJSONObject("result");val witness=result.getJSONObject("postHandoverWitness");assertEquals(setOf("post_handover"),OperationSnagSources.fields(JSONObject(witness.getString("inputsText"))))
            for(field in listOf("nonce","inputsText")) {val bad=f.copy(receipt);bad.getJSONObject("result").getJSONObject("postHandoverWitness").put(field,if(field=="nonce")"0".repeat(64) else "{\"post_handover\":false,\"handover_id\":\"${f.claim}\"}");assertFalse(OperationSnagCommands.receipt(f.owner(e),e.getJSONObject("command"),receipt.getString("submissionId"),bad,e.getJSONObject("source")))}
            val bad=f.copy(receipt);bad.getJSONObject("result").getJSONObject("record").put("post_handover",!result.getJSONObject("record").getBoolean("post_handover"));assertFalse(OperationSnagCommands.receipt(f.owner(e),e.getJSONObject("command"),receipt.getString("submissionId"),bad,e.getJSONObject("source")))
        }
    }
    @Test fun receiptCannotChangeVersionActorProjectOrUnrelatedPhysicalFields() {
        for(e in f.entries)for(field in listOf("id","organization_id","project_id","version","priority","created_at","assigned_to")) {
            val receipt=f.copy(e.getJSONObject("receipt"));val row=receipt.getJSONObject("result").getJSONObject("record");row.put(field,when(field) {"version"->row.getLong("version")+1;"priority"->if(row.getString("priority")=="critical")"low" else "critical";"created_at"->"2020-01-01T00:00:00Z";else->f.claim})
            assertFalse(e.getString("tag")+":"+field,OperationSnagCommands.receipt(f.owner(e),e.getJSONObject("command"),receipt.getString("submissionId"),receipt,e.getJSONObject("source")))
        }
    }
}
