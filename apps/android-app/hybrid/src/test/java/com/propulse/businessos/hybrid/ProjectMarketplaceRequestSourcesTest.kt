package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Context
import android.net.Uri
import android.util.AtomicFile
import android.webkit.CookieManager
import java.io.File
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

internal object MarketplaceFixture {
    const val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    const val project="33333333-3333-4333-8333-333333333333"
    const val material="44444444-4444-4444-8444-444444444444"
    const val product="55555555-5555-4555-8555-555555555555"
    const val operation="66666666-6666-4666-8666-666666666666"
    const val claim="77777777-7777-4777-8777-777777777777"
    const val request="88888888-8888-4888-8888-888888888888"
    val menu="a".repeat(64);const val now=10000L
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:project-workspaces:$project"
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun target(version:Long=3,id:String=material)=ProjectMarketplaceRequestSources.Target(project,id,"  Original cement 保留  ","10.500","bags",id+":"+"a".repeat(32),version)
    fun offer(version:Long=4,id:String=product)=ProjectMarketplaceRequestSources.Offer(id,"Original cement quote","CEM-01"," bag ","251.25","1.000","INR",
        "99999999-9999-4999-8999-999999999999","aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa","Original supplier",id+":"+"b".repeat(32),version)
    fun values(offer:ProjectMarketplaceRequestSources.Offer?=offer())=JSONObject().put("offer",offer?.json()?:JSONObject.NULL)
    fun grant(target:ProjectMarketplaceRequestSources.Target?=target(),offer:ProjectMarketplaceRequestSources.Offer=offer())=ProjectMarketplaceRequestSources.Grant(target,true,listOf(offer))
    fun storage(target:ProjectMarketplaceRequestSources.Target=target())=ProjectMarketplaceRequestDrafts.key(owner,menu,target)
    fun module(sources:JSONArray=JSONArray().put(target().publicJson()),offers:JSONArray=JSONArray().put(offer().json()))=JSONObject()
        .put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module","project-workspaces:$project").put("props",JSONObject()
            .put("access",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':'))
                .put("marketplaceRequest",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true)))
            .put("marketplaceRequestSources",sources).put("marketplaceRequestOffers",offers)
            .put("details",JSONArray().put(JSONObject().put("id",project).put("data",JSONObject().put("org",owner.substringAfter(':'))
                .put("project",JSONObject().put("id",project)).put("commercial","Unrelated business body"))))))
    fun header(data:JSONObject=module()):JSONObject {
        val (envelope,_)=RecordStore.split(moduleKey,data)
        return RecordStore.moduleHeader(envelope,false){error("A grant must not open any business body")}
    }
    fun empty(target:ProjectMarketplaceRequestSources.Target=target())=ProjectMarketplaceRequestDrafts.document(owner,menu,target,JSONObject())
    fun pending(target:ProjectMarketplaceRequestSources.Target=target(),offer:ProjectMarketplaceRequestSources.Offer=offer(),operation:String=this.operation):ProjectMarketplaceRequestDrafts.Submission {
        val queue=ProjectMarketplaceRequestDrafts.retain(JSONObject(),project,target.id);val grant=grant(target,offer);val empty=empty(target)
        val evidence=ProjectMarketplaceRequestDrafts.evidence(empty,queue,target)
        val saved=ProjectMarketplaceRequestDrafts.save(storage(target),target,empty,grant,evidence,ProjectMarketplaceRequestDrafts.token(storage(target),empty,grant,evidence),values(offer))
        return ProjectMarketplaceRequestDrafts.submit(storage(target),target,saved,grant,ProjectMarketplaceRequestDrafts.token(storage(target),saved,grant,evidence),operation,queue)
    }
    fun receipt(target:ProjectMarketplaceRequestSources.Target=target(),offer:ProjectMarketplaceRequestSources.Offer=offer(),operation:String=this.operation)=JSONObject()
        .put("ok",true).put("operation","marketplace_request").put("projectId",project).put("materialId",target.id)
        .put("orderId","bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb").put("submissionId",operation).put("target",target.publicJson())
        .put("offer",offer.json()).put("total",ProjectMarketplaceRequestSources.total(target.quantity,offer.price)).put("status","requested")
    fun stamps(data:JSONObject,archive:Boolean=false):Map<String,String> {
        val target=ProjectMarketplaceRequestSources.target(data.getJSONObject("slot").getJSONObject("target"));val storage=storage(target)
        val result=linkedMapOf(storage to "b".repeat(64),queueKey to "c".repeat(64),"$queueKey:quotation-options:module:projects" to "d".repeat(64),moduleKey to "e".repeat(64))
        if(archive)result["$storage:archive:${LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return result
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectMarketplaceRequestSourcesTest {
    private val f=MarketplaceFixture
    private fun grant(header:JSONObject=f.header(),member:Boolean=true)=ProjectMarketplaceRequestSources.grant(header,f.owner,f.project,f.material,f.now,member)
    @Test fun scaledDecimalsUseExactCanonicalRoundingAndTheServerBounds() {
        assertEquals("2638.13",ProjectMarketplaceRequestSources.total("10.500","251.25"))
        assertEquals("0.02",ProjectMarketplaceRequestSources.total("0.001","15.00"))
        assertNull(ProjectMarketplaceRequestSources.total("0.001","4.99"))
        assertEquals("100000000000.00",ProjectMarketplaceRequestSources.total("1.000","100000000000.00"))
        assertNull(ProjectMarketplaceRequestSources.total("1000000.000","100000000000.00"))
        for(raw in listOf<Any>("0.000","01.000","1.00","1","1e3","-1.000","1000000.001",1.000,JSONObject.NULL))assertNull(ProjectMarketplaceRequestSources.quantity(raw))
        for(raw in listOf<Any>("0.00","01.00","1.000","100000000000.01",1,JSONObject.NULL))assertNull(ProjectMarketplaceRequestSources.price(raw))
        assertNotNull(ProjectMarketplaceRequestSources.minimum("99999999999.999"));assertNull(ProjectMarketplaceRequestSources.minimum("100000000000.000"))
        assertTrue(ProjectMarketplaceRequestSources.compatible(f.target(),f.offer()))
        assertFalse(ProjectMarketplaceRequestSources.compatible(f.target(),f.offer().copy(unit="\tbag\t")))
        assertFalse(ProjectMarketplaceRequestSources.compatible(f.target(),f.offer().copy(minQuantity="10.501")))
        for((raw,unit) in listOf(" TON " to "tonnes","square feet" to "sqft","pieces" to "nos","cubic metres" to "cum"))assertEquals(unit,ProjectMarketplaceRequestSources.normalizeUnit(raw))
    }
    @Test fun rawUnicodeNamesExactFieldsContextAndIntegerRevisionsArePreservedWithoutCoercion() {
        val original=f.target().publicJson();assertEquals(original.toString(),ProjectMarketplaceRequestSources.metadata(original).toString())
        val mutations=listOf(f.copy(original).put("item","x"),f.copy(original).put("item","x".repeat(201)),f.copy(original).put("item","raw\u0000bad"),
            f.copy(original).put("item","raw\uD800bad"),f.copy(original).put("unit","bag"),f.copy(original).put("context",f.material),f.copy(original).put("context",f.material+":"+"A".repeat(32)),
            f.copy(original).put("version","3"),f.copy(original).put("version",3.0),f.copy(original).put("version",2147483647L),f.copy(original).put("extra",true))
        for(value in mutations)assertThrows(Exception::class.java) {ProjectMarketplaceRequestSources.metadata(value)}
        val astral="\uD83D\uDE00".repeat(200);assertEquals(astral,ProjectMarketplaceRequestSources.metadata(f.copy(original).put("item",astral)).getString("item"))
        assertEquals(2147483646L,ProjectMarketplaceRequestSources.selected(f.project,f.target(2147483646).publicJson()).version)
        for(field in listOf("name","sku","unit","sellerName"))assertThrows(Exception::class.java) {ProjectMarketplaceRequestSources.offer(f.offer().json().put(field,"bad\u0000value"))}
        for(value in listOf(f.offer().json().put("currency","inr"),f.offer().json().put("sellerId","not-a-person"),f.offer().json().put("version",-1),f.offer().json().put("extra",true)))
            assertThrows(Exception::class.java) {ProjectMarketplaceRequestSources.offer(value)}
    }
    @Test fun everyGrantNeedsBothCompleteInventoriesAndCurrentProjectMembershipAndReadLease() {
        assertTrue(requireNotNull(grant()).current(f.offer()))
        assertNull(grant(member=false))
        for(value in listOf<Any>(false,"true",JSONObject.NULL))assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("marketplaceRequest").put("complete",value)}))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("marketplaceRequest").put("submit","true")}))
        assertFalse(requireNotNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("marketplaceRequest").put("submit",false)})).writable)
        for(field in listOf("marketplaceRequestMembers","marketplaceRequestOffers"))assertNull(grant(f.header().apply {remove(field)}))
        assertNull(requireNotNull(grant(f.header(f.module(JSONArray())))).target)
        for(header in listOf(f.header().put("mobileScope",f.material+":"+f.owner.substringAfter(':')),f.header().put("verified",f.now-OfflineGrant.DAY),
            f.header().put("leaseMs",2*OfflineGrant.DAY),f.header().put("version","bad"),f.header().put("module","project-workspaces:${f.material}"),
            f.header().apply {getJSONObject("projectAccess").put("organizationId",f.material)}))assertNull(grant(header))
        assertNull(grant(f.header(f.module(offers=JSONArray().put(f.offer().copy(sellerOrganizationId=f.owner.substringAfter(':')).json())))))
        assertNull(grant(f.header(f.module(offers=JSONArray().put(f.offer().json()).put(f.offer(id=f.request).copy(currency="USD").json())))))
    }
    @Test fun completeBoundedIndexesNeverReadBusinessRowsOrDropLateMaterialsAndOffers() {
        val materials=JSONArray();val offers=JSONArray()
        repeat(250) {i->materials.put(f.target(3,if(i==0)f.material else "cccccccc-cccc-4ccc-8ccc-"+i.toString().padStart(12,'0')).publicJson())}
        repeat(100) {i->offers.put(f.offer(4,if(i==0)f.product else "dddddddd-dddd-4ddd-8ddd-"+i.toString().padStart(12,'0')).json())}
        val (envelope,bodies)=RecordStore.split(f.moduleKey,f.module(materials,offers));var opened=0
        val header=RecordStore.moduleHeader(envelope,false){opened++;error("No body reads")}
        assertEquals(0,opened);assertEquals(250,header.getJSONArray("marketplaceRequestMembers").length());assertEquals(100,header.getJSONArray("marketplaceRequestOffers").length())
        assertFalse(header.toString().contains("Unrelated business body"));assertTrue(requireNotNull(grant(header)).writable)
        val query=DirectoryQuery("project-workspaces:${f.project}",Uri.parse("/dashboard/projects/${f.project}/procurement"))
        assertEquals(250,query.select(listOf("options","props","marketplaceRequestSources"),header.getJSONArray("marketplaceRequestMembers")).size)
        assertEquals(100,query.select(listOf("options","props","marketplaceRequestOffers"),header.getJSONArray("marketplaceRequestOffers")).size)
        val joined=RecordStore.join(f.copy(envelope),0,Int.MAX_VALUE,{bodies.getValue(it)},query).getJSONObject("options").getJSONObject("props")
        assertEquals(materials.getJSONObject(249).toString(),joined.getJSONArray("marketplaceRequestSources").getJSONObject(249).toString())
        assertEquals(offers.getJSONObject(99).toString(),joined.getJSONArray("marketplaceRequestOffers").getJSONObject(99).toString())
        val selected=requireNotNull(ProjectWorkspaces.select(joined,Uri.parse("/dashboard/projects/${f.project}/procurement")));val before=joined.toString()
        selected.getJSONArray("marketplaceRequestOffers").getJSONObject(0).put("price","1.00");assertEquals(before,joined.toString())
        assertNull(grant(f.header(f.module(JSONArray(materials.toString()).put(f.target(3,f.request).publicJson()),offers))))
        assertNull(grant(f.header(f.module(materials,JSONArray(offers.toString()).put(f.offer(4,f.request).json())))))
        assertNull(grant(f.header(f.module(JSONArray().put(f.target().publicJson()).put(f.target().publicJson())))))
        assertNull(grant(f.header(f.module(offers=JSONArray().put(f.offer().json()).put(f.offer().json())))))
    }
    @Test fun incompleteRetainedIndexesUpgradeEachSourceOrOfferBodyOnceThenReuseVerifiedMetadata() {
        for(field in listOf("marketplaceRequestSources","marketplaceRequestOffers")) {
            fun batch(order:JSONArray)=JSONArray().put(JSONObject().put("path",JSONArray(listOf("props",field))).put("order",order))
            val old=f.module();val props=old.getJSONObject("options").getJSONObject("props");props.remove("details")
            props.put(if(field=="marketplaceRequestSources")"marketplaceRequestOffers" else "marketplaceRequestSources",JSONArray())
            old.put("batches",batch(JSONArray().put(LocalWork.digest("market-server-$field"))))
            val (envelope,bodies)=RecordStore.split(f.moduleKey,old);val groups=envelope.getJSONArray("groups")
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.single {it.getJSONArray("path").toString()==JSONArray(listOf("options","props",field)).toString()}
            val body=group.getJSONArray("order").getString(0);group.getJSONArray("directory").getJSONObject(0).remove("context")
            fun delta(version:String)=JSONObject().put("mobileScope",f.owner).put("version",version).put("verified",f.now).put("leaseMs",OfflineGrant.DAY)
                .put("options",JSONObject().put("module","project-workspaces:${f.project}").put("props",JSONObject().put("access",props.getJSONObject("access")).put(field,JSONArray())))
                .put("batches",batch(JSONArray().put(0))).put("changes",JSONObject()).put("removed",JSONArray())
            val missing=RecordStore.moduleHeader(envelope,false){error("No unverified row read")};assertFalse(missing.has(if(field=="marketplaceRequestSources")"marketplaceRequestMembers" else field))
            var reads=0;val upgraded=requireNotNull(ModuleRecords.apply(f.moduleKey,envelope,delta("c".repeat(64))){if(it==body)reads++;bodies.getValue(it)})
            assertEquals(1,reads);assertTrue(upgraded.retained.contains(body));assertFalse(upgraded.writes.containsKey(body))
            val available=bodies+upgraded.writes
            val reused=requireNotNull(ModuleRecords.apply(f.moduleKey,upgraded.envelope,delta("d".repeat(64))){check(it!=body);available.getValue(it)})
            val header=RecordStore.moduleHeader(reused.envelope,false){error("Metadata only")}
            assertEquals(1,header.getJSONArray(if(field=="marketplaceRequestSources")"marketplaceRequestMembers" else field).length())
        }
    }
    @Test fun broadSitePermissionsNeverAuthorizeGenericRequestWritesOrHideADeletedMaterialOriginal() {
        val pending=f.pending();val unmarked=f.copy(pending.row).apply {remove("projectMarketplaceRequest")};val absent=f.header(f.module(JSONArray(),JSONArray()))
        val menu=JSONArray().put(JSONObject().put("href","/dashboard/projects"));val workspace=JSONObject().put("scope",f.owner).put("session","session").put("time",f.now).put("menu",menu)
        for(bundled in listOf(true,false)) {
            val policy=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,bundled,{absent},{JSONObject()},{workspace},{false},{true},{false})
            assertTrue(policy.allows(pending.row));assertFalse(policy.allows(unmarked))
            for(row in listOf(pending.row,unmarked)) {
                assertThrows(Exception::class.java) {ProjectMarketplaceRequestCommands.merge(JSONArray(),JSONArray().put(row),{true},bundled)}
                assertThrows(Exception::class.java) {ProjectMarketplaceRequestCommands.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","done")),{true},bundled)}
                assertEquals(row.toString(),ProjectMarketplaceRequestCommands.merge(JSONArray().put(row),JSONArray(),{true},bundled).getJSONObject(0).toString())
                assertThrows(Exception::class.java) {DocumentSync.resolve(f.copy(row),f.receipt())}
            }
        }
    }
    @Test fun savedReviewCanOpenFromPhoneSavesButSubmissionRequiresTheExactProjectRoute() {
        for(action in listOf("read","history","checkReceipt","save"))assertTrue(ProjectMarketplaceRequestSources.route(Uri.parse("/dashboard"),f.project,action))
        for(action in listOf("submit","start","startFresh")) {
            assertTrue(ProjectMarketplaceRequestSources.route(Uri.parse("/dashboard/projects/${f.project}/procurement"),f.project,action))
            assertFalse(ProjectMarketplaceRequestSources.route(Uri.parse("/dashboard"),f.project,action))
            assertFalse(ProjectMarketplaceRequestSources.route(Uri.parse("/dashboard/projects/${f.material}/procurement"),f.project,action))
        }
        assertFalse(ProjectMarketplaceRequestSources.route(Uri.parse("/login"),f.project,"read"))
    }
    @Test fun everyMarketplaceBridgeActionRequiresGenerationBeforeOpeningRetainedDataOrSchedulingSync() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=marketplace-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"market-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Never decrypt this fixture")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for((field,actions) in listOf("projectMarketplaceRequestDraft" to listOf("list","read","save","submit","start","startFresh","history","checkReceipt"),
                "projectMarketplaceRequestCancellation" to listOf("list","inspect","cancel")))for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {
                val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action))
                if(generation!=null)request.put("generation",generation)
                val result=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")))
                assertFalse(result.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",result.getString("message"));assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp)
            }
            assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.claim(app,owner,f.menu,f.operation)}
            assertThrows(Exception::class.java) {ProjectMarketplaceRequestDrafts.prepareReceipt(app,owner,f.menu,f.operation)}
            assertFalse(ProjectMarketplaceRequestDrafts.dispatchable(app,owner,f.menu,f.operation,f.claim))
        } finally {
            db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
