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
class CompanySettingsCancellationTest {
    private val f=SettingsFixture
    @Test fun onlyAnExactNeverDispatchedOriginalCanBeCancelledAndItsArchiveRemainsVerifiableAfterLaterWrites() {
        val pending=f.pending();val held=CompanySettingsDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant(f.target(version=4)))
        val stamps=f.stamps(held.data,true);val shown=CompanySettingsCancellation.inspect(held.data,held.row,stamps);assertTrue(shown.getBoolean("canCancel"))
        val plan=CompanySettingsCancellation.cancel(held.data,held.queue,f.operation,shown.getString("token"),f.request,stamps)
        assertEquals("cancelled",plan.reply.getString("status"));assertEquals(f.operation,plan.reply.getString("key"));assertEquals("company",plan.reply.getString("sourceKey"));assertFalse(plan.data.has("slot"));assertEquals(0,plan.queue.getJSONArray("rows").length())
        assertTrue(CompanySettingsCancellation.available(plan.queue));assertTrue(CompanySettingsDrafts.available(plan.queue));assertTrue(CompanySettingsCancellation.retired(plan.queue,f.operation))
        val later=f.copy(plan.data).put("acknowledgedVersion",10).put("acknowledgedContext",f.target().context)
        f.same(plan.reply,CompanySettingsCancellation.terminal(later,plan.queue,f.operation,plan.archive))
        val raw=JSONObject(plan.archive.getString("raw"));f.same(held.data.getJSONObject("slot"),raw)
        assertEquals("cancelled",CompanySettingsDrafts.historyItem(later,plan.archiveId,later.getJSONObject("archives").getJSONObject(plan.archiveId),plan.archive).getString("status"))
    }
    @Test fun AnyAttemptUnknownMarkerOrContradictoryReceiptPermanentlyPreventsLocalCancellation() {
        val pending=f.pending()
        for(row in listOf(f.copy(pending.row).put("claim",JSONObject.NULL),f.copy(pending.row).put("receipt",JSONObject.NULL),f.copy(pending.row).put("unknownAttempt",false),
            f.copy(pending.row).apply {getJSONObject("companySettings").put("receiptVersion",JSONObject.NULL)},f.copy(pending.row).put("state","sending")))assertFalse(CompanySettingsCancellation.neverDispatched(pending.data,row))
        val sent=CompanySettingsDrafts.claim(pending.data,pending.queue,f.operation,f.claim,f.grant());val uncertain=CompanySettingsDrafts.resolve(sent.data,sent.queue,f.operation,f.claim,JSONObject())
        assertFalse(CompanySettingsCancellation.inspect(uncertain.data,uncertain.row,f.stamps(uncertain.data,true)).getBoolean("canCancel"))
        assertThrows(Exception::class.java){CompanySettingsCancellation.cancel(uncertain.data,uncertain.queue,f.operation,CompanySettingsCancellation.inspect(uncertain.data,uncertain.row,f.stamps(uncertain.data,true)).getString("token"),f.request,f.stamps(uncertain.data,true))}
    }
    @Test fun changedAuthorityQueueOrOriginalStopsStaleCancellationAndAllOtherRowsRemainExact() {
        val pending=f.pending();val another=JSONObject().put("key",f.claim).put("kind","crm").put("state","review").put("input",JSONObject().put("raw","Preserve another original"))
        val queue=f.copy(pending.queue).put("rows",JSONArray().put(another).put(pending.row)).put("contactDraft",JSONObject().put("name","Keep contact"))
        val stamps=f.stamps(pending.data,true);val shown=CompanySettingsCancellation.inspect(pending.data,pending.row,stamps)
        assertThrows(Exception::class.java){CompanySettingsCancellation.cancel(pending.data,queue,f.operation,shown.getString("token"),f.request,stamps+mapOf(f.moduleKey to "f".repeat(64)))}
        val plan=CompanySettingsCancellation.cancel(pending.data,queue,f.operation,shown.getString("token"),f.request,stamps)
        f.same(another,plan.queue.getJSONArray("rows").getJSONObject(0));assertEquals("Keep contact",plan.queue.getJSONObject("contactDraft").getString("name"))
        val corrupt=f.copy(plan.archive);corrupt.getJSONObject("cancellation").put("queueRaw",f.copy(pending.row).put("label","Changed original").toString())
        assertThrows(Exception::class.java){CompanySettingsCancellation.terminal(plan.data,plan.queue,f.operation,corrupt)}
    }
}
