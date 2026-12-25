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
class OperationSnagBudgetTest {
    private val f=SnagFixture
    @Test fun aLargeHistoricalRowKeepsExactOriginalsAndIndependentRawEditsInBoundedFallback() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val context=e.getJSONObject("context");val description=" ".repeat(550000)+"Historical snag description";context.getJSONArray("records").getJSONObject(0).getJSONObject("record").put("description",description)
        assertTrue(OperationPlanSnapshots.compactBytes(context)<OperationSnagSources.MAX_CONTEXT_BYTES)
        val raw=f.raw(e,review=false);val grant=f.grant(e);val next=OperationSnagDrafts.review(f.storage(e),raw,grant,OperationSnagCommands.Evidence(),OperationSnagDrafts.token(f.storage(e),raw,grant,OperationSnagCommands.Evidence()),checkNotNull(grant.review()))
        val shown=OperationSnagDrafts.view(f.storage(e),next.data,grant,OperationSnagCommands.Evidence());assertTrue(OperationSnagBudget.fits(shown));assertEquals(OperationSnagBudget.MESSAGE,shown.getString("message"));assertTrue(shown.getBoolean("canSave"))
        for(flag in listOf("canReview","canSubmit","canStartCurrent","canStartFresh"))assertFalse(flag,shown.getBoolean(flag))
        for(field in listOf("currentReview","currentSource","currentTarget","currentValues"))assertTrue(field,shown.isNull(field))
        assertEquals(description,shown.getJSONObject("source").getJSONObject("record").getString("description"));f.same(next.data.getJSONObject("slot").getJSONObject("review"),shown.getJSONObject("review"))
        val values=f.values(e).put("assigned_to","unfinished reference");val saved=OperationSnagDrafts.save(f.storage(e),next.data,grant,OperationSnagCommands.Evidence(),shown.getString("token"),values);f.same(values,saved.getJSONObject("slot").getJSONObject("values"));f.same(shown.getJSONObject("review"),saved.getJSONObject("slot").getJSONObject("review"))
    }
    @Test fun historicalNotesTooLargeForRawSeedingRemainReadableWithoutTruncation() {
        val e=f.preparation("snag_in_progress");val context=e.getJSONObject("context");val notes="x".repeat(40000);context.getJSONArray("records").getJSONObject(0).getJSONObject("record").put("resolution",notes)
        val grant=f.grant(e);assertNull(grant.seed());assertEquals(notes,checkNotNull(grant.record()).getString("resolution"));assertNotNull(grant.review())
        val shown=OperationSnagDrafts.view(f.storage(e),f.empty(e),grant,OperationSnagCommands.Evidence());assertTrue(shown.isNull("currentValues"));assertFalse(shown.getBoolean("canStartCurrent"));assertFalse(shown.getBoolean("canSubmit"));assertEquals(notes,shown.getJSONObject("currentReview").getJSONObject("record").getString("resolution"))
    }
    @Test fun historyPageDoesNotConsumeTheFirstCandidateThatWouldExceedItsEnvelope() {
        val item=JSONObject().put("raw","x".repeat(1100000));val items=JSONArray();fun envelope(rows:JSONArray)=JSONObject().put("supported",true).put("history",JSONObject().put("items",rows).put("nextCursor","4"))
        assertTrue(OperationSnagBudget.append(items,item,::envelope));assertFalse(OperationSnagBudget.append(items,item,::envelope));assertEquals(1,items.length());assertTrue(OperationSnagBudget.append(JSONArray(),item,::envelope))
        assertThrows(Exception::class.java) {OperationSnagBudget.append(JSONArray(),JSONObject().put("raw","x".repeat(OperationSnagSources.MAX_RETAINED_BYTES.toInt())),::envelope)}
    }
    @Test fun anOversizedRawEditRejectsBeforeReplacingAnyPreviousBytes() {
        val e=f.preparation();val data=f.raw(e,review=false);val before=JsonUtf8.text(data);val grant=f.grant(e)
        assertThrows(Exception::class.java) {OperationSnagDrafts.save(f.storage(e),data,grant,OperationSnagCommands.Evidence(),OperationSnagDrafts.token(f.storage(e),data,grant,OperationSnagCommands.Evidence()),f.values(e).put("title","x".repeat(32769)))}
        assertEquals(before,JsonUtf8.text(data))
    }
    @Test fun aPreviouslyCapturedLargeOriginalHoldsAnUndisplayableReceiptWithoutLosingLookup() {
        val e=f.preparation(OperationSnagSources.ASSIGN);val pending=f.pending(e);val text=" ".repeat(705000)+"Historical description";val slot=pending.data.getJSONObject("slot")
        // This models an already retained queue, not admission of a new review
        // whose current editable projection exceeds the phone's reply bound.
        for(field in listOf("source","review"))slot.getJSONObject(field).getJSONObject("record").put("description",text)
        e.getJSONObject("context").getJSONArray("records").getJSONObject(0).getJSONObject("record").put("description",text)
        e.getJSONObject("receipt").getJSONObject("result").getJSONObject("record").put("description",text)
        val key=pending.row.getString("key");OperationSnagDrafts.originalSlot(pending.data);assertTrue(OperationSnagBudget.fits(pending.data));assertTrue(OperationSnagBudget.fits(e.getJSONObject("receipt")))
        val sent=OperationSnagDrafts.claim(pending.data,pending.queue,key,f.claim,f.grant(e),observed=OperationSnagCommands.Evidence());assertTrue(sent.claimed);val before=checkNotNull(OperationSnagDrafts.originalSlot(sent.data));val held=OperationSnagDrafts.resolve(sent.data,sent.queue,key,f.claim,e.getJSONObject("receipt"))
        assertFalse(held.acknowledged);assertTrue(held.capacityHold);assertEquals("review",held.row.getString("state"));assertFalse(held.row.has("receipt"));assertFalse(held.row.has("remote"));assertTrue(OperationSnagDrafts.receiptReady(held.row));assertFalse(OperationSnagCancellation.neverDispatched(held.data,held.row))
        val kept=checkNotNull(OperationSnagDrafts.originalSlot(held.data));for(field in listOf("target","source","review","values","epoch"))f.same(before.get(field),kept.get(field));assertEquals(key,kept.getJSONObject("submission").getString("key"))
        val shown=OperationSnagDrafts.view(f.storage(e),held.data,f.grant(e),OperationSnagCommands.Evidence());assertTrue(OperationSnagBudget.fits(shown));assertEquals(OperationSnagBudget.RECEIPT_MESSAGE,shown.getString("message"))
        val stamps=f.stamps(e,held.data,authorityMenu=f.otherMenu);val ref=ProtectedOriginals.Snag(f.menu,f.identity(e));val ticket=ProtectedOriginals.prepareReceipt(ref,held.data,held.queue,key,stamps,f.otherMenu);val retry=ProtectedOriginals.reconcile(ref,held.data,held.queue,key,ticket.getString("receiptProof"),e.getJSONObject("receipt"),stamps,f.otherMenu)
        assertFalse(retry.acknowledged);assertFalse(retry.capacityHold);f.same(held.data,retry.data);f.same(held.queue,retry.queue);assertTrue(ProtectedOriginals.inspect(ref,held.data,held.queue).getBoolean("canCheckReceipt"))
    }
}
