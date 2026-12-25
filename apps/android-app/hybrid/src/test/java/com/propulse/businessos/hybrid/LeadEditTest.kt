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
class LeadEditTest {
    private val org="22222222-2222-4222-8222-222222222222"
    private val owner="11111111-1111-4111-8111-111111111111:$org"
    private val id="33333333-3333-4333-8333-333333333333"
    private val other="44444444-4444-4444-8444-444444444444"
    private val now=10*OfflineGrant.DAY
    private fun saved():JSONObject {
        val permissions=JSONObject().put("view",true).put("manage",true)
        val lead=JSONObject().put("id",id).put("organization_id",org).put("version",12).put("lifecycle","open")
            .put("name","Synthetic lead").put("phone","9999999999").put("location",JSONObject.NULL).put("notes","Saved note").put("budget_max","10000")
        return JSONObject().put("mobileScope",owner).put("version","a".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
            .put("options",JSONObject().put("module",LeadWorkspaces.PREFIX+id).put("props",JSONObject()
                .put("access",JSONObject().put("leadId",id).put("organizationId",org).put("permissions",permissions))
                .put("details",JSONArray().put(JSONObject().put("id",id).put("data",JSONObject().put("lead",lead).put("permissions",JSONObject(permissions.toString())))))))
    }
    private fun props(data:JSONObject)=data.getJSONObject("options").getJSONObject("props")
    private fun view(data:JSONObject)=props(data).getJSONArray("details").getJSONObject(0).getJSONObject("data")

    @Test fun currentDescriptorContainsOnlyTheFourSupportedFields() {
        val source=saved()
        val edit=requireNotNull(LeadEdit.descriptor(owner,id,12,source,now))
        val fields=edit.getJSONObject("fields")
        assertEquals(setOf("name","phone","location","notes"),fields.keys().asSequence().toSet())
        assertEquals("",fields.getString("location"))
        fields.put("name","Local change")
        assertEquals("Synthetic lead",view(source).getJSONObject("lead").getString("name"))
        assertEquals("10000",view(source).getJSONObject("lead").getString("budget_max"))
    }

    @Test fun revokedArchivedMismatchedAndExpiredRecordsCannotBeEdited() {
        fun reject(change:(JSONObject)->Unit) {val data=saved();change(data);assertNull(LeadEdit.descriptor(owner,id,12,data,now))}
        reject {it.put("mobileScope","$other:$org")}
        reject {it.put("version","invalid")}
        reject {it.put("leaseMs",7*OfflineGrant.DAY)}
        reject {view(it).getJSONObject("lead").put("id",other)}
        reject {view(it).getJSONObject("lead").put("organization_id",other)}
        reject {view(it).getJSONObject("lead").put("version",13)}
        reject {view(it).getJSONObject("lead").put("version","12")}
        reject {view(it).getJSONObject("lead").put("lifecycle","archived")}
        reject {view(it).getJSONObject("permissions").put("manage",false)}
        reject {props(it).getJSONObject("access").getJSONObject("permissions").put("manage",false)}
        reject {props(it).getJSONObject("access").getJSONObject("permissions").put("view",false)}
        assertNull(LeadEdit.descriptor(owner,id,12,saved(),now-1))
        for(age in listOf(OfflineGrant.DAY,2*OfflineGrant.DAY,7*OfflineGrant.DAY))
            assertNull(LeadEdit.descriptor(owner,id,12,saved(),now+age))
    }

    @Test fun recentDescriptorCannotBypassFreshPermissionOrVersion() {
        val current=saved()
        val recent=requireNotNull(LeadEdit.descriptor(owner,id,12,current,now))
        val rows=JSONArray().put(JSONObject().put("edit",recent))
        fun selected()=PhoneForms.editDescriptor("leads",id,12,rows,true,lead={LeadEdit.descriptor(owner,id,12,current,now)}) {error("Wrong record family")}
        assertNotNull(selected())
        view(current).getJSONObject("permissions").put("manage",false)
        assertNull(selected())
        view(current).getJSONObject("permissions").put("manage",true)
        view(current).getJSONObject("lead").put("version",13)
        assertNull(selected())
        assertNull(PhoneForms.editDescriptor("leads",id,12,rows,true,lead={null}) {null})
        assertSame(recent,PhoneForms.editDescriptor("leads",id,12,rows,false,lead={error("Hosted compatibility")}) {null})
    }
}
