package com.propulse.businessos.hybrid

import android.app.Application
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationInspectionOriginalsTest {
    private val f=InspectionFixture
    @Test fun partialOriginalsRemainInspectableAcrossMenusWithoutInventingATarget() {
        val values=f.values().put("template_id","").put("inspection_date","2026-");val data=f.raw(values=values,review=false);val ref=ProtectedOriginals.Inspection(f.menu,f.identity());val shown=ProtectedOriginals.inspect(ref,data,JSONObject());assertEquals("draft",shown.getString("status"));assertTrue(shown.isNull("target"));assertTrue(shown.isNull("source"));assertTrue(shown.isNull("review"));f.same(values,shown.getJSONObject("values"));assertFalse(shown.getBoolean("canCheckReceipt"));assertEquals(ref,ProtectedOriginals.reference(ref.json()))
        assertThrows(Exception::class.java) {ProtectedOriginals.reference(ref.json().put("planId",f.claim))};assertThrows(Exception::class.java) {ProtectedOriginals.document(f.owner,ref,f.copy(data).put("menu",f.activeMenu))}
    }
    @Test fun crossMenuOriginalReceiptRecoveryUsesOnlyCurrentIndependentReadAuthority() {
        val sent=f.sent();val ref=ProtectedOriginals.Inspection(f.menu,f.identity());val stamps=f.stamps(sent.data,active=f.activeMenu);val ticket=ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,f.submission,stamps,f.activeMenu);val done=ProtectedOriginals.reconcile(ref,sent.data,sent.queue,f.submission,ticket.getString("receiptProof"),f.receipt(),stamps,f.activeMenu);assertTrue(done.acknowledged);f.same(f.receipt(),ProtectedOriginals.inspect(ref,done.data,JSONObject()).getJSONObject("receipt"))
        assertThrows(Exception::class.java) {ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,f.submission,stamps,f.menu)}
    }
    @Test fun rawReviewArchivesKeepPartialEvidenceAndCannotBeRelabelledAsReceipts() {
        val data=f.raw(review=false);val grant=f.grant();val ref=ProtectedOriginals.Inspection(f.menu,f.identity());val next=OperationInspectionDrafts.review(f.storage(),data,grant,OperationInspectionCommands.Evidence(),OperationInspectionDrafts.token(f.storage(),data,grant,OperationInspectionCommands.Evidence()),grant.review()!!);val meta=next.data.getJSONObject("archives").getJSONObject(next.archiveId);val original=ProtectedOriginals.history(ref,next.data,next.archiveId,meta,next.archive!!);assertTrue(original.isNull("review"));assertTrue(original.isNull("target"));assertEquals("draft",original.getString("status"));assertThrows(Exception::class.java) {ProtectedOriginals.history(ref,next.data,next.archiveId,f.copy(meta).put("status","done"),next.archive)}
    }
    private fun legacy(op:String,creation:Boolean,project:Boolean=true):JSONObject {
        val form=if(creation)JSONObject().put("project_id",f.project).put("template_id",f.ids.getString("template")).put("inspector_id",f.actor).put("notes"," Legacy raw ") else JSONObject().put("id",f.ids.getString("inspection")).put("version",1).put("results",JSONArray().put(JSONObject().put("key","finish").put("result","pass").put("note"," Exact ")))
        val input=JSONObject().put("section",if(creation)"operation_create" else "operations").put("values",JSONObject().put("action",op).put("input",form));if(project)input.put("projectId",f.project)
        val row=JSONObject().put("key",f.submission).put("kind","record").put("state","pending").put("input",input);if(creation)row.put("operationCreation",EditorRecovery.fingerprint(JSONObject().put("key",f.submission).put("input",input)));return row
    }
    @Test fun everyRecognizedLegacyAliasIsHeldAndKeepsItsOriginalProvenance() {
        for(op in OperationInspectionSources.operations) {val row=legacy(op,op==OperationInspectionSources.CREATE);assertTrue(OperationInspectionCommands.legacy(row));assertTrue(OperationInspectionLegacyOriginals.proven(row));assertFalse(DocumentSync.ready(row));assertFalse(OperationInspectionDrafts.receiptReady(row));assertFalse(PhoneForms.legacyCommandAllowed("cmd_op_$op",true));assertFalse(PhoneForms.legacyCommandAllowed("cmd_op_$op",false));val queue=JSONObject().put("rows",JSONArray().put(row));val ref=OperationInspectionLegacyOriginals.references(f.menu,queue).single();val shown=ProtectedOriginals.inspect(ref,JSONObject().put("owner",f.owner).put("menu",f.menu),queue);assertTrue(shown.isNull("receipt"));assertFalse(shown.getBoolean("canCheckReceipt"));f.same(row.getJSONObject("input"),shown.getJSONObject("legacyInput"));f.same(row,OperationInspectionCommands.merge(JSONArray().put(row),JSONArray(),{true},true).getJSONObject(0))}
    }
    @Test fun legacyRecordWithoutProjectNeedsTheUniqueCurrentIndexedPhysicalIdentity() {
        val row=legacy(OperationInspectionSources.SAVE,false,false);assertTrue(OperationInspectionLegacyOriginals.proven(row));assertNull(OperationInspectionLegacyOriginals.hint(row));assertTrue(OperationInspectionLegacyOriginals.matches(row,f.header(),f.project));assertFalse(OperationInspectionLegacyOriginals.matches(row,f.header(),f.claim));val missing=f.context();missing.getJSONArray("records").remove(0);missing.getJSONObject("access").put("submit",true);assertFalse(OperationInspectionLegacyOriginals.matches(row,f.header(missing),f.project));assertTrue(OperationInspectionLegacyOriginals.references(f.menu,JSONObject().put("rows",JSONArray().put(row))).isEmpty())
    }
    @Test fun nullableLegacyValuesRetainTheirBytesOnlyUnderProvenProjectAuthority() {
        val creation=legacy(OperationInspectionSources.CREATE,true)
        creation.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("project_id",JSONObject.NULL)
        fun fingerprint(row:JSONObject) {row.put("operationCreation",EditorRecovery.fingerprint(JSONObject().put("key",row.getString("key")).put("input",row.getJSONObject("input"))))}
        fingerprint(creation);assertTrue(OperationInspectionLegacyOriginals.proven(creation));assertTrue(OperationInspectionLegacyOriginals.matches(creation,f.header(),f.project))
        val unknown=f.copy(creation);unknown.getJSONObject("input").remove("projectId");fingerprint(unknown)
        assertFalse(OperationInspectionLegacyOriginals.proven(unknown))
        for(op in listOf(OperationInspectionSources.SAVE,OperationInspectionSources.APPROVE)) {
            val row=legacy(op,false,false);row.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("notes",JSONObject.NULL).put("id",f.ids.getString("inspection").uppercase())
            assertTrue(OperationInspectionLegacyOriginals.proven(row));assertTrue(OperationInspectionLegacyOriginals.matches(row,f.header(),f.project))
            val ref=ProtectedOriginals.LegacyInspection(f.menu,f.project,f.submission,false)
            val shown=OperationInspectionLegacyOriginals.inspect(ref,JSONObject().put("rows",JSONArray().put(row)))
            f.same(row.getJSONObject("input"),shown.getJSONObject("legacyInput"));assertTrue(shown.isNull("receipt"));assertFalse(shown.getBoolean("canCheckReceipt"))
        }
    }
    @Test fun globalLegacyRecordProofPreservesIdOnlyPayloadAndMatchesCanonicalCase() {
        for(op in listOf(OperationInspectionSources.SAVE,OperationInspectionSources.APPROVE)) {
            val kind="cmd_op_$op";val key="${f.owner}:$kind:${f.submission}"
            val input=f.values(op).put("id",f.ids.getString("inspection").uppercase()).put("version",1)
            val payload=JSONObject().put("action",op).put("input",input).toString()
            val value=JSONObject().put("token",f.claim).put("body",JSONObject().put("scope",f.owner).put("kind",kind).put("id",f.submission).put("fields",JSONObject().put("payload",payload)))
            val original=OperationInspectionLegacyEdits.original(f.owner,key,value)
            assertNull(original.projectId);assertEquals(payload,original.payload);f.same(input,original.input)
            assertTrue(OperationInspectionLegacyEdits.matches(original,f.header(),f.project))
            assertFalse(OperationInspectionLegacyEdits.matches(original,f.header(),f.claim))
            val changed=f.copy(value);changed.getJSONObject("body").put("scope",f.claim+":"+f.org)
            assertThrows(Exception::class.java) {OperationInspectionLegacyEdits.original(f.owner,key,changed)}
            val row=legacy(op,false,false);row.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("id",f.ids.getString("inspection").uppercase())
            assertTrue(OperationInspectionLegacyOriginals.proven(row));assertTrue(OperationInspectionLegacyOriginals.matches(row,f.header(),f.project))
        }
    }
    @Test fun queueMutationCannotReplaceDeleteOrInventTypedOriginals() {
        val pending=f.pending();assertFalse(DocumentSync.ready(f.copy(pending.row).also {it.remove("operationInspection")}));val changed=f.copy(pending.row).put("label","Changed");assertThrows(Exception::class.java) {OperationInspectionCommands.merge(JSONArray().put(pending.row),JSONArray().put(changed),{true},true)};f.same(pending.row,OperationInspectionCommands.merge(JSONArray().put(pending.row),JSONArray(),{true},true).getJSONObject(0));assertThrows(Exception::class.java) {OperationInspectionCommands.merge(JSONArray(),JSONArray().put(pending.row),{true},true)}
    }
}
