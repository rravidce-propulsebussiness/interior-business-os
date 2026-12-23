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
class LeadCategoryCommandTest {
    private val org="22222222-2222-4222-8222-222222222222"
    private val owner="11111111-1111-4111-8111-111111111111:$org"
    private val id="33333333-3333-4333-8333-333333333333"
    private val other="44444444-4444-4444-8444-444444444444"
    private fun input()=JSONObject().put("leadId",id).put("version",7).put("category","interior")
    private fun props()=JSONObject().put("lead",JSONObject().put("id",id).put("organization_id",org).put("version",7).put("lifecycle","open"))
        .put("permissions",JSONObject().put("view",true).put("manage",true))
        .put("category","construction").put("serviceOptions",JSONArray().put("construction").put("interior"))

    @Test fun onlyAnExactCurrentLeadAndEnabledServiceCanQueue() {
        val source=props()
        val command=input()
        val before=source.toString()
        assertTrue(LeadCategoryCommand.valid(owner,id,command,source))
        assertEquals(before,source.toString())
        assertFalse(LeadCategoryCommand.valid("$other:$other",id,command,source))
        assertFalse(LeadCategoryCommand.valid(owner,other,command,source))
        assertFalse(LeadCategoryCommand.valid(owner,id,command,source.put("category","interior")))
        source.put("category",JSONObject.NULL)
        assertTrue(LeadCategoryCommand.valid(owner,id,command,source))
        source.put("serviceOptions",JSONArray().put("construction"))
        assertFalse(LeadCategoryCommand.valid(owner,id,command,source))
    }

    @Test fun missingRevokedArchivedAndWrongCompanyDataCannotAuthorizeAChange() {
        fun rejected(change:(JSONObject)->Unit) { val value=props();change(value);assertFalse(LeadCategoryCommand.valid(owner,id,input(),value)) }
        for(right in listOf("view","manage")) {
            rejected {it.getJSONObject("permissions").put(right,false)}
            rejected {it.getJSONObject("permissions").put(right,"true")}
        }
        rejected {it.getJSONObject("lead").put("organization_id",other)}
        rejected {it.getJSONObject("lead").put("id",other)}
        rejected {it.getJSONObject("lead").put("lifecycle","archived")}
        rejected {it.getJSONObject("lead").put("version",8)}
        rejected {it.getJSONObject("lead").put("version","7")}
        rejected {it.remove("serviceOptions")}
        for(state in listOf("pending","review")) rejected {it.put("phoneCategoryState",state)}
    }

    @Test fun rejectsRetargetingExtraFieldsAndNonIntegerVersions() {
        fun rejected(change:(JSONObject)->Unit) {val value=input();change(value);assertFalse(LeadCategoryCommand.valid(owner,id,value,props()))}
        rejected {it.put("leadId",other)}
        rejected {it.put("organizationId",org)}
        rejected {it.put("action","delete")}
        rejected {it.put("category","unknown")}
        for(value in listOf(0,6,8,"7",7.0,2147483648L)) rejected {it.put("version",value)}
    }

    @Test fun reopeningShowsOnlyTheOwnersPendingOrUncertainRequest() {
        val value=props()
        val original=value.getJSONObject("lead").toString()
        val entry=JSONObject().put("body",JSONObject().put("kind",LeadCategoryCommand.KIND).put("id",id).put("scope",owner))
        val queue=JSONObject().put("$owner:${LeadCategoryCommand.KIND}:$id",entry)
        LeadCategoryCommand.mark(value,"$other:$org",id,queue)
        assertFalse(value.has("phoneCategoryState"))
        LeadCategoryCommand.mark(value,owner,id,queue)
        assertEquals("pending",value.getString("phoneCategoryState"))
        assertFalse(LeadCategoryCommand.valid(owner,id,input(),value))
        entry.put("error","Delivery unconfirmed")
        LeadCategoryCommand.mark(value,owner,id,queue)
        assertEquals("review",value.getString("phoneCategoryState"))
        assertEquals(original,value.getJSONObject("lead").toString())
        LeadCategoryCommand.mark(value,owner,id,JSONObject())
        assertFalse(value.has("phoneCategoryState"))
        assertTrue(LeadCategoryCommand.valid(owner,id,input(),value))
    }

    @Test fun confirmedChangesRequestOnlyDirectoryAndExactLeadWithoutExtendingGrants() {
        val first="55555555-5555-4555-8555-555555555555"
        val newer="66666666-6666-4666-8666-666666666666"
        val source=JSONObject()
        val hints=OperationRefresh.recordLead(source,id,first)
        assertEquals(0,source.length())
        assertEquals(setOf("leads",LeadWorkspaces.PREFIX+id),hints.keys().asSequence().toSet())
        assertEquals(listOf(id),OperationRefresh.leads(hints))
        assertEquals(first,OperationRefresh.token(hints,"leads"))
        assertNull(OperationRefresh.token(hints,"projects"))
        val changed=OperationRefresh.recordLead(hints,id,newer)
        val late=OperationRefresh.complete(changed,LeadWorkspaces.PREFIX+id,first)
        assertEquals(newer,OperationRefresh.token(late,LeadWorkspaces.PREFIX+id))
        val current=OperationRefresh.complete(late,LeadWorkspaces.PREFIX+id,newer)
        assertNull(OperationRefresh.token(current,LeadWorkspaces.PREFIX+id))
        assertEquals(newer,OperationRefresh.token(current,"leads"))
    }
}
