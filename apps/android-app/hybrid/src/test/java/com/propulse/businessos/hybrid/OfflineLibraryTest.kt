package com.propulse.businessos.hybrid

import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34], application=android.app.Application::class)
class OfflineLibraryTest {
    private val id="c00aad6d-55ce-48f4-b8f2-7a159262b143"
    private val html="""<span data-phone-records="$id:2" data-phone-more="yes"></span>"""
    @Test fun nextPageAndDraftTools() {
        val root=OfflineLibrary.QUOTES
        assertEquals("$root?page=3",OfflineLibrary.next(root,2,html))
        assertNull(OfflineLibrary.next(root,2,""))
        assertEquals(setOf("$root/$id/studio","$root/$id/studio?step=quote","$root/$id/preview"),
            OfflineLibrary.entries(root,html).keys)
        assertEquals(setOf("$root/$id/preview"),OfflineLibrary.entries(root,html.replace(":2",":0")).keys)
        assertEquals(5,OfflineLibrary.entries(OfflineLibrary.CUT,html).size)
        assertTrue(OfflineLibrary.entries(root,html.replace(id,"../signout")).isEmpty())
        assertTrue(OfflineLibrary.entries("/login",html).isEmpty())
        assertEquals("/dashboard/crm/leads?panel=add",OfflineRoutes.resolve("/dashboard/crm/leads/new"))
        assertFalse(OfflineRoutes.filter("panel",listOf("other")))
    }
    @Test fun leadWakeupsDoNotRepeatOrTrustForeignPaths(){
        assertEquals(1,LeadAlerts.unseen(listOf(id,id,"/dashboard"),emptySet()))
        assertEquals(0,LeadAlerts.unseen(listOf(id),setOf(id)))
    }
    @Test fun interruptedSaveRetainsFieldsForReview(){
        val row=JSONObject("""{"state":"sending","kind":"boq","input":{"title":"test"}}""")
        DocumentSync.resolve(row,JSONObject())
        assertEquals("review",row.getString("state"))
        assertEquals("test",row.getJSONObject("input").getString("title"))
        assertFalse(DocumentSync.ready(row))
    }
    @Test fun quoteContinuesAtEstimateWithoutCreatingItTwice(){
        val row=JSONObject("""{"state":"sending","kind":"quote","input":{},"estimate":{"floors":2}}""")
        DocumentSync.resolve(row,JSONObject().put("ok",true).put("revisionId",id))
        assertEquals("sft",row.getString("kind"))
        assertTrue(DocumentSync.ready(row))
        DocumentSync.resolve(row,JSONObject().put("ok",true))
        assertEquals("done",row.getString("state"))
        assertEquals(id,row.getString("remote"))
        assertFalse(DocumentSync.ready(row))
    }
}
