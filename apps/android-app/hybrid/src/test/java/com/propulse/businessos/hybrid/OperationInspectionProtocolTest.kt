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
class OperationInspectionProtocolTest {
    private val f=InspectionFixture
    private val token="d".repeat(64)
    private fun request(action:String,operation:String=OperationInspectionSources.CREATE)=f.identity(operation).json().put("action",action)
    @Test fun currentSessionRequestsUseExactOperationSpecificIdentitiesAndFields() {
        val id=f.identity();val preparation=f.preparation()
        val requests=listOf(request("read"),request("history").put("cursor","4"),request("checkReceipt").put("token",token),
            request("save").put("token",token).put("values",OperationInspectionSources.seed(id,null)),
            request("review").put("token",token).put("expectedReview",preparation.getJSONObject("review")),
            request("submit").put("token",token).put("submission",f.submission).put("target",preparation.getJSONObject("command").getJSONObject("target")))
        for(value in requests)assertEquals(id,OperationInspectionDrafts.requestIdentity(value))
        assertNull(OperationInspectionDrafts.requestIdentity(JSONObject().put("action","list").put("cursor","8")))
    }
    @Test fun startRequiresTheDisplayedNewSeedTargetAndRejectsTheFormerMissingTargetShape() {
        val operation=OperationInspectionSources.SAVE;val preparation=f.preparation(operation)
        val value=request("start",operation).put("token",token).put("request",f.request).put("values",f.values(operation)).put("target",preparation.getJSONObject("command").getJSONObject("target"))
        assertEquals(f.identity(operation),OperationInspectionDrafts.requestIdentity(value))
        assertThrows(Exception::class.java) {OperationInspectionDrafts.requestIdentity(f.copy(value).also {it.remove("target")})}
        assertThrows(Exception::class.java) {OperationInspectionDrafts.requestIdentity(f.copy(value).put("planId",f.project))}
        assertThrows(Exception::class.java) {OperationInspectionDrafts.requestIdentity(f.copy(value).put("request",f.request.uppercase()))}
    }
    @Test fun rawSaveKeepsUnfinishedUnicodeButRejectsForeignOrExtraEnvelopeFields() {
        val value=request("save").put("token",token).put("values",f.values().put("notes","\ud800 😀 \u0000"))
        assertEquals(f.identity(),OperationInspectionDrafts.requestIdentity(value))
        assertThrows(Exception::class.java) {OperationInspectionDrafts.requestIdentity(f.copy(value).put("section","operation_inspection"))}
        assertThrows(Exception::class.java) {OperationInspectionDrafts.requestIdentity(f.copy(value).put("token","stale"))}
        assertThrows(Exception::class.java) {OperationInspectionDrafts.requestIdentity(request("history").put("cursor",4))}
        assertThrows(Exception::class.java) {OperationInspectionDrafts.requestIdentity(request("history").put("cursor","04"))}
    }
    @Test fun cancellationUsesTheImmutableQueueKeyAndExplicitUnsentConfirmation() {
        val inspect=request("inspect").put("key",f.submission)
        assertEquals(f.identity(),OperationInspectionCancellation.requestIdentity(inspect))
        val cancel=f.copy(inspect).put("action","cancel").put("token",token).put("request",f.request).put("confirm","cancel_without_dispatch")
        assertEquals(f.identity(),OperationInspectionCancellation.requestIdentity(cancel))
        assertThrows(Exception::class.java) {OperationInspectionCancellation.requestIdentity(f.copy(cancel).put("confirm",true))}
        assertThrows(Exception::class.java) {OperationInspectionCancellation.requestIdentity(f.copy(cancel).put("sourceKey",f.identity().sourceId))}
        assertNull(OperationInspectionCancellation.requestIdentity(JSONObject().put("action","list").put("cursor","4")))
    }
    @Test fun protectedRequestsPreserveFamilySpecificReferencesAndCursorSyntax() {
        val refs=listOf(ProtectedOriginals.Inspection(f.menu,f.identity()),ProtectedOriginals.LegacyInspection(f.menu,f.project,f.submission,true),ProtectedOriginals.LegacyInspection(f.menu,f.project,f.submission,false))
        for(ref in refs)assertEquals(ref,ProtectedOriginals.requestReference(JSONObject().put("action","read").put("ref",ref.json())))
        val ref=refs.first();val history=JSONObject().put("action","history").put("ref",ref.json()).put("cursor",token+":4")
        assertEquals(ref,ProtectedOriginals.requestReference(history))
        assertEquals(ref,ProtectedOriginals.requestReference(JSONObject().put("action","checkReceipt").put("ref",ref.json()).put("token",token)))
        assertNull(ProtectedOriginals.requestReference(JSONObject().put("action","list").put("cursor",token+":0:4:-")))
        assertThrows(Exception::class.java) {ProtectedOriginals.requestReference(f.copy(history).put("cursor","4"))}
        assertThrows(Exception::class.java) {ProtectedOriginals.requestReference(JSONObject().put("action","checkReceipt").put("ref",ref.json()).put("token","unbound"))}
    }
}
