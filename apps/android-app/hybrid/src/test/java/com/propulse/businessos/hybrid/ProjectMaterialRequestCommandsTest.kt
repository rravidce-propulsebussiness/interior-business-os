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
class ProjectMaterialRequestCommandsTest {
    private val owner="11111111-1111-4111-8111-111111111111:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    private val project="22222222-2222-4222-8222-222222222222"
    private val stage="44444444-4444-4444-8444-444444444444"
    private val submission="55555555-5555-4555-8555-555555555555"
    private val matId="66666666-6666-4666-8666-666666666666"

    private fun itemsJson(item:String="OPC 53 Cement",qty:String="10")=JSONArray().put(
        JSONObject()
            .put("item",item)
            .put("quantity",qty)
            .put("unit","bags")
            .put("required_date","2026-12-30")
            .put("notes","Deliver to ground gate")
    ).toString()

    private fun requestInput(items:String=itemsJson())=JSONObject()
        .put("operation","materials")
        .put("projectId",project)
        .put("target",JSONObject().put("stageId",stage).put("index",2))
        .put("values",JSONObject().put("items",items))

    @Test fun validatesMaterialRequestEnvelopeAndReceipt() {
        val valid=requestInput()
        assertTrue(ProjectMaterialRequestCommands.valid(valid))
        assertFalse(ProjectMaterialRequestCommands.valid(requestInput(itemsJson(item="a",qty="10"))))
        assertFalse(ProjectMaterialRequestCommands.valid(requestInput(itemsJson(qty="-5"))))

        assertEquals("project-material-request",
            ProjectMaterialRequestCommands.envelope(owner,valid,submission,receiptOnly=false).getString("kind"))
        assertEquals("project-material-request-receipt",
            ProjectMaterialRequestCommands.envelope(owner,valid,submission,receiptOnly=true).getString("kind"))

        val ok=JSONObject()
            .put("ok",true)
            .put("operation","materials")
            .put("projectId",project)
            .put("stageId",stage)
            .put("index",2)
            .put("submissionId",submission)
            .put("materialIds",JSONArray().put(matId))
            .put("message","Material request saved.")
        assertTrue(ProjectMaterialRequestCommands.receipt(valid,submission,ok))
        assertFalse(ProjectMaterialRequestCommands.receipt(valid,submission,JSONObject(ok.toString()).put("index",3)))
    }

    @Test fun guardProtectsMarkedAndUncertainLegacyRowsWithoutBreakingLegacyIntake() {
        val legacy=JSONObject()
            .put("key",submission)
            .put("kind","site")
            .put("state","review")
            .put("input",requestInput())
        // While bundled UI still uses DocumentSync for new entries, unmarked intake stays allowed.
        assertTrue(ProjectMaterialRequestCommands.guard(JSONArray(),JSONArray().put(legacy),bundled=true).isEmpty())
        val rearmed=JSONObject(legacy.toString()).put("state","pending")
        assertThrows(IllegalArgumentException::class.java) {
            ProjectMaterialRequestCommands.guard(JSONArray().put(legacy),JSONArray().put(rearmed),bundled=true)
        }
        assertTrue(submission in ProjectMaterialRequestCommands.guard(JSONArray().put(legacy),JSONArray(),bundled=true))

        val marked=JSONObject(legacy.toString()).put("state","pending").put("projectMaterialRequest",true)
        assertThrows(IllegalArgumentException::class.java) {
            ProjectMaterialRequestCommands.guard(JSONArray(),JSONArray().put(marked),bundled=true)
        }
        assertThrows(IllegalArgumentException::class.java) {
            ProjectMaterialRequestCommands.guard(JSONArray().put(marked),JSONArray().put(JSONObject(marked.toString()).put("state","done")),bundled=true)
        }
    }

    @Test fun reviewedMaterialNeedsExactLineReceiptsAfterRestart() {
        val original=JSONObject().put("key",submission).put("state","review").put("kind","site")
            .put("input",requestInput()).put("error","Lost reply")
        val saved=JSONObject(original.toString())
        val rows=JSONArray().put(saved)
        val lookup=SiteReceiptRecovery.lookup(owner,original)
        assertEquals("project-material-request-receipt",lookup.getString("kind"))
        val index=requestInput().getJSONObject("target").getInt("index")
        val proof=JSONObject().put("ok",true).put("submissionId",submission).put("operation","materials")
            .put("projectId",project).put("stageId",stage).put("index",index).put("message","Confirmed")
        assertFalse(SiteReceiptRecovery.apply(rows,original,proof))
        assertEquals("review",saved.getString("state"))
        assertTrue(SiteReceiptRecovery.apply(rows,original,proof.put("materialIds",JSONArray().put(matId))))
        assertEquals("done",saved.getString("state"))
        assertFalse(saved.has("error"))
    }
}
