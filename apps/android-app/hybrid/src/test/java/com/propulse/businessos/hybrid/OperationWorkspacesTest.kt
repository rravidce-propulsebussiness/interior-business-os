package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class OperationWorkspacesTest {
    private val id="11111111-1111-4111-8111-111111111111"
    private val project="22222222-2222-4222-8222-222222222222"
    private val other="33333333-3333-4333-8333-333333333333"
    private val owner="44444444-4444-4444-8444-444444444444:55555555-5555-4555-8555-555555555555"
    private val start=10*OfflineGrant.DAY
    private fun uri(query:String="id=$id")=Uri.parse("https://example.org${OperationWorkspaces.PATH}?$query")
    private fun access()=JSONObject().put("schemaVersion",1).put("action",OperationWorkspaces.ACTION).put("sourceEntity",OperationWorkspaces.ENTITY)
        .put("sourceId",id).put("sourceVersion",3).put("sourceStatus","in_progress").put("organizationId",owner.substringAfter(':'))
        .put("projectId",project).put("permissions",JSONObject().put("view",true).put("submit",true))
    private fun header()=JSONObject().put("module",OperationWorkspaces.PREFIX+id).put("mobileScope",owner).put("version","a".repeat(64))
        .put("verified",start).put("leaseMs",OfflineGrant.DAY).put("operationAccess",access())
    private fun props()=JSONObject().put("access",access()).put("details",JSONArray().put(JSONObject().put("id",id).put("data",access()
        .put("initial",JSONObject().put("id",id).put("version",3).put("status","in_progress").put("completion_percentage","33.25").put("reason",""))
        .put("choices",JSONObject()))))
    private fun row(id:String=this.id,status:String="in_progress")=JSONObject().put("id",id).put("project_id",project).put("version",3).put("status",status)

    @Test fun onlyFixedCanonicalActionsAndPinnedQueryIdentityEnterTheRuntime() {
        for(query in listOf("id=$id","id=$id&project=$project","project=$project&id=$id"))
            assertEquals(OperationWorkspaces.PREFIX+id,ModuleRuntime.module(uri(query),true))
        for(query in listOf("","project=$project","id=$id&id=$other","id=$id&project=$project&project=$other",
            "id=$id&plan=$other","id=$id&predecessor=$other","%69d=$id","id=%31${id.substring(1)}","id=$id&","id=$id#old"))
            assertNull(OperationWorkspaces.module(uri(query)))
        for(path in listOf("${OperationWorkspaces.PATH}/","/dashboard/operations/command/%6dilestone_progress","/dashboard/operations/command/unknown_action"))
            assertNull(OperationWorkspaces.module(Uri.parse("$path?id=$id")))
        assertTrue(OperationWorkspaces.permits(header(),uri("id=$id&project=$project"),owner))
        assertFalse(OperationWorkspaces.permits(header(),uri("id=$id&project=$other"),owner))
    }
    @Test fun flatDetailAndGrantMustAgreeIncludingTypedPermissionAndInitialVersion() {
        assertNotNull(OperationWorkspaces.select(props(),uri()))
        fun reject(change:(JSONObject)->Unit) {val value=props();change(value);assertNull(OperationWorkspaces.select(value,uri()))}
        reject {it.getJSONObject("access").put("sourceVersion",4)}
        reject {it.getJSONObject("access").put("projectId",other)}
        reject {it.getJSONObject("access").put("sourceEntity","project_tasks")}
        reject {it.getJSONObject("access").getJSONObject("permissions").put("submit","true")}
        reject {it.getJSONArray("details").getJSONObject(0).put("id",other)}
        reject {it.getJSONArray("details").getJSONObject(0).getJSONObject("data").getJSONObject("initial").put("version",2)}
        reject {it.getJSONArray("details").getJSONObject(0).getJSONObject("data").getJSONObject("choices").put("projects",JSONArray())}
        assertFalse(OperationWorkspaces.valid(header(),owner,id,start+OfflineGrant.DAY))
        assertFalse(OperationWorkspaces.valid(header().put("leaseMs",OfflineGrant.DAY*7),owner,id,start))
        assertFalse(OperationWorkspaces.valid(header(),"$other:${owner.substringAfter(':')}",id,start))
    }
    @Test fun encryptedRegisterIndexPreservesTypedSourceMembershipWithoutOpeningBodies() {
        val register=JSONObject().put("entity",OperationWorkspaces.ENTITY).put("directoryComplete",true)
            .put("actions",JSONObject().put("milestoneProgress",true)).put("records",JSONArray().put(row()).put(row(other,"completed")))
        val data=JSONObject().put("options",JSONObject().put("module",OperationWorkspaces.ENTITY).put("props",register))
        val (sealed,_)=RecordStore.split("editor:scope:module:${OperationWorkspaces.ENTITY}",data)
        val header=RecordStore.moduleHeader(sealed,false){error("Register membership must not decrypt business rows")}
        val rows=header.getJSONArray("operationMembers")
        assertTrue(header.getBoolean("directoryComplete"));assertTrue(header.getJSONObject("actions").getBoolean("milestoneProgress"))
        assertTrue(rows.getJSONObject(0).opt("version") is Number)
        assertTrue(OperationWorkspaces.matches(rows.getJSONObject(0),access()))
        assertFalse(OperationWorkspaces.matches(rows.getJSONObject(0),access().put("sourceVersion",4)))
        assertFalse(OperationWorkspaces.matches(rows.getJSONObject(0),access().put("projectId",other)))
        assertEquals(listOf(id),OperationWorkspaces.pending(rows,""))
        assertThrows(IllegalArgumentException::class.java) {OperationWorkspaces.inventory(JSONArray().put(row()).put(row()))}
        val (detail,_)=RecordStore.split("editor:scope:module:${OperationWorkspaces.PREFIX}$id",JSONObject().put("options",JSONObject()
            .put("module",OperationWorkspaces.PREFIX+id).put("props",props())))
        assertEquals(access().toString(),RecordStore.moduleHeader(detail,false){error("Detail grant must be projected")}.getJSONObject("operationAccess").toString())
    }
    @Test fun recordActionNeedsCompleteRegisterRightsAndTerminalMilestonesStayViewOnly() {
        val props=JSONObject().put("entity",OperationWorkspaces.ENTITY).put("directoryComplete",true)
            .put("actions",JSONObject().put("milestoneProgress",true)).put("records",JSONArray().put(row()))
        val route=Uri.parse("/dashboard/operations/project_milestones/$id")
        assertTrue(ModuleRuntime.registerPage(props,route)!!.getBoolean("milestoneProgress"))
        props.put("directoryComplete",false)
        assertFalse(ModuleRuntime.registerPage(props,route)!!.getBoolean("milestoneProgress"))
        props.put("directoryComplete",true).getJSONObject("actions").put("milestoneProgress","true")
        assertFalse(ModuleRuntime.registerPage(props,route)!!.getBoolean("milestoneProgress"))
        val terminal=header();terminal.getJSONObject("operationAccess").put("sourceStatus","completed").getJSONObject("permissions").put("submit",false)
        val grant=OperationDrafts.grant(terminal,owner,id,start,true,true)
        assertNotNull(grant);assertFalse(grant!!.submit)
        assertNull(OperationDrafts.grant(header(),owner,id,start,false,true))
        assertFalse(OperationDrafts.grant(header(),owner,id,start,true,false)!!.submit)
    }
    @Test fun broadOperationsGrantCannotOverrideRemovedExactSourceOrOptionalProject() {
        fun policy(member:Boolean)=EditorAccess.Policy(owner,"a".repeat(64),"session",start,true,
            {name->if(name==OperationWorkspaces.PREFIX+id)header() else header().put("module",name)},
            {JSONObject()},{JSONObject()},{false},{false},{false},operationMember={target,access->member && target==id && OperationWorkspaces.matches(row(),access)})
        val command=OperationCommands.derive(id,3,JSONObject().put("form",JSONObject().put("status","in_progress").put("completion_percentage","30").put("reason","")))
        val pending=JSONObject().put("key",other).put("kind","operation").put("state","pending").put("input",command)
        assertTrue(policy(true).allows(pending));assertTrue(policy(true).route(uri()))
        assertFalse(policy(false).allows(pending));assertFalse(policy(false).route(uri()))
        assertFalse(policy(true).route(uri("id=$id&project=$other")))
        assertEquals(pending.toString(),OperationDrafts.merge(JSONArray().put(pending),JSONArray()){false}.getJSONObject(0).toString())
    }
    private fun noteAccess(status:String="done",submit:Boolean=true)=access().put("action",OperationWorkspaces.NOTE).put("sourceEntity",OperationWorkspaces.TASKS)
        .put("sourceStatus",status).put("permissions",JSONObject().put("view",true).put("submit",submit))
    private fun noteHeader(status:String="done",submit:Boolean=true)=header().put("module","operation-workspaces:site_note:$id").put("operationAccess",noteAccess(status,submit))
    private fun noteProps()=JSONObject().put("access",noteAccess()).put("details",JSONArray().put(JSONObject().put("id",id).put("data",noteAccess()
        .put("initial",JSONObject().put("id",id).put("version",3).put("note","")).put("choices",JSONObject()))))
    @Test fun siteNoteRoutesAndFlatGrantsCannotAliasMilestoneOrChangeSourceIdentity() {
        val route=Uri.parse("/dashboard/operations/command/site_note?id=$id&project=$project")
        assertEquals("operation-workspaces:site_note:$id",ModuleRuntime.module(route,true))
        assertNotNull(OperationWorkspaces.select(noteProps(),route))
        assertTrue(OperationWorkspaces.permits(noteHeader(),route,owner))
        assertFalse(OperationWorkspaces.permits(noteHeader(),uri(),owner))
        assertFalse(OperationWorkspaces.permits(header(),route,owner))
        for(path in listOf("/dashboard/operations/command/site_note/","/dashboard/operations/command/%73ite_note","/dashboard/operations/command/site%5fnote")) {
            val alias=Uri.parse("$path?id=$id")
            assertNull(OperationWorkspaces.module(alias));assertTrue(OperationWorkspaces.routeFamily(alias))
        }
        for(query in listOf("id=$id&id=$other","id=$id&plan=$other","id=$id&predecessor=$other","id=$id&project=$project&project=$other","%69d=$id","id=%31${id.substring(1)}"))
            assertNull(OperationWorkspaces.module(Uri.parse("/dashboard/operations/command/site_note?$query")))
        fun reject(change:(JSONObject)->Unit) {val value=noteProps();change(value);assertNull(OperationWorkspaces.select(value,route))}
        reject {it.getJSONObject("access").put("sourceEntity",OperationWorkspaces.ENTITY)}
        reject {it.getJSONObject("access").put("sourceStatus","completed")}
        reject {it.getJSONObject("access").getJSONObject("permissions").put("submit","true")}
        reject {it.getJSONArray("details").getJSONObject(0).getJSONObject("data").getJSONObject("initial").put("version",4)}
        reject {it.getJSONArray("details").getJSONObject(0).getJSONObject("data").getJSONObject("initial").put("note","Untrusted previous note")}
        assertFalse(OperationWorkspaces.valid(noteHeader(),owner,id,start+OfflineGrant.DAY,OperationWorkspaces.NOTE))
        assertFalse(OperationWorkspaces.valid(noteHeader(),"$other:${owner.substringAfter(':')}",id,start,OperationWorkspaces.NOTE))
    }
    @Test fun finalTasksRemainEligibleForNotesButClosedPlanAndRemovedMembershipCannotGrantSubmit() {
        val props=JSONObject().put("entity",OperationWorkspaces.TASKS).put("directoryComplete",true)
            .put("actions",JSONObject().put("siteNote",true)).put("records",JSONArray().put(row(status="done")).put(row(other,"cancelled")))
        val detail=ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/project_tasks/$id"))!!
        assertTrue(detail.getJSONObject("actions").getBoolean("siteNote"))
        assertEquals(listOf(id,other),OperationWorkspaces.pending(props.getJSONArray("records"),"",action=OperationWorkspaces.NOTE))
        for(status in listOf("done","cancelled"))assertTrue(OperationDrafts.grant(noteHeader(status),owner,id,start,true,true,OperationWorkspaces.NOTE)!!.submit)
        val closed=OperationDrafts.grant(noteHeader(submit=false),owner,id,start,true,true,OperationWorkspaces.NOTE)!!
        assertEquals(3L,closed.version);assertFalse(closed.submit)
        assertNull(OperationDrafts.grant(noteHeader(),owner,id,start,false,true,OperationWorkspaces.NOTE))
        assertFalse(OperationDrafts.grant(noteHeader(),owner,id,start,true,false,OperationWorkspaces.NOTE)!!.submit)
        props.getJSONObject("actions").put("siteNote","true")
        assertFalse(OperationWorkspaces.canOpen(props,row(status="done"),OperationWorkspaces.NOTE))
    }
    @Test fun taskOnlyMenuAndTypedMembershipWorkWithoutBroadExecutionOrProjectNavigation() {
        val route="/dashboard/operations/project_tasks"
        val menu=JSONArray().put(JSONObject().put("href",route).put("children",JSONArray().put(JSONObject().put("href",route))))
        val taskModules=ModuleRuntime.available(menu)
        assertEquals(setOf(OperationWorkspaces.TASKS,OperationStructureWorkspaces.directory(OperationWorkspaces.TASKS)),taskModules)
        val milestoneModules=ModuleRuntime.available(JSONArray().put(JSONObject().put("href","/dashboard/operations/project_milestones")))
        assertEquals(setOf(OperationWorkspaces.ENTITY,OperationStructureWorkspaces.directory(OperationWorkspaces.ENTITY)),milestoneModules)
        for(modules in listOf(taskModules,milestoneModules)) {
            assertFalse("execution_plans" in modules);assertFalse("projects" in modules);assertFalse("operations" in modules)
        }
        assertEquals("base:operation-sync",ModuleRuntime.operationCursor("base",OperationWorkspaces.ACTION))
        assertEquals("base:operation-sync:site_note",ModuleRuntime.operationCursor("base",OperationWorkspaces.NOTE))
        val props=JSONObject().put("entity",OperationWorkspaces.TASKS).put("directoryComplete",true)
            .put("actions",JSONObject().put("siteNote",true)).put("records",JSONArray().put(row(status="done")))
        val (sealed,_)=RecordStore.split("editor:scope:module:project_tasks",JSONObject().put("options",JSONObject().put("module",OperationWorkspaces.TASKS).put("props",props)))
        val typedHeader=RecordStore.moduleHeader(sealed,false){error("Typed task membership must not open business bodies")}
        assertTrue(typedHeader.getJSONObject("actions").getBoolean("siteNote"));assertTrue(typedHeader.getBoolean("directoryComplete"))
        assertTrue(OperationWorkspaces.matches(typedHeader.getJSONArray("operationMembers").getJSONObject(0),noteAccess()))
        fun policy(member:Boolean)=EditorAccess.Policy(owner,"a".repeat(64),"session",start,true,
            {name->if(name=="operation-workspaces:site_note:$id")noteHeader() else header().put("module",name)},
            {JSONObject()},{JSONObject()},{false},{false},{false},operationMember={target,access->member && target==id && OperationWorkspaces.matches(row(status="done"),access)})
        val command=OperationCommands.derive(id,3,JSONObject().put("form",JSONObject().put("note","Retain this task note")),OperationWorkspaces.NOTE)
        val pending=JSONObject().put("key",other).put("kind","operation").put("state","pending").put("input",command)
        assertTrue(policy(true).allows(pending));assertTrue(policy(true).route(Uri.parse("/dashboard/operations/command/site_note?id=$id")))
        assertFalse(policy(false).allows(pending));assertFalse(policy(false).route(Uri.parse("/dashboard/operations/command/site_note?id=$id")))
        assertEquals(pending.toString(),OperationDrafts.merge(JSONArray().put(pending),JSONArray()){false}.getJSONObject(0).toString())
    }
    private fun progressAccess(status:String="in_progress",submit:Boolean=true,complete:Boolean=true)=access()
        .put("action",OperationWorkspaces.TASK_PROGRESS).put("sourceEntity",OperationWorkspaces.TASKS).put("sourceStatus",status)
        .put("permissions",JSONObject().put("view",true).put("submit",submit).put("complete",complete))
    private fun progressHeader(status:String="in_progress",submit:Boolean=true,complete:Boolean=true)=header()
        .put("module","operation-workspaces:task_progress:$id").put("operationAccess",progressAccess(status,submit,complete))
    @Test fun taskProgressRequiresItsOwnTypedCompletionPermissionAndCanonicalInitialFields() {
        val route=Uri.parse("/dashboard/operations/command/task_progress?id=$id&project=$project")
        val props=JSONObject().put("access",progressAccess()).put("details",JSONArray().put(JSONObject().put("id",id).put("data",progressAccess()
            .put("initial",JSONObject().put("id",id).put("version",3).put("status","in_progress").put("completion_percentage","33.25").put("reason",""))
            .put("choices",JSONObject()))))
        assertEquals("operation-workspaces:task_progress:$id",ModuleRuntime.module(route,true))
        assertNotNull(OperationWorkspaces.select(props,route));assertTrue(OperationWorkspaces.permits(progressHeader(),route,owner))
        assertFalse(OperationWorkspaces.permits(noteHeader(),route,owner))
        assertFalse(OperationWorkspaces.permits(progressHeader(),Uri.parse("/dashboard/operations/command/site_note?id=$id"),owner))
        for(value in listOf(progressAccess().apply {getJSONObject("permissions").remove("complete")},
            progressAccess().apply {getJSONObject("permissions").put("complete","true")},progressAccess(submit=false),progressAccess(status="done")))
            assertFalse(OperationWorkspaces.validAccess(value))
        assertTrue(OperationWorkspaces.validAccess(progressAccess(submit=false,complete=false)))
        assertTrue(OperationWorkspaces.validAccess(noteAccess()))
        val missing=JSONObject(props.toString()).apply {getJSONObject("access").getJSONObject("permissions").remove("complete")}
        assertNull(OperationWorkspaces.select(missing,route))
        val mismatched=JSONObject(props.toString()).apply {getJSONArray("details").getJSONObject(0).getJSONObject("data").getJSONObject("initial").put("status","todo")}
        assertNull(OperationWorkspaces.select(mismatched,route))
        for(path in listOf("/dashboard/operations/command/task_progress/","/dashboard/operations/command/%74ask_progress"))
            assertNull(OperationWorkspaces.module(Uri.parse("$path?id=$id")))
    }
    @Test fun oneTaskMembershipSchemaProjectsIndependentNoteAndProgressFlagsWithoutChangingMilestoneRules() {
        assertEquals(listOf(OperationWorkspaces.NOTE,OperationWorkspaces.TASK_PROGRESS),OperationWorkspaces.actionsForEntity(OperationWorkspaces.TASKS).map {it.action})
        val rows=JSONArray().put(row()).put(row(other,"done"))
        val props=JSONObject().put("entity",OperationWorkspaces.TASKS).put("directoryComplete",true)
            .put("actions",JSONObject().put("siteNote",true).put("taskProgress",true)).put("records",rows)
        val active=ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/project_tasks/$id"))!!.getJSONObject("actions")
        assertTrue(active.getBoolean("siteNote"));assertTrue(active.getBoolean("taskProgress"))
        val terminal=ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/project_tasks/$other"))!!.getJSONObject("actions")
        assertTrue(terminal.getBoolean("siteNote"));assertFalse(terminal.getBoolean("taskProgress"))
        assertEquals(listOf(id),OperationWorkspaces.pending(rows,"",action=OperationWorkspaces.TASK_PROGRESS))
        assertEquals(listOf(id,other),OperationWorkspaces.pending(rows,"",action=OperationWorkspaces.NOTE))
        props.getJSONObject("actions").put("taskProgress",false)
        val reduced=ModuleRuntime.registerPage(props,Uri.parse("/dashboard/operations/project_tasks/$id"))!!.getJSONObject("actions")
        assertTrue(reduced.getBoolean("siteNote"));assertFalse(reduced.getBoolean("taskProgress"))
        val (sealed,_)=RecordStore.split("editor:scope:module:project_tasks",JSONObject().put("options",JSONObject().put("module",OperationWorkspaces.TASKS).put("props",props)))
        val typed=RecordStore.moduleHeader(sealed,false){error("One shared typed inventory must not open rows")}
        assertEquals(2,typed.getJSONArray("operationMembers").length());assertTrue(typed.getJSONObject("actions").getBoolean("siteNote"))
        assertFalse(typed.getJSONObject("actions").getBoolean("taskProgress"))
        assertEquals("base:operation-sync:site_note",ModuleRuntime.operationCursor("base",OperationWorkspaces.NOTE))
        assertEquals("base:operation-sync:task_progress",ModuleRuntime.operationCursor("base",OperationWorkspaces.TASK_PROGRESS))
    }
    @Test fun sameTaskVersionCanLoseCompletionAndFinalTaskProgressCannotReuseNoteEligibility() {
        val before=OperationDrafts.grant(progressHeader(),owner,id,start,true,true,OperationWorkspaces.TASK_PROGRESS)!!
        val reduced=OperationDrafts.grant(progressHeader(complete=false),owner,id,start,true,true,OperationWorkspaces.TASK_PROGRESS)!!
        assertEquals(before.version,reduced.version);assertTrue(before.complete);assertFalse(reduced.complete);assertTrue(reduced.submit)
        for(status in listOf("done","cancelled")) {
            val progress=OperationDrafts.grant(progressHeader(status,false,false),owner,id,start,true,true,OperationWorkspaces.TASK_PROGRESS)!!
            assertFalse(progress.submit);assertFalse(progress.complete)
            assertTrue(OperationDrafts.grant(noteHeader(status),owner,id,start,true,true,OperationWorkspaces.NOTE)!!.submit)
        }
        assertNull(OperationDrafts.grant(progressHeader(),owner,id,start,false,true,OperationWorkspaces.TASK_PROGRESS))
    }
}
