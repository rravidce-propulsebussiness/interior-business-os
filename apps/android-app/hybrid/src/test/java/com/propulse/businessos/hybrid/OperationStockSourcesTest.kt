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
class OperationStockSourcesTest {
    private val f=StockFixture
    @Test fun allSharedContextsAndSelectedSourcesMatchWithoutOpeningUnselectedBodies() {
        assertEquals(16,f.entries.size)
        for(entry in f.entries) {
            val context=entry.getJSONObject("context");OperationStockSources.context(context)
            val indexed=f.indexed(entry);val header=RecordStore.moduleHeader(indexed.envelope,false){error("Header opened reference bodies")}
            assertTrue(OperationStockSources.readable(header,f.owner(entry),f.identity(entry).scope,f.now))
            val opened=mutableListOf<String>();val grant=f.grant(entry,opened=opened)
            assertTrue(opened.size in 1..10);assertEquals(opened.distinct().size,opened.size)
            f.same(entry.getJSONObject("review"),grant.review());f.same(entry.getJSONObject("source"),grant.source(f.values(entry)))
            f.same(context,RecordStore.join(indexed.envelope,0,Int.MAX_VALUE,{indexed.bodies.getValue(it)}).getJSONObject("options").getJSONObject("props"))
        }
    }
    @Test fun sparseAbsentAndKnownZeroRemainDifferentCapturedProofs() {
        val absent=f.entries.last();val source=absent.getJSONObject("source");val balance=source.getJSONObject("fragments").getJSONObject("sourceBalance");assertEquals("absent",balance.getString("kind"))
        val corrupt=f.copy(balance);corrupt.getJSONObject("inventory").getJSONObject("body").getJSONArray("knownLocationIds").put(balance.getString("locationId"))
        assertThrows(IllegalArgumentException::class.java) {OperationStockFragments.balanceEvidence(corrupt)}
        val context=f.copy(absent.getJSONObject("context"));val inventory=context.getJSONObject("choices").getJSONArray("balanceInventories").getJSONObject(0)
        inventory.getJSONObject("body").put("knownLocationIds",JSONArray().put("99999999-9999-4999-8999-999999999999"))
        assertThrows(IllegalArgumentException::class.java) {OperationStockSources.context(context)}
    }
    @Test fun incompleteContextAllowsIndependentReadButHasNoWriteReview() {
        val entry=f.preparation();val context=f.copy(entry.getJSONObject("context")).put("authorityContext",JSONObject.NULL).put("bases",JSONArray()).put("choices",OperationStockSources.emptyChoices()).put("reason","Reference inventory is incomplete.")
        context.getJSONObject("access").put("complete",false).put("submit",false)
        val grant=f.grant(entry,context=context);assertFalse(grant.complete);assertFalse(grant.writable);assertNull(grant.review());assertNotNull(grant.seed())
    }
    @Test fun rawReferenceEditsDoNotTurnOldSelectedBodiesIntoNewAuthority() {
        val entry=f.preparation();val raw=f.values(entry);val review=entry.getJSONObject("review");val changed=f.copy(raw).put("lot_id","")
        assertNull(OperationStockSources.compose(f.identity(entry),review,changed))
        val partial=f.grant(entry,changed).review()!!;assertTrue(partial.getJSONObject("fragments").isNull("lot"));assertTrue(partial.getJSONObject("fragments").isNull("sourceBalance"))
        f.same(review,entry.getJSONObject("review"))
    }
    @Test fun mixedAuthorityFragmentsAndUnexpectedRolesFailClosed() {
        val entry=f.preparation();val review=f.copy(entry.getJSONObject("review"));review.getJSONObject("fragments").getJSONObject("lot").put("baseContext","bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb:"+"f".repeat(32))
        assertThrows(IllegalArgumentException::class.java) {OperationStockSources.review(review)}
        val reversal=f.copy(f.preparation(OperationStockSources.REVERSAL).getJSONObject("review"));reversal.getJSONObject("fragments").put("lot",entry.getJSONObject("review").getJSONObject("fragments").getJSONObject("lot"))
        assertThrows(IllegalArgumentException::class.java) {OperationStockSources.review(reversal)}
    }
    @Test fun sourceBodyHashAndExactMetadataMustBelongToItsIndex() {
        val entry=f.preparation();val indexed=f.indexed(entry)
        assertThrows(IllegalArgumentException::class.java) {RecordStore.operationStock(indexed.envelope,f.identity(entry).sourceId,f.values(entry)){key->JSONObject(String(indexed.bodies.getValue(key),Charsets.UTF_8)).put("unexpected",true).toString().toByteArray()}}
    }
}
