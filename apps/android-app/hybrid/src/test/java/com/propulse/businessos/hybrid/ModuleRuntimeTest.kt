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
@Config(sdk = [34], application = Application::class)
class ModuleRuntimeTest {
    private fun route(path:String)=ModuleRuntime.module(Uri.parse("https://example.org/dashboard$path"))
    @Test fun inboxPreviewMustMatchBothUserAndCompany() {
        val user="11111111-1111-4111-8111-111111111111"
        val org="22222222-2222-4222-8222-222222222222"
        val number="33333333-3333-4333-8333-333333333333"
        val key=JSONArray().put(org).put(user).toString()+number
        assertTrue(ChatAccess.matches("$user:$org",key))
        assertFalse(ChatAccess.matches("$org:$user",key))
        assertFalse(ChatAccess.matches("$user:$org",key+"x"))
    }
    @Test fun billingLinksAndIndependentRegisterGrants(){
        val id="11111111-1111-4111-8111-111111111111"
        val page="https://local.test/dashboard/billing/$id"
        assertEquals("billing-workspaces:$id",ModuleRuntime.module(Uri.parse(page),true))
        for(extra in listOf("/pdf","/attachment","?edit=1","#other","/"))assertNull(ModuleRuntime.module(Uri.parse(page+extra),true))
        val index=JSONObject().put(id,"purchase_bill:recorded:2")
        val header=JSONObject().put("mobileScope","user:org").put("module","finance")
            .put("version","a".repeat(64)).put("verified",1L).put("billingIndex",index)
        assertNotNull(BillingWorkspaces.members(header,"user:org",OfflineGrant.DAY))
        assertNull(BillingWorkspaces.members(header,"user:org",OfflineGrant.DAY+1))
        assertNull(BillingWorkspaces.members(header,"user:other",1L))
        val doc=JSONObject().put("id",id).put("kind","purchase_bill").put("status","recorded").put("version",2).put("lines",JSONArray())
        assertEquals("attachment",BillingFiles.suffix(doc))
        assertTrue(BillingFiles.accepts(doc,"image/jpeg"))
        assertFalse(BillingFiles.accepts(doc,"text/html"))
        val sale=JSONObject().put("kind","sales_invoice").put("status","issued")
        assertEquals("pdf",BillingFiles.suffix(sale))
        assertFalse(BillingFiles.accepts(sale,"image/png"))
        assertTrue(BillingFiles.accepts(sale,"application/pdf"))
        sale.put("status","draft")
        assertNull(BillingFiles.suffix(sale))
        val props=JSONObject().put("organizationId","org").put("doc",doc)
        assertTrue(BillingWorkspaces.permits(props,id,"user:org",index))
        assertFalse(BillingWorkspaces.permits(props,id,"user:other",index))
        assertFalse(BillingWorkspaces.permits(props,id,"user:org",JSONObject()))
        doc.put("version",1)
        assertFalse(BillingWorkspaces.permits(props,id,"user:org",index))
        val ids=(1..10).map { "00000000-0000-4000-8000-"+it.toString().padStart(12,'0') }
        val all=JSONObject()
        for(key in ids)all.put(key,"sales_invoice:issued:1")
        val batch=BillingWorkspaces.pending(all,"")
        assertEquals(5,batch.size)
        assertEquals(ids.toSet(),(batch+BillingWorkspaces.pending(all,batch.last())).toSet())
    }

