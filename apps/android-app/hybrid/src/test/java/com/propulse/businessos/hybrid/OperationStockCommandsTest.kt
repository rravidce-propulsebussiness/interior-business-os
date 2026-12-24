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
class OperationStockCommandsTest {
    private val f=StockFixture
    @Test fun allTenActionsAndCompanySourcesAcceptExactSharedReceipts() {
        for(entry in f.entries) {
            val command=entry.getJSONObject("command");val source=entry.getJSONObject("source");val target=OperationStockSources.selected(f.identity(entry),command.getJSONObject("target"))
            OperationStockCommands.validateSubmission(target,f.values(entry),source)
            assertTrue(command.getString("operation"),OperationStockCommands.receipt(f.owner(entry),command,entry.getString("submissionId"),entry.getJSONObject("receipt"),source))
            assertFalse(command.getJSONObject("target").has("version"));assertFalse(entry.getJSONObject("receipt").getJSONObject("result").has("version"))
        }
    }
    @Test fun movementsEffectsWitnessAndOriginalFieldsCannotBePartiallyAcknowledged() {
        val entry=f.preparation();val receipt=entry.getJSONObject("receipt");fun accepts(value:JSONObject)=OperationStockCommands.receipt(f.owner(entry),entry.getJSONObject("command"),entry.getString("submissionId"),value,entry.getJSONObject("source"))
        val movement=f.copy(receipt);movement.getJSONObject("result").getJSONArray("movements").getJSONObject(0).put("quantity","-999");assertFalse(accepts(movement))
        val effects=f.copy(receipt);effects.getJSONObject("result").getJSONObject("effects").put("privateCostCreated",true);assertFalse(accepts(effects))
        val witness=f.copy(receipt);witness.getJSONObject("result").getJSONObject("documentWitness").put("inputsText",witness.getJSONObject("result").getJSONObject("documentWitness").getString("inputsText")+" ");assertFalse(accepts(witness))
        val raw=f.copy(receipt);raw.getJSONObject("values").put("reason",raw.getJSONObject("values").getString("reason")+" ");assertFalse(accepts(raw))
    }
    @Test fun rawUnicodeAndUnfinishedDecimalsSurviveWhileQueueAdmissionRejectsThem() {
        val entry=f.preparation();val raw=f.copy(f.values(entry)).put("reason","\ud800 unfinished \udc00 😀 \u0000").put("quantity","1.")
        OperationStockCommands.validateValues(f.identity(entry).operation,raw)
        val restored=JSONObject(String(JsonUtf8.bytes(raw),Charsets.UTF_8));assertEquals(raw.getString("reason"),restored.getString("reason"))
        val original=OperationStockCommands.original(OperationStockSources.selected(f.identity(entry),entry.getJSONObject("command").getJSONObject("target")),raw);assertTrue(OperationStockCommands.original(original));assertFalse(OperationStockCommands.valid(original))
    }
    @Test fun signedAdjustmentAndZeroCountKeepExactDecimalStrings() {
        val count=f.entries.last();assertEquals("-0",f.values(count).getString("physical_quantity"));assertTrue(OperationStockCommands.valid(count.getJSONObject("command")));assertEquals(0,count.getJSONObject("receipt").getJSONObject("result").getJSONArray("movements").length())
        val adjustment=f.preparation(OperationStockSources.ADJUSTMENT);assertTrue(OperationStockCommands.valid(adjustment.getJSONObject("command")))
        val transfer=f.preparation();val input=f.copy(transfer.getJSONObject("command"));input.getJSONObject("values").put("quantity","-1");assertFalse(OperationStockCommands.valid(input))
    }
    @Test fun receivedByUiRequirementDoesNotRewriteCanonicalBlankOriginals() {
        val entry=f.preparation(OperationStockSources.ISSUE);val raw=f.copy(f.values(entry)).put("received_by","");val command=f.copy(entry.getJSONObject("command")).put("values",raw)
        assertTrue(OperationStockCommands.valid(command));assertFalse(OperationStockCommands.requiredFields(raw,OperationStockSources.ISSUE));assertFalse(OperationStockCommands.canonicalInput(command).has("received_by"))
    }
    @Test fun publicReceiptRejectsPrivilegedEffectRowsAndScopeSubstitution() {
        val entry=f.preparation(OperationStockSources.PURCHASE);val receipt=f.copy(entry.getJSONObject("receipt"));receipt.getJSONObject("result").put("privateCost",JSONObject().put("amount","999"))
        assertFalse(OperationStockCommands.receiptEnvelope(f.owner(entry),entry.getJSONObject("command"),entry.getString("submissionId"),receipt))
        val company=f.preparation(company=true);val input=f.copy(company.getJSONObject("command")).put("projectId",f.identity().projectId)
        assertFalse(OperationStockCommands.valid(input))
    }
}
