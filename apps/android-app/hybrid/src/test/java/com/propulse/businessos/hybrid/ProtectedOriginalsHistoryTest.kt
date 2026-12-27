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
class ProtectedOriginalsHistoryTest {
    private val f=OriginalFixture
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private data class Archive(val id:String,val data:JSONObject,val meta:JSONObject,val value:JSONObject)
    private fun archive(case:OriginalFixture.Case,slot:JSONObject=case.data.getJSONObject("slot")):Archive {
        val fingerprint=EditorRecovery.fingerprint(slot);val id=LocalWork.digest(case.source+"\u0000"+fingerprint)
        val result=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",slot.toString())
        for(field in listOf("owner","menu","sourceId",if(case.ref is ProtectedOriginals.Settings)"organizationId" else "projectId"))result.put(field,case.data.getString(field))
        val meta=JSONObject().put("fingerprint",fingerprint).put("status","done")
        when(case.ref) {
            is ProtectedOriginals.Settings -> CompanySettingsSources.target(slot.getJSONObject("target")).let {meta.put("version",it.version).put("context",it.context).put("title",it.title)}
            is ProtectedOriginals.Material -> ProjectMaterialTransitionSources.target(slot.getJSONObject("target")).let {meta.put("version",it.version).put("context",it.context).put("item",it.item)}
            is ProtectedOriginals.Procurement -> ProjectProcurementSources.target(slot.getJSONObject("target")).let {meta.put("version",it.version).put("context",it.context).put("item",it.item)}
            is ProtectedOriginals.Plan,is ProtectedOriginals.LegacyPlan -> error("Plan fixtures have dedicated original tests")
            is ProtectedOriginals.Request,is ProtectedOriginals.LegacyRequest,is ProtectedOriginals.Handover,is ProtectedOriginals.LegacyHandover -> error("Request and handover fixtures have dedicated original tests")
            is ProtectedOriginals.Stock,is ProtectedOriginals.LegacyStock -> error("Stock fixtures have dedicated original tests")
            is ProtectedOriginals.Inspection,is ProtectedOriginals.LegacyInspection -> error("Inspection fixtures have dedicated original tests")
            is ProtectedOriginals.Snag,is ProtectedOriginals.LegacySnag -> error("Snag fixtures have dedicated original tests")
            is ProtectedOriginals.Structure,is ProtectedOriginals.LegacyStructure -> error("Structure fixtures have dedicated original tests")
            is ProtectedOriginals.WorkOrder,is ProtectedOriginals.LegacyWorkOrder -> error("Work order fixtures have dedicated original tests")
        }
        val data=copy(case.data).put("archives",JSONObject().put(id,meta));data.remove("slot")
        return Archive(id,data,meta,result)
    }
    @Test fun protectedDoneHistoryProjectsTheExactOriginalSubmissionAndReceipt() {
        for(case in f.cases().map(f::acknowledged)) {
            val archive=archive(case);val shown=ProtectedOriginals.history(case.ref,archive.data,archive.id,archive.meta,archive.value)
            assertEquals("done",shown.getString("status"));assertEquals(f.operation,shown.getString("submissionId"))
            f.same(case.receipt,shown.getJSONObject("receipt"));f.same(case.data.getJSONObject("slot").getJSONObject("values"),shown.getJSONObject("values"))
            val source=ProtectedOriginals.inspect(case.ref,archive.data,case.queue)
            assertEquals("history",source.getString("status"));assertTrue(source.isNull("target"));assertTrue(source.isNull("values"));assertTrue(source.getBoolean("hasHistory"));assertFalse(source.getBoolean("canCheckReceipt"))
        }
    }
    @Test fun archiveFingerprintAloneCannotTurnAnUnverifiedReceiptIntoAcknowledgedHistory() {
        for(case in f.cases().map(f::acknowledged)) {
            val raw=copy(case.data.getJSONObject("slot"));raw.getJSONObject("submission").getJSONObject("receipt").put("submissionId",SettingsFixture.request)
            val archive=archive(case,raw)
            assertThrows(Exception::class.java){ProtectedOriginals.history(case.ref,archive.data,archive.id,archive.meta,archive.value)}
            val original=archive(case)
            assertThrows(Exception::class.java){ProtectedOriginals.history(case.ref,original.data,original.id,original.meta,copy(original.value).put("menu",f.activeMenu))}
        }
    }
    @Test fun cancelledOriginalHistoryRetainsSubmissionInputsWithoutInventingAReceipt() {
        for(case in f.cases()) {
            val row=case.rows().getJSONObject(0)
            val result=when(case.ref) {
                is ProtectedOriginals.Settings -> {
                    val stamps=SettingsFixture.stamps(case.data,true);val token=CompanySettingsCancellation.inspect(case.data,row,stamps).getString("token")
                    val next=CompanySettingsCancellation.cancel(case.data,case.queue,f.operation,token,SettingsFixture.request,stamps)
                    Archive(next.archiveId,next.data,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive)
                }
                is ProtectedOriginals.Material -> {
                    val stamps=MaterialFixture.stamps(case.data,true);val token=ProjectMaterialTransitionCancellation.inspect(case.data,row,stamps).getString("token")
                    val next=ProjectMaterialTransitionCancellation.cancel(case.data,case.queue,f.operation,token,MaterialFixture.request,stamps)
                    Archive(next.archiveId,next.data,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive)
                }
                is ProtectedOriginals.Procurement -> {
                    val stamps=ProcurementFixture.stamps(case.data,true);val token=ProjectProcurementCancellation.inspect(case.data,row,stamps).getString("token")
                    val next=ProjectProcurementCancellation.cancel(case.data,case.queue,f.operation,token,ProcurementFixture.request,stamps)
                    Archive(next.archiveId,next.data,next.data.getJSONObject("archives").getJSONObject(next.archiveId),next.archive)
                }
                is ProtectedOriginals.Plan,is ProtectedOriginals.LegacyPlan -> error("Plan fixtures have dedicated original tests")
                is ProtectedOriginals.Request,is ProtectedOriginals.LegacyRequest,is ProtectedOriginals.Handover,is ProtectedOriginals.LegacyHandover -> error("Request and handover fixtures have dedicated original tests")
                is ProtectedOriginals.Stock,is ProtectedOriginals.LegacyStock -> error("Stock fixtures have dedicated original tests")
                is ProtectedOriginals.Inspection,is ProtectedOriginals.LegacyInspection -> error("Inspection fixtures have dedicated original tests")
                is ProtectedOriginals.Snag,is ProtectedOriginals.LegacySnag -> error("Snag fixtures have dedicated original tests")
                is ProtectedOriginals.Structure,is ProtectedOriginals.LegacyStructure -> error("Structure fixtures have dedicated original tests")
            is ProtectedOriginals.WorkOrder,is ProtectedOriginals.LegacyWorkOrder -> error("Work order fixtures have dedicated original tests")
            }
            val shown=ProtectedOriginals.history(case.ref,result.data,result.id,result.meta,result.value)
            assertEquals("cancelled",shown.getString("status"));assertEquals(f.operation,shown.getString("submissionId"));assertTrue(shown.isNull("receipt"))
            f.same(case.data.getJSONObject("slot").getJSONObject("values"),shown.getJSONObject("values"))
            assertEquals("history",ProtectedOriginals.inspect(case.ref,result.data,JSONObject()).getString("status"))
        }
    }
    @Test fun currentExplicitRestartsCannotBypassPendingOrAcknowledgedOlderEvidence() {
        for(held in listOf(ProtectedOriginals.Evidence(pending=true),ProtectedOriginals.Evidence(acknowledgedVersion=4))) {
            val settings=SettingsFixture;val sr=settings.raw();val st=settings.target(version=4);val sg=settings.grant(st)
            assertThrows(Exception::class.java){CompanySettingsDrafts.restart(settings.storage(),st,sr,sg,settings.evidence(sr,grant=sg),settings.token(sr,grant=sg),settings.request,requireNotNull(sg.seed()),true,held)}
            val material=MaterialFixture;val mr=material.raw();val mt=material.target(version=4);val mg=material.grant(mt)
            assertThrows(Exception::class.java){ProjectMaterialTransitionDrafts.restart(material.storage(),mt,mr,mg,material.evidence(mr,grant=mg),material.token(mr,grant=mg),material.request,mg.seed(),true,held)}
            for(operation in ProcurementFixture.operations) {
                val p=ProcurementFixture;val target=p.target(operation=operation);val raw=p.raw(p.values(operation),target);val next=p.target(version=4,operation=operation);val grant=p.grant(next)
                assertThrows(Exception::class.java){ProjectProcurementDrafts.restart(p.storage(target),next,raw,grant,p.evidence(raw,grant=grant),p.token(raw,grant=grant),p.request,grant.seed(),true,held)}
            }
        }
    }
    @Test fun originalSettingsImageManifestCannotBeReadAsACurrentMenuUpload() {
        val settings=SettingsFixture;val target=settings.target("branding");val field="logoDataUri"
        val selection=JSONObject().put("key",settings.operation).put("name","Unfinished original.png").put("mime","image/png").put("byteSize",3)
            .put("sha256",CompanySettingsFiles.digest(byteArrayOf(1,2,3))).put("preparedHash",JSONObject.NULL)
        val manifest=CompanySettingsFiles.document(settings.owner,settings.menu,target,field,selection,JSONObject())
        val raw=settings.raw(settings.values("branding"),target);raw.getJSONObject("slot").put("attachments",JSONObject().put(field,selection))
        val ref=ProtectedOriginals.Settings(settings.menu,settings.org,"branding")
        val shown=ProtectedOriginals.inspect(ref,raw,JSONObject());assertEquals("draft",shown.getString("status"));assertFalse(shown.getBoolean("canCheckReceipt"))
        assertEquals(settings.operation,CompanySettingsFiles.bindings(CompanySettingsDrafts.originalSlot(raw)!!).getJSONObject(field).getString("key"))
        assertThrows(Exception::class.java){CompanySettingsFiles.document(settings.owner,f.activeMenu,target,field,selection,manifest)}
        assertEquals(0,manifest.getInt("bytes"));assertFalse(manifest.getBoolean("complete"));assertFalse(raw.getJSONObject("slot").has("submission"))
    }
    @Test fun receiptRecoveryDoesNotDependOnCurrentCashDateOrMemberEligibility() {
        val p=ProcurementFixture
        val denied=p.header(p.module(cash=JSONArray(),permission=null,team=JSONArray(),permissionSubmit=false,cashSubmit=false))
        assertTrue(ProjectScheduleSources.readable(denied,p.owner,p.project,p.now,true))
        for(case in f.cases().filter {it.ref is ProtectedOriginals.Procurement}.map(f::claimed)) {
            val ref=case.ref as ProtectedOriginals.Procurement
            assertFalse(requireNotNull(ProjectProcurementSources.grant(denied,p.owner,p.project,ref.sourceKey,p.now,true)).writable)
            val stamps=f.stamps(case);val prepared=ProtectedOriginals.prepareReceipt(ref,case.data,case.queue,f.operation,stamps,f.activeMenu)
            val receipt=ProtectedOriginals.reconcile(ref,case.data,case.queue,f.operation,prepared.getString("receiptProof"),case.receipt,stamps,f.activeMenu)
            assertTrue(receipt.acknowledged)
        }
    }
    @Test fun savedClosureReadinessIsNotIndependentProjectReadAuthority() {
        val project=MaterialFixture.project;val path=Uri.parse("/dashboard/operations/closure?project=$project")
        val props=JSONObject().put("details",JSONArray().put(JSONObject().put("id",project).put("selected",JSONObject().put("id",project))
            .put("closure",JSONObject().put("readiness",JSONObject().put("ready",true).put("finance",true).put("procurement",true)))))
        val report=ClosureWorkspace.select(props,path);assertNotNull(report)
        val header=copy(requireNotNull(report)).put("module","operations").put("mobileScope",f.owner).put("version","e".repeat(64)).put("verified",MaterialFixture.now).put("leaseMs",OfflineGrant.DAY)
        assertFalse(ProjectScheduleSources.readable(header,f.owner,project,MaterialFixture.now,true))
        assertFalse(ProjectScheduleSources.projectMember(header,f.owner,project,MaterialFixture.now))
        val independent=MaterialFixture.header(MaterialFixture.module(JSONArray()))
        assertTrue(ProjectScheduleSources.readable(independent,f.owner,project,MaterialFixture.now,true))
        assertFalse(ProjectScheduleSources.readable(independent,f.owner,project,MaterialFixture.now,false))
        assertFalse(ProjectScheduleSources.readable(independent,f.owner,project,MaterialFixture.now+OfflineGrant.DAY,true))
    }
    @Test fun settingsSectionReadRemainsIndependentOfRemovedWriteSources() {
        val settings=SettingsFixture;val module=settings.module(JSONArray())
        module.getJSONObject("options").getJSONObject("props").getJSONObject("companySettingsAccess").put("submit",false)
        val header=settings.header(module)
        assertTrue(CompanySettingsSources.readable(header,settings.owner,settings.org,"company",settings.now))
        assertFalse(CompanySettingsSources.readable(header,settings.owner,settings.org,"billing",settings.now))
        assertFalse(CompanySettingsSources.readable(header,settings.claim+":"+settings.org,settings.org,"company",settings.now))
    }
}