    @Test fun toolPickersOnlyAcceptKnownDirectoryPaths() {
        val root="/execution/cutlist"
        for(tool in listOf("cutlist","hardware","boards","labels")) {
            assertEquals("cutlist",route("$root/$tool"))
            assertNull(route("$root/$tool?project=unknown"))
            assertNull(route("$root/$tool/extra"))
        }
        assertNull(route("$root/cabinets"))
        assertNull(route("$root/recycle-bin"))
    }
    @Test fun cutlistHandoffsRequireOneTypedSource() {
        val root="/execution/cutlist"
        val id="11111111-1111-4111-8111-111111111111"
        for (prefix in listOf("$root?project=", "$root/new?source=")) {
            assertEquals("cutlist",route(prefix+id))
            assertEquals("cutlist",route(prefix+"lead%3A"+id))
            for (bad in listOf("", "lead:lead:$id", "lead:bad", "$id&extra=1", "$id&source=$id", "$id&project=$id"))
                assertNull(route(prefix+bad))
        }
        assertEquals("cutlist",route("$root/new#local-$id"))
        assertNull(route("$root/new#local-bad"))
        assertNull(route("$root/new?source=$id#local-$id"))
        assertNull(route("$root?source=$id"))
        assertNull(route("$root/new?project=$id"))
    }
    @Test fun pendingBoqRequiresEligibleProjectAndRevision() {
        val id="11111111-1111-4111-8111-111111111111"
        val project="22222222-2222-4222-8222-222222222222"
        val revision="33333333-3333-4333-8333-333333333333"
        val input=JSONObject().put("projectId",project).put("quotationRevisionId",revision)
        val row=JSONObject().put("key",id).put("kind","boq").put("state","pending").put("input",input)
        val quote=JSONObject().put("id",revision).put("projectId",project)
        val props=JSONObject().put("canCreate",true).put("newProjects",JSONArray().put(JSONObject().put("id",project)))
            .put("quotes",JSONArray().put(quote))
        fun allowed()=ModuleRuntime.pendingBoqMatches(props,row,id,null)
        assertTrue(allowed())
        assertFalse(ModuleRuntime.pendingBoqMatches(props,row,id,revision))
        assertFalse(ModuleRuntime.pendingBoqMatches(props,row,revision,project))
        for (state in listOf("sending","done","review")) {
            row.put("state",state)
            assertFalse(allowed())
        }
        row.put("state","pending").put("recovery",true)
        assertFalse(allowed())
        row.remove("recovery")
        input.put("id",id)
        assertFalse(allowed())
        input.remove("id")
        quote.put("projectId",revision)
        assertFalse(allowed())
        quote.put("projectId",project)
        assertTrue(allowed())
        props.put("canCreate",false)
        assertFalse(allowed())
    }
    @Test fun billDraftRoutesNeverIncludeServerEditOrOrder() {
        val root="/billing/new?kind="
        val id="11111111-1111-4111-8111-111111111111"
        assertEquals("finance",route(root+"sales_invoice"))
        assertEquals("expenses",route(root+"purchase_bill#bill-$id"))
        for (suffix in listOf("","other","sales_invoice&kind=purchase_bill","purchase_bill&edit=$id",
                "sales_invoice&order=$id","sales_invoice#bill-no","purchase_bill#local-$id"))
            assertNull(route(root+suffix))
    }
    @Test fun savedReportRequiresCurrentExportAndReportAccess() {
        val id="11111111-1111-4111-8111-111111111111"
        val path="/reports/snapshots/$id"
        assertEquals("reports",route(path))
        for (bad in listOf("/reports/snapshots/bad","$path?projectId=$id","$path#other","$path/download?format=csv"))
            assertNull(route(bad))
        val body=JSONObject().put("id",id).put("kind","crm").put("created_at","today")
            .put("data",JSONObject().put("rows",JSONArray()))
        val item=JSONObject().put("id",id).put("kind","crm").put("createdAt","today").put("snapshot",body)
        val props=JSONObject().put("saved",JSONArray().put(item)).put("allowedKinds",JSONArray().put("crm"))
        assertNull(ModuleRuntime.reportEntry(props,id))
        props.put("canExport",true)
        assertSame(item,ModuleRuntime.reportEntry(props,id))
        body.put("id","other")
        assertNull(ModuleRuntime.reportEntry(props,id))
        item.remove("snapshot")
        assertSame(item,ModuleRuntime.reportEntry(props,id))
        props.put("allowedKinds",JSONArray().put("sales"))
        assertNull(ModuleRuntime.reportEntry(props,id))
    }
    @Test fun exactLocalRoutes() {
        assertEquals("marketplace",route("/marketplace"))
        assertEquals("marketplace",route("/marketplace?q=birch&industry=11111111-1111-4111-8111-111111111111"))
        assertNull(route("/marketplace?q=birch&q=oak"))
        assertNull(route("/marketplace?industry=bad"))
        assertNull(route("/marketplace?updated=request"))
        assertEquals("packages",route("/quotations/packages"))
        assertEquals("orders",route("/marketplace/orders"))
        assertNull(route("/marketplace/orders?updated=true"))
        assertEquals("rates",route("/pricing/construction"))
        assertEquals("ratecard",route("/execution/boq/pricing"))
        assertNull(route("/quotations/packages?edit=1"))
        assertEquals("dashboard",route(""))
        assertEquals("expenses",route("/finance?tab=expenses"))
        assertEquals("cutlist",route("/execution/cutlist/new"))
        assertEquals("boq",route("/execution/boq/new"))
        assertEquals("whatsapp",route("/whatsapp"))
    }
    @Test fun scopedNotificationAndBoqLinks() {
        val id="11111111-1111-4111-8111-111111111111"
        val path="/whatsapp?tab=chats&connectionId=$id&waId=911111111111"
        assertEquals("whatsapp",route(path))
        assertNull(route("$path&connectionId=$id"))
        assertNull(route("$path&redirect=other"))
        assertNull(route("/whatsapp?connectionId=$id&waId=abc"))
        assertEquals("boq",route("/execution/boq?open=$id&mode=edit"))
        assertEquals("boq",route("/execution/boq/new?project=$id"))
        assertNull(route("/execution/boq?open=$id&mode=new"))
        assertNull(route("/execution/boq?open=$id&open=$id"))
    }
    @Test fun customerFiltersOnlySelectAuthorizedProjects() {
        val id="11111111-1111-4111-8111-111111111111"
        assertEquals("projects",route("/projects?customer=$id"))
        assertEquals("projects",route("/customers/$id/activity"))
        for(path in listOf("/customers/$id/activity/","/customers/$id/activity?edit=1","/customers/$id/unknown",
            "/customers/%31${id.substring(1)}/activity","/customers/not-a-customer/activity"))assertNull(route(path))
        assertNull(route("/projects?customer=$id&customer=$id"))
        val props=org.json.JSONObject().put("customers",JSONArray()).put("projects",JSONArray()
            .put(org.json.JSONObject().put("customerId",id).put("client","Test"))
            .put(org.json.JSONObject().put("customerId","another")))
        assertFalse(ModuleRuntime.filterProjects(props,"missing"))
        assertTrue(ModuleRuntime.filterProjects(props,id))
        assertEquals(1,props.getJSONArray("projects").length())
        assertEquals("Test",props.getString("clientName"))
    }
    @Test fun registerDetailsAndPagingOnlyUseGrantedRows() {
        val base="https://example.org/dashboard/operations/project_inspections"
        val project="11111111-1111-4111-8111-111111111111"
        val other="22222222-2222-4222-8222-222222222222"
        val rows=JSONArray((1..26).map {
            org.json.JSONObject().put("id",if(it==26)project else it.toString()).put("project_id",project)
        })
        val props=org.json.JSONObject().put("entity","project_inspections").put("records",rows)
        fun page(s:String)=ModuleRuntime.registerPage(props,Uri.parse(base+s))
        assertEquals(1,page("?page=2&project=$project")!!.getJSONObject("result").getJSONArray("rows").length())
        assertEquals(project,page("/$project")!!.getJSONObject("row").getString("id"))
        for (suffix in listOf("/$other","/$project?page=2","?project=$other","?page=3","?page=0","?page=1&page=2","?edit=true"))
            assertNull(suffix,page(suffix))
        assertNull(ModuleRuntime.registerPage(props,Uri.parse(base.replace("project_inspections","project_tasks"))))
    }

