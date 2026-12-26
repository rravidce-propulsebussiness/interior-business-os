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
class ContactDraftsTest {
    private val org="22222222-2222-4222-8222-222222222222"
    private val owner="11111111-1111-4111-8111-111111111111:$org"
    private val lead="33333333-3333-4333-8333-333333333333"
    private val id="44444444-4444-4444-8444-444444444444"
    private val menu="a".repeat(64)
    private val start=10*OfflineGrant.DAY
    private fun draft()=JSONObject().put("key",id).put("leadId",lead).put("industryKey","")
        .put("data",JSONObject().put("clientName","Saved client").put("phone","123456").put("email","")
            .put("location","Saved location").put("plotSize","").put("projectType","Residential").put("notes","Unsubmitted contact notes"))
    private fun quote()=JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",start)
        .put("leaseMs",7*OfflineGrant.DAY).put("options",JSONObject().put("canPrepareWithoutLead",false)
            .put("leads",JSONArray().put(JSONObject().put("id",lead))).put("industries",JSONArray().put(JSONObject().put("key","construction"))))
    private fun detail()=JSONObject().put("module",LeadWorkspaces.PREFIX+lead).put("mobileScope",owner)
        .put("version","c".repeat(64)).put("verified",start).put("leaseMs",OfflineGrant.DAY)
        .put("leadAccess",JSONObject().put("leadId",lead).put("organizationId",org)
            .put("permissions",JSONObject().put("view",true).put("quote",true)))
    private fun allows(draft:JSONObject,quote:JSONObject=quote(),detail:JSONObject=detail(),now:Long=start,
                       member:Boolean=true,historical:Boolean=false)=ContactDrafts.allowed(draft,owner,now,quote,{member},{detail},historical)

    @Test fun mountedTokensRejectReplacementEvenWhenQueueVersionIsUnchanged() {
        val key=EditorRecovery.store(owner,menu)
        val original=JSONObject().put("version",4)
        val token=ContactDrafts.token(key,original)
        val first=ContactDrafts.write(key,original,draft(),token)
        assertEquals(4,first.getInt("version"))
        assertFalse(original.has("contactDraft"))
        assertNotEquals(token,ContactDrafts.token(key,first))
        val next=draft().apply {getJSONObject("data").put("notes","A newer form saved these notes")}
        val saved=ContactDrafts.write(key,first,next,ContactDrafts.token(key,first))
        assertThrows(IllegalArgumentException::class.java) {ContactDrafts.write(key,saved,draft(),token)}
        assertEquals("A newer form saved these notes",saved.getJSONObject("contactDraft").getJSONObject("data").getString("notes"))
        assertNotEquals(token,ContactDrafts.token(EditorRecovery.store(owner,"d".repeat(64)),original))
        assertNotEquals(token,ContactDrafts.token(EditorRecovery.store("$lead:$org",menu),original))
        assertThrows(IllegalArgumentException::class.java) {
            ContactDrafts.write(key,saved,draft().put("key",lead),ContactDrafts.token(key,saved))
        }
    }

    @Test fun newContactSavesKeepTheSevenDayGrantButHistoricalLeadTextNeedsCurrentDetailCapability() {
        val original=draft()
        assertTrue(allows(original,now=start+2*OfflineGrant.DAY))
        assertFalse(allows(original,now=start+2*OfflineGrant.DAY,historical=true))
        assertTrue(allows(original,historical=true))
        assertFalse(allows(original,member=false))
        assertFalse(allows(original,member=false,historical=true))
        val access=detail()
        access.getJSONObject("leadAccess").getJSONObject("permissions").put("quote",false)
        assertFalse(allows(original,detail=access,historical=true))
        access.getJSONObject("leadAccess").getJSONObject("permissions").put("quote","true")
        assertFalse(allows(original,detail=access,historical=true))
        assertFalse(allows(original,quote=quote().put("mobileScope","$lead:$org")))
        assertFalse(allows(original,now=start+7*OfflineGrant.DAY))
        val removed=quote().apply {getJSONObject("options").put("leads",JSONArray())}
        assertFalse(allows(original,quote=removed))
    }

