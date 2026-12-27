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
class ProjectWorkspacesTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val other="22222222-2222-4222-8222-222222222222"
    private fun uri(view:String="")=Uri.parse("https://example.org/dashboard/projects/$id"+if(view.isEmpty())"" else "/$view")
    private fun data(payments:Boolean)=JSONObject().put("access",JSONObject().put("projectId",id).put("organizationId","org").put("payments",payments))
        .put("details",JSONArray().put(JSONObject().put("id",id).put("data",JSONObject().put("org","org")
            .put("project",JSONObject().put("id",id)).put("permissions",JSONObject().put("payments",payments)))))

    @Test fun exactProjectRoutesDoNotTurnUnknownActionsIntoLocalViews() {
        for(view in listOf("","overview","milestones","timeline","procurement","designs","documents","payments","labour","team"))
            assertEquals(ProjectWorkspaces.PREFIX+id,ModuleRuntime.module(uri(view)))
        for(view in listOf("remove","approve","site/media",other))assertNull(ProjectWorkspaces.module(uri(view)))
        assertNull(ProjectWorkspaces.module(Uri.parse(uri().toString()+"?company=other")))
        assertNull(ProjectWorkspaces.module(Uri.parse("https://example.org/dashboard/projects/not-a-project")))
        // Existing downloaded site reports keep their original cache contract.
        assertEquals("sites",ModuleRuntime.module(uri("execution")))
        assertEquals("sites",ModuleRuntime.module(uri("checks")))
    }

    @Test fun backgroundCursorWrapsAndDoesNotStarveLaterProjects() {
        val projects=JSONArray((1..25).map { JSONObject().put("id",String.format("%08d-1111-4111-8111-111111111111",it)) })
        val first=ProjectWorkspaces.pending(projects,"")
        val second=ProjectWorkspaces.pending(projects,first.last())
        val third=ProjectWorkspaces.pending(projects,second.last())
        assertEquals(12,first.size)
        assertEquals(25,(first+second+third).toSet().size)
        assertEquals(first,ProjectWorkspaces.pending(projects,"removed"))
        assertEquals(emptyList<String>(),ProjectWorkspaces.pending(JSONArray(),""))
        assertThrows(IllegalArgumentException::class.java) {ProjectWorkspaces.pending(JSONArray().put(JSONObject().put("id",id)).put(JSONObject().put("id",id)),"")}
    }

    @Test fun paymentPermissionAndScopeAreCheckedForFullAndCachedViews() {
        val props=data(false)
        assertNotNull(ProjectWorkspaces.select(props,uri("milestones")))
        assertNull(ProjectWorkspaces.select(props,uri("payments")))
        assertNotNull(ProjectWorkspaces.select(data(true),uri("payments")))
        assertNull(ProjectWorkspaces.select(data(true),Uri.parse("https://example.org/dashboard/projects/$other")))
        val module=ProjectWorkspaces.PREFIX+id
        val doc=JSONObject().put("mobileScope","user:org").put("version","a".repeat(64))
            .put("options",JSONObject().put("module",module).put("props",props))
        val (sealed,_)=RecordStore.split("editor:scope:module:$module",doc)
        val header=RecordStore.moduleHeader(sealed,false){error("Header must not read project bodies")}
        assertTrue(ProjectWorkspaces.permits(header,uri(),"user:org"))
        assertFalse(ProjectWorkspaces.permits(header,uri("payments"),"user:org"))
        assertFalse(ProjectWorkspaces.permits(header,uri(),"other:org"))
        assertFalse(ProjectWorkspaces.permits(header,uri(),"user:other"))
    }

    @Test fun projectMembershipUsesAnIndexedDirectoryWithoutDecryptionOfOtherProjects() {
        val rows=JSONArray().put(JSONObject().put("id",id)).put(JSONObject().put("id",other))
        val value=JSONObject().put("options",JSONObject().put("module","projects").put("props",JSONObject().put("projects",rows)))
        val (sealed,bodies)=RecordStore.split("editor:scope:module:projects",value)
        var reads=0
        val result=RecordStore.join(sealed,0,Int.MAX_VALUE,{reads++;bodies.getValue(it)},DirectoryQuery("projects",uri()))
        assertEquals(1,reads)
        assertEquals(id,result.getJSONObject("options").getJSONObject("props").getJSONArray("projects").getJSONObject(0).getString("id"))
    }
}