    @Test fun localReceiptsRequireAuthorizedContractAndPage() {
        val id="11111111-1111-4111-8111-111111111111"
        val base="https://example.org/dashboard/finance?tab=payments"
        assertEquals("payments",route("/finance?tab=payments"))
        assertEquals("gst",route("/finance?tab=gst"))
        assertEquals("quotations",route("/quotations?status=shared"))
        assertEquals("leads",route("/crm/leads?view=board"))
        assertEquals("projects",route("/customers/$id"))
        assertNull(route("/customers/$id?edit=1"))
        val ledger=org.json.JSONObject().put("contracts",JSONArray().put(org.json.JSONObject().put("id",id)))
            .put("payments",JSONArray().put(org.json.JSONObject().put("contract_id",id))
                .put(org.json.JSONObject().put("contract_id","other")))
        assertFalse(ModuleRuntime.receiptPage(ledger,Uri.parse("$base&contract_id=${id.replace('1','2')}")))
        assertFalse(ModuleRuntime.receiptPage(ledger,Uri.parse("$base&payment_page=2")))
        assertTrue(ModuleRuntime.receiptPage(ledger,Uri.parse("$base&contract_id=$id")))
        assertEquals(1,ledger.getInt("total"))
    }

    @Test fun executionProjectSelectionIsScopedAndRegisterRoutesMatch() {
        val id="11111111-1111-4111-8111-111111111111"
        val other="22222222-2222-4222-8222-222222222222"
        val base="https://example.org/dashboard/operations"
        val option=org.json.JSONObject().put("id",id).put("label","Synthetic house")
        val detail=org.json.JSONObject().put("id",id).put("selected",option)
        val props=org.json.JSONObject().put("options",JSONArray().put(option)).put("details",JSONArray().put(detail))
        assertEquals("operations",route("/operations?project=$id&query=house"))
        assertNull(route("/operations?project=$id&project=$other"))
        assertNull(ModuleRuntime.executionPage(props,Uri.parse("$base?project=$other")))
        assertEquals(id,ModuleRuntime.executionPage(props,Uri.parse("$base?project=$id&query=HOUSE"))!!
            .getJSONObject("detail").getString("id"))
        detail.put("selected",org.json.JSONObject().put("id",other))
        assertNull(ModuleRuntime.executionPage(props,Uri.parse("$base?project=$id")))
        assertEquals(26,ModuleRuntime.registers.size)
        val added=setOf("inventory_lots","inventory_lot_costs","inventory_movements","inventory_counts","material_issue_request_items","task_dependencies","subcontractor_work_order_costs","work_measurement_costs","project_execution_events","execution_plan_revisions")
        assertTrue(ModuleRuntime.registers.containsAll(added))
        for(entity in added) {
            val filter=Uri.parse("https://example.org/dashboard/operations/$entity?project=$id")
            if(entity in setOf("inventory_lots","inventory_lot_costs","inventory_counts"))
                assertNull(ModuleRuntime.projectFilter(entity,filter))
            else assertEquals(id,ModuleRuntime.projectFilter(entity,filter))
        }
        for(entity in ModuleRuntime.registers) {
            assertEquals(entity,route("/operations/$entity?page=21"))
            assertEquals(entity,route("/operations/$entity/$id"))
            assertNull(route("/operations/$entity?page=201"))
        }
    }

