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
class OperationStockBudgetTest {
    private val f=StockFixture
    @Test fun boundedFallbackPreservesLargeOriginalAndAllowsOnlyRawEdits() {
        val entry=f.preparation();val context=f.copy(entry.getJSONObject("context"));val area=context.getJSONObject("choices").getJSONArray("areas").getJSONObject(0);val label=" ".repeat(450000)+"Historical area";area.getJSONObject("body").put("name",label)
        assertTrue(OperationPlanSnapshots.compactBytes(context)<OperationStockSources.MAX_CONTEXT_BYTES)
        val values=f.values(entry).put("area_id",area.getJSONObject("proof").getString("id"));val data=f.raw(entry,values,false);val grant=f.grant(entry,values,context)
        val reviewed=OperationStockDrafts.review(f.storage(entry),data,grant,OperationStockCommands.Evidence(),OperationStockDrafts.token(f.storage(entry),data,grant,OperationStockCommands.Evidence()),grant.review()!!)
        val shown=OperationStockDrafts.view(f.storage(entry),reviewed.data,grant,OperationStockCommands.Evidence());assertTrue(OperationStockBudget.fits(shown));assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canReview"));assertFalse(shown.getBoolean("canSubmit"));assertEquals(OperationStockBudget.MESSAGE,shown.getString("message"));assertTrue(shown.isNull("currentReview"));assertTrue(shown.isNull("currentSource"));assertTrue(shown.isNull("currentTarget"))
        for(category in OperationStockFragments.categories)assertTrue(shown.getJSONObject("currentChoices").isNull(category))
        assertEquals(label,shown.getJSONObject("review").getJSONObject("fragments").getJSONObject("area").getJSONObject("body").getString("name"));f.same(reviewed.data.getJSONObject("slot").getJSONObject("source"),shown.getJSONObject("source"))
        val raw=f.copy(values).put("reason"," Raw edit under bounded current projection ");val saved=OperationStockDrafts.save(f.storage(entry),reviewed.data,grant,OperationStockCommands.Evidence(),shown.getString("token"),raw);f.same(raw,saved.getJSONObject("slot").getJSONObject("values"));f.same(shown.getJSONObject("review"),saved.getJSONObject("slot").getJSONObject("review"))
    }
    @Test fun historyPaginationDoesNotConsumeAnItemThatCannotFitThePage() {
        val item=JSONObject().put("raw","x".repeat(1100000));val items=JSONArray();fun envelope(rows:JSONArray)=JSONObject().put("supported",true).put("history",JSONObject().put("items",rows).put("nextCursor","4"))
        assertTrue(OperationStockBudget.append(items,item,::envelope));assertFalse(OperationStockBudget.append(items,item,::envelope));assertEquals(1,items.length())
        val next=JSONArray();assertTrue(OperationStockBudget.append(next,item,::envelope));assertEquals(1,next.length())
        assertThrows(Exception::class.java) {OperationStockBudget.append(JSONArray(),JSONObject().put("raw","x".repeat(OperationStockSources.MAX_RETAINED_BYTES.toInt())),::envelope)}
    }
    @Test fun oversizeOriginalFailsBeforeReplacingItsPreviousRawBytes() {
        val entry=f.preparation();val data=f.raw(entry,review=false);val before=JsonUtf8.text(data);val raw=f.values(entry).put("reason","x".repeat(32769));val grant=f.grant(entry)
        assertThrows(Exception::class.java) {OperationStockDrafts.save(f.storage(entry),data,grant,OperationStockCommands.Evidence(),OperationStockDrafts.token(f.storage(entry),data,grant,OperationStockCommands.Evidence()),raw)}
        assertEquals(before,JsonUtf8.text(data));assertThrows(Exception::class.java) {OperationStockBudget.requireFits(JSONObject().put("receipt","x".repeat(OperationStockSources.MAX_RETAINED_BYTES.toInt())))}
    }
    private fun largeReceipt(areaPadding:Int,businessPadding:Int):Pair<JSONObject,OperationStockDrafts.Submission> {
        val entry=f.preparation();val context=entry.getJSONObject("context");val area=context.getJSONObject("choices").getJSONArray("areas").getJSONObject(0);area.getJSONObject("body").put("name"," ".repeat(areaPadding)+"Historical area")
        val receipt=entry.getJSONObject("receipt");val result=receipt.getJSONObject("result");val witness=result.getJSONObject("documentWitness");val inputs=JSONObject(witness.getString("inputsText"));val business=" ".repeat(businessPadding)+"Historical company";inputs.getJSONObject("header").getJSONObject("business").put("name",business);witness.put("inputsText",inputs.toString())
        result.getJSONObject("record").getJSONObject("document_snapshot").getJSONObject("business").put("name",business)
        val commitment=result.getJSONObject("documentCommitment").put("sha256",LocalWork.digest("operation-stock-document-v1\n"+witness.getString("nonce")+"\n"+witness.getString("inputsText")))
        for(base in OperationStockFragments.rows(context.getJSONArray("bases")))if(base.getString("operation")==f.identity(entry).operation)base.put("documentCommitment",f.copy(commitment))
        entry.getJSONObject("values").put("area_id",area.getJSONObject("proof").getString("id"));result.getJSONObject("record").put("area_id",area.getJSONObject("proof").getString("id"))
        val pending=f.pending(entry);for(field in listOf("operation","projectId","target","values"))receipt.put(field,pending.row.getJSONObject("input").get(field))
        return entry to pending
    }
    @Test fun oversizedCombinedReceiptBecomesExplicitHoldWithoutChangingTheSubmittedOriginal() {
        val (entry,pending)=largeReceipt(350000,700000);val receipt=entry.getJSONObject("receipt")
        assertTrue(OperationStockCommands.receipt(f.owner(entry),pending.row.getJSONObject("input"),entry.getString("submissionId"),receipt,pending.data.getJSONObject("slot").getJSONObject("source")))
        assertTrue(OperationStockBudget.fits(receipt));val sent=OperationStockDrafts.claim(pending.data,pending.queue,entry.getString("submissionId"),f.claim,f.grant(entry));assertTrue(sent.claimed)
        val original=OperationStockDrafts.originalSlot(sent.data)!!;val held=OperationStockDrafts.resolve(sent.data,sent.queue,entry.getString("submissionId"),f.claim,receipt)
        assertFalse(held.acknowledged);assertTrue(held.capacityHold);assertEquals("review",held.row.getString("state"));assertFalse(held.row.has("receipt"));assertFalse(held.row.has("remote"));assertTrue(OperationStockDrafts.receiptReady(held.row));assertFalse(OperationStockCancellation.neverDispatched(held.data,held.row))
        val kept=OperationStockDrafts.originalSlot(held.data)!!;for(field in listOf("target","source","review","values","epoch"))f.same(original.get(field),kept.get(field));assertEquals(original.getJSONObject("submission").getString("key"),kept.getJSONObject("submission").getString("key"))
        assertEquals(OperationStockBudget.RECEIPT_MESSAGE,OperationStockDrafts.view(f.storage(entry),held.data,f.grant(entry),OperationStockCommands.Evidence()).getString("message"))
        val stamps=f.stamps(entry,held.data,authorityMenu=f.otherMenu);val ref=ProtectedOriginals.Stock(f.menu,f.identity(entry));val ticket=ProtectedOriginals.prepareReceipt(ref,held.data,held.queue,entry.getString("submissionId"),stamps,f.otherMenu)
        val again=ProtectedOriginals.reconcile(ref,held.data,held.queue,entry.getString("submissionId"),ticket.getString("receiptProof"),receipt,stamps,f.otherMenu)
        assertFalse(again.acknowledged);assertFalse(again.capacityHold);f.same(held.data,again.data);f.same(held.queue,again.queue);assertTrue(ProtectedOriginals.inspect(ref,held.data,held.queue).getBoolean("canCheckReceipt"))
    }

