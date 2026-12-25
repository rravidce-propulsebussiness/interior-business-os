package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class QuotationDirectoryTest {
    private fun uri(query:String="")=Uri.parse("https://example.org/dashboard/quotations$query")
    private fun id(n:Int)=String.format("%08d-1111-4111-8111-111111111111",n)
    private fun row(n:Int)=JSONObject().put("id",id(n)).put("quotationNumber","Q-%04d".format(n))
        .put("hasIssued",n%2==0).put("issuedShared",n%4==0).put("latest",JSONObject().put("synthetic",n))
    private fun props(count:Int=61)=JSONObject().put("organizationId","org").put("directoryComplete",true)
        .put("sharingAvailable",true).put("records",JSONArray((1..count).map(::row)))

    @Test fun routesAcceptOnlyTheQuotationFilters() {
        for(query in listOf("","?q=Q-00&page=2","?status=shared&page=200","?status=&q=")) {
            assertTrue(query,QuotationDirectory.accepts(uri(query)))
            assertEquals("quotations",ModuleRuntime.module(uri(query),true))
        }
        for(query in listOf("?page=0","?page=201","?page=1&page=2","?page=1x","?status=issued","?q=a&q=b","?q=%00","?q="+"x".repeat(101),"?redirect=other"))
            assertFalse(query,QuotationDirectory.accepts(uri(query)))
        for(path in listOf("/dashboard/%71uotations","/dashboard//quotations","/dashboard/quotations/"))
            assertNull(ModuleRuntime.module(Uri.parse("https://example.org$path"),true))
    }

    @Test fun pageReadsOnlyItsRootRecordsAndKeepsCanonicalMetadata() {
        val data=props(5000).put("finalEntries",JSONArray().put(JSONArray().put("customer").put(id(4999))))
            .put("finalStatusAvailable",true).put("manualByCustomer",JSONObject().put("customer",true))
        val saved=JSONObject().put("options",JSONObject().put("module","quotations").put("props",data))
        val (sealed,bodies)=RecordStore.split("editor:scope:module:quotations",saved)
        val header=RecordStore.moduleHeader(sealed,false){error("Grant header must not read quotation bodies")}
        assertTrue(header.getBoolean("directoryComplete"))
        val target=uri("?page=200")
        val query=DirectoryQuery("quotations",target)
        var reads=0
        val joined=RecordStore.join(sealed,0,Int.MAX_VALUE,{reads++;bodies.getValue(it)},query)
        val selected=requireNotNull(QuotationDirectory.select(joined.getJSONObject("options").getJSONObject("props"),target,query.projectedTotal()))
        assertEquals(25,reads)
        assertEquals(5000,selected.getJSONObject("selection").getInt("total"))
        assertEquals(200,selected.getJSONObject("selection").getInt("page"))
        assertEquals(id(4976),selected.getJSONArray("records").getJSONObject(0).getString("id"))
        assertEquals(id(4999),selected.getJSONArray("finalEntries").getJSONArray(0).getString(1))
        assertTrue(selected.getJSONObject("manualByCustomer").getBoolean("customer"))
    }

    @Test fun sharedFilterUsesLatestIssuedMetadataAndReportsUnavailableState() {
        fun select(available:Boolean):JSONObject {
            val saved=JSONObject().put("options",JSONObject().put("module","quotations").put("props",props().put("sharingAvailable",available)))
            val (sealed,bodies)=RecordStore.split("editor:scope:module:quotations",saved)
            val target=uri("?status=shared")
            val query=DirectoryQuery("quotations",target)
            val joined=RecordStore.join(sealed,0,Int.MAX_VALUE,{bodies.getValue(it)},query)
            return requireNotNull(QuotationDirectory.select(joined.getJSONObject("options").getJSONObject("props"),target,query.projectedTotal()))
        }
        val known=select(true)
        assertEquals(15,known.getJSONObject("selection").getInt("total"))
        assertEquals(id(4),known.getJSONArray("records").getJSONObject(0).getString("id"))
        val unknown=select(false)
        assertEquals(30,unknown.getJSONObject("selection").getInt("total"))
        assertFalse(unknown.getBoolean("sharingAvailable"))
        assertEquals(id(2),unknown.getJSONArray("records").getJSONObject(0).getString("id"))
    }

    @Test fun numberPrefixIsLiteralAndDoesNotSearchCustomerText() {
        val records=JSONArray().put(row(1).put("quotationNumber","Q_%123"))
            .put(row(2).put("quotationNumber","Q-ABC").put("customerId","Q_%"))
        val data=props().put("records",records)
        val selected=requireNotNull(QuotationDirectory.select(data,uri("?q=%20q_%25%20")))
        assertEquals(1,selected.getJSONObject("selection").getInt("total"))
        assertEquals("q_%",selected.getJSONObject("selection").getString("query"))
        assertEquals(id(1),selected.getJSONArray("records").getJSONObject(0).getString("id"))
    }

    @Test fun incompleteOrInconsistentPagesDoNotRender() {
        assertNull(QuotationDirectory.select(props().put("directoryComplete",false),uri()))
        assertEquals(0,QuotationDirectory.select(props(),uri("?page=4"))!!.getJSONArray("records").length())
        assertNull(QuotationDirectory.select(props().put("records",JSONArray().put(row(1)).put(row(1))),uri()))
        assertNull(QuotationDirectory.select(props().put("records",JSONArray().put(row(1).put("id","other"))),uri()))
        assertNull(QuotationDirectory.select(props(5),uri(),60))
        assertNull(QuotationDirectory.select(props(),uri(),5001))
        assertNotNull(QuotationDirectory.select(props(0),uri()))
        assertEquals(0,QuotationDirectory.select(props(0),uri("?page=2"))!!.getJSONArray("records").length())
    }
}
