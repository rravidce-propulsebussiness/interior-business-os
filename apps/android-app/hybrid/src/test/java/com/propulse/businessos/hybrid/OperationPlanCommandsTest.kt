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
class OperationPlanCommandsTest {
    private val f=PlanFixture
    @Test fun unfinishedRawInputsSurviveWhileSubmitUsesCanonicalSemantics() {
        for(op in listOf(OperationPlanSources.CREATE,OperationPlanSources.REVISE,OperationPlanSources.STATUS)) {
            val t=f.target(op);val v=f.values(t);v.put(if(op==OperationPlanSources.STATUS)"reason" else "notes","\u0000 unfinished 保留 😀")
            OperationPlanCommands.validateValues(op,v);assertThrows(Exception::class.java){OperationPlanCommands.derive(t,v)}
            val input=JSONObject().put("operation",op).put("projectId",f.project).put("target",t.publicJson()).put("values",v);assertTrue(OperationPlanCommands.original(input));assertFalse(OperationPlanCommands.valid(input))
        }
    }
    @Test fun rawFieldLimitsAndEmptyIdentityObjectsRemainExact() {
        val v=f.values().put("notes","x".repeat(16000));OperationPlanCommands.validateValues(OperationPlanSources.CREATE,v)
        assertThrows(Exception::class.java){OperationPlanCommands.validateValues(OperationPlanSources.CREATE,f.copy(v).put("notes","x".repeat(16001)))}
        assertThrows(Exception::class.java){OperationPlanCommands.validateValues(OperationPlanSources.CREATE,f.copy(v).put("manager_id","x".repeat(129)))}
        for(op in listOf(OperationPlanSources.APPROVE,OperationPlanSources.REFRESH)) {OperationPlanCommands.validateValues(op,JSONObject());assertThrows(Exception::class.java){OperationPlanCommands.validateValues(op,JSONObject().put("notes",""))}}
    }
    @Test fun optionalManagerAndDatesAreOmittedOnlyCanonicallyAndRawStringsRemainOriginal() {
        val t=f.target();val v=f.values().put("contract_id",f.contract.uppercase()).put("manager_id","").put("planned_start","").put("planned_end","")
        val input=OperationPlanCommands.derive(t,v);f.same(v,input.getJSONObject("values"));OperationPlanCommands.validateSubmission(t,v,f.source(),JSONArray())
        assertThrows(Exception::class.java){OperationPlanCommands.validateSubmission(t,f.values(),f.source(),JSONArray())}
        OperationPlanCommands.validateSubmission(t,f.values().put("manager_id",f.manager.uppercase()),f.source(),f.managers())
    }
    @Test fun datesUseGregorianBoundariesAndBlankMeansUnsetOnlyForCreation() {
        for(v in listOf("0001-01-01","2000-02-29","2024-02-29","9999-12-31"))assertTrue(OperationPlanCommands.date(v))
        for(v in listOf("0000-01-01","1900-02-29","2026-02-29","2026-1-01","2026-04-31"," 2026-12-23"))assertFalse(OperationPlanCommands.date(v))
        assertThrows(Exception::class.java){OperationPlanCommands.derive(f.target(),f.values().put("planned_start","2026-12-24").put("planned_end","2026-12-23"))}
    }
    @Test fun everyStatusNeedsJsTrimReasonAndHoldCancelCountSpaceTrimmedCodePoints() {
        val t=f.target(OperationPlanSources.STATUS)
        for(reason in listOf(""," ","\n\t","\ufeff\u00a0"))assertThrows(Exception::class.java){OperationPlanCommands.derive(t,JSONObject().put("status","planning").put("reason",reason))}
        for(reason in listOf("😀😀"," ab "))assertThrows(Exception::class.java){OperationPlanCommands.derive(t,JSONObject().put("status","cancelled").put("reason",reason))}
        OperationPlanCommands.derive(t,JSONObject().put("status","cancelled").put("reason"," 😀😀😀 "))
        OperationPlanCommands.derive(t,JSONObject().put("status","planning").put("reason","x"))
        assertThrows(Exception::class.java){OperationPlanCommands.validateSubmission(t,JSONObject().put("status","planning").put("reason","x"),f.source(t),JSONArray())}
    }
    @Test fun canonicalByteLimitCountsFlatPostgresSpacingWithoutCappingOriginalEnvelope() {
        val t=f.target(OperationPlanSources.REVISE);val v=JSONObject().put("notes","é".repeat(9963)+"x");val bytes=OperationPlanCommands.canonicalBytes(t,v);assertEquals(20000,bytes);assertTrue(OperationPlanCommands.derive(t,v).toString().toByteArray().size>20000)
        assertThrows(Exception::class.java){OperationPlanCommands.derive(t,JSONObject().put("notes","é".repeat(9964)))}
        val slash=JSONObject().put("notes","/");val letter=JSONObject().put("notes","x");assertEquals(OperationPlanCommands.canonicalBytes(t,letter),OperationPlanCommands.canonicalBytes(t,slash))
    }
    @Test fun fiveReceiptsRequireExactRawEchoAndSeparatePlanRevisionDeltas() {
        for(op in OperationPlanSources.operations) {
            val raw=f.raw(f.target(op));val receipt=f.receipt(raw);val input=OperationPlanCommands.derive(f.selected(raw),raw.getJSONObject("slot").getJSONObject("values"));val source=raw.getJSONObject("slot").getJSONObject("source")
            assertTrue(OperationPlanCommands.receipt(input,f.key,receipt,source))
            for(k in listOf("version","planVersion")) {val bad=f.copy(receipt);bad.getJSONObject("result").put(k,bad.getJSONObject("result").getLong(k)+1);assertFalse(OperationPlanCommands.receipt(input,f.key,bad,source))}
            val swapped=f.copy(receipt).put("submissionId",f.restart);assertFalse(OperationPlanCommands.receipt(input,f.key,swapped,source))
            assertFalse(OperationPlanCommands.receipt(input,f.key,f.copy(receipt).put("target",f.copy(receipt.getJSONObject("target")).put("context",f.restart+":"+"b".repeat(32))),source))
        }
    }
    @Test fun receiptPinsEstimateScopePlanStatusAndExactPriorApprovedRevision() {
        val t=f.target(OperationPlanSources.APPROVE);val source=f.source(t).put("approvedRevision",f.revision(f.prior,4,"approved"));val raw=f.raw(t,grant=f.grant(t,source));val reply=f.receipt(raw);val input=OperationPlanCommands.derive(t,f.values(t));assertTrue(OperationPlanCommands.receipt(input,f.key,reply,source))
        for((k,v) in listOf("estimateRevisionId" to f.manager,"scopeFingerprint" to "c".repeat(32),"planStatus" to "completed")) {val bad=f.copy(reply);bad.getJSONObject("result").put(k,v);assertFalse(OperationPlanCommands.receipt(input,f.key,bad,source))}
        for(v in listOf(JSONObject.NULL,JSONObject().put("id",f.prior).put("version",5).put("status","superseded"),JSONObject().put("id",f.manager).put("version",4).put("status","superseded"))) {val bad=f.copy(reply);bad.getJSONObject("result").put("supersededRevision",v);assertFalse(OperationPlanCommands.receipt(input,f.key,bad,source))}
    }
    @Test fun shapeOnlyOriginalReceiptLookupDoesNotReapplyCurrentEligibility() {
        val t=f.target(OperationPlanSources.STATUS);val raw=f.raw(t);val input=OperationPlanCommands.derive(t,f.values(t));val reply=f.receipt(raw)
        val old=f.source(t,false);assertTrue(OperationPlanCommands.receipt(input,f.key,reply,old));assertEquals("operation-plan-receipt",OperationPlanCommands.envelope(f.owner,input,f.key,true).getString("kind"))
        val unfinished=f.copy(input).put("values",JSONObject().put("status","unfinished").put("reason",""));assertTrue(OperationPlanCommands.original(unfinished));OperationPlanCommands.envelope(f.owner,unfinished,f.key,true)
        assertThrows(Exception::class.java){OperationPlanCommands.envelope(f.owner,unfinished,f.key,false)}
    }
    @Test fun typedAndLegacyCommandsCannotEnterGenericDispatchOrMutableMerge() {
        val pending=f.pending();val legacy=f.legacy(key=f.restart);assertFalse(OperationPlanCommands.genericAllowed(pending.row,true));assertFalse(OperationPlanCommands.genericAllowed(legacy,false));assertFalse(DocumentSync.ready(legacy));assertFalse(PhoneForms.legacyCommandAllowed("cmd_op_plan_status",false))
        val prior=JSONArray().put(pending.row).put(legacy);val merged=OperationPlanCommands.merge(prior,JSONArray(),{true},true);assertEquals(2,merged.length())
        assertThrows(Exception::class.java){OperationPlanCommands.merge(prior,JSONArray().put(f.copy(pending.row).put("state","done")),{true},true)}
    }
    @Test fun completedRevisionProofDoesNotInventPlanVersionProgress() {
        val raw=f.raw(f.target(OperationPlanSources.REFRESH));val receipt=f.receipt(raw)
        assertEquals(3L,OperationPlanCommands.acknowledged(receipt,f.target(OperationPlanSources.APPROVE)))
        assertEquals(-1L,OperationPlanCommands.acknowledged(receipt,f.target(OperationPlanSources.APPROVE,revisionVersion=4)))
        assertEquals(-1L,OperationPlanCommands.acknowledged(receipt,f.target(OperationPlanSources.STATUS)))
        assertEquals(0L,OperationPlanCommands.acknowledged(receipt,f.target()))
    }
    @Test fun versionOverflowNeverBecomesAnAttempt() {
        for(op in OperationPlanSources.operations-OperationPlanSources.CREATE) {
            val target=if(op in setOf(OperationPlanSources.APPROVE,OperationPlanSources.REFRESH))f.target(op,revisionVersion=2147483647L) else f.target(op,planVersion=2147483647L)
            val values=OperationPlanSources.seed(op,null);if(op==OperationPlanSources.STATUS)values.put("status","cancelled").put("reason","reason")
            assertThrows(Exception::class.java){OperationPlanCommands.derive(target,values)}
        }
    }
}
