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
class EditorAccessTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val lead="33333333-3333-4333-8333-333333333333"
    private val start=10*OfflineGrant.DAY
    private val menu=JSONArray().put(JSONObject().put("href","/dashboard/finance"))
        .put(JSONObject().put("href","/dashboard/quotations"))
        .put(JSONObject().put("href","/dashboard/catalog"))
    private val menuHash=LocalWork.digest(menu.toString())
    private fun grant(name:String,days:Long=1)=JSONObject().put("mobileScope",owner)
        .put("module",name).put("version","a".repeat(64)).put("verified",start)
        .put("leaseMs",days*OfflineGrant.DAY).put("options",JSONObject())
    private fun snapshot()=JSONObject().put("scope",owner).put("session","session")
        .put("time",start).put("menu",menu)
    private fun policy(now:Long=start,grants:Map<String,JSONObject> = emptyMap(),
                       workspace:JSONObject=snapshot(),quote:JSONObject=grant("quotations",7),
                       bundled:Boolean=true,projectMember:(String)->Boolean={true},leadMember:(String)->Boolean={true},quotationMember:(String)->Boolean={true})=EditorAccess.Policy(owner,menuHash,"session",now,bundled,
        {grants[it]?:JSONObject()},{quote},{workspace},{it=="line-allowed"},projectMember,leadMember,quotationMember)
    private fun row(key:String,kind:String,input:JSONObject=JSONObject())=JSONObject()
        .put("key",key).put("kind",kind).put("state","pending").put("input",input)

    @Test fun notificationDraftIsOnlyVisibleToTheCurrentGrantedMember() {
        val settings=grant("settings")
        val grants=mapOf("settings" to settings)
        val input=JSONObject().put("section","notification_preferences").put("owner",owner)
            .put("configuration",JSONObject().put("email",true))
        val saved=row("prefs","record",input).put("state","draft")
        fun allowed(now:Long=start)=policy(now,grants).allows(saved)
        assertFalse(allowed())
        settings.put("notificationOwner",owner)
        assertTrue(allowed())
        assertFalse(allowed(start+OfflineGrant.DAY))
        assertFalse(policy(grants=grants,bundled=false).allows(saved))
        saved.put("state","pending")
        assertFalse(allowed())
        assertFalse(DocumentSync.ready(saved))
        saved.put("state","draft")
        settings.put("notificationOwner","different")
        assertFalse(allowed())
        val retained=EditorAccess.merge(JSONArray().put(saved),JSONArray(),policy(grants=grants)::allows)
        assertEquals(saved.toString(),retained.getJSONObject(0).toString())
    }

    @Test fun workflowPreparationRequiresEditGrantAndCannotEnterDelivery() {
        val data=grant("settings")
        val draft=row("workflow","workflow",JSONObject().put("industry","construction")
            .put("rows",JSONArray()).put("localPreparation",true)).put("state","draft")
        val grants=mapOf("settings" to data)
        fun access(now:Long=start)=policy(now,grants)
        assertFalse(access().allows(draft))
        data.put("workflowEdit",true)
        assertTrue(access().allows(draft))
        assertFalse(access(start+OfflineGrant.DAY).allows(draft))
        assertFalse(policy(grants=grants,bundled=false).allows(draft))
        draft.put("state","pending")
        assertFalse(access().allows(draft))
        assertFalse(DocumentSync.ready(draft))
        draft.put("state","draft");data.put("workflowEdit",false)
        val retained=EditorAccess.merge(JSONArray().put(draft),JSONArray(),access()::allows)
        assertEquals(draft.toString(),retained.getJSONObject(0).toString())
    }

    @Test fun attendanceDraftRequiresEmployeeMembershipAndCurrentAccess() {
        val draft=row("local","record",JSONObject().put("section","attendance").put("employeeId",lead))
            .put("state","draft")
        val roster=grant("employees")
        val grants=mapOf("employees" to roster)
        assertFalse(policy(grants=grants).allows(draft))
        roster.put("employeeIds",JSONArray().put(lead))
        assertTrue(policy(grants=grants).allows(draft))
        assertFalse(policy(start+OfflineGrant.DAY,grants).allows(draft))
        assertFalse(policy(grants=grants,bundled=false).allows(draft))
        assertFalse(policy(grants=grants).allows(draft.put("state","pending")))
        assertFalse(DocumentSync.ready(draft))
        draft.getJSONObject("input").put("token",lead).put("confirmedToken",lead)
        assertTrue(policy(grants=grants).allows(draft))
        assertTrue(DocumentSync.ready(draft))
        draft.put("state","sending")
        DocumentSync.resolve(draft,JSONObject())
        assertEquals("review",draft.getString("state"))
        assertFalse(DocumentSync.ready(draft))
    }

    @Test fun receiptDraftRequiresCurrentContractAndCannotBecomePending() {
        val receipt=row("draft","finance",JSONObject().put("action","receipt_draft").put("contract_id",lead))
            .put("state","draft")
        val payments=grant("payments")
        val grants=mapOf("payments" to payments,"finance" to grant("finance"))
        assertFalse(policy(grants=grants).allows(receipt))
        payments.put("draftContractIds",JSONArray().put(lead))
        assertTrue(policy(grants=grants).allows(receipt))
        assertFalse(policy(start+OfflineGrant.DAY,grants).allows(receipt))
        assertFalse(policy(grants=grants,bundled=false).allows(receipt))
        assertFalse(policy(grants=grants).allows(receipt.put("state","pending")))
    }

    @Test fun expiryIsIndependentForEveryOutboxKindAt24Hours48HoursAndSevenDays() {
        val rows=listOf(row("quote","quote"),row("lead","crm",JSONObject().put("id",lead).put("action","stage")),row("invoice","finance"))
        val grants=mapOf("leads" to grant("leads",7),"finance" to grant("finance"))
        for(days in listOf(1L,2L)) {
            val active=policy(start+days*OfflineGrant.DAY,grants)
            assertTrue(active.allows(rows[0]))
            assertTrue(active.allows(rows[1]))
            assertFalse(active.allows(rows[2]))
        }
        val expired=policy(start+7*OfflineGrant.DAY,grants)
        assertTrue(rows.none(expired::allows))
        assertTrue(rows.none(policy(start-1,grants)::allows))
        assertFalse(policy(start+2*OfflineGrant.DAY,mapOf("finance" to grant("finance",7))).allows(rows[2]))
    }

    @Test fun cutlistDraftRequiresCurrentProjectMembershipAndEditGrant() {
        val data=grant("cutlist",7).put("directoryIds",JSONArray().put(lead))
            .put("cutlistOrg",owner.substringAfter(':')).put("cutlistEdit",true)
        val draft=row("scratch","cutlist",JSONObject().put("cutlistParent",lead)).put("state","draft")
        val submission=row(lead,"cutlist",JSONObject().put("id",lead))
        fun access()=policy(grants=mapOf("cutlist" to data))
        assertTrue(access().allows(draft))
        assertTrue(access().allows(submission))
        data.put("cutlistEdit",false)
        assertFalse(access().allows(draft))
        data.put("cutlistEdit",true).put("cutlistOrg","other")
        assertFalse(access().allows(draft))
        data.put("cutlistOrg",owner.substringAfter(':')).put("directoryIds",JSONArray())
        assertFalse(access().allows(submission))
        assertFalse(access().allows(draft))
        assertEquals(1,EditorAccess.merge(JSONArray().put(draft),JSONArray(),access()::allows).length())
    }

    @Test fun cutlistCreationAndDefaultsRequireSeparateExplicitCapabilities() {
        val data=grant("cutlist",7).put("cutlistOrg",owner.substringAfter(':'))
        val creation=row("new-project","cutlist").put("state","draft")
        val defaults=row("settings","defaults").put("state","draft")
        fun access(now:Long=start)=policy(now,grants=mapOf("cutlist" to data))
        // A directory grant and an older header without either capability
        // preserve the stored work but cannot authorize its mutation.
        assertFalse(access().allows(creation))
        assertFalse(access().allows(defaults))
        data.put("cutlistCreate",true)
        assertTrue(access().allows(creation))
        assertFalse(access().allows(defaults))
        data.put("cutlistCreate",false).put("cutlistEdit",true)
        assertFalse(access().allows(creation))
        assertTrue(access().allows(defaults))
        data.put("cutlistCreate",true).put("cutlistOrg","another-company")
        assertFalse(access().allows(creation))
        assertFalse(access().allows(defaults))
        data.put("cutlistOrg",owner.substringAfter(':'))
        assertFalse(access(start+7*OfflineGrant.DAY).allows(creation))
        assertFalse(access(start+7*OfflineGrant.DAY).allows(defaults))
        data.put("cutlistCreate","true").put("cutlistEdit","true")
        assertFalse(access().allows(creation))
        assertFalse(access().allows(defaults))
    }

    @Test fun revokedCutlistCommandsStaySavedWithoutBlockingOtherEligibleWork() {
        val data=grant("cutlist",7).put("cutlistOrg",owner.substringAfter(':'))
            .put("cutlistCreate",true).put("cutlistEdit",true)
        val creation=row("new-project","cutlist")
        val defaults=row("settings","defaults")
        val other=row("quote","quote")
        val rows=JSONArray().put(creation).put(defaults).put(other)
        fun access()=policy(grants=mapOf("cutlist" to data))
        assertSame(creation,DocumentSync.next(rows,canWrite=access()::allows))
        data.put("cutlistCreate",false)
        assertSame(defaults,DocumentSync.next(rows,canWrite=access()::allows))
        data.put("cutlistEdit",false)
        val before=rows.toString()
        assertSame(other,DocumentSync.next(rows,canWrite=access()::allows))
        assertEquals(before,rows.toString())
        val merged=EditorAccess.merge(rows,JSONArray().put(other),access()::allows)
        assertEquals(3,merged.length())
        assertSame(creation,merged.getJSONObject(0))
        assertSame(defaults,merged.getJSONObject(1))
        assertThrows(IllegalArgumentException::class.java) {
            EditorAccess.merge(rows,JSONArray().put(defaults),access()::allows)
        }
        data.put("cutlistCreate",true)
        assertSame(creation,DocumentSync.next(rows,canWrite=access()::allows))
    }

    @Test fun hiddenExpiredRowsSurviveVisibleChangesAndCannotBeOverwritten() {
        val expired=row("payment","finance").put("file",JSONObject().put("key","evidence"))
        val original=row("quote","quote")
        val stored=JSONArray().put(expired).put(original)
        val active=policy(start+2*OfflineGrant.DAY)
        assertEquals(1,EditorAccess.visible(stored,active::allows).length())
        val changed=row("quote","quote").put("label","Saved dimensions")
        val merged=EditorAccess.merge(stored,JSONArray().put(changed),active::allows)
        assertSame(expired,merged.getJSONObject(0))
        assertTrue(merged.getJSONObject(0).has("file"))
        assertEquals("Saved dimensions",merged.getJSONObject(1).getString("label"))
        assertThrows(IllegalArgumentException::class.java) {
            EditorAccess.merge(stored,JSONArray().put(row("payment","quote")),active::allows)
        }
        assertThrows(IllegalArgumentException::class.java) {
            EditorAccess.merge(stored,JSONArray().put(changed).put(changed),active::allows)
        }
        val discarded=EditorAccess.merge(stored,JSONArray(),active::allows)
        assertEquals(1,discarded.length())
        assertSame(expired,discarded.getJSONObject(0))
        assertEquals(2,EditorAccess.visible(stored,policy(grants=mapOf("finance" to grant("finance")))::allows).length())
    }

    @Test fun renewedOrUnrelatedModulesNeverOverrideDenialOrChangedIdentity() {
        val finance=row("invoice","finance")
        assertFalse(policy().allows(finance)) // A fresh global menu is not a module grant.
        assertFalse(policy(grants=mapOf("finance" to grant("finance").put("mobileScope","other"))).allows(finance))
        assertFalse(policy(grants=mapOf("finance" to grant("settings"))).allows(finance))
        assertFalse(policy(grants=mapOf("finance" to grant("finance").put("version","invalid"))).allows(finance))
        assertFalse(policy().allows(row("unknown","future-kind")))
        assertFalse(policy().allows(row("record","record",JSONObject().put("section","unknown"))))
        assertTrue(policy().allows(row("media","media",JSONObject().put("connectionId","line-allowed"))))
        assertFalse(policy().allows(row("media","media",JSONObject().put("connectionId","other-line"))))
        assertFalse(policy(quote=JSONObject()).contact())
    }

    @Test fun aRowExpiringDuringAnEditIsRetainedByTheFinalMerge() {
        val finance=row("invoice","finance").put("file",JSONObject().put("key","evidence"))
        val stored=JSONArray().put(finance).put(row("quote","quote"))
        val submitted=JSONArray().put(row("quote","quote").put("label","Updated quote"))
        val grants=mapOf("finance" to grant("finance"))
        val before=policy(start+OfflineGrant.DAY-1,grants)
        assertEquals(1,EditorAccess.merge(stored,submitted,before::allows).length())
        val atCommit=policy(start+OfflineGrant.DAY,grants)
        val committed=EditorAccess.merge(stored,submitted,atCommit::allows)
        assertEquals(2,committed.length())
        assertSame(finance,committed.getJSONObject(0))
        assertTrue(committed.getJSONObject(0).has("file"))
        assertEquals("Updated quote",committed.getJSONObject(1).getString("label"))
    }

    @Test fun legacyHostedAccessRequiresMatchingSessionScopeMenuAndUnexpiredWorkspace() {
        assertTrue(policy(bundled=false).allows(row("invoice","finance")))
        assertFalse(policy(start+OfflineGrant.DAY,bundled=false).allows(row("invoice","finance")))
        for(change in listOf("scope","session","menu")) {
            val invalid=snapshot().put(change,if(change=="menu")JSONArray() else "other")
            assertFalse(policy(workspace=invalid,bundled=false).workspaceValid())
        }
        assertTrue(policy().allows(row("catalog","record",JSONObject().put("section","catalog"))))
        assertFalse(policy(start+OfflineGrant.DAY).allows(row("catalog","record",JSONObject().put("section","catalog"))))
        assertFalse(policy().route(Uri.parse("https://example.test/dashboard/future")))
    }

    @Test fun workspaceGrantProjectionLoadsOnlyMenuAndKeepsLegacyCompatibility() {
        val data=snapshot().put("records",JSONObject().put("Leads",JSONArray((1..2000).map {
            JSONObject().put("id",it).put("name","Synthetic lead $it")
        })))
        val (envelope,bodies)=RecordStore.split("snapshot",data)
        var reads=0
        val projected=RecordStore.workspaceGrant(envelope) { reads++; bodies.getValue(it) }
        assertEquals(menu.length(),reads)
        assertEquals(menu.toString(),projected.getJSONArray("menu").toString())
        assertFalse(projected.has("records"))
        assertTrue(policy(workspace=projected).workspaceValid())
        val legacy=RecordStore.workspaceGrant(data) { error("Legacy projection must not request rows") }
        assertFalse(legacy.has("records"))
        assertTrue(policy(workspace=legacy).workspaceValid())
    }

    @Test fun aProjectGrantAuthorizesOnlyThatProjectsPendingSiteWork() {
        val project="33333333-3333-4333-8333-333333333333"
        val module="project-workspaces:$project"
        val pending=row("site","site",JSONObject().put("projectId",project))
        val grants=mapOf(module to grant(module))
        assertTrue(policy(grants=grants).allows(pending))
        assertFalse(policy(grants=grants,projectMember={false}).allows(pending))
        val current=policy(grants=grants,projectMember={it==project})
        assertTrue(current.route(Uri.parse("https://example.test/dashboard/projects/$project")))
        val removed=policy(grants=grants,projectMember={false})
        assertFalse(removed.route(Uri.parse("https://example.test/dashboard/projects/$project")))
        assertSame(pending,EditorAccess.merge(JSONArray().put(pending),JSONArray(),removed::allows).getJSONObject(0))
        assertFalse(policy(start+OfflineGrant.DAY,grants).allows(pending))
        assertFalse(policy(grants=grants).allows(row("other","site",JSONObject()
            .put("projectId","44444444-4444-4444-8444-444444444444"))))
        assertFalse(policy(grants=grants).allows(row("invalid","site",JSONObject().put("projectId","arbitrary"))))
    }

    @Test fun legacySitesGrantCannotExposeOrDeleteARemovedProjectsPendingEvidence() {
        val project="33333333-3333-4333-8333-333333333333"
        val module=ProjectWorkspaces.PREFIX+project
        val pending=row("site-evidence","site",JSONObject().put("projectId",project))
            .put("file",JSONObject().put("key","staged-photo"))
        val grants=mapOf("sites" to grant("sites"),module to grant(module))
        val retained=policy(grants=grants,projectMember={it==project})
        assertTrue(retained.allows(pending))
        val removed=policy(grants=grants,projectMember={false})
        assertFalse(removed.allows(pending))
        assertEquals(0,EditorAccess.visible(JSONArray().put(pending),removed::allows).length())
        assertSame(pending,EditorAccess.merge(JSONArray().put(pending),JSONArray(),removed::allows).getJSONObject(0))
        assertFalse(retained.allows(row("missing-id","site")))
    }

    @Test fun broadLeadGrantCannotExposeOrDiscardRemovedLeadWorkDuringOtherEdits() {
        val pending=row("stage","crm",JSONObject().put("id",lead).put("action","stage"))
        val conversion=row("conversion","project",JSONObject().put("leadId",lead))
        val grants=mapOf("leads" to grant("leads",7),"projects" to grant("projects",7))
        val current=policy(grants=grants,leadMember={it==lead})
        assertTrue(current.allows(pending));assertTrue(current.allows(conversion))
        for(input in listOf(JSONObject(),JSONObject().put("id","not-a-lead").put("action","stage"),
            JSONObject().put("id",lead).put("action","unknown")))assertFalse(current.allows(row("invalid","crm",input)))
        assertFalse(current.allows(row("missing","project")))
        val removed=policy(grants=grants,leadMember={false})
        val prior=JSONArray().put(pending).put(conversion).put(row("quote","quote"))
        assertEquals(1,EditorAccess.visible(prior,removed::allows).length())
        val next=EditorAccess.merge(prior,JSONArray().put(row("quote","quote").put("label","Updated quote")),removed::allows)
        assertSame(pending,next.getJSONObject(0));assertSame(conversion,next.getJSONObject(1))
        assertEquals("Updated quote",next.getJSONObject(2).getString("label"))
    }

    @Test fun detailedLeadRouteRequiresCurrentMembershipAndItsExactViewGrant() {
        val name=LeadWorkspaces.PREFIX+lead
        val access=JSONObject().put("leadId",lead).put("organizationId",owner.substringAfter(':'))
            .put("permissions",JSONObject().put("view",true))
        val detail=grant(name).put("leadAccess",access)
        val grants=mapOf(name to detail,"leads" to grant("leads",7))
        val uri=Uri.parse("https://example.test/dashboard/crm/leads/$lead")
        assertTrue(policy(grants=grants,leadMember={it==lead}).route(uri))
        assertFalse(policy(grants=grants,leadMember={false}).route(uri))
        assertFalse(policy(start+OfflineGrant.DAY,grants).route(uri))
        for(value in listOf<Any>(false,"true")) {
            access.getJSONObject("permissions").put("view",value)
            assertFalse(policy(grants=grants).route(uri))
        }
        access.getJSONObject("permissions").put("view",true)
        access.put("organizationId","44444444-4444-4444-8444-444444444444")
        assertFalse(policy(grants=grants).route(uri))
        access.put("organizationId",owner.substringAfter(':')).put("leadId","44444444-4444-4444-8444-444444444444")
        assertFalse(policy(grants=grants).route(uri))
        access.put("leadId",lead)
        detail.put("mobileScope","44444444-4444-4444-8444-444444444444:${owner.substringAfter(':')}")
        assertFalse(policy(grants=grants).route(uri))
    }

    @Test fun savedSftNeedsItsExactRevisionCapabilityAndPreservesRemovedRows() {
        val name=QuotationWorkspaces.PREFIX+lead
        val permissions=JSONObject().put("view",true).put("edit",true).put("price",true)
            .put("share",false).put("create",false).put("discount",false)
        val access=JSONObject().put("revisionId",lead).put("quotationId","44444444-4444-4444-8444-444444444444")
            .put("organizationId",owner.substringAfter(':')).put("revisionVersion",3).put("revisionStatus","draft").put("permissions",permissions)
        val detail=grant(name).put("quotationAccess",access)
        val grants=mapOf(name to detail,"quotations" to grant("quotations",7))
        val pending=row("measurement","sft",JSONObject().put("id",lead).put("version",2).put("input",JSONObject().put("note","Preserve older measurements")))
        val uri=Uri.parse("https://example.test/dashboard/quotations/$lead/studio?step=files")
        assertTrue(policy(grants=grants).route(uri))
        assertTrue(policy(grants=grants).allows(pending))
        assertFalse(policy().allows(pending))
        assertFalse(policy(grants=mapOf("quotations" to grant("quotations",7))).allows(pending))
        val removed=policy(grants=grants,quotationMember={false})
        assertFalse(removed.route(uri));assertFalse(removed.allows(pending))
        assertSame(pending,EditorAccess.merge(JSONArray().put(pending),JSONArray(),removed::allows).getJSONObject(0))
        permissions.put("price",false)
        assertTrue(policy(grants=grants).route(uri));assertFalse(policy(grants=grants).allows(pending))
        permissions.put("price",true)
        assertFalse(policy(start+OfflineGrant.DAY,grants).allows(pending))
        access.put("revisionStatus","issued")
        assertFalse(policy(grants=grants).allows(pending))
    }

    @Test fun conditionsUseCurrentExactRevisionMembershipAndNeverTheBroadQuotationLease() {
        val name=QuotationWorkspaces.PREFIX+lead
        val permission=JSONObject().put("view",true).put("edit",true).put("price",false)
            .put("share",false).put("create",false).put("discount",false)
        val detail=grant(name).put("quotationAccess",JSONObject().put("revisionId",lead)
            .put("quotationId","44444444-4444-4444-8444-444444444444").put("organizationId",owner.substringAfter(':'))
            .put("revisionVersion",4).put("revisionStatus","draft").put("permissions",permission))
        val pending=row("terms","conditions",JSONObject().put("id",lead).put("version",3)
            .put("conditions",JSONObject().put("kind","terms").put("inclusions","Retain old version")))
        val grants=mapOf(name to detail,"quotations" to grant("quotations",7))
        assertTrue(policy(grants=grants).allows(pending))
        assertFalse(policy(grants=mapOf("quotations" to grant("quotations",7))).allows(pending))
        assertFalse(policy(start+OfflineGrant.DAY,grants).allows(pending))
        val removed=policy(grants=grants,quotationMember={false})
        assertFalse(removed.allows(pending))
        assertSame(pending,QuotationDrafts.merge(JSONArray().put(pending),JSONArray(),removed::allows).getJSONObject(0))
        val malformed=JSONObject(pending.toString()).apply {getJSONObject("input").getJSONObject("conditions").put("kind","future-action")}
        assertFalse(policy(grants=grants).allows(malformed))
        permission.put("edit",false)
        assertFalse(policy(grants=grants).allows(pending))
    }

    @Test fun fixedQuotationActionsRequireTheirOwnCapabilityEvenWhenBroadPricingRemainsAllowed() {
        val name=QuotationWorkspaces.PREFIX+lead
        val permissions=JSONObject().put("view",true).put("edit",true).put("price",false)
            .put("share",false).put("create",false).put("discount",false)
        val actions=JSONObject().put("customBrand",false).put("interiorLine",true).put("interiorPackage",false)
        val access=JSONObject().put("revisionId",lead).put("quotationId","44444444-4444-4444-8444-444444444444")
            .put("organizationId",owner.substringAfter(':')).put("revisionVersion",4).put("revisionStatus","draft")
            .put("permissions",permissions).put("quotationActions",actions)
        val detail=grant(name).put("quotationAccess",access)
        val input=JSONObject().put("id",lead).put("version",3).put("room","Kitchen").put("item","Cabinet")
            .put("length","4").put("width","2").put("rate","100").put("plywood","").put("finish","")
            .put("hardware","").put("door","").put("remarks","")
        val pending=row("interior","interior-line",input)
        val grants=mapOf(name to detail,"quotations" to grant("quotations",7))
        assertTrue(policy(grants=grants).allows(pending))
        assertFalse(policy(grants=grants,quotationMember={false}).allows(pending))
        assertFalse(policy(start+OfflineGrant.DAY,grants).allows(pending))
        permissions.put("price",true);actions.put("interiorLine",false)
        val revoked=policy(grants=grants)
        assertFalse(revoked.allows(pending))
        assertSame(pending,QuotationDrafts.merge(JSONArray().put(pending),JSONArray(),revoked::allows).getJSONObject(0))
        access.remove("quotationActions")
        assertFalse(policy(grants=grants).allows(pending))
        assertFalse(policy(grants=mapOf("quotations" to grant("quotations",7))).allows(pending))
    }
}
