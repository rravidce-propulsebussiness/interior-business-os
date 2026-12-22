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
class OperationRefreshTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val project="22222222-2222-4222-8222-222222222222"
    private val old="33333333-3333-4333-8333-333333333333"
    private val newer="44444444-4444-4444-8444-444444444444"
    @Test fun exactAcknowledgementRefreshesSourceRegisterAndProjectWithoutGrantRenewal() {
        val hints=OperationRefresh.record(JSONObject(),id,project,old)
        for(name in listOf(OperationWorkspaces.PREFIX+id,OperationWorkspaces.ENTITY,"operations","projects",ProjectWorkspaces.PREFIX+project))
            assertEquals(old,OperationRefresh.token(hints,name))
        assertEquals(listOf(id),OperationRefresh.targets(hints));assertEquals(listOf(project),OperationRefresh.projects(hints))
        assertNull(OperationRefresh.token(hints,OperationWorkspaces.PREFIX+project))
        assertFalse(hints.has("verified"));assertFalse(hints.has("leaseMs"))
    }
    @Test fun olderRefreshCannotClearNewerAckAndMalformedModuleNamesNeverBecomeRequests() {
        val hints=OperationRefresh.record(OperationRefresh.record(JSONObject(),id,project,old),id,project,newer)
        val after=OperationRefresh.complete(hints,OperationWorkspaces.ENTITY,old)
        assertEquals(newer,OperationRefresh.token(after,OperationWorkspaces.ENTITY))
        val done=OperationRefresh.complete(after,OperationWorkspaces.PREFIX+id,newer)
        assertNull(OperationRefresh.token(done,OperationWorkspaces.PREFIX+id));assertEquals(newer,OperationRefresh.token(done,ProjectWorkspaces.PREFIX+project))
        assertThrows(IllegalArgumentException::class.java) {OperationRefresh.targets(JSONObject().put("operation-workspaces:unknown:$id",old))}
        assertThrows(IllegalArgumentException::class.java) {OperationRefresh.record(JSONObject(),id,"../project",old)}
    }
}
