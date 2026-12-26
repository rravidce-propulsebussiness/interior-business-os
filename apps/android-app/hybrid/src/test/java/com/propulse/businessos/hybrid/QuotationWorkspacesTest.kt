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
class QuotationWorkspacesTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val root="22222222-2222-4222-8222-222222222222"
    private val issued="33333333-3333-4333-8333-333333333333"
    private val owner="44444444-4444-4444-8444-444444444444:55555555-5555-4555-8555-555555555555"
    private val start=10*OfflineGrant.DAY
    private fun uri(query:String="")=Uri.parse("https://example.org/dashboard/quotations/$id/studio$query")
    private fun permissions()=JSONObject().put("view",true).put("edit",true).put("price",true)
        .put("share",false).put("create",false).put("discount",false)
    private fun access()=JSONObject().put("revisionId",id).put("quotationId",root)
        .put("organizationId",owner.substringAfter(':')).put("revisionVersion",3).put("revisionStatus","draft").put("permissions",permissions())
    private fun header()=JSONObject().put("module",QuotationWorkspaces.PREFIX+id).put("mobileScope",owner)
        .put("version","a".repeat(64)).put("verified",start).put("leaseMs",OfflineGrant.DAY).put("quotationAccess",access())
    private fun props()=JSONObject().put("access",access()).put("details",JSONArray().put(JSONObject().put("id",id)
        .put("data",access().put("quoteNumber","Q-123").put("lines",JSONArray()))))
    private fun visible(revision:String,status:String)=JSONObject().put("row",JSONObject().put("id",revision).put("status",status))
        .put("revision",JSONObject().put("id",revision).put("quotation_id",root))
    private fun record()=JSONObject().put("id",root).put("quotationNumber","Q-123").put("hasIssued",true).put("issuedShared",true)
        .put("latest",visible(id,"draft")).put("issued",visible(issued,"issued"))

    @Test fun onlyCanonicalSavedStudioRoutesAreLocal() {
        for(query in listOf("","?mode=custom&step=quote","?mode=pdf&step=files","?step=payments&floors=8&package=$root"))
            assertEquals(QuotationWorkspaces.PREFIX+id,ModuleRuntime.module(uri(query),true))
        for(query in listOf("?step=preview","?mode=unknown","?floors=0","?floors=9","?floors=1&floors=2","?package=foreign","?edit=true"))
            assertNull(QuotationWorkspaces.module(uri(query)))
        for(path in listOf("/dashboard/quotations/$id","/dashboard/quotations/$id/studio/","/dashboard/%71uotations/$id/studio","/dashboard/quotations/%31${id.substring(1)}/studio"))
            assertNull(QuotationWorkspaces.module(Uri.parse("https://example.org$path")))
    }

    @Test fun exactDetailAndHeaderPermissionsMustAgree() {
        assertNotNull(QuotationWorkspaces.select(props(),uri()))
        assertTrue(QuotationWorkspaces.permits(header(),uri(),owner))
        assertFalse(QuotationWorkspaces.permits(header(),uri(),"other"))
        fun reject(change:(JSONObject)->Unit) {val value=props();change(value);assertNull(QuotationWorkspaces.select(value,uri()))}
        reject {it.getJSONObject("access").put("quotationId",issued)}
        reject {it.getJSONObject("access").put("revisionVersion",4)}
        reject {it.getJSONObject("access").put("organizationId","other")}
        reject {it.getJSONObject("access").getJSONObject("permissions").put("price",false)}
        reject {it.getJSONArray("details").getJSONObject(0).put("id",issued)}
        reject {it.getJSONObject("access").getJSONObject("permissions").put("view","true")}
        reject {it.getJSONObject("access").put("revisionStatus","superseded")}
    }

    @Test fun actionMaskIsOptionalForLegacyReadsButStrictAndIdenticalWhenPresent() {
        val legacy=props()
        assertNotNull(QuotationWorkspaces.select(legacy,uri()))
        val mask=JSONObject().put("customBrand",true).put("interiorLine",false).put("interiorPackage",false)
        val current=props()
        current.getJSONObject("access").put("quotationActions",JSONObject(mask.toString()))
        current.getJSONArray("details").getJSONObject(0).getJSONObject("data").put("quotationActions",JSONObject(mask.toString()))
        assertNotNull(QuotationWorkspaces.select(current,uri()))
        val value=header().put("quotationAccess",current.getJSONObject("access"))
        assertTrue(QuotationWorkspaces.permits(value,uri(),owner))
        val envelope=JSONObject().put("options",JSONObject().put("module",QuotationWorkspaces.PREFIX+id).put("props",current))
        val (split,_)=RecordStore.split("editor:scope:module:"+QuotationWorkspaces.PREFIX+id,envelope)
        val projected=RecordStore.moduleHeader(split,false){error("The access projection must not decrypt the saved body")}
        assertEquals(mask.toString(),projected.getJSONObject("quotationAccess").getJSONObject("quotationActions").toString())
        current.getJSONObject("access").getJSONObject("quotationActions").put("customBrand",false)
        assertNull(QuotationWorkspaces.select(current,uri()))
        current.getJSONObject("access").getJSONObject("quotationActions").put("customBrand","true")
        assertFalse(QuotationWorkspaces.permits(value,uri(),owner))
        assertNull(QuotationWorkspaces.select(current,uri()))
        current.getJSONObject("access").remove("quotationActions")
        assertNull(QuotationWorkspaces.select(current,uri()))
    }

    @Test fun encryptedDirectoryInventoryContainsOnlyValidatedCurrentCandidates() {
        val saved=JSONObject().put("options",JSONObject().put("module","quotations").put("props",JSONObject()
            .put("directoryComplete",true).put("records",JSONArray().put(record()))))
        val (sealed,_)=RecordStore.split("editor:scope:module:quotations",saved)
        val header=RecordStore.moduleHeader(sealed,false){error("Membership inventory must not decrypt quotation rows")}
        val ids=header.getJSONArray("directoryRevisionIds")
        assertEquals(2,ids.length());assertEquals(id,ids.getJSONObject(0).getString("id"))
        assertEquals(issued,ids.getJSONObject(1).getString("id"));assertEquals(root,ids.getJSONObject(1).getString("quotationId"))
        assertEquals(listOf(id,issued),QuotationWorkspaces.pending(ids,""))
        assertEquals(listOf(issued,id),QuotationWorkspaces.pending(ids,id))
        val bad=record();bad.getJSONObject("issued").getJSONObject("revision").put("quotation_id",id)
        assertNull(QuotationWorkspaces.index(bad))
        assertThrows(IllegalArgumentException::class.java) {QuotationWorkspaces.inventory(JSONArray().put(bad),false)}
        assertThrows(IllegalArgumentException::class.java) {QuotationWorkspaces.inventory(JSONArray().put(record()).put(record()),false)}
    }

    @Test fun currentVersionAndPricingAreRequiredForNewEditsWhileOldValuesRemainReviewable() {
        val data=header()
        assertTrue(QuotationEdits.allowed(data,owner,id,3,start,true))
        assertFalse(QuotationEdits.allowed(data,owner,id,2,start,true))
        assertTrue(QuotationEdits.allowed(data,owner,id,2,start,true,false))
        assertFalse(QuotationEdits.allowed(data,owner,id,3,start+OfflineGrant.DAY,true))
        data.getJSONObject("quotationAccess").getJSONObject("permissions").put("price",false)
        assertFalse(QuotationEdits.allowed(data,owner,id,3,start,true))
        assertTrue(QuotationEdits.allowed(data,owner,id,3,start,false))
        data.getJSONObject("quotationAccess").put("revisionStatus","issued")
        assertFalse(QuotationEdits.allowed(data,owner,id,3,start,false))
        data.getJSONObject("quotationAccess").put("revisionStatus","draft").getJSONObject("permissions").put("edit",false)
        assertFalse(QuotationEdits.allowed(data,owner,id,3,start,false))
    }

    @Test fun unchangedStaleDraftIsPreservedButItsRewrittenMeasurementNeedsCurrentVersion() {
        val row=JSONObject().put("key",id).put("kind","sft").put("state","draft").put("input",JSONObject()
            .put("id",id).put("version",2).put("input",JSONObject().put("area","100")))
        val prior=JSONArray().put(row)
        QuotationEdits.validateChanges(prior,JSONArray().put(JSONObject(row.toString()))) {_,_->error("An unchanged row is not a new save")}
        val changed=JSONObject(row.toString()).put("state","pending")
        assertThrows(IllegalArgumentException::class.java) {QuotationEdits.validateChanges(prior,JSONArray().put(changed)) {_,version->version==3L}}
        changed.getJSONObject("input").put("version",3)
        QuotationEdits.validateChanges(prior,JSONArray().put(changed)) {target,version->target==id && version==3L}
        changed.getJSONObject("input").put("version","3")
        assertThrows(IllegalArgumentException::class.java) {QuotationEdits.validateChanges(prior,JSONArray().put(changed)) {_,_->true}}
    }

    @Test fun confirmedMeasurementAcknowledgementDoesNotNeedAnAlreadyRefreshedGrant() {
        val sending=JSONObject().put("key",root).put("kind","sft").put("state","sending").put("label","Original measurements")
            .put("input",JSONObject().put("id",id).put("version",3).put("input",JSONObject().put("area","100")))
        val done=JSONObject(sending.toString()).put("state","done").put("remote",id)
            .put("input",JSONObject().put("id",id).put("version",4))
        val prior=JSONArray().put(sending)
        QuotationEdits.validateChanges(prior,JSONArray().put(done)) {_,_->error("Acknowledgement is not a new measurement write")}
        for(change in listOf<(JSONObject)->Unit>(
            {it.getJSONObject("input").put("id",root)},
            {it.getJSONObject("input").put("version",3)},
            {it.getJSONObject("input").put("version",5)},
            {it.getJSONObject("input").put("version","4")},
            {it.put("remote",root)},
            {it.put("label","Unrelated replacement")}
        )) {
            val invalid=JSONObject(done.toString());change(invalid)
            assertThrows(IllegalArgumentException::class.java) {QuotationEdits.validateChanges(prior,JSONArray().put(invalid)) {_,_->true}}
        }
        val pending=JSONObject(sending.toString()).put("state","pending")
        assertThrows(IllegalArgumentException::class.java) {QuotationEdits.validateChanges(JSONArray().put(pending),JSONArray().put(done)) {_,_->false}}
    }

    @Test fun claimingOrReviewingMeasurementsCannotReplaceTheSendingPayload() {
        val pending=JSONObject().put("key",root).put("kind","sft").put("state","pending")
            .put("input",JSONObject().put("id",id).put("version",3).put("input",JSONObject().put("area","100")))
        val sending=JSONObject(pending.toString()).put("state","sending")
        QuotationEdits.validateChanges(JSONArray().put(pending),JSONArray().put(sending)) {target,version->target==id && version==3L}
        val replaced=JSONObject(sending.toString()).apply {getJSONObject("input").getJSONObject("input").put("area","999")}
        assertThrows(IllegalArgumentException::class.java) {QuotationEdits.validateChanges(JSONArray().put(pending),JSONArray().put(replaced)) {_,_->true}}
        replaced.put("state","review")
        assertThrows(IllegalArgumentException::class.java) {QuotationEdits.validateChanges(JSONArray().put(sending),JSONArray().put(replaced)) {_,_->true}}
    }
}
