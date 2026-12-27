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

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectStageLifecycleSourcesTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val project="33333333-3333-4333-8333-333333333333"
    private val stage="44444444-4444-4444-8444-444444444444"
    private val menu="a".repeat(64);private val now=10000L
    private val moduleKey="editor:$owner:$menu:quotation-options:module:project-workspaces:$project"
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun source(version:Long=0,stageId:String=stage)=JSONObject().put("stageId",stageId).put("title","  Foundation 保留  ")
        .put("context",stageId+":"+"a".repeat(32)).put("version",version).put("status","not_started")
        .put("actions",JSONArray().put("start")).put("blockers",JSONArray())
    private fun module(sources:JSONArray=JSONArray().put(source()))=JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module","project-workspaces:$project").put("props",JSONObject()
            .put("access",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':'))
                .put("lifecycle",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true)))
            .put("lifecycleSources",sources).put("details",JSONArray().put(JSONObject().put("id",project).put("data",JSONObject()
                .put("org",owner.substringAfter(':')).put("project",JSONObject().put("id",project)).put("commercial","Unrelated body"))))))
    private fun projection(data:JSONObject=module()):JSONObject {
        val (envelope,_)=RecordStore.split(moduleKey,data)
        return RecordStore.moduleHeader(envelope,false){error("Lifecycle grant must not open a business body")}
    }
    private fun grant(header:JSONObject=projection(),member:Boolean=true)=ProjectStageLifecycleSources.grant(header,owner,project,stage,now,member)

    @Test fun versionZeroRequiresCompleteExplicitSourcesAndRealBooleanCapability() {
        val current=requireNotNull(grant());assertEquals(0L,current.target.version);assertTrue(current.writable)
        assertNull(grant(projection(module(JSONArray()))))
        val absent=module().apply {getJSONObject("options").getJSONObject("props").remove("lifecycleSources")}
        assertNull(grant(projection(absent)))
        for(value in listOf<Any>(false,"true",JSONObject.NULL)) {
            val header=projection().apply {getJSONObject("projectAccess").getJSONObject("lifecycle").put("complete",value)}
            assertNull(grant(header))
        }
        val legacy=projection().apply {getJSONObject("projectAccess").remove("lifecycle")};assertNull(grant(legacy))
        val coercion=projection().apply {getJSONObject("projectAccess").getJSONObject("lifecycle").put("submit","true")};assertNull(grant(coercion))
        val revoked=projection().apply {getJSONObject("projectAccess").getJSONObject("lifecycle").put("submit",false)}
        assertFalse(requireNotNull(grant(revoked)).writable)
    }
    @Test fun ownerProjectMembershipLeaseAndScopeVersionAreRequiredForEveryGrant() {
        assertNull(grant(member=false))
        for(header in listOf(projection().put("mobileScope","$stage:${owner.substringAfter(':')}"),projection().put("version","unknown"),
            projection().put("verified",now-OfflineGrant.DAY),projection().put("leaseMs",2*OfflineGrant.DAY),projection().put("module","project-workspaces:$stage")))assertNull(grant(header))
        val foreign=projection().apply {getJSONObject("projectAccess").put("organizationId",stage)};assertNull(grant(foreign))
        val wrongProject=projection().apply {getJSONObject("projectAccess").put("projectId",stage)};assertNull(grant(wrongProject))
        assertNull(ProjectStageLifecycleSources.grant(projection(),owner,project,project,now,true))
    }
    @Test fun scopeContextIntegerVersionAndUnicodeTitleAreStrictWithoutChangingRawTitle() {
        assertEquals("  Foundation 保留  ",requireNotNull(grant()).target.title)
        for(row in listOf(source().put("context",stage),source().put("context",stage+":"+"A".repeat(32)),source().put("version","0"),
            source().put("version",0.0),source().put("version",-1),source().put("version",2147483648L),source().put("title","  ab  "),
            source().put("title","x".repeat(181)),source().put("title","Valid\u0000title"),source().put("title","Invalid\uD800title"),
            source().put("status","unknown"),source().put("extra","unrecognized")))
            assertThrows(Exception::class.java) {ProjectStageLifecycleSources.metadata(row)}
        val astral="\uD83D\uDE00".repeat(180)
        assertEquals(astral,ProjectStageLifecycleSources.metadata(source().put("title",astral)).getString("title"))
        assertThrows(Exception::class.java) {ProjectStageLifecycleSources.inventory(JSONArray().put(source()).put(source()))}
        val last=requireNotNull(grant(projection(module(JSONArray().put(source(ProjectStageLifecycleSources.MAX_VERSION))))))
        assertEquals(ProjectStageLifecycleSources.MAX_VERSION,last.target.version);assertFalse(last.writable)
    }
    @Test fun nativeActionsRequireCanonicalStatusAndNoCompletionOrCertificationBypass() {
        for(row in listOf(source().put("actions",JSONArray().put("start").put("start")),source().put("actions",JSONArray().put("force")),
            source().put("blockers",JSONArray().put("x".repeat(1001)))))
            assertThrows(Exception::class.java) {ProjectStageLifecycleSources.metadata(row)}
        val inappropriate=projection(module(JSONArray().put(source().put("actions",JSONArray().put("mark_complete")))))
        assertNull(grant(inappropriate))
        for(status in listOf("completed","certified")) {
            val header=projection(module(JSONArray().put(source(1).put("status",status).put("actions",JSONArray()))))
            assertFalse(requireNotNull(grant(header)).writable)
        }
        val held=projection(module(JSONArray().put(source().put("actions",JSONArray()).put("blockers",JSONArray().put("Required agreement missing")))))
        assertFalse(requireNotNull(grant(held)).writable)
    }
    @Test fun broadHostedAndBundledSiteAccessNeverAuthorizeAnUnmarkedLifecycleWriterOrDropItsRetainedCopy() {
        val header=projection();val selected=requireNotNull(grant(header)).target
        val row=JSONObject().put("key",stage).put("kind","site").put("state","pending")
            .put("input",ProjectStageLifecycleCommands.derive(selected,JSONObject().put("action","start")))
        val ordinary=JSONObject().put("key",project).put("kind","site").put("state","pending")
            .put("input",JSONObject().put("projectId",project).put("operation","upload"))
        val entries=JSONArray().put(JSONObject().put("href","/dashboard/projects"));val menuHash=LocalWork.digest(entries.toString())
        val workspace=JSONObject().put("scope",owner).put("session","session").put("time",now).put("menu",entries)
        for(bundled in listOf(true,false)) {
            val policy=EditorAccess.Policy(owner,menuHash,"session",now,bundled,{header},{JSONObject()},{workspace},{false},{true},{false})
            assertTrue(policy.allows(ordinary));assertFalse(policy.allows(row))
            val marked=copy(row).put("projectStageLifecycle",JSONObject().put("format",1).put("sourceId",stage).put("epoch",stage))
            assertTrue(policy.allows(marked))
            val updated=copy(ordinary).put("label","Unrelated site draft")
            val result=ProjectStageLifecycleCommands.merge(JSONArray().put(row).put(ordinary),JSONArray().put(updated),policy::allows,bundled)
            assertEquals(2,result.length());assertEquals(row.toString(),result.getJSONObject(0).toString())
            assertEquals("Unrelated site draft",result.getJSONObject(1).getString("label"))
        }
    }
    @Test fun indexedSourcesNeedNoBodyReadsAndRuntimeProjectionKeepsAllStagesWithoutAliasingStoredData() {
        val sources=JSONArray().put(source(3))
        for(i in 1..100)sources.put(source(1,"55555555-5555-4555-8555-"+i.toString().padStart(12,'0')))
        val (envelope,_)=RecordStore.split(moduleKey,module(sources));var reads=0
        val header=RecordStore.moduleHeader(envelope,false){reads++;error("No body reads")}
        assertEquals(0,reads);assertEquals(101,header.getJSONArray("lifecycleMembers").length());assertEquals(3L,requireNotNull(grant(header)).target.version)
        assertFalse(header.toString().contains("Unrelated body"));assertFalse(header.getJSONArray("lifecycleMembers").getJSONObject(0).has("blockers"))
        val selected=DirectoryQuery("project-workspaces:$project",Uri.parse("/dashboard/projects/$project/timeline"))
            .select(listOf("options","props","lifecycleSources"),header.getJSONArray("lifecycleMembers"))
        assertEquals(101,selected.size)
        val props=module().getJSONObject("options").getJSONObject("props");val before=props.toString()
        val result=requireNotNull(ProjectWorkspaces.select(props,Uri.parse("/dashboard/projects/$project/timeline")))
        result.getJSONObject("lifecycleAccess").put("submit",false);result.getJSONArray("lifecycleSources").getJSONObject(0).put("title","Changed projection")
        assertEquals(before,props.toString())
    }
    @Test fun missingOrIncompleteSourceIndexesHoldAndUpgradeOnceFromRetainedBodies() {
        val moduleName="project-workspaces:$project"
        fun ordering(values:JSONArray)=JSONArray().put(JSONObject().put("path",JSONArray(listOf("props","lifecycleSources"))).put("order",values))
        val old=module(JSONArray().put(source(3)));old.getJSONObject("options").getJSONObject("props").remove("details")
        old.put("batches",ordering(JSONArray().put(LocalWork.digest("stage-server-row"))))
        val (envelope,bodies)=RecordStore.split(moduleKey,old);val groups=envelope.getJSONArray("groups")
        val group=(0 until groups.length()).map {groups.getJSONObject(it)}.single {it.getJSONArray("path").toString()==JSONArray(listOf("options","props","lifecycleSources")).toString()}
        val body=group.getJSONArray("order").getString(0);group.getJSONArray("directory").getJSONObject(0).remove("context")
        assertNull(grant(RecordStore.moduleHeader(envelope,false){error("Do not open an incomplete grant body")}))
        fun delta(version:String)=JSONObject().put("mobileScope",owner).put("version",version).put("verified",now).put("leaseMs",OfflineGrant.DAY)
            .put("options",JSONObject().put("module",moduleName).put("props",JSONObject().put("access",old.getJSONObject("options").getJSONObject("props").getJSONObject("access")).put("lifecycleSources",JSONArray())))
            .put("batches",ordering(JSONArray().put(0))).put("changes",JSONObject()).put("removed",JSONArray())
        var reads=0
        val upgraded=requireNotNull(ModuleRecords.apply(moduleKey,envelope,delta("c".repeat(64))){if(it==body)reads++;bodies.getValue(it)})
        assertEquals(1,reads);assertFalse(upgraded.writes.containsKey(body));assertTrue(upgraded.retained.contains(body))
        val available=bodies+upgraded.writes
        val next=requireNotNull(ModuleRecords.apply(moduleKey,upgraded.envelope,delta("d".repeat(64))){check(it!=body);available.getValue(it)})
        assertFalse(next.writes.containsKey(body));assertTrue(next.retained.contains(body))
        assertEquals(3L,requireNotNull(grant(RecordStore.moduleHeader(next.envelope,false){error("No business body read")})).target.version)
    }
    @Test fun lifecycleRowsAfterTheTransferInventoryLimitRemainCompleteInIndexedAndLegacyDeltas() {
        // The inventory bounds reuse hints, not the authoritative response. Put
        // lifecycle sources after all 12,000 reusable positions deliberately.
        val scheduling=JSONArray();val lifecycle=JSONArray();val scheduleVersions=JSONArray();val lifecycleVersions=JSONArray()
        fun revision(index:Int)=index.toString(16).padStart(64,'0')
        for(i in 0 until 11999) {
            val parent="88888888-8888-4888-8888-"+(i/50).toString().padStart(12,'0')
            scheduling.put(JSONObject().put("id","$parent:work:${i%50}").put("stageId",parent).put("kind","work").put("index",i%50)
                .put("title","Planning work ${i%50}").put("version",0).put("plannedStart",JSONObject.NULL).put("plannedFinish",JSONObject.NULL).put("note",""))
            scheduleVersions.put(revision(i+1))
        }
        val changes=JSONObject()
        for(i in 0 until 2000) {
            val id=if(i==0)stage else "99999999-9999-4999-8999-"+i.toString().padStart(12,'0')
            val value=source(3,id);val version=revision(12001+i)
            lifecycle.put(value);lifecycleVersions.put(version);changes.put(version,value)
        }
        fun batch(field:String,order:JSONArray)=JSONObject().put("path",JSONArray(listOf("props",field))).put("order",order)
        val original=module(lifecycle);val props=original.getJSONObject("options").getJSONObject("props")
        val detail=props.getJSONArray("details")
        props.remove("lifecycleSources");props.remove("details")
        props.put("scheduleSources",scheduling).put("details",detail).put("lifecycleSources",lifecycle)
        original.put("batches",JSONArray().put(batch("scheduleSources",scheduleVersions))
            .put(batch("details",JSONArray().put(revision(12000)))).put(batch("lifecycleSources",lifecycleVersions)))
        val (envelope,bodies)=RecordStore.split(moduleKey,original)
        val before=RecordStore.moduleHeader(envelope,true){bodies.getValue(it)}
        assertEquals(12000,ModuleChanges.inventory(before).getJSONArray("versions").length())
        assertEquals(2000,before.getJSONArray("lifecycleMembers").length())
        val options=JSONObject().put("module","project-workspaces:$project").put("props",JSONObject()
            .put("access",props.getJSONObject("access")).put("scheduleSources",JSONArray()).put("details",JSONArray()).put("lifecycleSources",JSONArray()))
        val delta=JSONObject().put("mobileScope",owner).put("version","c".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
            .put("options",options).put("batches",JSONArray().put(batch("scheduleSources",JSONArray((0 until 11999).toList())))
                .put(batch("details",JSONArray().put(11999))).put(batch("lifecycleSources",lifecycleVersions)))
            .put("changes",changes).put("removed",JSONArray())
        val next=requireNotNull(ModuleRecords.apply(moduleKey,envelope,copy(delta)){bodies.getValue(it)})
        val header=RecordStore.moduleHeader(next.envelope,false){error("Grant indexing must not read a lifecycle body")}
        assertEquals(11999,header.getJSONArray("scheduleMembers").length());assertEquals(2000,header.getJSONArray("lifecycleMembers").length())
        val last=lifecycle.getJSONObject(1999);val lastId=last.getString("stageId")
        assertEquals(3L,requireNotNull(ProjectStageLifecycleSources.grant(header,owner,project,lastId,now,true)).target.version)
        val available=bodies+next.writes
        val joined=RecordStore.join(copy(next.envelope),0,Int.MAX_VALUE,{available.getValue(it)},
            DirectoryQuery("project-workspaces:$project",Uri.parse("/dashboard/projects/$project/timeline")))
        val restored=joined.getJSONObject("options").getJSONObject("props").getJSONArray("lifecycleSources")
        assertEquals(2000,restored.length());assertEquals(last.toString(),restored.getJSONObject(1999).toString())
        val legacy=ModuleChanges.apply(copy(original),copy(delta)).getJSONObject("options").getJSONObject("props").getJSONArray("lifecycleSources")
        assertEquals(2000,legacy.length());assertEquals(last.toString(),legacy.getJSONObject(1999).toString())
    }
    @Test fun rawNavigationSavesStayPinnedAndAllOtherActionsRequireTheExactProjectRoute() {
        for(action in listOf("read","submit","start","startFresh","history","checkReceipt")) {
            assertTrue(ProjectStageLifecycleSources.route(Uri.parse("/dashboard/projects/$project/timeline"),project,action))
            for(path in listOf("/dashboard","/dashboard/projects/$stage/timeline","/dashboard/projects/$project/timeline?project=$project","/dashboard/projects/$project/%74imeline"))
                assertFalse(ProjectStageLifecycleSources.route(Uri.parse(path),project,action))
        }
        assertTrue(ProjectStageLifecycleSources.route(Uri.parse("/dashboard/projects/$stage"),project,"save"))
        assertTrue(ProjectStageLifecycleSources.route(Uri.parse("/dashboard"),project,"save"))
        assertFalse(ProjectStageLifecycleSources.route(Uri.parse("/login"),project,"save"))
    }
    @Test fun everyBridgeActionRejectsMissingOrStaleGenerationBeforeOriginalsAreRead() {
        val app=RuntimeEnvironment.getApplication();val scoped="${UUID.randomUUID()}:${UUID.randomUUID()}"
        val selected=ProjectStageLifecycleSources.selected(project,source().apply {remove("actions");remove("blockers")})
        val storage=ProjectStageLifecycleDrafts.key(scoped,menu,selected);val queue=EditorRecovery.store(scoped,menu)
        val archive="$storage:archive:${LocalWork.digest("retained-stage-choice")}";val lineage="editor:$scoped:menu-history"
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=lifecycle-generation-fixture; Path=/")
        ChatFiles.bind(app,scoped);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",menu).commit()
        assertTrue(PhoneSync.set(app,scoped,false));val db=WorkspaceDb.open(app)
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"lifecycle-generation-${LocalWork.digest(key)}"))
        fun snapshot(key:String)=db.editorSnapshot(key,legacy(key)){_,bytes->bytes}
        val initial=linkedMapOf(storage to JSONObject().put("raw","Original uncertain stage choice"),queue to JSONObject().put("rows",JSONArray()),archive to JSONObject().put("raw","Earlier stage choice"))
        assertTrue(db.editorTransaction(initial.keys.associateWith {""},initial,::legacy,{true}){_,bytes->bytes})
        val observed=initial.keys+lineage;val before=observed.associateWith {snapshot(it).stamp};val page=Uri.parse("/dashboard/projects/$project/timeline")
        try {
            for(action in listOf("read","save","submit","start","startFresh","history","checkReceipt"))
                for(generation in listOf<String?>(null,"",EditorRecovery.generation(EditorRecovery.store(scoped,"b".repeat(64))))) {
                    val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",scoped)
                        .put("projectStageLifecycleDraft",JSONObject().put("action",action).put("projectId",project).put("target",selected.publicJson()))
                    if(generation!=null)request.put("generation",generation)
                    val denied=JSONObject(EditorStore.handle(app,scoped,request.toString(),page))
                    assertFalse(denied.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",denied.getString("message"))
                    assertEquals(before,observed.associateWith {snapshot(it).stamp})
                }
            assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.claim(app,scoped,menu,UUID.randomUUID().toString())}
            assertThrows(Exception::class.java) {ProjectStageLifecycleDrafts.prepareReceipt(app,scoped,menu,UUID.randomUUID().toString())}
            assertFalse(ProjectStageLifecycleDrafts.dispatchable(app,scoped,menu,UUID.randomUUID().toString(),UUID.randomUUID().toString()))
            assertEquals(before,observed.associateWith {snapshot(it).stamp})
        } finally {
            for(key in observed)db.forget(key,legacy(key))
            app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
