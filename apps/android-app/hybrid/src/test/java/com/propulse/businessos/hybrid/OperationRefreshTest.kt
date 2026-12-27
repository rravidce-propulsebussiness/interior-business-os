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
    @Test fun taskAndMilestoneHintsWithTheSameUuidRemainIndependentAndRefreshTheirOwnRegister() {
        val milestones=OperationRefresh.record(JSONObject(),id,project,old)
        val both=OperationRefresh.record(milestones,id,project,newer,OperationWorkspaces.NOTE)
        assertEquals(old,OperationRefresh.token(both,OperationWorkspaces.PREFIX+id))
        assertEquals(old,OperationRefresh.token(both,OperationWorkspaces.ENTITY))
        assertEquals(newer,OperationRefresh.token(both,"operation-workspaces:site_note:$id"))
        assertEquals(newer,OperationRefresh.token(both,OperationWorkspaces.TASKS))
        assertEquals(listOf(id),OperationRefresh.targets(both));assertEquals(listOf(id),OperationRefresh.targets(both,OperationWorkspaces.NOTE))
        val after=OperationRefresh.complete(both,"operation-workspaces:site_note:$id",newer)
        assertTrue(OperationRefresh.targets(after,OperationWorkspaces.NOTE).isEmpty())
        assertEquals(listOf(id),OperationRefresh.targets(after));assertEquals(newer,OperationRefresh.token(after,ProjectWorkspaces.PREFIX+project))
        assertFalse(after.has("leaseMs"));assertFalse(after.has("verified"))
    }
    @Test fun eitherTaskMutationRefreshesBothTaskFormsWhileKeepingIndependentHintTokens() {
        val first=OperationRefresh.record(JSONObject(),id,project,old,OperationWorkspaces.NOTE)
        for(action in listOf(OperationWorkspaces.NOTE,OperationWorkspaces.TASK_PROGRESS)) {
            assertEquals(old,OperationRefresh.token(first,OperationWorkspaces.definition(action).name(id)))
            assertEquals(listOf(id),OperationRefresh.targets(first,action))
        }
        val next=OperationRefresh.record(first,id,project,newer,OperationWorkspaces.TASK_PROGRESS)
        val note=OperationWorkspaces.definition(OperationWorkspaces.NOTE).name(id)
        assertEquals(newer,OperationRefresh.token(OperationRefresh.complete(next,note,old),note))
        val refreshed=OperationRefresh.complete(next,note,newer)
        assertNull(OperationRefresh.token(refreshed,note))
        assertEquals(newer,OperationRefresh.token(refreshed,OperationWorkspaces.definition(OperationWorkspaces.TASK_PROGRESS).name(id)))
        assertEquals(newer,OperationRefresh.token(refreshed,OperationWorkspaces.TASKS))
    }
    @Test fun scheduleAcknowledgementRefreshesOnlyItsProjectAndDirectoryWithoutRenewingAccess() {
        val only=OperationRefresh.recordProject(JSONObject(),project,old)
        assertEquals(setOf("projects",ProjectWorkspaces.PREFIX+project),only.keys().asSequence().toSet())
        assertEquals(listOf(project),OperationRefresh.projects(only))
        assertTrue(OperationRefresh.targets(only).isEmpty())
        assertFalse(only.has("verified"));assertFalse(only.has("leaseMs"))
        val prior=OperationRefresh.record(JSONObject(),id,project,old,OperationWorkspaces.NOTE)
        val next=OperationRefresh.recordProject(prior,project,newer)
        assertEquals(old,OperationRefresh.token(next,OperationWorkspaces.definition(OperationWorkspaces.NOTE).name(id)))
        assertEquals(newer,OperationRefresh.token(OperationRefresh.complete(next,ProjectWorkspaces.PREFIX+project,old),ProjectWorkspaces.PREFIX+project))
        val finished=OperationRefresh.complete(next,ProjectWorkspaces.PREFIX+project,newer)
        assertNull(OperationRefresh.token(finished,ProjectWorkspaces.PREFIX+project))
        assertEquals(newer,OperationRefresh.token(finished,"projects"))
        assertEquals(old,OperationRefresh.token(finished,OperationWorkspaces.TASKS))
    }
    @Test fun malformedProjectRefreshEvidenceCannotBecomeAnUnscopedRequest() {
        assertThrows(IllegalArgumentException::class.java) {OperationRefresh.recordProject(JSONObject(),"../project",old)}
        assertThrows(IllegalArgumentException::class.java) {OperationRefresh.recordProject(JSONObject(),project,"not-a-token")}
        assertThrows(IllegalArgumentException::class.java) {OperationRefresh.recordProject(JSONObject().put("unknown",old),project,newer)}
    }
}
