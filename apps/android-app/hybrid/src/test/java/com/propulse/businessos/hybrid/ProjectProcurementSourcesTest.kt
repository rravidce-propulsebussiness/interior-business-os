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
class ProjectProcurementSourcesTest {
    private val f=ProcurementFixture
    private fun grant(header:JSONObject=f.header(),operation:String=ProjectProcurementSources.PERMISSION,member:Boolean=true)=
        ProjectProcurementSources.grant(header,f.owner,f.project,f.target(operation=operation).id,f.now,member)
    @Test fun eachSourceRequiresCompleteOwnerProjectAndMemberAuthority() {
        for(operation in f.operations) {
            assertTrue(requireNotNull(grant(operation=operation)).writable)
            assertNull(grant(operation=operation,member=false))
            assertNull(grant(f.header().put("mobileScope",f.owner.reversed()),operation))
            assertNull(grant(f.header().put("verified",f.now-OfflineGrant.DAY),operation))
            assertNull(grant(f.header().apply {getJSONObject("projectAccess").put("organizationId",f.request)},operation))
            val capability=if(operation==ProjectProcurementSources.PERMISSION)"materialOrderPermission" else "materialCash"
            assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject(capability).put("complete",false)},operation))
            assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject(capability).put("extra",true)},operation))
        }
    }
    @Test fun deniedOrRemovedSourcesKeepIndependentReadAuthorityWithoutInventingWritableTargets() {
        val header=f.header(f.module(cash=JSONArray(),permission=null,team=JSONArray(),permissionSubmit=false,cashSubmit=false))
        assertTrue(ProjectScheduleSources.readable(header,f.owner,f.project,f.now,true))
        for(operation in f.operations) {val access=requireNotNull(grant(header,operation));assertFalse(access.writable);assertNull(access.target);f.same(ProjectProcurementSources.seed(operation),access.seed())}
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("materialOrderPermission").put("submit",false)}))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("materialCash").put("submit",false)},ProjectProcurementSources.CASH))
        val removed=requireNotNull(grant(f.header(f.module(cash=JSONArray())),ProjectProcurementSources.CASH));assertFalse(removed.writable);assertNull(removed.target)
    }
    @Test fun sourceSeedIsExactAndSelectedMemberMustRemainInTheCompleteEligibleTeam() {
        val grant=requireNotNull(grant());assertTrue(grant.accepts(f.values()));assertFalse(grant.accepts(f.values().put("user_id",f.request)))
        val empty=requireNotNull(grant(f.header(f.module(team=JSONArray()))));assertFalse(empty.writable)
        val altered=f.source().apply {getJSONObject("currentValues").put("user_id",f.member)}
        assertNull(grant(f.header(f.module(permission=altered))))
        val cash=f.source(f.target(operation=ProjectProcurementSources.CASH)).apply {getJSONObject("currentValues").put("amount","0")}
        assertNull(grant(f.header(f.module(cash=JSONArray().put(cash))),ProjectProcurementSources.CASH))
        assertFalse(requireNotNull(grant(f.header(f.module(permission=f.source(f.target(2147483647L)))))).writable)
    }
    @Test fun teamInventoryPreservesRowOrderAndRejectsDuplicatesOverflowForeignRolesAndMalformedLabels() {
        val team=JSONArray(f.members().reversed().map {it.json()});val index=ProjectProcurementSources.memberInventory(team)
        assertEquals(team.getJSONObject(0).getString("userId"),index.getJSONObject(0).getString("userId"))
        for(team in listOf(JSONArray().put(f.members()[0].json()).put(f.members()[0].json()),JSONArray().put(f.members()[0].json().put("role","homeowner")),
            JSONArray().put(f.members()[0].json().put("label","bad\u0000label")),JSONArray().put(f.members()[0].json().put("label","\uD800")),
            JSONArray().put(f.members()[0].json().put("canOrder","true"))))assertNull(grant(f.header(f.module(team=team))))
        val full=JSONArray();repeat(251){full.put(f.members()[0].json().put("userId",QcFixture.id("aaaa",it)))}
        assertNull(grant(f.header(f.module(team=full))))
    }
    @Test fun cashSourceRequiresOrderedOrReceivedAndAcceptedMarketplaceIdentity() {
        val target=f.target(operation=ProjectProcurementSources.CASH)
        for(raw in listOf(target.publicJson().put("status","requested"),target.publicJson().put("source","undecided"),target.publicJson().put("reference","x"),target.publicJson().put("reference","  😀😀  "),
            target.publicJson().put("source","marketplace").put("marketplaceOrderId",JSONObject.NULL).put("marketplaceStatus","accepted"),
            target.publicJson().put("source","marketplace").put("marketplaceOrderId",f.request).put("marketplaceStatus","requested")))
            assertThrows(Exception::class.java){ProjectProcurementSources.selected(ProjectProcurementSources.CASH,f.project,f.material,raw)}
        assertEquals("  😀😀😀  ",ProjectProcurementSources.selected(ProjectProcurementSources.CASH,f.project,f.material,target.publicJson().put("reference","  😀😀😀  ")).material!!.state.reference)
        val accepted=target.publicJson().put("source","marketplace").put("marketplaceOrderId",f.request).put("marketplaceStatus","accepted").put("status","received")
        assertEquals("received",ProjectProcurementSources.selected(ProjectProcurementSources.CASH,f.project,f.material,accepted).material!!.status)
        assertNull(grant(f.header(f.module(cash=JSONArray().put(f.source(target)).put(f.source(target)))),ProjectProcurementSources.CASH))
    }
    @Test fun cashPolicyValidatesOnlyDateEligibilityAndDoesNotExpireRawEditingOrOriginalReceiptIdentity() {
        val target=f.target(operation=ProjectProcurementSources.CASH);val access=requireNotNull(grant(operation=ProjectProcurementSources.CASH))
        assertTrue(access.writable);assertFalse(access.accepts(f.values(ProjectProcurementSources.CASH).put("paid_date","2026-12-24")))
        val later=access.copy(policy=f.policy("2027-01-01"));assertTrue(later.writable);assertTrue(later.accepts(f.values(ProjectProcurementSources.CASH)))
        assertEquals(target,later.target)
        for(policy in listOf(f.policy().json().put("maxDate","2026-12-24"),f.policy().json().put("today","0000-01-01"),f.policy().json().put("extra","x")))
            assertThrows(Exception::class.java){ProjectProcurementSources.policy(policy)}
        assertNull(grant(f.header().put("materialCashPolicy",JSONObject.NULL),ProjectProcurementSources.CASH))
    }
    @Test fun boundedCashAndTeamInventoriesReachHeadersAndReactProjectionWithoutReadingBusinessBodies() {
        val cash=JSONArray();repeat(250){cash.put(f.source(f.target(operation=ProjectProcurementSources.CASH,record=QcFixture.id("cccc",it))))}
        val module=f.module(cash=cash,team=JSONArray(f.members().reversed().map {it.json()}));val (envelope,bodies)=RecordStore.split(f.moduleKey,module)
        val header=RecordStore.moduleHeader(envelope,false){error("No business body reads")};assertEquals(250,header.getJSONArray("materialCashMembers").length())
        val last=f.target(operation=ProjectProcurementSources.CASH,record=QcFixture.id("cccc",249))
        assertEquals(last,requireNotNull(ProjectProcurementSources.grant(header,f.owner,f.project,last.id,f.now,true)).target)
        val uri=Uri.parse("/dashboard/projects/${f.project}/procurement")
        val props=RecordStore.join(f.copy(envelope),0,Int.MAX_VALUE,{bodies.getValue(it)},DirectoryQuery("project-workspaces:${f.project}",uri)).getJSONObject("options").getJSONObject("props")
        val selected=requireNotNull(ProjectWorkspaces.select(props,uri))
        for(name in listOf("materialOrderPermissionSource","materialOrderPermissionMembers","materialOrderPermissionAccess","materialCashAccess","materialCashSources","materialCashPolicy"))assertTrue(selected.has(name))
        assertEquals(250,selected.getJSONArray("materialCashSources").length());f.same(cash.getJSONObject(249),selected.getJSONArray("materialCashSources").getJSONObject(249))
        assertNull(grant(f.header(f.module(cash=JSONArray(cash.toString()).put(f.source(f.target(operation=ProjectProcurementSources.CASH))))),ProjectProcurementSources.CASH))
    }
    @Test fun indexedDeltaReuseKeepsBothSourceFamiliesAndDoesNotSwapMemberMetadata() {
        fun batch(field:String,order:JSONArray)=JSONObject().put("path",JSONArray(listOf("props",field))).put("order",order)
        val original=f.module(team=JSONArray(f.members().reversed().map {it.json()}));val fields=listOf("materialOrderPermissionMembers","materialCashSources","details")
        val props=original.getJSONObject("options").getJSONObject("props");val batches=JSONArray();val changes=JSONArray();var index=0
        for(field in fields) {val versions=JSONArray();val reused=JSONArray();repeat(props.getJSONArray(field).length()){versions.put((index+1).toString(16).padStart(64,'0'));reused.put(index++)};batches.put(batch(field,versions));changes.put(batch(field,reused))}
        original.put("batches",batches);val (envelope,bodies)=RecordStore.split(f.moduleKey,original)
        val next=f.copy(original).put("batches",changes).put("changes",JSONObject()).put("removed",JSONArray())
        for(field in fields)next.getJSONObject("options").getJSONObject("props").put(field,JSONArray())
        val plan=requireNotNull(ModuleRecords.apply(f.moduleKey,envelope,next){bodies.getValue(it)})
        val header=RecordStore.moduleHeader(plan.envelope,false){error("Complete indexes must not decode business bodies")}
        assertTrue(requireNotNull(grant(header)).writable);assertTrue(requireNotNull(grant(header,ProjectProcurementSources.CASH)).writable)
        assertEquals(props.getJSONArray("materialOrderPermissionMembers").getJSONObject(0).getString("userId"),header.getJSONArray("materialOrderPermissionMembers").getJSONObject(0).getString("userId"))
    }
    @Test fun typedAndLegacyFormsAreRetainedButCannotUseGenericMutationRecoveryOrReplay() {
        val menu=JSONArray().put(JSONObject().put("href","/dashboard/projects"));val workspace=JSONObject().put("scope",f.owner).put("session","session").put("time",f.now).put("menu",menu)
        for(operation in f.operations) {
            val pending=f.pending(f.raw(f.values(operation),f.target(operation=operation)));val plain=f.copy(pending.row).apply {remove("projectProcurement")}
            for(bundled in listOf(true,false)) {
                val policy=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,bundled,{f.header()},{JSONObject()},{workspace},{false},{true},{false})
                assertTrue(policy.allows(pending.row));assertFalse(policy.allows(plain))
                for(row in listOf(pending.row,plain)) {
                    assertFalse(ProjectProcurementCommands.genericAllowed(row,bundled));assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray(),JSONArray().put(row),{true},bundled)}
                    f.same(row,CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray(),{true},bundled).getJSONObject(0))
                    assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","done")),{true},bundled)}
                    assertFalse(RecoveryAccess.allowed(row,f.owner,f.now,{f.header()},{JSONObject()},{true}));assertThrows(Exception::class.java){DocumentSync.resolve(f.copy(row),JSONObject().put("ok",true))}
                }
            }
        }
        for(operation in listOf("material_permission","cash")) {
            val row=JSONObject().put("kind","site").put("key",f.operation).put("state","pending").put("input",JSONObject().put("operation",operation).put("projectId",f.project).put("values",JSONObject().put("raw","Keep untouched")))
            assertFalse(ProjectProcurementCommands.legacyAllowed(row,true));assertFalse(DocumentSync.ready(row))
            f.same(row,CutlistLocalDrafts.merge(JSONArray().put(row),JSONArray(),{true},true).getJSONObject(0))
            assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray(),JSONArray().put(row),{true},true)}
            assertFalse(RecoveryAccess.allowed(row,f.owner,f.now,{f.header()},{JSONObject()},{true}))
        }
    }
}
