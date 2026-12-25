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
class ProjectMaterialTransitionSourcesTest {
    private val f=MaterialFixture
    private fun grant(header:JSONObject=f.header(),member:Boolean=true)=ProjectMaterialTransitionSources.grant(header,f.owner,f.project,f.material,f.now,member)
    @Test fun targetStateIsExactAndCannotCoerceAmountsVersionsSourceOrNullableIdentifiers() {
        assertEquals(f.target(),ProjectMaterialTransitionSources.selected(f.project,f.target().publicJson()))
        for(value in listOf(f.target().json().put("version","3"),f.target().json().put("version",3.0),f.target().json().put("context",f.material),
            f.target().json().put("quantity","10"),f.target().json().put("quantity","0.000"),f.target().json().put("quantity","100000000.001"),
            f.target().json().put("source","supplier"),f.target().json().put("status","accepted"),f.target().json().put("orderAmount","-1.00"),
            f.target().json().put("orderAmount","100000000.01"),f.target().json().put("receivedQuantity","0.000"),f.target().json().put("marketplaceOrderId",""),
            f.target().json().put("decisionNote","ab"),f.target().json().put("extra",true)))assertThrows(Exception::class.java){ProjectMaterialTransitionSources.target(value)}
        for(item in listOf(" a ","raw\u0000name","partial\uD800","x".repeat(201)))assertThrows(Exception::class.java){ProjectMaterialTransitionSources.target(f.target().json().put("item",item))}
        assertEquals(2147483647L,ProjectMaterialTransitionSources.target(f.target(2147483647L).json()).version)
    }
    @Test fun completeCurrentMembershipOrganizationLeaseAndDatePolicyAreRequiredForWriteGrants() {
        assertTrue(requireNotNull(grant()).writable);assertNull(grant(member=false));assertNull(grant(f.header().put("verified",f.now-OfflineGrant.DAY)))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").put("organizationId",f.project)}))
        for(name in listOf("complete","submit"))assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("materialTransition").put(name,"true")}))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("materialTransition").put("complete",false)}))
        assertNull(grant(f.header().apply {remove("materialTransitionMembers")}));assertNull(grant(f.header().put("materialTransitionPolicy",JSONObject.NULL)))
        val read=f.header().apply {getJSONObject("projectAccess").getJSONObject("materialTransition").put("submit",false)}
        assertFalse(requireNotNull(grant(read)).writable);assertNull(requireNotNull(grant(f.header(f.module(JSONArray())))).target)
        assertFalse(requireNotNull(grant(f.header(f.module(JSONArray().put(f.source(f.target(2147483647L))))))).writable)
        assertThrows(Exception::class.java){ProjectMaterialTransitionSources.policy(f.policy().json().put("minDate","2026-12-22"))}
        assertThrows(Exception::class.java){ProjectMaterialTransitionSources.policy(f.policy().json().put("maxDate","2027-12-24"))}
        assertEquals("2025-02-28",ProjectMaterialTransitionSources.policy(f.policy("2024-02-29").json()).maxDate)
    }
    @Test fun currentDefaultsRemainRawAndMissingMaterialFallbackNeverInventsAnAction() {
        val source=f.source().put("currentValues",f.values("").put("reference","  Existing raw supplier 😀  ").put("order_amount","0001.20"))
        f.same(source.getJSONObject("currentValues"),requireNotNull(grant(f.header(f.module(JSONArray().put(source))))).seed())
        val absent=requireNotNull(grant(f.header(f.module(JSONArray()))));assertNull(absent.target)
        for(key in absent.seed().keys().asSequence())assertEquals("",absent.seed().getString(key))
        for(source in listOf(f.source().put("actions",JSONArray().put("approve").put("approve")),f.source().put("actions",JSONArray().put("supplier_cash")),
            f.source().apply {getJSONObject("currentValues").put("action","approve")},f.source(f.target(2147483647L)).put("actions",JSONArray().put("approve"))))
            assertNull(grant(f.header(f.module(JSONArray().put(source)))))
    }
    @Test fun allBoundedMaterialSourcesRemainIndexedWithoutBusinessBodyReadsAndOverflowDeniesTheInventory() {
        val rows=JSONArray();repeat(250){rows.put(f.source(f.target(material=QcFixture.id("cccc",it))))}
        val module=f.module(rows);val (envelope,bodies)=RecordStore.split(f.moduleKey,module)
        val header=RecordStore.moduleHeader(envelope,false){error("No business body reads")};assertEquals(250,header.getJSONArray("materialTransitionMembers").length())
        val last=f.target(material=QcFixture.id("cccc",249));assertEquals(last,requireNotNull(ProjectMaterialTransitionSources.grant(header,f.owner,f.project,last.id,f.now,true)).target)
        val query=DirectoryQuery("project-workspaces:${f.project}",Uri.parse("/dashboard/projects/${f.project}/procurement"))
        assertEquals(250,query.select(listOf("options","props","materialTransitionSources"),header.getJSONArray("materialTransitionMembers")).size)
        val restored=RecordStore.join(f.copy(envelope),0,Int.MAX_VALUE,{bodies.getValue(it)},query).getJSONObject("options").getJSONObject("props").getJSONArray("materialTransitionSources")
        f.same(rows.getJSONObject(249),restored.getJSONObject(249))
        assertNull(grant(f.header(f.module(JSONArray(rows.toString()).put(f.source())))))
        assertNull(grant(f.header(f.module(JSONArray().put(f.source()).put(f.source())))))
    }
    @Test fun typedAndLegacyTransitionsCannotUseGenericAdmissionMutationRecoveryOrReplay() {
        val pending=f.pending();val plain=f.copy(pending.row).apply {remove("projectMaterialTransition")}
        val menu=JSONArray().put(JSONObject().put("href","/dashboard/projects"));val workspace=JSONObject().put("scope",f.owner).put("session","session").put("time",f.now).put("menu",menu)
        for(bundled in listOf(true,false)) {
            val policy=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,bundled,{f.header()},{JSONObject()},{workspace},{false},{true},{false})
            assertTrue(policy.allows(pending.row));assertFalse(policy.allows(plain))
            for(row in listOf(pending.row,plain)) {
                assertFalse(ProjectMaterialTransitionCommands.genericAllowed(row,bundled));assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray(),JSONArray().put(row),{true},bundled)}
                assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","done")),{true},bundled)}
                f.same(row,CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray(),{true},bundled).getJSONObject(0))
                assertThrows(Exception::class.java){DocumentSync.resolve(f.copy(row),f.receipt())};assertFalse(RecoveryAccess.allowed(row,f.owner,f.now,{f.header()},{JSONObject()},{true}))
            }
        }
        for(operation in listOf("material_update","delivery","order_amount")) {
            val row=JSONObject().put("key",f.operation).put("kind","site").put("state","review").put("input",JSONObject().put("operation",operation).put("projectId",f.project).put("values",JSONObject().put("raw","Retain original")))
            for(bundled in listOf(true,false))assertEquals(!bundled,ProjectMaterialTransitionCommands.legacyAllowed(row,bundled))
            val policy=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,true,{f.header()},{JSONObject()},{workspace},{false},{true},{false})
            assertTrue(policy.allows(row));assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray(),JSONArray().put(row),{true},true)}
            f.same(row,CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray(),{true},true).getJSONObject(0))
            assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","pending")),{true},true)}
            assertFalse(RecoveryAccess.allowed(row,f.owner,f.now,{f.header()},{JSONObject()},{true}));assertFalse(DocumentSync.ready(row))
        }
        for(operation in listOf("materials","direct_supplier_cash","material_permission","curing","drawing"))assertTrue(ProjectMaterialTransitionCommands.legacyAllowed(JSONObject().put("kind","site").put("input",JSONObject().put("operation",operation)),true))
    }
    @Test fun lateMaterialInventorySurvivesAllPriorFamiliesBeyondTheTwelveThousandReuseWindow() {
        val f=FieldFixture
        val schedules=JSONArray();val scheduleVersions=JSONArray();val lifecycle=JSONArray();val market=JSONArray();val offers=JSONArray()
        val qc=JSONArray();val qcPhotos=JSONArray();val fields=JSONArray();val photos=JSONArray()
        fun revision(i:Int)=i.toString(16).padStart(64,'0')
        repeat(11999){i->val parent=QcFixture.id("cccc",i/50);schedules.put(JSONObject().put("id","$parent:work:${i%50}").put("stageId",parent).put("kind","work").put("index",i%50)
            .put("title","Planning work ${i%50}").put("version",0).put("plannedStart",JSONObject.NULL).put("plannedFinish",JSONObject.NULL).put("note",""));scheduleVersions.put(revision(i+1))}
        repeat(2000){i->lifecycle.put(JSONObject().put("stageId",QcFixture.id("dddd",i)).put("title","Retained stage $i").put("context",f.stage+":"+"a".repeat(32)).put("version",0)
            .put("status","not_started").put("actions",JSONArray().put("start")).put("blockers",JSONArray()))}
        repeat(250){market.put(MarketplaceFixture.target(3,QcFixture.id("eeee",it)).publicJson())};repeat(100){offers.put(MarketplaceFixture.offer(4,QcFixture.id("ffff",it)).json())}
        repeat(2000){qc.put(QcFixture.source(QcFixture.target(3,QcFixture.id("aaaa",it/1000),it%1000)))};repeat(1500){qcPhotos.put(f.photo(QcFixture.id("bbbb",it)).json())}
        repeat(2000){fields.put(f.source(f.target(kind=if(it<1000)"activity" else "check",index=it%1000)))};repeat(1500){photos.put(f.photo(QcFixture.id("eeee",it)).json())}
        fun batch(field:String,order:JSONArray)=JSONObject().put("path",JSONArray(listOf("props",field))).put("order",order)
        val materials=JSONArray();repeat(250){materials.put(MaterialFixture.source(MaterialFixture.target(material=QcFixture.id("ffff",it))))}
        val original=f.module(fields,photos);val props=original.getJSONObject("options").getJSONObject("props");val detail=props.getJSONArray("details")
        for(field in listOf("stageFieldSources","stageFieldPhotos","details"))props.remove(field)
        props.put("scheduleSources",schedules).put("details",detail).put("lifecycleSources",lifecycle).put("marketplaceRequestSources",market).put("marketplaceRequestOffers",offers)
            .put("stageQcSources",qc).put("stageQcPhotos",qcPhotos).put("stageFieldSources",fields).put("stageFieldPhotos",photos).put("materialTransitionSources",materials).put("materialTransitionPolicy",MaterialFixture.policy().json())
        props.getJSONObject("access").put("materialTransition",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true))
        val batches=JSONArray().put(batch("scheduleSources",scheduleVersions)).put(batch("details",JSONArray().put(revision(12000))))
        val deltaBatches=JSONArray().put(batch("scheduleSources",JSONArray((0 until 11999).toList()))).put(batch("details",JSONArray().put(11999)))
        val changes=JSONObject();var nextVersion=12001
        val later=listOf("lifecycleSources","marketplaceRequestSources","marketplaceRequestOffers","stageQcSources","stageQcPhotos","stageFieldSources","stageFieldPhotos","materialTransitionSources")
        for(field in later) {
            val rows=props.getJSONArray(field);val order=JSONArray()
            repeat(rows.length()){val version=revision(nextVersion++);order.put(version);changes.put(version,rows.getJSONObject(it))}
            batches.put(batch(field,order));deltaBatches.put(batch(field,JSONArray(order.toString())))
        }
        original.put("batches",batches);val (envelope,bodies)=RecordStore.split(f.moduleKey,original)
        assertEquals(12000,ModuleChanges.inventory(RecordStore.moduleHeader(envelope,true){bodies.getValue(it)}).getJSONArray("versions").length())
        val options=JSONObject().put("module","project-workspaces:${f.project}").put("props",JSONObject().put("access",props.getJSONObject("access")).put("materialTransitionPolicy",MaterialFixture.policy().json()))
        for(field in listOf("scheduleSources","details")+later)options.getJSONObject("props").put(field,JSONArray())
        val delta=JSONObject().put("mobileScope",f.owner).put("version","c".repeat(64)).put("verified",f.now).put("leaseMs",OfflineGrant.DAY)
            .put("options",options).put("batches",deltaBatches).put("changes",changes).put("removed",JSONArray())
        val applied=requireNotNull(ModuleRecords.apply(f.moduleKey,envelope,f.copy(delta)){bodies.getValue(it)})
        val header=RecordStore.moduleHeader(applied.envelope,false){error("Grant indexes cannot read unrelated bodies")}
        for((name,count) in listOf("scheduleMembers" to 11999,"lifecycleMembers" to 2000,"marketplaceRequestMembers" to 250,"marketplaceRequestOffers" to 100,
            "stageQcMembers" to 2000,"stageQcPhotos" to 1500,"stageFieldMembers" to 2000,"stageFieldPhotos" to 1500,"materialTransitionMembers" to 250))assertEquals(count,header.getJSONArray(name).length())
        val last=MaterialFixture.target(material=QcFixture.id("ffff",249))
        assertEquals(last,requireNotNull(ProjectMaterialTransitionSources.grant(header,f.owner,f.project,last.id,f.now,true)).target)
        val available=bodies+applied.writes
        val restored=RecordStore.join(f.copy(applied.envelope),0,Int.MAX_VALUE,{available.getValue(it)},DirectoryQuery("project-workspaces:${f.project}",Uri.parse("/dashboard/projects/${f.project}/timeline"))).getJSONObject("options").getJSONObject("props")
        val fallback=ModuleChanges.apply(f.copy(original),f.copy(delta)).getJSONObject("options").getJSONObject("props")
        for(result in listOf(restored,fallback))for(field in later) {
            val expected=props.getJSONArray(field);val actual=result.getJSONArray(field)
            assertEquals(expected.length(),actual.length());assertEquals(expected.getJSONObject(expected.length()-1).toString(),actual.getJSONObject(actual.length()-1).toString())
        }
    }
}
