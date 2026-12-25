package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test

@org.junit.runner.RunWith(org.robolectric.RobolectricTestRunner::class)
@org.robolectric.annotation.Config(sdk = [35], manifest = org.robolectric.annotation.Config.NONE)
class NativeProjectsTest {
    private val id = "12345678-1234-1234-1234-123456789abc"
    private val other = id.replace("abc", "fff")
    private val projects = "/dashboard/projects"
    private val customers = "/dashboard/customers"
    @Test fun routes() {
        listOf(projects, customers, "$customers/$id", "$projects?customer=$id").forEach {
            assertEquals("projects", NativeDirectoryPolicy.module(it))
        }
        assertEquals("project-workspaces:$id", NativeDirectoryPolicy.module("$projects/$id"))
        assertEquals("project-workspaces:$id", NativeDirectoryPolicy.module("$projects/$id/overview"))
        listOf("$projects/$id/payments","$projects/$id?x=1","$customers/$id/activity",
            "$projects?customer=$id&customer=$id", "$projects?customer=", "$projects/abcd",
            "https://example.org$projects", "$projects/$id#x").forEach { assertNull(NativeDirectoryPolicy.module(it)) }
    }
    @Test fun filterAndPage() {
        val records = JSONArray()
        repeat(27) { records.put(JSONObject().put("id", id.dropLast(3) + it.toString().padStart(3,'0')).put("name","Flat $it")) }
        val data = JSONObject().put("projects",records)
        val first = NativeProjects.page(projects,data,"",0)!!
        assertEquals(25, first.items.size)
        assertTrue(first.more)
        val end = NativeProjects.page(projects,data,"",25)!!
        assertEquals(2,end.items.size)
        assertFalse(end.more)
        assertEquals("Flat 24",NativeProjects.page(projects,data,"fLaT 24",0)!!.items.single().title)
    }
    @Test fun scope() {
        val rows = JSONArray().put(JSONObject().put("id",id).put("customerId",other))
            .put(JSONObject().put("id",other).put("customerId",id))
        val data = JSONObject().put("projects",rows)
        assertNull(NativeProjects.page("$customers/$id",data,"",0))
        data.put("clientId",id)
        assertEquals("$projects/$other", NativeProjects.page("$customers/$id",data,"",0)!!.items.single().target)
        assertNull(NativeProjects.page("$customers/$other",data,"",0))
    }
    @Test fun details() {
        val project = JSONObject().put("id", id).put("name","Villa").put("payments","private")
        val props = JSONObject().put("id",id).put("data", JSONObject().put("project",project))
        assertEquals(listOf("Project" to "Villa"),NativeProjects.overview("$projects/$id",props))
        project.put("id",other)
        assertNull(NativeProjects.overview("$projects/$id",props))
    }
}
