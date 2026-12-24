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
class OperationStockProtocolTest {
    private val f=StockFixture
    private val token="d".repeat(64)
    private fun request(entry:JSONObject,action:String)=f.identity(entry).json().put("action",action)
    @Test fun allActionAndCompanyRequestsUseTheExactNativeKeySets() {
        for(entry in f.entries) {
            val requests=listOf(request(entry,"read"),request(entry,"history").put("cursor","4"),request(entry,"checkReceipt").put("token",token),request(entry,"save").put("token",token).put("values",f.values(entry)),request(entry,"review").put("token",token).put("expectedReview",entry.getJSONObject("review")),request(entry,"submit").put("token",token).put("submission",entry.getString("submissionId")).put("target",entry.getJSONObject("command").getJSONObject("target")))
            for(value in requests)assertEquals(f.identity(entry),OperationStockDrafts.requestIdentity(value))
            assertThrows(Exception::class.java) {OperationStockDrafts.requestIdentity(request(entry,"start"))}
            assertThrows(Exception::class.java) {OperationStockDrafts.requestIdentity(request(entry,"read").put("planId",f.request))}
        }
        assertNull(OperationStockDrafts.requestIdentity(JSONObject().put("action","list").put("cursor","4")))
    }
    @Test fun rawSaveAdmitsUnfinishedTextButRejectsUnboundOrExtraEnvelopeFields() {
        val entry=f.preparation();val value=request(entry,"save").put("token",token).put("values",f.values(entry).put("reason","\ud800 😀 \u0000"))
        assertEquals(f.identity(entry),OperationStockDrafts.requestIdentity(value))
        assertThrows(Exception::class.java) {OperationStockDrafts.requestIdentity(f.copy(value).put("section","operation_stock"))}
        assertThrows(Exception::class.java) {OperationStockDrafts.requestIdentity(f.copy(value).put("token","stale"))}
        for(cursor in listOf<Any>(4,"04","-1"))assertThrows(Exception::class.java) {OperationStockDrafts.requestIdentity(request(entry,"history").put("cursor",cursor))}
    }
    @Test fun cancellationBindsNullableScopeAndRequiresExactUnsentConfirmation() {
        for(entry in f.entries) {
            val inspect=request(entry,"inspect").put("key",entry.getString("submissionId"));assertEquals(f.identity(entry),OperationStockCancellation.requestIdentity(inspect))
            val cancel=f.copy(inspect).put("action","cancel").put("token",token).put("request",f.request).put("confirm","cancel_without_dispatch");assertEquals(f.identity(entry),OperationStockCancellation.requestIdentity(cancel))
            assertThrows(Exception::class.java) {OperationStockCancellation.requestIdentity(f.copy(cancel).put("confirm",true))}
            assertThrows(Exception::class.java) {OperationStockCancellation.requestIdentity(f.copy(cancel).put("version",0))}
        }
    }
    @Test fun protectedTypedAndStagedLegacyReferencesRequireAnExplicitNullableScope() {
        for(entry in f.entries) {
            val refs=listOf(ProtectedOriginals.Stock(f.menu,f.identity(entry)),ProtectedOriginals.LegacyStock(f.menu,f.identity(entry).projectId,entry.getString("submissionId")))
            for(ref in refs) {
                assertEquals(ref,ProtectedOriginals.requestReference(JSONObject().put("action","read").put("ref",ref.json())))
                assertEquals(ref,ProtectedOriginals.requestReference(JSONObject().put("action","history").put("ref",ref.json()).put("cursor",token+":4")))
                assertThrows(Exception::class.java) {ProtectedOriginals.reference(ref.json().also {it.remove("projectId")})}
            }
        }
    }
}
