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
class ProjectRoleCommandsTest {
    private val owner="11111111-1111-4111-8111-111111111111:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    private val project="22222222-2222-4222-8222-222222222222"
    private val staff="33333333-3333-4333-8333-333333333333"
    private val entry="44444444-4444-4444-8444-444444444444"
    private val submission="55555555-5555-4555-8555-555555555555"

    @Test fun validatesRoleAssignAndDeactivateEnvelopesAndReceipts() {
        val assign=JSONObject()
            .put("operation","role")
            .put("projectId",project)
            .put("target",JSONObject())
            .put("values",JSONObject().put("user_id",staff).put("role","supervisor"))
        assertTrue(ProjectRoleCommands.valid(assign))
        assertEquals("project-role",ProjectRoleCommands.envelope(owner,assign,submission,false).getString("kind"))
        assertEquals("project-role-receipt",ProjectRoleCommands.envelope(owner,assign,submission,true).getString("kind"))

        val ok=JSONObject()
            .put("ok",true)
            .put("operation","role")
            .put("projectId",project)
            .put("submissionId",submission)
            .put("id",entry)
            .put("message","Project role assigned.")
        assertTrue(ProjectRoleCommands.receipt(assign,submission,ok))

        val remove=JSONObject()
            .put("operation","remove_role")
            .put("projectId",project)
            .put("target",JSONObject().put("id",entry).put("version",2))
            .put("values",JSONObject())
        assertTrue(ProjectRoleCommands.valid(remove))
    }

    @Test fun reviewedRoleRequiresConnectedExplicitApprovalAndExactReceipt() {
        val input=JSONObject().put("operation","remove_role").put("projectId",project)
            .put("target",JSONObject().put("id",entry).put("version",2)).put("values",JSONObject())
        val draft=JSONObject().put("key",submission).put("kind","site").put("state","draft").put("input",input)
        val pending=JSONObject(draft.toString()).put("state","pending")
        val old=org.json.JSONArray().put(draft)
        val next=org.json.JSONArray().put(pending)
        assertFalse(runCatching { ReviewedProjectRole.admit(old,next,true){false} }.isSuccess)
        assertFalse(ReviewedProjectRole.ready(pending))
        ReviewedProjectRole.admit(old,next,true){true}
        assertTrue(ReviewedProjectRole.ready(pending))
        val sending=JSONObject(pending.toString()).put("state","sending").put("claim",staff)
        assertTrue(ReviewedProjectRole.dispatchable(sending))
        assertTrue(ReviewedProjectRole.receiptReady(sending))
        val receipt=JSONObject().put("ok",true).put("operation","remove_role")
            .put("projectId",project).put("submissionId",submission).put("id",staff).put("message","Removed")
        assertFalse(ProjectRoleCommands.receipt(input,submission,receipt))
        receipt.put("id",entry)
        assertTrue(ProjectRoleCommands.receipt(input,submission,receipt))
        assertFalse(runCatching { ReviewedProjectRole.admit(next,org.json.JSONArray(),true){true} }.isSuccess)
    }

    @Test fun rejectsUnknownRoleOrInvalidVersion() {
        val badRole=JSONObject()
            .put("operation","role")
            .put("projectId",project)
            .put("target",JSONObject())
            .put("values",JSONObject().put("user_id",staff).put("role","superadmin"))
        assertFalse(ProjectRoleCommands.valid(badRole))

        val badVersion=JSONObject()
            .put("operation","remove_role")
            .put("projectId",project)
            .put("target",JSONObject().put("id",entry).put("version",0))
            .put("values",JSONObject())
        assertFalse(ProjectRoleCommands.valid(badVersion))
    }
}
