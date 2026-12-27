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
class ReviewedProcurementTest {
    private val project="11111111-1111-4111-8111-111111111111"
    private val item="22222222-2222-4222-8222-222222222222"
    private val key="33333333-3333-4333-8333-333333333333"
    private fun draft(op:String="order_amount")=JSONObject().put("kind","site").put("key",key)
        .put("state","draft").put("input",JSONObject().put("projectId",project).put("operation",op)
            .put("values",if(op=="order_amount")JSONObject().put("material_id",item).put("order_amount","500.25")
                else JSONObject().put("user_id",item).put("allowed","false"))
            .put("target",JSONObject()))
    private fun rows(vararg row:JSONObject)=JSONArray(row.toList())
    private fun pending(row:JSONObject)=JSONObject(row.toString()).put("state","pending")

    @Test fun onlyAnExplicitUnchangedConnectedReviewCanEnterNativeQueue() {
        for(op in listOf("order_amount","material_permission")) {
            val original=draft(op)
            val approved=pending(original)
            assertFalse(DocumentSync.ready(original))
            assertFalse(DocumentSync.ready(approved))
            assertThrows(IllegalArgumentException::class.java) {
                ReviewedProcurement.admit(rows(),rows(approved),true){true}
            }
            assertThrows(IllegalArgumentException::class.java) {
                ReviewedProcurement.admit(rows(original),rows(approved),true){false}
            }
            ReviewedProcurement.admit(rows(original),rows(approved),true){true}
            assertEquals(op=="order_amount",DocumentSync.ready(approved))
            assertNull(DocumentSync.next(rows(approved),canWrite={false}))
            assertEquals(if(op=="order_amount")key else null,DocumentSync.next(rows(approved))?.getString("key"))
            assertEquals("draft",original.getString("state"))
        }
    }

    @Test fun alteredPayloadAndUntrustedMarkerCannotBeAdmitted() {
        val original=draft()
        val edited=pending(original)
        edited.getJSONObject("input").getJSONObject("values").put("order_amount","501")
        assertThrows(IllegalArgumentException::class.java) {
            ReviewedProcurement.admit(rows(original),rows(edited),true){true}
        }
        val forged=pending(original).put("reviewedProcurement","fake")
        assertThrows(IllegalArgumentException::class.java) {
            ReviewedProcurement.admit(rows(original),rows(forged),true){true}
        }
        assertFalse(DocumentSync.ready(forged))
    }

    @Test fun uncertainOutcomeIsRetainedAndCannotBeAutomaticallyRearmed() {
        val original=draft()
        val approved=pending(original)
        ReviewedProcurement.admit(rows(original),rows(approved),true){true}
        approved.put("state","sending").put("claim","claim")
        DocumentSync.resolve(approved,JSONObject().put("ok",false))
        assertEquals("review",approved.getString("state"))
        assertFalse(DocumentSync.ready(approved))
        assertThrows(IllegalArgumentException::class.java) {
            ReviewedProcurement.admit(rows(approved),rows(pending(approved)),true){true}
        }
        assertThrows(IllegalArgumentException::class.java) {
            ReviewedProcurement.admit(rows(approved),rows(original),true){true}
        }
    }

    @Test fun stricterMarkedAccessIsRequiredBeforeAdmissionAndDispatch() {
        val original=draft()
        val approved=pending(original)
        assertThrows(IllegalArgumentException::class.java) {
            ReviewedProcurement.admit(rows(original),rows(approved),true){candidate->
                assertTrue(ReviewedProcurement.marked(candidate))
                false
            }
        }
        assertFalse(ReviewedProcurement.marked(approved))
        ReviewedProcurement.admit(rows(original),rows(approved),true,ReviewedProcurement::marked)
        val claim="44444444-4444-4444-8444-444444444444"
        approved.put("state","sending").put("claim",claim)
        assertTrue(ReviewedProcurement.dispatchable(approved,claim))
        assertFalse(ReviewedProcurement.dispatchable(approved,key))
        approved.getJSONObject("input").getJSONObject("values").put("order_amount","900")
        assertFalse(ReviewedProcurement.dispatchable(approved,claim))
    }

    @Test fun positiveAcknowledgmentKeepsOriginalReviewedInput() {
        val original=draft("material_permission")
        val approved=pending(original)
        ReviewedProcurement.admit(rows(original),rows(approved),true){true}
        approved.put("state","sending")
        DocumentSync.resolve(approved,JSONObject().put("ok",true))
        assertEquals("done",approved.getString("state"))
        assertEquals(EditorRecovery.fingerprint(original.getJSONObject("input")),
            EditorRecovery.fingerprint(approved.getJSONObject("input")))
        assertFalse(DocumentSync.ready(approved))
    }
}
