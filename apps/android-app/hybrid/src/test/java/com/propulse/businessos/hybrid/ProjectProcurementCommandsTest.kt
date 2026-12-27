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
class ProjectProcurementCommandsTest {
    private val f=ProcurementFixture
    @Test fun twoTypedContractsKeepRawInputsAndDistinctCanonicalOutcomes() {
        for(operation in f.operations) {
            val target=f.target(operation=operation);val values=f.values(operation);val input=ProjectProcurementCommands.derive(target,values)
            assertTrue(ProjectProcurementCommands.valid(input));f.same(values,input.getJSONObject("values"));f.same(target.publicJson(),input.getJSONObject("target"))
            val expected=ProjectProcurementCommands.expected(target,values)
            if(operation==ProjectProcurementSources.PERMISSION) {assertEquals(f.member,expected.getString("userId"));assertTrue(expected.getBoolean("allowed"));assertFalse(expected.has("amount"))}
            else {assertEquals("cash",expected.getString("method"));assertEquals("123.45",expected.getString("amount"));assertEquals("Supplier 保留 😀",expected.getString("supplier"));assertFalse(expected.has("allowed"))}
        }
    }
    @Test fun unfinishedValuesCanBeStoredWithoutCanonicalOrPaymentFinality() {
        for(operation in f.operations) {
            val values=ProjectProcurementSources.seed(operation)
            ProjectProcurementCommands.validateValues(operation,values)
            assertThrows(Exception::class.java){ProjectProcurementCommands.derive(f.target(operation=operation),values)}
        }
        val raw=f.values(ProjectProcurementSources.CASH).put("supplier"," \u0000unfinished ").put("amount","-").put("paid_date","2026-")
        ProjectProcurementCommands.validateValues(ProjectProcurementSources.CASH,raw)
        assertThrows(Exception::class.java){ProjectProcurementCommands.derive(f.target(operation=ProjectProcurementSources.CASH),raw)}
    }
    @Test fun rawBoundaryRejectsForeignFieldsNumbersOversizeAndIncompleteUnicode() {
        for(operation in f.operations) {
            val field=if(operation==ProjectProcurementSources.PERMISSION)"user_id" else "supplier"
            val limit=if(operation==ProjectProcurementSources.PERMISSION)128 else 16000
            for(value in listOf(f.values(operation).put("unexpected","x"),f.values(operation).put(field,3),f.values(operation).put(field,"x".repeat(limit+1)),f.values(operation).put(field,"\uD800")))
                assertThrows(Exception::class.java){ProjectProcurementCommands.validateValues(operation,value)}
        }
        assertThrows(Exception::class.java){ProjectProcurementCommands.validateValues("cash",f.values(ProjectProcurementSources.CASH))}
    }
    @Test fun canonicalCashRequiresExactPositiveMoneyDateAndExplicitEvidence() {
        val target=f.target(operation=ProjectProcurementSources.CASH)
        for((field,bad) in listOf("amount" to "0","amount" to "-1","amount" to "1.001","amount" to "100000000.01","amount" to "1e3","paid_date" to "2026-02-30","paid_date" to "0000-01-01","supplier" to "x","note" to "  "))
            assertThrows(Exception::class.java){ProjectProcurementCommands.derive(target,f.values(ProjectProcurementSources.CASH).put(field,bad))}
        assertEquals("100000000.00",ProjectProcurementCommands.expected(target,f.values(ProjectProcurementSources.CASH).put("amount","100000000")).getString("amount"))
        for((field,bad) in listOf("user_id" to "not-a-user","allowed" to "yes","allowed" to " true "))
            assertThrows(Exception::class.java){ProjectProcurementCommands.derive(f.target(),f.values().put(field,bad))}
    }
    @Test fun exactOriginalReceiptPinsIdentityTargetRawValuesAndTypedResult() {
        for(operation in f.operations) {
            val target=f.target(operation=operation);val raw=f.raw(f.values(operation),target);val input=ProjectProcurementCommands.derive(target,f.values(operation));val receipt=f.receipt(raw)
            assertTrue(ProjectProcurementCommands.receipt(input,f.operation,receipt))
            val changes=listOf(f.copy(receipt).put("operation",if(operation==ProjectProcurementSources.CASH)ProjectProcurementSources.PERMISSION else ProjectProcurementSources.CASH),
                f.copy(receipt).put("projectId",f.request),f.copy(receipt).put("submissionId",f.request),f.copy(receipt).put("ok",false),f.copy(receipt).put("ledgerId",f.request),
                f.copy(receipt).apply {getJSONObject("target").put("version",4)},f.copy(receipt).apply {getJSONObject("values").put(if(operation==ProjectProcurementSources.CASH)"note" else "allowed","changed")},
                f.copy(receipt).apply {getJSONObject("result").put(if(operation==ProjectProcurementSources.CASH)"amount" else "allowed","unexpected")})
            for(changed in changes)assertFalse(ProjectProcurementCommands.receipt(input,f.operation,changed))
            if(operation==ProjectProcurementSources.CASH)assertFalse(ProjectProcurementCommands.receipt(input,f.operation,f.copy(receipt).put("materialId",f.request)))
        }
    }
    @Test fun envelopeUsesOriginalSubmissionAndHasNoGenericWriteOrReceiptPromotion() {
        for(operation in f.operations) {
            val input=ProjectProcurementCommands.derive(f.target(operation=operation),f.values(operation))
            for(receiptOnly in listOf(false,true)) {
                val envelope=ProjectProcurementCommands.envelope(f.owner,input,f.operation,receiptOnly)
                assertEquals(if(receiptOnly)"project-procurement-receipt" else "project-procurement",envelope.getString("kind"))
                assertEquals(f.owner,envelope.getString("owner"));assertEquals(f.operation,envelope.getString("submissionId"));f.same(input,envelope.getJSONObject("input"))
            }
            assertThrows(Exception::class.java){ProjectProcurementCommands.envelope("bad",input,f.operation,false)}
            assertThrows(Exception::class.java){ProjectProcurementCommands.envelope(f.owner,input,"bad",true)}
            assertFalse(ProjectProcurementCommands.valid(f.copy(input).put("receiptOnly",true)))
        }
    }
    @Test fun permissionAndCashWatermarksCannotSatisfyEachOthersSources() {
        val permission=f.target();val cash=f.target(operation=ProjectProcurementSources.CASH)
        assertFalse(ProjectProcurementCommands.same(permission,cash));assertNotEquals(f.storage(permission),f.storage(cash))
        for(target in listOf(permission,cash)) {
            val raw=f.raw(f.values(target.operation),target);val pending=f.pending(raw);val sent=ProjectProcurementDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(target))
            val done=ProjectProcurementDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,f.receipt(raw))
            assertTrue(done.acknowledged)
            val other=if(target.operation==ProjectProcurementSources.CASH)permission else cash
            assertEquals(-1L,ProjectProcurementCommands.evidence(done.queue,other).acknowledgedVersion)
            assertEquals(3L,ProjectProcurementCommands.evidence(done.queue,target).acknowledgedVersion)
        }
    }
    @Test fun changedRawBodyCannotMasqueradeAsAnAcknowledgedOriginal() {
        val pending=f.pending();val forged=f.copy(pending.row).put("state","done").put("receipt",f.receipt())
        forged.getJSONObject("input").getJSONObject("values").put("allowed","false")
        assertThrows(Exception::class.java){ProjectProcurementCommands.evidence(JSONObject().put("rows",JSONArray().put(forged)),f.target())}
        assertThrows(Exception::class.java){ProjectProcurementSources.selected(ProjectProcurementSources.PERMISSION,f.project,f.material,f.target().publicJson())}
        assertThrows(Exception::class.java){ProjectProcurementDrafts.key(f.owner,f.menu,f.project,ProjectProcurementSources.sourceId(ProjectProcurementSources.PERMISSION,f.material))}
    }
}
