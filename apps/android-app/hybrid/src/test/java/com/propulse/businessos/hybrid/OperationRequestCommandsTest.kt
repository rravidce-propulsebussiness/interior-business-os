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
class OperationRequestCommandsTest {
    private val f=RequestFixture
    @Test fun typedInputsOmitLocalPreparationIdentityAndReceiptsEchoEveryRawField() {
        for(operation in OperationRequestSources.operations) {
            val target=f.target(operation);val raw=f.raw(target);val input=OperationRequestCommands.derive(target,f.values(operation));val receipt=f.receipt(raw)
            assertEquals(setOf("operation","projectId","target","values"),OperationRequestSources.fields(input));assertFalse(input.toString().contains(f.local))
            assertTrue(OperationRequestCommands.receipt(input,f.key,receipt))
            for(field in listOf("operation","projectId","target","values","submissionId"))assertFalse(OperationRequestCommands.receipt(input,f.key,f.copy(receipt).put(field,"wrong")))
            assertEquals("operation-request",OperationRequestCommands.envelope(f.owner,input,f.key,false).getString("kind"))
            assertEquals("operation-request-receipt",OperationRequestCommands.envelope(f.owner,input,f.key,true).getString("kind"))
        }
    }
    @Test fun rawIncompleteStringsAndItemOrderSurviveWithoutBecomingCanonicalCommands() {
        val raw=f.values().put("source_location_id","unfinished").put("reason","\u0000 raw 保留 😀")
        raw.getJSONArray("items").getJSONObject(0).put("quantity","-")
        OperationRequestCommands.validateValues(OperationRequestSources.CREATE,raw)
        assertThrows(Exception::class.java){OperationRequestCommands.derive(f.target(),raw)}
        val saved=f.raw(values=raw);f.same(raw,saved.getJSONObject("slot").getJSONObject("values"))
        assertThrows(Exception::class.java){OperationRequestCommands.validateValues(OperationRequestSources.CREATE,f.values().put("reason","\ud800"))}
        assertThrows(Exception::class.java){OperationRequestCommands.validateValues(OperationRequestSources.CREATE,f.values().put("reason","x".repeat(16001)))}
    }
    @Test fun quantitiesUseExactDecimalsAndApprovalTotalsIncludeEveryOriginalItem() {
        val target=f.target(OperationRequestSources.APPROVE);val source=f.source(target)
        OperationRequestCommands.validateSubmission(target,f.values(target.operation),source,f.choices())
        for(quantity in listOf("-1","1.999999","10.000001","1e2","0x3"," 3","03","3.0000001")) {
            val values=f.values(target.operation);values.getJSONArray("items").getJSONObject(0).put("approved_quantity",quantity)
            assertThrows(Exception::class.java){OperationRequestCommands.validateSubmission(target,values,source,f.choices())}
        }
        val missing=f.values(target.operation).put("items",JSONArray().put(f.values(target.operation).getJSONArray("items").getJSONObject(0)))
        assertThrows(Exception::class.java){OperationRequestCommands.validateSubmission(target,missing,source,f.choices())}
        val duplicate=f.values(target.operation);duplicate.getJSONArray("items").getJSONObject(1).put("id",f.item.uppercase())
        assertThrows(Exception::class.java){OperationRequestCommands.validateSubmission(target,duplicate,source,f.choices())}
        val zero=f.values(target.operation);for(i in 0..1)zero.getJSONArray("items").getJSONObject(i).put("approved_quantity","0")
        assertThrows(Exception::class.java){OperationRequestCommands.derive(target,zero)}
    }
    @Test fun creationBindsCurrentProjectStoreSiteAndMaterialUnitChoices() {
        OperationRequestCommands.validateSubmission(f.target(),f.values(),f.source(),f.choices())
        for(field in listOf("source_location_id","destination_location_id"))assertThrows(Exception::class.java){OperationRequestCommands.validateSubmission(f.target(),f.values().put(field,f.request),f.source(),f.choices())}
        val unit=f.values();unit.getJSONArray("items").getJSONObject(0).put("unit","kg")
        assertThrows(Exception::class.java){OperationRequestCommands.validateSubmission(f.target(),unit,f.source(),f.choices())}
        val duplicate=f.values();duplicate.getJSONArray("items").put(f.copy(duplicate.getJSONArray("items").getJSONObject(0)))
        assertThrows(Exception::class.java){OperationRequestCommands.derive(f.target(),duplicate)}
        assertThrows(Exception::class.java){OperationRequestCommands.validateSubmission(f.target(),f.values(),f.source(allowed=false),f.choices())}
        assertThrows(Exception::class.java){OperationRequestCommands.derive(f.target(),f.values().put("reason"," 😀 "))}
    }
    @Test fun receiptResultsCannotSubstituteARecordVersionStatusOrAnotherOperation() {
        for(operation in OperationRequestSources.operations) {
            val raw=f.raw(f.target(operation));val input=OperationRequestCommands.derive(f.selected(raw),f.values(operation))
            for(field in listOf("id","version","status","entity")) {
                val receipt=f.receipt(raw);receipt.getJSONObject("result").put(field,if(field=="version")100 else "wrong")
                assertFalse(OperationRequestCommands.receipt(input,f.key,receipt))
            }
        }
        val target=f.target(OperationRequestSources.SUBMIT,version=OperationRequestSources.MAX_VERSION);val raw=f.raw(target)
        assertTrue(OperationRequestCommands.receipt(OperationRequestCommands.derive(target,f.values(target.operation)),f.key,f.receipt(raw)))
        assertThrows(Exception::class.java){OperationRequestCommands.derive(target.copy(version=OperationRequestSources.MAX_VERSION+1),f.values(target.operation))}
    }
    @Test fun markerIdentityIsProvenSeparatelyFromTheServerCommand() {
        val pending=f.pending();assertEquals(f.local,OperationRequestCommands.target(pending.row).recordId)
        for(field in listOf("recordId","sourceId","epoch")) {
            val wrong=f.copy(pending.row);wrong.getJSONObject("operationRequest").put(field,"wrong")
            assertFalse(OperationRequestDrafts.ready(wrong));assertFalse(OperationRequestCancellation.neverDispatched(pending.data,wrong))
        }
        assertThrows(Exception::class.java){OperationRequestCommands.target(pending.row.getJSONObject("input"))}
    }
    @Test fun genericMutationAndRecoveryNeverPromoteTypedOrLegacyRequests() {
        val pending=f.pending();val legacy=f.legacy(key=f.restart);val rows=JSONArray().put(pending.row).put(legacy)
        for(row in listOf(pending.row,legacy))assertFalse(OperationRequestCommands.genericAllowed(row,true))
        assertThrows(Exception::class.java){OperationRequestCommands.merge(rows,JSONArray().put(f.copy(pending.row).put("state","done")),{true},true)}
        val retained=OperationRequestCommands.merge(rows,JSONArray(),{true},true);assertEquals(2,retained.length())
        assertEquals(1,OperationRequestCommands.merge(JSONArray().put(f.legacy("done")),JSONArray(),{true},true).length())
        assertThrows(Exception::class.java){OperationCreation.admit(JSONArray(),JSONArray().put(f.legacy("pending")),true){true}}
        assertFalse(DocumentSync.ready(legacy));assertFalse(OperationCreation.ready(f.legacy("pending")))
        assertThrows(Exception::class.java){DocumentSync.resolve(pending.row,f.receipt())}
        assertThrows(Exception::class.java){DocumentSync.resolve(legacy,JSONObject().put("ok",true))}
    }
}
