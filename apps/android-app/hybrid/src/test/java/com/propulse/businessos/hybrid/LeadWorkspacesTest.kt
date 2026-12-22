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
class LeadWorkspacesTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val other="22222222-2222-4222-8222-222222222222"
    private fun uri(page:Int=1)=Uri.parse("https://example.org/dashboard/crm/leads/$id"+if(page==1)"" else "?page=$page")
    private fun identifier(number:Int)=String.format("%08d-1111-4111-8111-111111111111",number)
    private fun props(count:Int=61):JSONObject {
        val permissions=JSONObject().put("view",true).put("manage",false)
        return JSONObject().put("access",JSONObject().put("leadId",id).put("organizationId","org").put("permissions",permissions))
            .put("details",JSONArray().put(JSONObject().put("id",id).put("data",JSONObject()
                .put("lead",JSONObject().put("id",id).put("organization_id","org"))
                .put("permissions",JSONObject(permissions.toString())).put("historyTotal",count).put("historyPage",1))))
            .put("activities",JSONArray((1..count).map { JSONObject().put("id",identifier(it)).put("body","Activity $it") }))
    }

    @Test fun canonicalHistoryRoutesRejectAmbiguousOrUnboundedQueries() {
        assertEquals(LeadWorkspaces.PREFIX+id,ModuleRuntime.module(uri()))
        assertEquals(LeadWorkspaces.PREFIX+id,ModuleRuntime.module(uri(200)))
        val root="https://example.org/dashboard/crm/leads/$id"
        for(suffix in listOf("/edit","/","//","?page=0","?page=201","?page=-1","?page=1&page=2","?q=customer","?page=abc"))
            assertNull(LeadWorkspaces.module(Uri.parse(root+suffix)))
        for(path in listOf("/dashboard/crm//leads/$id","/dashboard/%63rm/leads/$id","/dashboard/crm/%6ceads/$id","/dashboard/crm/leads/%31${id.substring(1)}"))
            assertNull(LeadWorkspaces.module(Uri.parse("https://example.org$path")))
    }

    @Test fun historyPagesReadOnlyTheirRowsAndTheSingleLead() {
        val module=LeadWorkspaces.PREFIX+id
        val saved=JSONObject().put("mobileScope","user:org").put("version","a".repeat(64))
            .put("options",JSONObject().put("module",module).put("props",props()))
        val (sealed,bodies)=RecordStore.split("editor:scope:module:$module",saved)
        val header=RecordStore.moduleHeader(sealed,false){error("Grant checks must not read lead history")}
        assertTrue(LeadWorkspaces.permits(header,uri(2),"user:org"))
        assertFalse(LeadWorkspaces.permits(header,uri(),"other:org"))
        assertFalse(LeadWorkspaces.permits(header,uri(),"user:other"))
        val query=DirectoryQuery(module,uri(3))
        var reads=0
        val projected=RecordStore.join(sealed,0,Int.MAX_VALUE,{ reads++;bodies.getValue(it) },query)
        val view=requireNotNull(LeadWorkspaces.select(projected.getJSONObject("options").getJSONObject("props"),uri(3),query.projectedTotal()))
        assertEquals(12,reads)
        assertEquals(61,view.getInt("historyTotal"))
        assertEquals(3,view.getInt("historyPage"))
        assertEquals(11,view.getJSONArray("history").length())
        assertEquals("Activity 51",view.getJSONArray("history").getJSONObject(0).getString("body"))
    }

    @Test fun incompleteHistoryWrongRecordAndChangedPermissionDoNotRender() {
        assertNotNull(LeadWorkspaces.select(props(0),uri()))
        assertNull(LeadWorkspaces.select(props(0),uri(2)))
        assertNull(LeadWorkspaces.select(props(),uri(4)))
        fun reject(change:(JSONObject)->Unit) { val data=props();change(data);assertNull(LeadWorkspaces.select(data,uri())) }
        reject {it.getJSONObject("access").put("leadId",other)}
        reject {it.getJSONObject("access").put("organizationId","other")}
        reject {it.getJSONObject("access").getJSONObject("permissions").put("view",false)}
        reject {it.getJSONObject("access").getJSONObject("permissions").put("manage",true)}
        reject {it.getJSONArray("details").getJSONObject(0).put("id",other)}
        reject {it.getJSONArray("details").getJSONObject(0).getJSONObject("data").put("historyTotal",62)}
        reject {it.getJSONArray("activities").getJSONObject(1).put("id",identifier(1))}
        reject {it.getJSONArray("activities").remove(0)}
    }

    @Test fun directoryMembershipAndCursorInventoryDoNotDecryptUnrelatedLeadBodies() {
        val rows=JSONArray((1..5000).map { JSONObject().put("id",identifier(it)).put("name","Synthetic lead $it") })
        val doc=JSONObject().put("options",JSONObject().put("module","leads").put("props",JSONObject().put("directoryComplete",true).put("rows",rows)))
        val (sealed,bodies)=RecordStore.split("editor:scope:module:leads",doc)
        val header=RecordStore.moduleHeader(sealed,false){error("Cursor inventory must use authenticated IDs")}
        assertEquals(5000,header.getJSONArray("directoryIds").length())
        var reads=0
        val target=Uri.parse("/dashboard/crm/leads/"+identifier(4920))
        val selected=RecordStore.join(sealed,0,Int.MAX_VALUE,{reads++;bodies.getValue(it)},DirectoryQuery("leads",target))
        assertEquals(1,reads)
        assertEquals(identifier(4920),selected.getJSONObject("options").getJSONObject("props").getJSONArray("rows").getJSONObject(0).getString("id"))
    }

    @Test fun olderIndexesRemainReadableAndBackgroundCursorWraps() {
        val rows=JSONArray((1..25).map { JSONObject().put("id",identifier(it)) })
        val first=LeadWorkspaces.pending(rows,"")
        val second=LeadWorkspaces.pending(rows,first.last())
        val third=LeadWorkspaces.pending(rows,second.last())
        assertEquals(25,(first+second+third).toSet().size)
        assertEquals(first,LeadWorkspaces.pending(rows,"removed"))
        assertThrows(IllegalArgumentException::class.java) {LeadWorkspaces.pending(JSONArray().put(rows.getJSONObject(0)).put(rows.getJSONObject(0)),"")}
        val oldIndex=JSONArray().put(JSONObject().put("name","Old lead one")).put(JSONObject().put("name","Old lead two"))
        assertEquals(listOf(0,1),DirectoryQuery("leads",uri()).select(listOf("options","props","rows"),oldIndex))
    }
}
