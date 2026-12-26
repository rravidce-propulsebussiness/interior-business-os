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
class OperationRequestSourcesTest {
    private val f=RequestFixture
    private fun header(value:JSONObject=f.module()):JSONObject {
        val (envelope,_)=RecordStore.split(f.moduleKey,value)
        return RecordStore.moduleHeader(envelope,false){error("Authority must use authenticated indexes without business rows")}
    }
    @Test fun headerIndexesEverySourceAndChoiceWithoutOpeningRequestBodies() {
        val saved=header();assertEquals(1,saved.getJSONArray("operationRequestMembers").length())
        assertEquals(64,saved.getJSONArray("operationRequestMembers").getJSONObject(0).getString("sourceHash").length)
        assertFalse(saved.getJSONArray("operationRequestMembers").getJSONObject(0).has("items"))
        assertEquals(2,saved.getJSONObject("operationRequestChoices").getJSONArray("materials").length())
        assertTrue(OperationRequestSources.grant(saved,f.owner,f.project,f.target().id,f.now)!!.writable)
    }
    @Test fun exactSelectedBodyMustMatchTheAuthenticatedIndex() {
        val first=f.target(OperationRequestSources.APPROVE);val second=f.target(OperationRequestSources.APPROVE,f.request2)
        val (envelope,bodies)=RecordStore.split(f.moduleKey,f.module(JSONArray().put(f.source(first)).put(f.source(second))))
        var opened=0
        val saved=RecordStore.operationRequest(envelope,f.request,true) {revision->opened++;bodies.getValue(revision)}
        assertEquals(1,opened);val grant=OperationRequestSources.grant(saved,f.owner,f.project,first.id,f.now)!!
        assertEquals(first,grant.target);assertEquals(2,grant.source()!!.getJSONArray("items").length())
        val changed=f.copy(f.source(first));changed.getJSONArray("items").getJSONObject(0).put("quantity","99")
        assertThrows(Exception::class.java){RecordStore.operationRequest(envelope,f.request,true){changed.toString().toByteArray()}}
        val absent=RecordStore.operationRequest(envelope,f.local2,true){error("Missing identity must not open any body")}
        assertNull(OperationRequestSources.grant(absent,f.owner,f.project,OperationRequestSources.sourceId(OperationRequestSources.APPROVE,f.local2),f.now)!!.target)
    }
    @Test fun exactScopedModuleOwnerLeaseAndReadAuthorityAreRequired() {
        val saved=header();assertTrue(OperationRequestSources.readable(saved,f.owner,f.project,f.now))
        assertFalse(OperationRequestSources.readable(JSONObject(),f.owner,f.project,f.now))
        assertFalse(OperationRequestSources.readable(saved,f.owner,f.project,f.now+OfflineGrant.DAY))
        assertFalse(OperationRequestSources.readable(saved,f.owner,f.request,f.now))
        for((field,value) in listOf("mobileScope" to f.project+":"+f.project,"operationRequestOrganizationId" to f.project,"operationRequestProjectId" to f.request2,"module" to ProjectWorkspaces.PREFIX+f.project,"version" to "unverified"))
            assertFalse(OperationRequestSources.readable(f.copy(saved).put(field,value),f.owner,f.project,f.now))
        val denied=f.copy(saved);denied.getJSONObject("operationRequestAccess").put("view",false).put("submit",false)
        assertFalse(OperationRequestSources.readable(denied,f.owner,f.project,f.now))
    }
    @Test fun completeReadOnlySourcesAndIncompleteReadAuthorityRemainDistinct() {
        val target=f.target(OperationRequestSources.APPROVE)
        val readOnly=f.module(JSONArray().put(f.source(target,false)),f.source(allowed=false),submit=false)
        val (envelope,bodies)=RecordStore.split(f.moduleKey,readOnly);val saved=RecordStore.operationRequest(envelope,f.request,true){bodies.getValue(it)}
        val grant=OperationRequestSources.grant(saved,f.owner,f.project,target.id,f.now)!!
        assertEquals(target,grant.target);assertFalse(grant.writable);assertNotNull(grant.source())
        val incomplete=header(f.module(JSONArray(),null,OperationRequestSources.emptyChoices(),complete=false,submit=false))
        assertTrue(OperationRequestSources.readable(incomplete,f.owner,f.project,f.now))
        assertNull(OperationRequestSources.grant(incomplete,f.owner,f.project,target.id,f.now)!!.target)
        val malformed=f.copy(incomplete).put("operationRequestCreation",f.source())
        assertNull(OperationRequestSources.grant(malformed,f.owner,f.project,f.target().id,f.now))
    }
    @Test fun creationAndApprovalSourcesRejectDuplicateOrCrossProjectInventories() {
        val duplicate=f.source(f.target(OperationRequestSources.APPROVE));duplicate.getJSONArray("items").put(f.copy(duplicate.getJSONArray("items").getJSONObject(0)))
        assertThrows(Exception::class.java){OperationRequestSources.source(duplicate)}
        val wrongChoice=f.choices();wrongChoice.getJSONArray("sites").getJSONObject(0).put("projectId",f.request2)
        assertThrows(Exception::class.java){OperationRequestSources.choices(wrongChoice,f.project)}
        val changed=f.source(f.target(OperationRequestSources.APPROVE));changed.put("status","draft")
        assertThrows(Exception::class.java){OperationRequestSources.source(changed)}
        assertThrows(Exception::class.java){OperationRequestSources.publicTarget(f.target().publicJson().put("version",1))}
        assertThrows(Exception::class.java){OperationRequestSources.selected(OperationRequestSources.CREATE,f.project,f.local,f.target(OperationRequestSources.APPROVE).publicJson())}
    }
    @Test fun directoryProjectionRetainsAllCurrentSourcesAndChoices() {
        val target=f.target(OperationRequestSources.APPROVE);val data=f.module();val (envelope,bodies)=RecordStore.split(f.moduleKey,data)
        val query=DirectoryQuery(OperationRequestWorkspaces.PREFIX+f.project,Uri.parse("/dashboard/operations/command/request_approve?id=${f.request}&project=${f.project}"))
        val selected=RecordStore.join(envelope,0,Int.MAX_VALUE,{bodies.getValue(it)},query)
        val props=OperationRequestWorkspaces.select(selected.getJSONObject("options").getJSONObject("props"),Uri.parse("/dashboard/operations/command/request_approve?project=${f.project}&id=${f.request}"),f.owner)!!
        assertEquals(1,props.getJSONArray("sources").length());assertEquals(2,props.getJSONObject("choices").getJSONArray("materials").length())
        assertEquals(target.requestId,props.getString("requestId"));assertEquals(target.operation,props.getString("action"))
    }
    @Test fun exactScopedRoutesAndReadOnlyUnscopedChooserDoNotAliasLegacyCreation() {
        val create="/dashboard/operations/command/request_create";assertEquals(OperationRequestWorkspaces.CHOOSER,ModuleRuntime.module(Uri.parse(create),true))
        assertEquals(OperationRequestWorkspaces.PREFIX+f.project,ModuleRuntime.module(Uri.parse("$create?project=${f.project}"),true))
        for(action in OperationRequestSources.operations.drop(1))assertEquals(OperationRequestWorkspaces.PREFIX+f.project,ModuleRuntime.module(Uri.parse("/dashboard/operations/command/$action?id=${f.request}&project=${f.project}"),true))
        for(bad in listOf("$create?","$create#x","$create?project=${f.project}&project=${f.project}","$create?project=${f.project}&id=${f.request}","$create/?project=${f.project}","$create?project=${f.local.uppercase()}"))assertNull(OperationRequestWorkspaces.route(Uri.parse(bad)))
        val chooser=OperationRequestWorkspaces.projectChoices(JSONArray().put(JSONObject().put("id",f.project).put("label","Current project")))
        assertTrue(chooser.getBoolean("local"));assertEquals(setOf("projects","local"),OperationRequestSources.fields(chooser));assertFalse(chooser.has("access"))
        assertThrows(Exception::class.java){OperationRequestWorkspaces.projectChoices(JSONArray().put(JSONObject().put("id",f.project).put("name","Unverified legacy options")))}
    }
    @Test fun minimalProjectDirectoryIsIndexedScopedBoundedAndNeverARequestGrant() {
        val key="${f.queueKey}:quotation-options:module:${OperationRequestWorkspaces.DIRECTORY}"
        val snapshot=JSONObject().put("mobileScope",f.owner).put("version","a".repeat(64)).put("verified",f.now).put("leaseMs",OfflineGrant.DAY)
            .put("options",JSONObject().put("module",OperationRequestWorkspaces.DIRECTORY).put("props",JSONObject().put("organizationId",f.owner.substringAfter(':'))
                .put("access",JSONObject().put("schemaVersion",1).put("complete",true).put("view",true))
                .put("projects",JSONArray().put(JSONObject().put("id",f.project).put("label","Request-only project 保留")))))
        val (envelope,bodies)=RecordStore.split(key,snapshot)
        val saved=RecordStore.moduleHeader(envelope,false){error("Chooser must use the authenticated minimal directory without business rows")}
        assertTrue(OperationRequestWorkspaces.directoryReadable(saved,f.owner,f.now))
        assertEquals(listOf(f.project),OperationRequestWorkspaces.directoryMembers(saved,f.owner,f.now))
        val choices=OperationRequestWorkspaces.projectChoices(saved.getJSONArray("requestProjectMembers"))
        assertEquals("Request-only project 保留",choices.getJSONArray("projects").getJSONObject(0).getString("label"))
        assertFalse(OperationRequestSources.readable(saved,f.owner,f.project,f.now))
        assertFalse(OperationRequestWorkspaces.directoryReadable(saved,f.owner,f.now+OfflineGrant.DAY))
        for((field,value) in listOf("mobileScope" to f.project+":"+f.project,"module" to "operations","requestProjectOrganizationId" to f.project,"version" to "unverified"))
            assertFalse(OperationRequestWorkspaces.directoryReadable(f.copy(saved).put(field,value),f.owner,f.now))
        for(field in listOf("complete","view")) {
            val denied=f.copy(saved);denied.getJSONObject("requestProjectAccess").put(field,false)
            assertFalse(OperationRequestWorkspaces.directoryReadable(denied,f.owner,f.now));assertEquals(emptyList<String>(),OperationRequestWorkspaces.directoryMembers(denied,f.owner,f.now))
        }
        val joined=RecordStore.join(envelope,0,Int.MAX_VALUE,{bodies.getValue(it)},DirectoryQuery(OperationRequestWorkspaces.DIRECTORY,Uri.parse("/dashboard/operations/command/request_create")))
        assertEquals(1,joined.getJSONObject("options").getJSONObject("props").getJSONArray("projects").length())
        val duplicate=f.copy(saved);duplicate.getJSONArray("requestProjectMembers").put(JSONObject().put("id",f.project).put("label","Duplicate"))
        assertFalse(OperationRequestWorkspaces.directoryReadable(duplicate,f.owner,f.now))
        assertThrows(Exception::class.java){OperationRequestWorkspaces.projectInventory(JSONArray((0..250).map {JSONObject().put("id",f.project).put("label","Too many")}))}
    }
    @Test fun requestRegisterNavigationDoesNotFetchTheFullProjectsOrOperationsModules() {
        for(href in listOf("/dashboard/operations","/dashboard/operations/material_issue_requests")) {
            val allowed=ModuleRuntime.available(JSONArray().put(JSONObject().put("href",href)))
            assertTrue(OperationRequestWorkspaces.DIRECTORY in allowed);assertFalse("projects" in allowed)
            if(href.endsWith("material_issue_requests"))assertFalse("operations" in allowed)
        }
        val unrelated=ModuleRuntime.available(JSONArray().put(JSONObject().put("href","/dashboard/settings")))
        assertFalse(OperationRequestWorkspaces.DIRECTORY in unrelated)
    }
    @Test fun scopedRequestReadAndRetainedRowVisibilityDoNotDependOnNavigationDirectories() {
        val name=OperationRequestWorkspaces.PREFIX+f.project;val saved=header();val row=f.pending().queue.getJSONArray("rows").getJSONObject(0)
        fun policy(value:JSONObject,now:Long=f.now)=EditorAccess.Policy(f.owner,f.menu,"session",now,true,
            {requested->assertEquals(name,requested);value},{JSONObject()},{JSONObject()},{false},{error("Projects membership must not grant request access")},{false})
        assertTrue(policy(saved).route(Uri.parse("/dashboard/operations/command/request_create?project=${f.project}")))
        assertTrue(policy(saved).allows(row));assertFalse(policy(saved,f.now+OfflineGrant.DAY).allows(row))
        val revoked=f.copy(saved);revoked.getJSONObject("operationRequestAccess").put("view",false).put("submit",false)
        assertFalse(policy(revoked).allows(row));assertFalse(policy(JSONObject()).allows(row))
    }
    @Test fun dedicatedAndEmbeddedRequestRevocationRequireMountedGrantRevalidation() {
        val name=OperationRequestWorkspaces.PREFIX+f.project
        assertTrue(OperationRequestWorkspaces.revalidate(name));assertTrue(OperationRequestWorkspaces.revalidate("material_issue_requests"))
        assertTrue(OperationRequestWorkspaces.revalidate(OperationRequestWorkspaces.CHOOSER))
        assertTrue(OperationRequestWorkspaces.invalidated(OperationRequestWorkspaces.CHOOSER,OperationRequestWorkspaces.DIRECTORY))
        assertTrue(OperationRequestWorkspaces.invalidated("material_issue_requests",name))
        assertFalse(OperationRequestWorkspaces.invalidated(name,"projects"));assertFalse(OperationRequestWorkspaces.invalidated(name,OperationRequestWorkspaces.DIRECTORY))
        assertFalse(OperationRequestWorkspaces.invalidated("project_tasks",name));assertFalse(OperationRequestWorkspaces.invalidated(name,"leads"))
    }
    @Test fun refreshHintsKeepRequestSourcesSeparateFromProjectMutationGrants() {
        val hints=OperationRefresh.recordRequest(JSONObject(),f.project,f.claim)
        assertEquals(setOf("projects","operations","material_issue_requests",OperationRequestWorkspaces.PREFIX+f.project),hints.keys().asSequence().toSet())
        assertEquals(listOf(f.project),OperationRefresh.requests(hints));assertEquals(0,OperationRefresh.projects(hints).size)
        assertFalse(hints.has(ProjectWorkspaces.PREFIX+f.project))
        assertEquals(f.claim,OperationRefresh.complete(hints,OperationRequestWorkspaces.PREFIX+f.project,f.key).getString(OperationRequestWorkspaces.PREFIX+f.project))
    }
}
