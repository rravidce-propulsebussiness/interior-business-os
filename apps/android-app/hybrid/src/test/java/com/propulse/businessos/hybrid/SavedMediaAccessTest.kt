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
class SavedMediaAccessTest {
    private val user="11111111-1111-4111-8111-111111111111"
    private val org="22222222-2222-4222-8222-222222222222"
    private val project="33333333-3333-4333-8333-333333333333"
    private val id="44444444-4444-4444-8444-444444444444"
    private val other="55555555-5555-4555-8555-555555555555"
    private val scope="$user:$org"
    private val issued=10*OfflineGrant.DAY
    private fun grant(module:String,props:JSONObject,days:Long=1)=JSONObject()
        .put("mobileScope",scope).put("version","a".repeat(64)).put("verified",issued)
        .put("leaseMs",days*OfflineGrant.DAY).put("options",JSONObject().put("module",module).put("props",props))
    private fun allowed(path:String,documents:Map<String,JSONObject>,now:Long=issued)=
        SavedMediaAccess.allowed(Uri.parse("https://example.test$path"),scope,now) { documents[it]?:JSONObject() }
    private fun detail(projectId:String=project,organization:String=org)=JSONObject().put("id",projectId)
        .put("data",JSONObject().put("org",organization).put("project",JSONObject().put("id",projectId))
            .put("site",JSONObject().put("media",JSONArray().put(JSONObject().put("id",id).put("project_id",projectId)))))
    private fun projectGrant(vararg rows:JSONObject)=grant("project-workspaces:$project",JSONObject().put("details",JSONArray(rows.toList())))
    private fun projectDirectory(vararg ids:String)=grant("projects",JSONObject().put("projects",
        JSONArray(ids.map { JSONObject().put("id",it) })),7)
    private fun projectDocuments(workspace:JSONObject)=mapOf("project-workspaces:$project" to workspace,
        "projects" to projectDirectory(project))

    @Test fun projectPhotosRequireCurrentRecordMembershipScopeAndUnexpiredGrant() {
        val path="/dashboard/projects/$project/site/media/$id"
        val current=projectGrant(detail())
        assertTrue(allowed(path,projectDocuments(current)))
        assertFalse(allowed(path,projectDocuments(current),issued+OfflineGrant.DAY))
        assertFalse(allowed(path,projectDocuments(current),issued-1))
        assertFalse(allowed(path,projectDocuments(projectGrant(detail(other)))))
        assertFalse(allowed(path,projectDocuments(projectGrant(detail(organization=other)))))
        assertFalse(allowed("/dashboard/projects/$project/site/media/$other",projectDocuments(current)))
        val removed=detail().apply { getJSONObject("data").getJSONObject("site").put("media",JSONArray()) }
        assertFalse(allowed(path,projectDocuments(projectGrant(removed))))
        assertFalse(allowed(path,projectDocuments(current.put("mobileScope","$other:$org"))))
        val sites=grant("sites",JSONObject().put("projects",JSONArray().put(JSONObject().put("id",project))))
        assertFalse(allowed(path,mapOf("sites" to sites,"projects" to projectDirectory(project))))
        // A project directory alone never grants access to private media.
        assertFalse(allowed(path,projectDocuments(projectGrant())+("sites" to sites)))
        assertFalse(allowed(path,projectDocuments(current)+("sites" to sites)))
        assertFalse(allowed(path,projectDocuments(projectGrant(detail()))+("sites" to sites),issued+OfflineGrant.DAY))
    }

    @Test fun removedProjectCannotUseItsStillUnexpiredDetailedGrant() {
        val path="/dashboard/projects/$project/site/media/$id"
        val current=projectGrant(detail())
        assertFalse(allowed(path,mapOf("project-workspaces:$project" to current)))
        assertFalse(allowed(path,mapOf("project-workspaces:$project" to current,"projects" to projectDirectory(other))))
        assertFalse(allowed(path,mapOf("project-workspaces:$project" to current,"projects" to projectDirectory())))
        assertFalse(allowed(path,projectDocuments(current)+("projects" to projectDirectory(project).put("version","bad"))))
        assertFalse(allowed(path,projectDocuments(current)+("projects" to projectDirectory(project).put("mobileScope","$other:$org"))))
        assertTrue(allowed(path,projectDocuments(current)))
    }