    @Test fun confirmationDerivesAcknowledgementFromOneValidatedImmutableDoneSlot() {
        val (entry,pending)=largeReceipt(250000,400000);val receipt=entry.getJSONObject("receipt");val key=entry.getString("submissionId");val sent=OperationStockDrafts.claim(pending.data,pending.queue,key,f.claim,f.grant(entry))
        val candidate=f.copy(sent.data);val original=candidate.getJSONObject("slot");original.getJSONObject("submission").put("phase","done").put("receipt",f.copy(receipt));candidate.put("acknowledgement",JSONObject().put("receipt",f.copy(receipt)).put("source",f.copy(original.getJSONObject("source"))))
        assertTrue(OperationStockBudget.fits(receipt));assertTrue(OperationStockBudget.fits(original));assertFalse(OperationStockBudget.fits(candidate))
        val done=OperationStockDrafts.resolve(sent.data,sent.queue,key,f.claim,receipt);assertTrue(done.acknowledged);assertFalse(done.capacityHold);assertTrue(OperationStockBudget.fits(done.data));assertFalse(done.data.has("acknowledgement"));f.same(receipt,done.row.getJSONObject("receipt"));f.same(receipt,done.data.getJSONObject("slot").getJSONObject("submission").getJSONObject("receipt"))
        for(field in listOf("target","source","review","values","epoch"))f.same(sent.data.getJSONObject("slot").get(field),done.data.getJSONObject("slot").get(field))
        val target=OperationStockCommands.target(done.row);assertTrue(OperationStockDrafts.acknowledged(done.data,target));assertTrue(OperationStockDrafts.evidence(done.data,JSONObject(),target).acknowledged)
        val changed=f.copy(done.data);changed.getJSONObject("slot").getJSONObject("submission").getJSONObject("receipt").getJSONObject("result").getJSONObject("record").put("version",2)
        assertThrows(Exception::class.java) {OperationStockDrafts.acknowledged(changed,target)}
    }

