package com.propulse.businessos.hybrid

import android.app.Application
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectCommercialCommandsTest {
    private val owner="11111111-1111-4111-8111-111111111111:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    private val project="22222222-2222-4222-8222-222222222222"
    private val contract="33333333-3333-4333-8333-333333333333"
    private val invoice="44444444-4444-4444-8444-444444444444"
    private val lead="55555555-5555-4555-8555-555555555555"
    private val quote="66666666-6666-4666-8666-666666666666"
    private val submission="77777777-7777-4777-8777-777777777777"

    @Test fun validatesCommercialCommandsEnvelopesAndReceipts() {
        val waive=JSONObject()
            .put("projectId",project)
            .put("action","advance_waive")
            .put("input",JSONObject().put("reason","Advance received offline via cash handover."))
        assertTrue(ProjectCommercialCommands.valid(waive))
        assertEquals("project-commercial",ProjectCommercialCommands.envelope(owner,waive,submission,false).getString("kind"))
        assertEquals("project-commercial-receipt",ProjectCommercialCommands.envelope(owner,waive,submission,true).getString("kind"))
        assertTrue(ProjectCommercialCommands.receipt(waive,submission,JSONObject()
            .put("ok",true).put("projectId",project).put("action","advance_waive").put("submissionId",submission)
            .put("receipt",JSONObject().put("action","advance_waive").put("contract_id",contract).put("waived",1))))

        val proforma=JSONObject()
            .put("projectId",project)
            .put("action","advance_proforma")
            .put("input",JSONObject().put("percent",25.5))
        assertTrue(ProjectCommercialCommands.valid(proforma))
        assertTrue(ProjectCommercialCommands.receipt(proforma,submission,JSONObject()
            .put("ok",true).put("projectId",project).put("action","advance_proforma").put("submissionId",submission)
            .put("receipt",JSONObject().put("action","advance_proforma").put("invoice_id",invoice))))

        val link=JSONObject()
            .put("projectId",project)
            .put("action","quote_link")
            .put("input",JSONObject().put("lead_id",lead).put("quotation_id",quote).put("source_project_id",project))
        assertTrue(ProjectCommercialCommands.valid(link))
    }

    @Test fun rejectsInvalidPercentAndShortWaiverReason() {
        assertFalse(ProjectCommercialCommands.valid(JSONObject()
            .put("projectId",project).put("action","advance_proforma")
            .put("input",JSONObject().put("percent",12.345))))
        assertFalse(ProjectCommercialCommands.valid(JSONObject()
            .put("projectId",project).put("action","advance_proforma")
            .put("input",JSONObject().put("percent",0))))
        assertFalse(ProjectCommercialCommands.valid(JSONObject()
            .put("projectId",project).put("action","advance_waive")
            .put("input",JSONObject().put("reason","Short"))))
    }
}