    @Test fun indexedRevisionsSupersedeStaleSharedPagesWithoutDecryptingTheDirectory() {
        val path="/dashboard/quotations/$id/pdf?view=1&_pdf=1798000000000"
        val stale=grant("shared",JSONObject().put("props",JSONObject().put("quotes",
            JSONArray().put(JSONObject().put("id",id)).put(JSONObject().put("id",project)))))
        fun revision(key:String,status:String)=JSONObject().put("row",JSONObject().put("id",key).put("status",status))
            .put("revision",JSONObject().put("id",key).put("quotation_id",project))
        val root=JSONObject().put("id",project).put("latest",revision(other,"draft"))
            .put("hasIssued",true).put("issued",revision(id,"issued"))
        val props=JSONObject().put("organizationId",org).put("directoryComplete",true).put("records",JSONArray().put(root))
        val doc=grant("quotations",props,7)
        assertTrue(allowed(path,mapOf("quotations" to doc)))
        val (sealed,_)=RecordStore.split("editor:scope:menu:module:quotations",doc)
        val header=RecordStore.moduleHeader(sealed,false){error("Unexpected record read")}
        val saved=mapOf("quotations" to header,"shared" to stale)
        assertTrue(allowed(path,mapOf("quotations" to header)))
        assertTrue(allowed("/dashboard/quotations/$other/pdf",saved))
        assertFalse(allowed("/dashboard/quotations/$project/pdf",saved))
        assertFalse(allowed(path,saved+("quotations" to JSONObject(header.toString()).put("mobileScope","$other:$org"))))
        assertFalse(allowed(path,saved+("quotations" to JSONObject(header.toString()).put("verified",issued-7*OfflineGrant.DAY))))
        header.put("directoryRevisionIds",JSONArray())
        assertFalse(allowed(path,saved))
        assertFalse(allowed(path,saved+("quotations" to grant("quotations",props.put("records",JSONArray())))))
    }

    @Test fun quotationPdfMembershipCannotBeReplacedByAnUnrelatedFinanceGrant() {
        val pdf="/dashboard/quotations/$id/pdf?version=3"
        val quotes=grant("quotations",JSONObject().put("props",JSONObject()
            .put("quotes",JSONArray().put(JSONObject().put("id",id)))),7)
        assertTrue(allowed(pdf,mapOf("quotations" to quotes),issued+2*OfflineGrant.DAY))
        assertFalse(allowed(pdf,mapOf("quotations" to quotes),issued+7*OfflineGrant.DAY))
        assertFalse(allowed("/dashboard/quotations/$other/pdf",mapOf("quotations" to quotes)))
        val finance=grant("finance",JSONObject().put("invoiceRows",JSONArray().put(JSONObject()
            .put("id",id).put("href","/dashboard/billing/$id"))))
        assertFalse(allowed(pdf,mapOf("finance" to finance)))
        assertFalse(allowed("$pdf&token=untrusted",mapOf("quotations" to quotes)))
        assertFalse(allowed(pdf,mapOf("quotations" to quotes.put("version","bad"))))
    }

    @Test fun financeDocumentsStayWithinTheirAuthorizedRecordAndDocumentType() {
        val proforma="/dashboard/finance/invoices/$id/pdf"
        val finance=grant("finance",JSONObject().put("invoiceRows",JSONArray().put(JSONObject()
            .put("id",id).put("href",proforma))))
        assertTrue(allowed(proforma,mapOf("finance" to finance)))
        assertFalse(allowed("/dashboard/billing/$id/pdf",mapOf("finance" to finance)))
        assertFalse(allowed(proforma,mapOf("finance" to finance),issued+OfflineGrant.DAY))
        assertFalse(allowed("/dashboard/finance/payment-proofs/$id/file",mapOf("finance" to finance)))
        val requests=detail().apply { getJSONObject("data").put("stageRequests",JSONArray()
            .put(JSONObject().put("id",id).put("status","issued"))) }
        val projects=projectDirectory(project)
        assertTrue(allowed("/dashboard/finance/requests/$id/pdf",mapOf("project-workspaces:$project" to projectGrant(requests),"projects" to projects)))
        requests.getJSONObject("data").getJSONArray("stageRequests").getJSONObject(0).put("status","cancelled")
        assertFalse(allowed("/dashboard/finance/requests/$id/pdf",mapOf("project-workspaces:$project" to projectGrant(requests),"projects" to projects)))
    }

    @Test fun executionDocumentsRequireTheMatchingRegisterAndRecord() {
        val inspection=grant("project_inspections",JSONObject().put("entity","project_inspections")
            .put("records",JSONArray().put(JSONObject().put("id",id))))
        assertTrue(allowed("/dashboard/operations/documents/inspection/$id/pdf",mapOf("project_inspections" to inspection)))
        assertFalse(allowed("/dashboard/operations/documents/inspection/$other/pdf",mapOf("project_inspections" to inspection)))
        assertFalse(allowed("/dashboard/operations/documents/handover/$id/pdf",mapOf("project_inspections" to inspection)))
        assertFalse(allowed("/dashboard/settings/company/export",mapOf("project_inspections" to inspection)))
    }
}
