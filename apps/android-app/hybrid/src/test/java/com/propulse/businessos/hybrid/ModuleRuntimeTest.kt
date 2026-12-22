package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import org.json.JSONArray
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class ModuleRuntimeTest {
    private fun route(path:String)=ModuleRuntime.module(Uri.parse("https://example.org/dashboard$path"))
    @Test fun inboxPreviewMustMatchBothUserAndCompany() {
        val user="11111111-1111-4111-8111-111111111111"
        val org="22222222-2222-4222-8222-222222222222"
        val number="33333333-3333-4333-8333-333333333333"
        val key=JSONArray().put(org).put(user).toString()+number
        assertTrue(ChatAccess.matches("$user:$org",key))
        assertFalse(ChatAccess.matches("$org:$user",key))
        assertFalse(ChatAccess.matches("$user:$org",key+"x"))
    }
    @Test fun exactLocalRoutes() {
        assertEquals("marketplace",route("/marketplace"))
        assertEquals("packages",route("/quotations/packages"))
        assertNull(route("/marketplace/orders"))
        assertNull(route("/quotations/packages?edit=1"))
        assertEquals("dashboard",route(""))
        assertEquals("expenses",route("/finance?tab=expenses"))
        assertEquals("cutlist",route("/execution/cutlist/new"))
        assertEquals("boq",route("/execution/boq/new"))
        assertEquals("whatsapp",route("/whatsapp"))
    }
    @Test fun scopedNotificationAndBoqLinks() {
        val id="11111111-1111-4111-8111-111111111111"
        val path="/whatsapp?tab=chats&connectionId=$id&waId=911111111111"
        assertEquals("whatsapp",route(path))
        assertNull(route("$path&connectionId=$id"))
        assertNull(route("$path&redirect=other"))
        assertNull(route("/whatsapp?connectionId=$id&waId=abc"))
        assertEquals("boq",route("/execution/boq?open=$id&mode=edit"))
        assertEquals("boq",route("/execution/boq/new?project=$id"))
        assertNull(route("/execution/boq?open=$id&mode=new"))
        assertNull(route("/execution/boq?open=$id&open=$id"))
    }
    @Test fun neverSubstituteAnotherView() {
        for (path in listOf("/finance?tab=payments","/finance?tab=expenses&q=x","/crm/leads?page=2","/whatsapp?connectionId=1","/execution/cutlist/a/labels","/%73ettings","/projects/id","/settings?tab=team"))
            assertNull(path,route(path))
    }
}