    @Test fun nearContextLimitKeepsRawSavedAndRejectsUndisplayableReferenceCapture() {
        val entry=f.preparation();val context=f.copy(entry.getJSONObject("context"));val area=context.getJSONObject("choices").getJSONArray("areas").getJSONObject(0);area.getJSONObject("body").put("name"," ".repeat(900000)+"Historical area")
        assertTrue(OperationPlanSnapshots.compactBytes(context) in 900000..OperationStockSources.MAX_CONTEXT_BYTES)
        val values=f.values(entry).put("area_id",area.getJSONObject("proof").getString("id"));val data=f.raw(entry,values,false);val before=JsonUtf8.text(data);val grant=f.grant(entry,values,context)
        val shown=OperationStockDrafts.view(f.storage(entry),data,grant,OperationStockCommands.Evidence());assertTrue(shown.getBoolean("canSave"));assertFalse(shown.getBoolean("canReview"));assertFalse(shown.getBoolean("canSubmit"));assertTrue(shown.isNull("currentReview"));f.same(values,shown.getJSONObject("values"))
        assertThrows(Exception::class.java) {OperationStockDrafts.review(f.storage(entry),data,grant,OperationStockCommands.Evidence(),shown.getString("token"),grant.review()!!)}
        assertEquals(before,JsonUtf8.text(data));val updated=f.copy(values).put("reason"," Preserve independent raw input ");val saved=OperationStockDrafts.save(f.storage(entry),data,grant,OperationStockCommands.Evidence(),shown.getString("token"),updated);f.same(updated,saved.getJSONObject("slot").getJSONObject("values"));assertTrue(saved.getJSONObject("slot").isNull("review"))
    }

}
