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
class OperationStockOriginalsTest {
    private val f=StockFixture
    private fun legacy(entry:JSONObject):JSONObject {
        val input=OperationStockCommands.canonicalInput(entry.getJSONObject("command"),entry.getString("submissionId"))
        val envelope=JSONObject().put("section","operations").put("values",JSONObject().put("action",f.identity(entry).operation).put("input",input))
        return JSONObject().put("key",f.request).put("kind","record").put("state","draft").put("input",envelope)
    }
    @Test fun partialRawOriginalsRemainReadableWithoutInventingTargetOrReceipt() {
        for(entry in listOf(f.preparation(),f.preparation(OperationStockSources.COUNT,true))) {
            val values=f.values(entry).put("lot_id","").put("reason"," Retain unfinished \ud800 😀 \u0000 ");val data=f.raw(entry,values,false);val ref=ProtectedOriginals.Stock(f.menu,f.identity(entry));val shown=ProtectedOriginals.inspect(ref,data,JSONObject())
            assertEquals("draft",shown.getString("status"));for(field in listOf("review","source","target","receipt","submissionId"))assertTrue(field,shown.isNull(field));f.same(values,shown.getJSONObject("values"));assertFalse(shown.getBoolean("canCheckReceipt"));assertEquals(ref,ProtectedOriginals.reference(ref.json()))
            assertThrows(Exception::class.java) {ProtectedOriginals.document(f.owner(entry),ref,f.copy(data).put("menu",f.otherMenu))}
        }
    }
    @Test fun crossMenuReceiptRecoveryKeepsOriginalSubmissionAndCurrentReadProof() {
        for(entry in listOf(f.preparation(),f.preparation(OperationStockSources.REVERSAL,true))) {
            val pending=f.pending(entry);val key=entry.getString("submissionId");val sent=OperationStockDrafts.claim(pending.data,pending.queue,key,f.claim,f.grant(entry));val ref=ProtectedOriginals.Stock(f.menu,f.identity(entry));val stamps=f.stamps(entry,sent.data,authorityMenu=f.otherMenu)
            val ticket=ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,key,stamps,f.otherMenu);val done=ProtectedOriginals.reconcile(ref,sent.data,sent.queue,key,ticket.getString("receiptProof"),entry.getJSONObject("receipt"),stamps,f.otherMenu)
            assertTrue(done.acknowledged);val shown=ProtectedOriginals.inspect(ref,done.data,JSONObject());f.same(entry.getJSONObject("receipt"),shown.getJSONObject("receipt"));assertEquals(key,shown.getString("submissionId"))
            assertThrows(Exception::class.java) {ProtectedOriginals.prepareReceipt(ref,sent.data,sent.queue,key,stamps,f.menu)}
        }
    }
    @Test fun explicitReviewHistoryPreservesItsEarlierPartialEvidence() {
        val entry=f.preparation();val data=f.raw(entry,review=false);val grant=f.grant(entry);val next=OperationStockDrafts.review(f.storage(entry),data,grant,OperationStockCommands.Evidence(),OperationStockDrafts.token(f.storage(entry),data,grant,OperationStockCommands.Evidence()),grant.review()!!)
        val ref=ProtectedOriginals.Stock(f.menu,f.identity(entry));val meta=next.data.getJSONObject("archives").getJSONObject(next.archiveId);val original=ProtectedOriginals.history(ref,next.data,next.archiveId,meta,next.archive!!)
        assertTrue(original.isNull("review"));assertTrue(original.isNull("source"));assertEquals("draft",original.getString("status"));f.same(f.values(entry),original.getJSONObject("values"))
        assertThrows(Exception::class.java) {ProtectedOriginals.history(ref,next.data,next.archiveId,f.copy(meta).put("status","done"),next.archive)}
    }
    @Test fun stagedLegacyActionsPreserveIndependentRowAndIdempotencyIdentities() {
        for(entry in f.entries) {
            val row=legacy(entry);val op=f.identity(entry).operation;assertTrue(op,OperationStockLegacyOriginals.proven(row));assertTrue(OperationStockCommands.legacy(row));assertFalse(DocumentSync.ready(row));assertFalse(OperationStockDrafts.receiptReady(row))
            val queue=JSONObject().put("rows",JSONArray().put(row));val ref=OperationStockLegacyOriginals.references(f.menu,queue).single();val shown=ProtectedOriginals.inspect(ref,JSONObject().put("owner",f.owner(entry)).put("menu",f.menu),queue)
            assertEquals(f.request,shown.getString("submissionId"));assertNotEquals(f.request,row.getJSONObject("input").getJSONObject("values").getJSONObject("input").getString("idempotency_key"));f.same(row.getJSONObject("input"),shown.getJSONObject("legacyInput"));assertTrue(shown.isNull("receipt"));assertFalse(shown.getBoolean("canCheckReceipt"));assertFalse(shown.getBoolean("canRequeue"))
            f.same(row,OperationStockCommands.merge(JSONArray().put(row),JSONArray(),{true},true).getJSONObject(0))
            for(hosted in listOf(true,false))assertFalse(PhoneForms.legacyCommandAllowed("cmd_op_$op",hosted))
        }
    }
    @Test fun legacyProjectNullCannotBorrowEnvelopeAuthorityAndCompanyIsExplicit() {
        val entry=f.preparation();val row=legacy(entry);val input=row.getJSONObject("input");input.put("projectId",f.identity(entry).projectId);input.getJSONObject("values").getJSONObject("input").put("project_id",JSONObject.NULL)
        assertFalse(OperationStockLegacyOriginals.proven(row))
        val company=f.preparation(OperationStockSources.ADJUSTMENT,true);val global=legacy(company);global.getJSONObject("input").put("projectId",JSONObject.NULL).getJSONObject("values").getJSONObject("input").put("project_id",JSONObject.NULL)
        assertTrue(OperationStockLegacyOriginals.proven(global));assertNull(OperationStockLegacyOriginals.project(global))
        val bad=f.copy(global);bad.getJSONObject("input").put("projectId",f.identity(entry).projectId);assertFalse(OperationStockLegacyOriginals.proven(bad))
        val upper=legacy(entry);upper.getJSONObject("input").getJSONObject("values").getJSONObject("input").put("project_id",f.identity(entry).projectId!!.uppercase());assertTrue(OperationStockLegacyOriginals.proven(upper));assertEquals(f.identity(entry).projectId,OperationStockLegacyOriginals.project(upper))
    }
    @Test fun realGlobalCmdStockReaderKeepsPayloadBytesStatusAndOriginalKey() {
        for(operation in OperationStockSources.usageOperations) {
            val entry=f.preparation(operation);val owner=f.owner(entry);val id=entry.getString("submissionId");val values=f.values(entry)
            val payload=JSONObject().put("kind","stock").put("operation",operation.removePrefix("stock_")).put("project_id",values.getString("project_id").uppercase()).put("source_location_id",values.getString("source_location_id")).put("lot_id",values.getString("lot_id")).put("quantity","01.230000").put("reason"," Keep old padding 😀 ").put("idempotency_key",id).toString(2)
            val key="$owner:cmd_stock:$id";val value=JSONObject().put("token",f.claim).put("error","Existing retry status").put("body",JSONObject().put("scope",owner).put("kind","cmd_stock").put("id",id).put("fields",JSONObject().put("payload",payload)))
            val original=OperationStockLegacyEdits.original(owner,key,value);assertEquals(key,original.key);assertEquals(id,original.id);assertEquals(payload,original.payload);assertEquals(f.identity(entry).projectId,original.projectId);f.same(value,original.raw);assertEquals("Existing retry status",original.raw.getString("error"));assertFalse(PhoneForms.legacyCommandAllowed("cmd_stock",true));assertFalse(PhoneForms.legacyCommandAllowed("cmd_stock",false))
            val changed=f.copy(value);changed.getJSONObject("body").put("id",f.request);assertThrows(Exception::class.java) {OperationStockLegacyEdits.original(owner,key,changed)}
            val mismatch=JSONObject(payload).put("idempotency_key",f.request);val wrong=f.copy(value);wrong.getJSONObject("body").getJSONObject("fields").put("payload",mismatch.toString());assertThrows(Exception::class.java) {OperationStockLegacyEdits.original(owner,key,wrong)}
        }
    }
    @Test fun genericQueueMutationCannotInventReplaceDeleteOrReplayTypedStock() {
        val pending=f.pending();val changed=f.copy(pending.row).put("label","Changed");assertThrows(Exception::class.java) {OperationStockCommands.merge(JSONArray().put(pending.row),JSONArray().put(changed),{true},true)}
        f.same(pending.row,OperationStockCommands.merge(JSONArray().put(pending.row),JSONArray(),{true},true).getJSONObject(0));assertThrows(Exception::class.java) {OperationStockCommands.merge(JSONArray(),JSONArray().put(pending.row),{true},true)}
        assertFalse(DocumentSync.ready(f.copy(pending.row).also {it.remove("operationStock")}))
    }
}