    @Test fun unfinishedNewTextIsNotAHistoricalLeadlessCapability() {
        val unfinished=draft().put("leadId","")
        assertTrue(allows(unfinished))
        assertFalse(allows(unfinished,historical=true))
        val permitted=quote().apply {getJSONObject("options").put("canPrepareWithoutLead",true)}
        assertTrue(allows(unfinished,quote=permitted,historical=true))
        unfinished.put("industryKey","removed-industry")
        assertFalse(allows(unfinished,quote=permitted,historical=true))
        unfinished.put("industryKey","").put("customerId",id)
        assertFalse(ContactDrafts.valid(unfinished))
    }

    @Test fun switchingToAnAllowedLeadCannotOverwriteTheNowHiddenMountedDraft() {
        val stored=JSONObject().put("contactDraft",draft())
        val before=stored.toString()
        val incoming=draft().put("leadId",id)
        val current=quote().apply {getJSONObject("options").put("leads",JSONArray().put(JSONObject().put("id",id)))}
        fun authorized(value:JSONObject,historical:Boolean)=ContactDrafts.allowed(value,owner,start,current,{it==id},{JSONObject()},historical)
        assertTrue(authorized(incoming,false))
        assertFalse(ContactDrafts.writable(stored,incoming,::authorized))
        assertEquals(before,stored.toString())
        val checked=mutableListOf<String>()
        assertTrue(ContactDrafts.writable(stored,incoming) {value,historical->
            assertFalse(historical)
            checked.add(value.getString("leadId"));true
        })
        assertEquals(listOf(lead,id),checked)
        stored.put("contactRecovered",true)
        assertFalse(ContactDrafts.writable(stored,incoming) {_,historical-> !historical})
    }

    @Test fun onlyValidatedContactCreationCanConsumeTheContactSlot() {
        val key=EditorRecovery.store(owner,menu)
        val store=JSONObject().put("contactDraft",draft()).put("contactRecovered",true)
        val token=ContactDrafts.token(key,store)
        val row=JSONObject().put("key",id).put("kind","record").put("state","draft").put("input",JSONObject())
        val before=store.toString()
        assertThrows(IllegalArgumentException::class.java) {ContactDrafts.consume(store,JSONArray().put(row),null)}
        assertEquals(before,store.toString())
        row.put("kind","quote").put("input",JSONObject(draft().getJSONObject("data").toString()).put("leadId",lead))
        assertThrows(IllegalArgumentException::class.java) {ContactDrafts.consume(store,JSONArray().put(row),null)}
        assertEquals(before,store.toString())
        ContactDrafts.consume(store,JSONArray().put(JSONObject().put("key",lead)),null)
        assertEquals(before,store.toString())
        val created=ContactDrafts.creation(key,store,row,token)
        ContactDrafts.consume(store,JSONArray().put(row),created)
        assertFalse(store.has("contactDraft"));assertFalse(store.has("contactRecovered"))
        assertNotEquals(token,ContactDrafts.token(key,store))
        assertFalse(store.has("rows"))
    }

    @Test fun creationRequiresTheCurrentTokenAndExactlyTheReviewedContactValues() {
        val key=EditorRecovery.store(owner,menu)
        val store=JSONObject().put("contactDraft",draft())
        val token=ContactDrafts.token(key,store)
        val row=JSONObject().put("key",id).put("kind","quote").put("state","draft")
            .put("input",JSONObject(draft().getJSONObject("data").toString()).put("leadId",lead).put("currency","INR"))
        assertEquals(id,ContactDrafts.creation(key,store,row,token).getString("key"))
        assertFalse(store.has("rows"))
        val replaced=ContactDrafts.rotate(JSONObject(store.toString()))
        assertThrows(IllegalArgumentException::class.java) {ContactDrafts.creation(key,replaced,row,token)}
        row.getJSONObject("input").put("notes","Different form contents")
        assertThrows(IllegalArgumentException::class.java) {ContactDrafts.creation(key,store,row,token)}
        val queued=JSONObject(store.toString()).put("rows",JSONArray().put(row))
        assertThrows(IllegalArgumentException::class.java) {ContactDrafts.write(key,queued,draft(),ContactDrafts.token(key,queued))}
    }
}