    @Test fun siteRowsStayWithinTheSelectedProject() {
        val id="11111111-1111-4111-8111-111111111111"
        assertEquals("sites",route("/projects/$id/checks"))
        assertEquals("sites",route("/projects/$id/execution"))
        assertNull(route("/projects/$id/checks?edit=1"))
        val props=org.json.JSONObject().put("projects",JSONArray().put(org.json.JSONObject()
            .put("id",id).put("role","manager").put("stage","execution")))
            .put("reports",JSONArray()).put("checks",JSONArray().put(org.json.JSONObject().put("project_id","other")))
        assertNull(ModuleRuntime.selectSite(props,"other"))
        assertEquals(0,ModuleRuntime.selectSite(props,id)!!.getJSONObject("site").getJSONArray("checks").length())
    }

    @Test fun financeRegisterFiltersStayOnTheirAuthorizedTab() {
        assertEquals("expenses",route("/finance?tab=expenses&q=x"))
        assertEquals("expenses",route("/finance?period=year&q=Cement%20Ltd&tab=expenses"))
        assertEquals("finance",route("/finance?tab=invoices&period=month&q=INV"))
        assertEquals("finance",route("/finance?q=Project+advance&period=quarter"))
        assertEquals("payments",route("/finance?tab=payments&period=quarter"))
        assertEquals("gst",route("/finance?tab=gst&period=month"))
        assertEquals("gst",route("/finance?tab=gst&from=2026-02-01&to=2026-02-20"))
        assertNull(route("/finance?tab=gst&from=2026-02-01"))
        assertNull(route("/finance?tab=gst&from=bad&to=2026-02-20"))
        assertNull(route("/finance?tab=gst&from=2026-02-01&to=2026-02-20&format=json"))
        assertEquals("salaries",route("/finance?tab=salaries"))
        for(query in listOf("tab=expenses&tab=invoices","tab=expenses&contract_id=1","tab=invoices&period=week",
            "tab=gst&q=x","tab=payments&q=x","q=%00","q="+"a".repeat(81),"tab=salaries&contract_id=1","tab=salaries&action=pay",
            "tab=salaries&payment_page=1","tab=invoices&action=issue"))
            assertNull(query,route("/finance?$query"))
    }

