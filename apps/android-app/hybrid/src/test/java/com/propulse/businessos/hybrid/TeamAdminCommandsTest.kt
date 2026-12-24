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
class TeamAdminCommandsTest {
    private val owner="11111111-1111-4111-8111-111111111111:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
    private val submission="22222222-2222-4222-8222-222222222222"
    private val membership="33333333-3333-4333-8333-333333333333"
    private val role="44444444-4444-4444-8444-444444444444"

    @Test fun validatesTeamAdminCommandsEnvelopesAndReceipts() {
        val saveRole=JSONObject()
            .put("action","save_role")
            .put("input",JSONObject()
                .put("key","site_coord")
                .put("name","Site Coordinator")
                .put("permissions",JSONArray().put("project.view")))
        assertTrue(TeamAdminCommands.valid(saveRole))
        assertEquals("team-admin",TeamAdminCommands.envelope(owner,saveRole,submission,receiptOnly=false).getString("kind"))
        assertEquals("team-admin-receipt",TeamAdminCommands.envelope(owner,saveRole,submission,receiptOnly=true).getString("kind"))

        val saveOk=JSONObject()
            .put("ok",true)
            .put("action","save_role")
            .put("submissionId",submission)
            .put("receipt",JSONObject().put("action","save_role").put("id",role))
        assertTrue(TeamAdminCommands.receipt(saveRole,submission,saveOk))

        val setRole=JSONObject()
            .put("action","set_member_role")
            .put("input",JSONObject().put("membership_id",membership).put("role_id",role))
        assertTrue(TeamAdminCommands.valid(setRole))
        val setRoleOk=JSONObject()
            .put("ok",true)
            .put("action","set_member_role")
            .put("submissionId",submission)
            .put("receipt",JSONObject()
                .put("action","set_member_role")
                .put("membership_id",membership)
                .put("role_id",role)
                .put("remove",false))
        assertTrue(TeamAdminCommands.receipt(setRole,submission,setRoleOk))
    }

    @Test fun rejectsExcludedActionsAndInvalidKeys() {
        val excluded=JSONObject()
            .put("action","create_invitation_code")
            .put("input",JSONObject().put("email","staff@example.test"))
        assertFalse(TeamAdminCommands.valid(excluded))

        val badKey=JSONObject()
            .put("action","save_role")
            .put("input",JSONObject()
                .put("key","Bad-Key")
                .put("name","Invalid")
                .put("permissions",JSONArray()))
        assertFalse(TeamAdminCommands.valid(badKey))
    }
}
