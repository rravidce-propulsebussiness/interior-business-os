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
@Config(sdk=[34], application=Application::class)
class LeadQuotationTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val owner="user:org"
    private val now=10*OfflineGrant.DAY
    private val directory=JSONObject().put("mobileScope",owner).put("module","leads")
        .put("verified",now-5).put("leaseMs",7*OfflineGrant.DAY).put("directoryComplete",true)
    private val lead=JSONObject().put("id",id).put("organization_id","org").put("name","Example")
        .put("notes","Never project").put("requirements",JSONObject().put("private","Synthetic"))
    private val rights=JSONObject().put("view",true).put("quote",true)
    private val defaults=JSONObject().put("industryKey","construction").put("floorCount",2)
    private val props=JSONObject().put("lead",lead).put("permissions",rights).put("category","construction")
        .put("quoteDefaults",defaults)
    private val detail=JSONObject().put("module",LeadWorkspaces.PREFIX+id).put("version","a".repeat(64))
        .put("verified",now-10).put("expires",now+100).put("props",props)
    private val rows=JSONArray()
    private val options=JSONObject().put("leads",rows)
        .put("industries",JSONArray().put(JSONObject().put("key","construction")))
    private fun append()=LeadQuotation.append(options,id,owner,directory,detail,now)

    @Test fun selectedFieldsOnlyAndShorterDeadline() {
        val source=requireNotNull(append())
        assertEquals(now-5,source.issued)
        assertEquals(now+100,source.expires)
        val selected=rows.getJSONObject(0)
        assertEquals(2,selected.getInt("floorCount"))
        assertEquals("Example",selected.getString("name"))
        assertFalse(selected.has("notes"))
        assertFalse(selected.has("requirements"))
        assertFalse(selected.has("organization_id"))
    }

    @Test fun expiredDetailOrDirectoryNeverExtendsTheOtherGrant() {
        detail.put("expires",now)
        assertNull(append())
        detail.put("expires",now+OfflineGrant.DAY)
        assertNull(append())
        detail.put("expires",now+100)
        directory.put("leaseMs",5L)
        assertNull(append())
        directory.put("leaseMs",25L)
        assertEquals(now+20,requireNotNull(append()).expires)
        assertEquals(1,rows.length())
    }

    @Test fun revokedAccessWrongTenantAndUnsupportedServiceNeverProject() {
        for (flag in listOf("view","quote")) {
            rights.put(flag,false)
            assertNull(append())
            rights.put(flag,true)
        }
        directory.put("mobileScope","another:org")
        assertNull(append())
        directory.put("mobileScope",owner)
        lead.put("organization_id","another")
        assertNull(append())
        lead.put("organization_id","org").put("id","other")
        assertNull(append())
        lead.put("id",id)
        defaults.put("industryKey","interior")
        assertNull(append())
        props.put("category","interior")
        assertNull(append())
        props.remove("quoteDefaults")
        assertNull(append())
        assertEquals(0,rows.length())
    }
}