    @Test fun reportFiltersDoNotAdmitExportOrOtherReportRoutes() {
        val project="11111111-1111-4111-8111-111111111111"
        assertEquals("reports",route("/reports?period=week&projectId=$project"))
        assertEquals("reports",route("/reports?period=custom&from=2026-04-01&to=2026-04-30"))
        assertEquals("reports",route("/reports?period=custom"))
        for(query in listOf("projectId=bad","period=year&period=week","period=all","export=true",
             "period=custom&from=bad&to=2026-01-01","period=month&to=2026-01-01"))
            assertNull(query,route("/reports?$query"))
        assertNull(route("/reports/billing?period=month"))
    }

    @Test fun workflowSettingsUsesOnlyTheKnownRouteAndAnchor() {
        val root="https://local.test/dashboard/settings?tab=payments"
        assertEquals("settings",ModuleRuntime.module(Uri.parse(root),true))
        assertEquals("settings",ModuleRuntime.module(Uri.parse(root+"#company-payment-stages"),true))
        for(extra in listOf("#other","&tab=team","&edit=1"))
            assertNull(ModuleRuntime.module(Uri.parse(root+extra),true))
        assertNull(ModuleRuntime.module(Uri.parse(root)))
    }
    @Test fun completionReviewRequiresExactProject() {
        val project="11111111-1111-4111-8111-111111111111"
        val url="https://example.test/dashboard/operations/closure?project=$project"
        val uri=Uri.parse(url)
        assertEquals("operations",ModuleRuntime.module(uri,true))
        assertNull(ModuleRuntime.module(Uri.parse(url+"&project=$project"),true))
        assertNull(ModuleRuntime.module(Uri.parse(url+"#other"),true))
        val report=JSONObject().put("readiness",JSONObject().put("ready",false))
        val detail=JSONObject().put("id",project).put("selected",JSONObject().put("id",project))
            .put("closure",report)
        val props=JSONObject().put("details",JSONArray().put(detail))
        assertEquals(project,ClosureWorkspace.select(props,uri)?.getJSONObject("closure")?.getString("project"))
        report.getJSONObject("readiness").put("ready","true")
        assertNull(ClosureWorkspace.select(props,uri))
    }

    @Test fun neverSubstituteAnotherView() {
        for (path in listOf("/finance?tab=payments&payment_page=0","/finance?tab=expenses&q=x&q=y","/crm/leads?page=2","/whatsapp?connectionId=1","/execution/cutlist/a/labels","/%73ettings","/projects/id","/settings?tab=team"))
            assertNull(path,route(path))
    }
}
