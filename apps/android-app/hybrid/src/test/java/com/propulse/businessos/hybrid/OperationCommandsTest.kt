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
class OperationCommandsTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val other="22222222-2222-4222-8222-222222222222"
    private fun values(status:String="in_progress",progress:String="33.25",reason:String="")=JSONObject().put("form",JSONObject()
        .put("status",status).put("completion_percentage",progress).put("reason",reason))
    @Test fun unfinishedTextIsRetainedButOnlyCanonicalProgressCanBecomeACommand() {
        for(progress in listOf("","33.","-1","1e1","+5","01","100.000001","0.0000001")) {
            val raw=values(progress=progress);OperationCommands.validateValues(raw)
            assertThrows(IllegalArgumentException::class.java) {OperationCommands.derive(id,3,raw)}
            assertEquals(progress,raw.getJSONObject("form").getString("completion_percentage"))
        }
        for(progress in listOf("0","0.000001","33.250000","100","100.000000"))assertTrue(OperationCommands.valid(OperationCommands.derive(id,3,values(progress=progress))))
        val incomplete=values(status="");OperationCommands.validateValues(incomplete)
        assertThrows(IllegalArgumentException::class.java) {OperationCommands.derive(id,3,incomplete)}
    }
    @Test fun pinnedIdentityKnownActionAndBoundedReasonsAreRequiredWithoutPrematureNormalization() {
        assertThrows(IllegalArgumentException::class.java) {OperationCommands.derive(id,3,values(status="blocked",reason=" a "))}
        assertTrue(OperationCommands.valid(OperationCommands.derive(id,3,values(status="blocked",reason=" awaiting delivery "))))
        assertThrows(IllegalArgumentException::class.java) {OperationCommands.validateValues(values(reason="a".repeat(10001)))}
        val completed=OperationCommands.derive(id,3,values(status="completed",progress="35"))
        assertEquals("35",completed.getJSONObject("input").getString("completion_percentage"))
        assertFalse(completed.getJSONObject("input").has("reason"))
        assertFalse(OperationCommands.valid(JSONObject(completed.toString()).put("action","task_progress")))
        assertFalse(OperationCommands.valid(JSONObject(completed.toString()).apply {getJSONObject("input").put("projectId",other)}))
        assertFalse(OperationCommands.valid(JSONObject(completed.toString()).apply {getJSONObject("input").put("version","3")}))
        assertTrue(OperationCommands.valid(OperationCommands.derive(id,OperationWorkspaces.MAX_VERSION,values())))
        assertThrows(IllegalArgumentException::class.java) {OperationCommands.derive(id,OperationWorkspaces.MAX_VERSION+1,values())}
        assertThrows(IllegalArgumentException::class.java) {OperationCommands.validateValues(values().apply {getJSONObject("form").put("id",other)})}
    }
    @Test fun legacyPendingAndUncertainCommandsHoldOnlyTheirOriginalOwnerAndTarget() {
        val owner="$id:$other"
        fun entry(kind:String="cmd_op_milestone_progress",scope:String=owner,target:String=id)=JSONObject().put("body",JSONObject().put("scope",scope)
            .put("kind",kind).put("fields",JSONObject().put("payload",JSONObject().put("action",kind.removePrefix("cmd_op_"))
                .put("input",JSONObject().put("id",target).put("version",1)).toString())))
        assertTrue(OperationCommands.legacy(JSONObject().put("key",entry()),owner,id))
        assertTrue(OperationCommands.legacy(JSONObject().put("key",entry("cmd_op_save_project_milestones").put("error","Delivery unconfirmed")),owner,id))
        assertFalse(OperationCommands.legacy(JSONObject().put("key",entry(scope="$other:$id")),owner,id))
        assertFalse(OperationCommands.legacy(JSONObject().put("key",entry(target=other)),owner,id))
        assertFalse(OperationCommands.legacy(JSONObject().put("key",entry(kind="cmd_op_task_progress")),owner,id))
        val damaged=entry();damaged.getJSONObject("body").getJSONObject("fields").put("payload","interrupted")
        assertTrue(OperationCommands.legacy(JSONObject().put("key",damaged),owner,id))
    }
}
