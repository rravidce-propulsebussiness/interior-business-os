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
class ProjectAgreementCommandsTest {
    private val owner="11111111-1111-4111-8111-111111111111:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    private val project="22222222-2222-4222-8222-222222222222"
    private val contract="33333333-3333-4333-8333-333333333333"
    private val media="44444444-4444-4444-8444-444444444444"
    private val submission="55555555-5555-4555-8555-555555555555"
    private val eventId="66666666-6666-4666-8666-666666666666"

    @Test fun validatesSignedAgreementAndExceptionEnvelopesAndReceipts() {
        val signed=JSONObject()
            .put("operation","agreement")
            .put("projectId",project)
            .put("target",JSONObject().put("contractId",contract))
            .put("values",JSONObject().put("media_id",media).put("note","Signed agreement verified and filed."))
        assertTrue(ProjectAgreementCommands.valid(signed))
        assertEquals("project-agreement",ProjectAgreementCommands.envelope(owner,signed,submission,false).getString("kind"))
        assertEquals("project-agreement-receipt",ProjectAgreementCommands.envelope(owner,signed,submission,true).getString("kind"))

        val ok=JSONObject()
            .put("ok",true)
            .put("operation","agreement")
            .put("projectId",project)
            .put("contractId",contract)
            .put("submissionId",submission)
            .put("eventId",eventId)
            .put("message","Agreement saved.")
        assertTrue(ProjectAgreementCommands.receipt(signed,submission,ok))
        assertFalse(ProjectAgreementCommands.receipt(signed,submission,JSONObject(ok.toString()).put("contractId",media)))

        val exc=JSONObject()
            .put("operation","exception")
            .put("projectId",project)
            .put("target",JSONObject().put("contractId",contract))
            .put("values",JSONObject()
                .put("reason","Authorized offline homeowner approval recorded with owner consent.")
                .put("reference","OWNER-EXC-2026-01")
                .put("media_id",media))
        assertTrue(ProjectAgreementCommands.valid(exc))
    }

    @Test fun rejectsShortReasonOrMissingContractTarget() {
        val shortReason=JSONObject()
            .put("operation","exception")
            .put("projectId",project)
            .put("target",JSONObject().put("contractId",contract))
            .put("values",JSONObject().put("reason","Too short").put("reference","REF-123456"))
        assertFalse(ProjectAgreementCommands.valid(shortReason))

        val missingTarget=JSONObject()
            .put("operation","agreement")
            .put("projectId",project)
            .put("target",JSONObject())
            .put("values",JSONObject().put("media_id",media).put("note","Signed agreement verified and filed."))
        assertFalse(ProjectAgreementCommands.valid(missingTarget))
    }
}
