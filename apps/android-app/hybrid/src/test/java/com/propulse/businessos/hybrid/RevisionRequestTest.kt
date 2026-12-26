package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34], application=Application::class)
class RevisionRequestTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val root="22222222-2222-4222-8222-222222222222"
    private val input=JSONObject().put("quotationId",root).put("version",5)
    private val rights=JSONObject().put("view",true).put("create",true)
    private val studio=JSONObject().put("revisionId",id).put("quotationId",root)
        .put("revisionStatus","issued").put("revisionVersion",5).put("permissions",rights)

    @Test fun onlyExactIssuedVersionCanBeRequestedOnce(){
        assertTrue(PhoneForms.validRevision(id,input,studio))
        assertFalse(PhoneForms.validRevision(root,input,studio))
        for(status in listOf("draft","cancelled","superseded"))
            assertFalse(PhoneForms.validRevision(id,input,studio.put("revisionStatus",status)))
        studio.put("revisionStatus","issued")
        for(field in listOf("view","create")){
            rights.put(field,false)
            assertFalse(PhoneForms.validRevision(id,input,studio))
            rights.put(field,true)
        }
        for(value in listOf(0,4,6,"5",5.2))
            assertFalse(PhoneForms.validRevision(id,input.put("version",value),studio))
        input.put("version",5)
        assertFalse(PhoneForms.validRevision(id,input.put("quotationId",id),studio))
        input.put("quotationId",root)
        assertFalse(PhoneForms.validRevision(id,input.put("action","issue"),studio))
        input.remove("action")
        assertTrue(PhoneForms.validRevision(id,input,studio))
        for(state in listOf("review","pending"))
            assertFalse(PhoneForms.validRevision(id,input,studio.put("phoneRevisionState",state)))
    }
}
