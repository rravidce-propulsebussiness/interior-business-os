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
class CompanySettingsSourcesTest {
    private val f=SettingsFixture
    private fun grant(header:JSONObject=f.header(),body:JSONObject?=f.source())=CompanySettingsSources.grant(header,f.owner,f.org,"company",f.now,body)
    @Test fun metadataAloneCannotGrantWritesAndSelectedBodyMustMatchEveryRawValue() {
        val header=f.header();assertFalse(requireNotNull(grant(header,null)).writable)
        val current=requireNotNull(grant(header));assertTrue(current.writable);f.same(f.values(),requireNotNull(current.seed()))
        assertNull(grant(header,f.source(values=f.values().put("bankAccount","12345678"))))
        assertNull(grant(header,f.source(f.target(version=4))))
        val empty=f.header(f.module(JSONArray()));val read=requireNotNull(grant(empty,null));assertNull(read.target);assertNull(read.seed());assertFalse(read.writable)
    }
    @Test fun currentSectionReadGrantNeverLeaksCompanyBankDataThroughBrandingOrWorkflowAccess() {
        for(allowed in CompanySettingsSources.sections) {
            val header=f.header();header.getJSONObject("companySettingsAccess").put("readSections",JSONArray().put(allowed))
            for(section in CompanySettingsSources.sections)assertEquals(section==allowed,CompanySettingsSources.readable(header,f.owner,f.org,f.target(section).id,f.now))
        }
        for(value in listOf(f.header().put("mobileScope",f.owner.reversed()),f.header().put("verified",f.now-OfflineGrant.DAY),f.header().put("leaseMs",OfflineGrant.DAY+1),f.header().put("module","company")))assertFalse(CompanySettingsSources.readable(value,f.owner,f.org,"company",f.now))
        for(access in listOf(JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true),
            f.copy(f.header().getJSONObject("companySettingsAccess")).put("readSections",JSONArray().put("company").put("company")),
            f.copy(f.header().getJSONObject("companySettingsAccess")).put("complete",false)))assertFalse(CompanySettingsSources.readable(f.header().put("companySettingsAccess",access),f.owner,f.org,"company",f.now))
        val revoked=f.header();revoked.getJSONObject("companySettingsAccess").put("submit",false)
        assertTrue(CompanySettingsSources.readable(revoked,f.owner,f.org,"company",f.now));assertFalse(requireNotNull(grant(revoked)).writable)
    }
    @Test fun targetGenerationRecordIdAndVersionCannotBeRetargetedOrCoerced() {
        for(section in CompanySettingsSources.sections)assertEquals(f.target(section),CompanySettingsSources.selected(f.org,f.target(section).publicJson()))
        for(target in listOf(f.target().json().put("recordId",f.request),f.target("draft_branding").json().put("key","draft_branding:${f.claim}"),
            f.target().json().put("version",3.0),f.target().json().put("version","3"),f.target().json().put("version",0),f.target().json().put("title","bad\u0000title"),f.target().json().put("context",f.claim),f.target().json().put("extra",true)))
            assertThrows(Exception::class.java){CompanySettingsSources.target(target)}
        assertFalse(f.grant(f.target(version=2147483647L)).writable)
    }
    @Test fun narrowSettingsRoutesAcceptOnlyKnownTabsAndMatchingAnchors() {
        fun route(suffix:String)=ModuleRuntime.module(Uri.parse("/dashboard/settings$suffix"),true)
        assertEquals("settings",route(""))
        for(tab in listOf("company","branding","invoice","payments","documents","preferences","team"))assertEquals("settings",route("?tab=$tab"))
        for(path in listOf("?tab=branding#brand-identity","?tab=branding#quotation-template-settings","?tab=payments#company-payment-stages"))assertEquals("settings",route(path))
        for(path in listOf("#brand-identity","?tab=branding#other","?tab=company#brand-identity","?tab=invoice#company-payment-stages","?tab=branding&extra=1","?tab=company&tab=company","?tab=","?tab=company#","?tab=%63ompany"))assertNull(path,route(path))
        for((section,tab) in mapOf("company" to "company","branding" to "branding","draft_branding" to "branding","billing" to "invoice","invoice_template" to "invoice","workflow" to "payments")) {
            assertTrue(CompanySettingsSources.route(Uri.parse("/dashboard/settings?tab=$tab"),f.org,"submit",f.target(section).id))
            assertFalse(CompanySettingsSources.route(Uri.parse("/dashboard/settings?tab=team"),f.org,"submit",f.target(section).id))
        }
        assertTrue(CompanySettingsSources.route(Uri.parse("/dashboard/projects"),f.org,"save","company"))
    }
    private fun largeWorkflow():JSONObject {
        val rows=JSONArray();repeat(2){i->val row=f.values("workflow").getJSONArray("rows").getJSONObject(0);row.put("id","stage-$i");val items=JSONArray()
            repeat(75){j->items.put(f.item("work-$i-$j","work","Work $j").put("guideText","x".repeat(1700)))};row.put("items",items);rows.put(row)}
        return JSONObject().put("industryKey","construction").put("rows",rows)
    }
    @Test fun validLargeWorkflowRemainsIndexedAndExplicitReadOpensOnlyTheSelectedBody() {
        val large=largeWorkflow();CompanySettingsValues.canonical("workflow",large);val target=f.target("workflow");val source=f.source(target,large)
        assertTrue(source.toString().toByteArray().size>256*1024);assertTrue(source.toString().toByteArray().size<CompanySettingsSources.ROW_BYTES)
        val doc=f.module(JSONArray().put(f.source()).put(source).put(f.source(f.target("workflow",key="workflow:interior"))).put(f.source(f.target("workflow",key="workflow:__new__"))));val (envelope,bodies)=RecordStore.split(f.moduleKey,doc)
        val header=RecordStore.moduleHeader(envelope,false){error("Header must not open workflow values")}
        assertEquals(4,header.getJSONArray("companySettingsMembers").length());assertFalse(header.toString().contains("guideText"))
        var reads=0;val selected=RecordStore.companySettings(envelope,target.id,true){reads++;bodies.getValue(it)}
        assertEquals(1,reads);f.same(source,selected.getJSONObject("companySettingsSource"))
        assertTrue(requireNotNull(CompanySettingsSources.grant(selected,f.owner,f.org,target.id,f.now,selected.getJSONObject("companySettingsSource"))).writable)
        assertEquals(256*1024,RecordStore.rowLimit(f.moduleKey,listOf("options","props","other")))
        assertEquals(256*1024,RecordStore.rowLimit(f.moduleKey.replace("settings","leads"),listOf("options","props","companySettingsSources")))
    }
    @Test fun completeSourceInventoryRejectsDuplicatesAndPerSectionOverflow() {
        val rows=JSONArray();repeat(64){rows.put(f.source(f.target("workflow",key="workflow:industry-$it")))}
        assertEquals(64,CompanySettingsSources.inventory(rows).length())
        assertThrows(Exception::class.java){CompanySettingsSources.inventory(JSONArray(rows.toString()).put(f.source(f.target("workflow",key="workflow:industry-64"))))}
        assertThrows(Exception::class.java){CompanySettingsSources.inventory(JSONArray().put(f.source()).put(f.source()))}
        val absent=f.header(f.module(JSONArray(rows.toString()).put(f.source(f.target("workflow",key="workflow:industry-64")))));assertFalse(absent.has("companySettingsMembers"))
    }
    @Test fun workflowReadCapabilityRequiresAllThreeCanonicalSourceAnchorsBeforeItCanAuthorizeNewWork() {
        val construction=f.source(f.target("workflow"));val interior=f.source(f.target("workflow",key="workflow:interior"));val create=f.source(f.target("workflow",key="workflow:__new__"))
        val complete=f.header(f.module(JSONArray().put(construction).put(interior).put(create)))
        assertTrue(requireNotNull(CompanySettingsSources.grant(complete,f.owner,f.org,"workflow:construction",f.now,construction)).writable)
        for(rows in listOf(JSONArray().put(construction).put(interior),JSONArray().put(construction).put(create)))assertNull(CompanySettingsSources.grant(f.header(f.module(rows)),f.owner,f.org,"workflow:construction",f.now,construction))
        assertFalse(CompanySettingsSources.readable(f.header().put("companySettingsOrganizationId",f.claim),f.owner,f.org,"company",f.now))
    }
    @Test fun largeLateSourceDeltaSurvivesPriorReuseLimitWithoutReadingUnchangedRows() {
        fun version(i:Int)=i.toString(16).padStart(64,'0')
        fun batch(name:String,order:JSONArray)=JSONObject().put("path",JSONArray(listOf("props",name))).put("order",order)
        val large=f.source(f.target("workflow"),largeWorkflow());val original=f.module(JSONArray().put(large));val props=original.getJSONObject("options").getJSONObject("props")
        props.remove("companySettingsTemplates");props.remove("companySettingsSources");props.remove("unrelated")
        val unrelated=JSONArray();repeat(12000){unrelated.put(JSONObject().put("id",it).put("name","Other $it"))}
        props.put("unrelated",unrelated).put("companySettingsSources",JSONArray().put(large)).put("companySettingsTemplates",JSONArray().put(f.template()))
        original.put("batches",JSONArray().put(batch("unrelated",JSONArray((1..12000).map(::version)))).put(batch("companySettingsSources",JSONArray().put(version(12001)))).put(batch("companySettingsTemplates",JSONArray().put(version(12002)))))
        val (envelope,bodies)=RecordStore.split(f.moduleKey,original)
        assertEquals(12000,ModuleChanges.inventory(RecordStore.moduleHeader(envelope,true){bodies.getValue(it)}).getJSONArray("versions").length())
        val changed=f.copy(large);changed.getJSONObject("target").put("version",4);changed.getJSONObject("values").getJSONArray("rows").getJSONObject(0).put("name","Changed current workflow")
        val options=JSONObject().put("module","settings").put("props",JSONObject().put("organizationId",f.org).put("companySettingsAccess",props.getJSONObject("companySettingsAccess"))
            .put("unrelated",JSONArray()).put("companySettingsSources",JSONArray()).put("companySettingsTemplates",JSONArray()))
        val delta=JSONObject().put("mobileScope",f.owner).put("version","c".repeat(64)).put("verified",f.now).put("leaseMs",OfflineGrant.DAY).put("options",options)
            .put("batches",JSONArray().put(batch("unrelated",JSONArray((0 until 12000).toList()))).put(batch("companySettingsSources",JSONArray().put(version(12003)))).put(batch("companySettingsTemplates",JSONArray().put(version(12002)))))
            .put("changes",JSONObject().put(version(12003),changed).put(version(12002),f.template())).put("removed",JSONArray())
        val result=requireNotNull(ModuleRecords.apply(f.moduleKey,envelope,delta){bodies.getValue(it)})
        val header=RecordStore.moduleHeader(result.envelope,false){error("Indexed settings header opened a body")};assertEquals(4,header.getJSONArray("companySettingsMembers").getJSONObject(0).getJSONObject("target").getInt("version"))
        val available=bodies+result.writes;var reads=0
        val chosen=RecordStore.companySettings(result.envelope,"workflow:construction",true){reads++;available.getValue(it)}
        assertEquals(1,reads);f.same(changed,chosen.getJSONObject("companySettingsSource"))
        val fallback=ModuleChanges.apply(f.copy(original),f.copy(delta));f.same(changed,fallback.getJSONObject("options").getJSONObject("props").getJSONArray("companySettingsSources").getJSONObject(0))
    }
}
