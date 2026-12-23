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
class ProjectStageFieldSourcesTest {
    private val f=FieldFixture
    private fun grant(header:JSONObject=f.header(),member:Boolean=true)=ProjectStageFieldSources.grant(header,f.owner,f.project,f.stage,"work",0,f.now,member)
    @Test fun writerKindIsPartOfEveryTargetAndNeverCoercesIndexStatusOrActor() {
        val targets=listOf("work","activity","check").map {f.target(kind=it)}
        assertEquals(3,targets.map {it.id}.distinct().size);assertEquals(3,targets.map {f.storage(it)}.distinct().size)
        for(target in targets)assertEquals(target,ProjectStageFieldSources.selected(f.project,target.publicJson()))
        for(kind in listOf("activity","check"))assertThrows(Exception::class.java){ProjectStageFieldSources.target(f.target(kind=kind,index=1000).json())}
        assertEquals(1199,ProjectStageFieldSources.target(f.target(index=1199).json()).index)
        for(value in listOf(f.target().json().put("kind","checklist"),f.target().json().put("index",0.0),f.target().json().put("version","3"),
            f.target().json().put("recordId",f.field),f.target().json().put("status","passed"),f.target().json().put("actorId","invalid"),
            f.target(kind="check").json().put("assigneeId",f.field),f.target(kind="check").json().put("status","passed"),f.target(kind="check").json().put("photo",f.photo().json()),
            f.target().json().put("context",f.stage),f.target().json().put("stageStatus","pending"),f.target().json().put("extra",true)))
            assertThrows(Exception::class.java){ProjectStageFieldSources.target(value)}
        for(name in listOf("stageTitle","title"))for(value in listOf("  ab  ","a\u0000b","unpaired\uD800","x".repeat(201)))
            assertThrows(Exception::class.java){ProjectStageFieldSources.target(f.target().json().put(name,value))}
        assertEquals(2147483647L,ProjectStageFieldSources.target(f.target(2147483647L).json()).version)
    }
    @Test fun authorityRequiresCurrentMembershipLeaseCompleteInventoriesAndCanonicalUploadGrant() {
        assertTrue(requireNotNull(grant()).writable);assertEquals(f.defaults().toString(),requireNotNull(grant()).seed().toString())
        assertNull(grant(member=false));assertNull(grant(f.header().put("verified",f.now-OfflineGrant.DAY)))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").put("organizationId",f.project)}))
        for(name in listOf("stageFieldMembers","stageFieldPhotos"))assertNull(grant(f.header().apply {remove(name)}))
        for(name in listOf("complete","submit","upload"))assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("stageField").put(name,"true")}))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("stageField").put("complete",false)}))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("stageField").put("submit",false)}))
        val read=f.header().apply {getJSONObject("projectAccess").getJSONObject("stageField").put("submit",false).put("upload",false)}
        assertFalse(requireNotNull(grant(read)).writable);assertNull(requireNotNull(grant(f.header(f.module(JSONArray())))).target)
        val exhausted=f.header(f.module(JSONArray().put(f.source(f.target(2147483647L)))))
        assertFalse(requireNotNull(grant(exhausted)).writable)
    }
    @Test fun sourceSeedsAreExactRawValuesButCannotSmuggleASelectedActionOrPhoto() {
        val raw=f.source().put("currentValues",f.defaults().put("note","  current note 😀  ").put("userId",f.field))
        val allowed=requireNotNull(grant(f.header(f.module(JSONArray().put(raw)))))
        assertEquals(raw.getJSONObject("currentValues").toString(),allowed.seed().toString())
        for(value in listOf(f.copy(raw).put("actions",JSONArray().put("failed")),f.copy(raw).put("actions",JSONArray().put("start").put("start")),
            f.copy(raw).apply {getJSONObject("currentValues").put("action","start")},f.copy(raw).apply {getJSONObject("currentValues").put("photo",f.photo().json().put("kind","existing"))},
            f.copy(raw).apply {getJSONObject("currentValues").put("note",7)}))assertNull(grant(f.header(f.module(JSONArray().put(value)))))
        assertNull(grant(f.header(f.module(JSONArray().put(f.source(f.target(2147483647L)).put("actions",JSONArray().put("start")))))))
    }
    @Test fun fullBoundedIndexesKeepAllSourcesAndPhotosWithoutOpeningBusinessBodies() {
        val sources=JSONArray();val photos=JSONArray()
        repeat(2000){i->sources.put(f.source(f.target(kind=if(i<1000)"activity" else "check",index=i%1000)))}
        repeat(1500){i->photos.put(f.photo(QcFixture.id("dddd",i)).json())}
        val (envelope,bodies)=RecordStore.split(f.moduleKey,f.module(sources,photos));val header=RecordStore.moduleHeader(envelope,false){error("No body decode")}
        assertEquals(2000,header.getJSONArray("stageFieldMembers").length());assertEquals(1500,header.getJSONArray("stageFieldPhotos").length())
        assertFalse(header.toString().contains("Unrelated business body"))
        val last=f.target(kind="check",index=999);assertEquals(last,requireNotNull(ProjectStageFieldSources.grant(header,f.owner,f.project,f.stage,"check",999,f.now,true)).target)
        val query=DirectoryQuery("project-workspaces:${f.project}",Uri.parse("/dashboard/projects/${f.project}/timeline"))
        assertEquals(2000,query.select(listOf("options","props","stageFieldSources"),header.getJSONArray("stageFieldMembers")).size)
        assertEquals(1500,query.select(listOf("options","props","stageFieldPhotos"),header.getJSONArray("stageFieldPhotos")).size)
        val restored=RecordStore.join(f.copy(envelope),0,Int.MAX_VALUE,{bodies.getValue(it)},query).getJSONObject("options").getJSONObject("props")
        assertEquals(sources.getJSONObject(1999).toString(),restored.getJSONArray("stageFieldSources").getJSONObject(1999).toString())
        assertNull(grant(f.header(f.module(JSONArray(sources.toString()).put(f.source()),photos))))
        assertNull(grant(f.header(f.module(sources,JSONArray(photos.toString()).put(f.photo().json())))))
        assertNull(grant(f.header(f.module(JSONArray().put(f.source()).put(f.source())))))
        assertNull(grant(f.header(f.module(photos=JSONArray().put(f.photo().json()).put(f.photo().json())))))
        // Work/activity/check at the same numeric index are independent keys.
        assertEquals(3,ProjectStageFieldSources.inventory(JSONArray(listOf("work","activity","check").map {f.source(f.target(kind=it))})).length())
    }
    @Test fun incomingFieldInventoriesSurviveAfterSchedulesLifecycleMarketplaceAndQcExceedTheReuseWindow() {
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
        val original=f.module(fields,photos);val props=original.getJSONObject("options").getJSONObject("props");val detail=props.getJSONArray("details")
        for(field in listOf("stageFieldSources","stageFieldPhotos","details"))props.remove(field)
        props.put("scheduleSources",schedules).put("details",detail).put("lifecycleSources",lifecycle).put("marketplaceRequestSources",market).put("marketplaceRequestOffers",offers)
            .put("stageQcSources",qc).put("stageQcPhotos",qcPhotos).put("stageFieldSources",fields).put("stageFieldPhotos",photos)
        val batches=JSONArray().put(batch("scheduleSources",scheduleVersions)).put(batch("details",JSONArray().put(revision(12000))))
        val deltaBatches=JSONArray().put(batch("scheduleSources",JSONArray((0 until 11999).toList()))).put(batch("details",JSONArray().put(11999)))
        val changes=JSONObject();var nextVersion=12001
        val later=listOf("lifecycleSources","marketplaceRequestSources","marketplaceRequestOffers","stageQcSources","stageQcPhotos","stageFieldSources","stageFieldPhotos")
        for(field in later) {
            val rows=props.getJSONArray(field);val order=JSONArray()
            repeat(rows.length()){val version=revision(nextVersion++);order.put(version);changes.put(version,rows.getJSONObject(it))}
            batches.put(batch(field,order));deltaBatches.put(batch(field,JSONArray(order.toString())))
        }
        original.put("batches",batches);val (envelope,bodies)=RecordStore.split(f.moduleKey,original)
        assertEquals(12000,ModuleChanges.inventory(RecordStore.moduleHeader(envelope,true){bodies.getValue(it)}).getJSONArray("versions").length())
        val options=JSONObject().put("module","project-workspaces:${f.project}").put("props",JSONObject().put("access",props.getJSONObject("access")))
        for(field in listOf("scheduleSources","details")+later)options.getJSONObject("props").put(field,JSONArray())
        val delta=JSONObject().put("mobileScope",f.owner).put("version","c".repeat(64)).put("verified",f.now).put("leaseMs",OfflineGrant.DAY)
            .put("options",options).put("batches",deltaBatches).put("changes",changes).put("removed",JSONArray())
        val applied=requireNotNull(ModuleRecords.apply(f.moduleKey,envelope,f.copy(delta)){bodies.getValue(it)})
        val header=RecordStore.moduleHeader(applied.envelope,false){error("Grant indexes cannot read unrelated bodies")}
        for((name,count) in listOf("scheduleMembers" to 11999,"lifecycleMembers" to 2000,"marketplaceRequestMembers" to 250,"marketplaceRequestOffers" to 100,
            "stageQcMembers" to 2000,"stageQcPhotos" to 1500,"stageFieldMembers" to 2000,"stageFieldPhotos" to 1500))assertEquals(count,header.getJSONArray(name).length())
        val available=bodies+applied.writes
        val restored=RecordStore.join(f.copy(applied.envelope),0,Int.MAX_VALUE,{available.getValue(it)},DirectoryQuery("project-workspaces:${f.project}",Uri.parse("/dashboard/projects/${f.project}/timeline"))).getJSONObject("options").getJSONObject("props")
        val fallback=ModuleChanges.apply(f.copy(original),f.copy(delta)).getJSONObject("options").getJSONObject("props")
        for(result in listOf(restored,fallback))for(field in later) {
            val expected=props.getJSONArray(field);val actual=result.getJSONArray(field)
            assertEquals(expected.length(),actual.length());assertEquals(expected.getJSONObject(expected.length()-1).toString(),actual.getJSONObject(actual.length()-1).toString())
        }
    }
    @Test fun incompleteFieldIndexesReadTheBoundBodyOnceAndThenReuseValidatedMetadata() {
        for(field in listOf("stageFieldSources","stageFieldPhotos")) {
            val old=f.module();val props=old.getJSONObject("options").getJSONObject("props");props.remove("details");props.put(if(field=="stageFieldSources")"stageFieldPhotos" else "stageFieldSources",JSONArray())
            fun batch(order:JSONArray)=JSONArray().put(JSONObject().put("path",JSONArray(listOf("props",field))).put("order",order))
            old.put("batches",batch(JSONArray().put(LocalWork.digest("field-$field"))))
            val (envelope,bodies)=RecordStore.split(f.moduleKey,old);val groups=envelope.getJSONArray("groups")
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.single {it.getJSONArray("path").toString()==JSONArray(listOf("options","props",field)).toString()}
            val body=group.getJSONArray("order").getString(0);group.getJSONArray("directory").getJSONObject(0).remove(if(field=="stageFieldSources")"currentValues" else "generation")
            fun delta(version:String)=JSONObject().put("mobileScope",f.owner).put("version",version).put("verified",f.now).put("leaseMs",OfflineGrant.DAY)
                .put("options",JSONObject().put("module","project-workspaces:${f.project}").put("props",JSONObject().put("access",props.getJSONObject("access")).put(field,JSONArray())))
                .put("batches",batch(JSONArray().put(0))).put("changes",JSONObject()).put("removed",JSONArray())
            val name=if(field=="stageFieldSources")"stageFieldMembers" else field
            assertFalse(RecordStore.moduleHeader(envelope,false){error("Metadata only")}.has(name))
            var reads=0;val upgraded=requireNotNull(ModuleRecords.apply(f.moduleKey,envelope,delta("c".repeat(64))){if(it==body)reads++;bodies.getValue(it)})
            assertEquals(1,reads);val available=bodies+upgraded.writes
            val reused=requireNotNull(ModuleRecords.apply(f.moduleKey,upgraded.envelope,delta("d".repeat(64))){check(it!=body);available.getValue(it)})
            assertEquals(1,RecordStore.moduleHeader(reused.envelope,false){error("Metadata only")}.getJSONArray(name).length())
        }
    }
    @Test fun typedRowsHaveNoGenericAdmissionMutationReplayOrMigrationInEitherRuntime() {
        val pending=f.pending();val plain=f.copy(pending.row).apply {remove("projectStageField")}
        val menu=JSONArray().put(JSONObject().put("href","/dashboard/projects"));val workspace=JSONObject().put("scope",f.owner).put("session","session").put("time",f.now).put("menu",menu)
        for(bundled in listOf(true,false)) {
            val policy=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,bundled,{f.header(f.module(JSONArray(),JSONArray()))},{JSONObject()},{workspace},{false},{true},{false})
            assertTrue(policy.allows(pending.row));assertFalse(policy.allows(plain))
            for(row in listOf(pending.row,plain)) {
                assertFalse(ProjectStageFieldCommands.genericAllowed(row,bundled))
                assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray(),JSONArray().put(row),{true},bundled)}
                assertThrows(Exception::class.java){ProjectStageFieldCommands.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","done")),{true},bundled)}
                assertEquals(row.toString(),ProjectStageFieldCommands.merge(JSONArray().put(row),JSONArray(),{true},bundled).getJSONObject(0).toString())
                assertThrows(Exception::class.java){DocumentSync.resolve(f.copy(row),f.receipt())}
                assertFalse(RecoveryAccess.allowed(row,f.owner,f.now,{f.header()},{JSONObject()},{true}))
            }
        }
    }
    @Test fun bundledLegacyWorkAndChecklistStayRetainedWhileHostedCompatibilityIsExplicit() {
        val menu=JSONArray().put(JSONObject().put("href","/dashboard/projects"));val workspace=JSONObject().put("scope",f.owner).put("session","session").put("time",f.now).put("menu",menu)
        for(operation in listOf("work","checklist")) {
            val row=JSONObject().put("key",f.operation).put("kind","site").put("state","pending").put("input",JSONObject().put("operation",operation)
                .put("projectId",f.project).put("values",JSONObject().put("action","start")).put("target",JSONObject().put("stageId",f.stage).put("kind","work").put("index",0)))
            for(bundled in listOf(true,false)) {
                val policy=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,bundled,{f.header()},{JSONObject()},{workspace},{false},{true},{false})
                assertTrue(policy.allows(row));assertEquals(!bundled,ProjectStageFieldCommands.legacyAllowed(row,bundled))
            }
            val missing=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,true,{f.header()},{JSONObject()},{workspace},{false},{false},{false})
            assertFalse(missing.allows(row))
            val expired=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,true,{f.header().put("verified",f.now-OfflineGrant.DAY)},{JSONObject()},{workspace},{false},{true},{false})
            assertFalse(expired.allows(row))
            assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray(),JSONArray().put(row),{true},true)}
            for(phase in listOf("draft","pending","sending","review")) {
                val original=f.copy(row).put("state",phase)
                assertEquals(original.toString(),CutlistLocalDrafts.merge(JSONArray().put(original),JSONArray(),{true},true).getJSONObject(0).toString())
                assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray().put(original),JSONArray().put(f.copy(original).put("created",4)),{true},true)}
            }
            assertFalse(RecoveryAccess.allowed(row,f.owner,f.now,{f.header()},{JSONObject()},{true}))
            assertNull(DocumentSync.next(JSONArray().put(row),canWrite={ProjectStageFieldCommands.legacyAllowed(it,true)}))
            if(operation=="work")assertEquals(f.operation,DocumentSync.next(JSONArray().put(row),canWrite={ProjectStageFieldCommands.legacyAllowed(it,false)})?.getString("key"))
        }
        for(operation in listOf("curing","materials","survey","drawing"))assertTrue(ProjectStageFieldCommands.legacyAllowed(JSONObject().put("kind","site").put("input",JSONObject().put("operation",operation)),true))
    }
}
