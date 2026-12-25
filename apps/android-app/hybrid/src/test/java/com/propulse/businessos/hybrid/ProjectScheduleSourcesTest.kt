package com.propulse.businessos.hybrid

import android.app.Application
import android.net.Uri
import android.util.AtomicFile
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
class ProjectScheduleSourcesTest {
    private val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    private val project="33333333-3333-4333-8333-333333333333"
    private val stage="44444444-4444-4444-8444-444444444444"
    private val menu="a".repeat(64);private val now=10000L
    private val moduleKey="editor:$owner:$menu:quotation-options:module:project-workspaces:$project"
    private fun source(version:Long=0,stageId:String=stage)=JSONObject().put("id","$stageId:work:0").put("stageId",stageId).put("kind","work")
        .put("index",0).put("title","Foundation work").put("version",version)
        .put("plannedStart",if(version==0L)JSONObject.NULL else "2027-01-01").put("plannedFinish",if(version==0L)JSONObject.NULL else "2027-01-04")
        .put("note",if(version==0L)"" else "  Saved note\n保留  ")
    private fun module(sources:JSONArray=JSONArray().put(source()))=JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module","project-workspaces:$project").put("props",JSONObject()
            .put("access",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':'))
                .put("schedule",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true)))
            .put("scheduleSources",sources).put("details",JSONArray().put(JSONObject().put("id",project).put("data",JSONObject()
                .put("org",owner.substringAfter(':')).put("project",JSONObject().put("id",project)).put("commercial","Unrelated body"))))))
    private fun projection(data:JSONObject=module(),body:Boolean=false):JSONObject {
        val (envelope,parts)=RecordStore.split(moduleKey,data)
        return RecordStore.projectSchedule(envelope,"$stage:work:0",body){parts.getValue(it)}
    }
    private fun grant(header:JSONObject=projection(),member:Boolean=true)=ProjectScheduleSources.grant(header,owner,project,"$stage:work:0",now,member)

    @Test fun versionZeroRequiresAnExplicitCompleteCanonicalSourceAndNeverAnErrorFallback() {
        assertEquals(0L,requireNotNull(grant()).target.version)
        assertNull(grant(projection(module(JSONArray()))))
        val absent=module().apply {getJSONObject("options").getJSONObject("props").remove("scheduleSources")}
        assertNull(grant(projection(absent)))
        for(value in listOf<Any>(false,"true",JSONObject.NULL)) {
            val header=projection().apply {getJSONObject("projectAccess").getJSONObject("schedule").put("complete",value)}
            assertNull(grant(header))
        }
        val old=projection().apply {getJSONObject("projectAccess").remove("schedule")}
        assertNull(grant(old))
        val incomplete=source().put("version",JSONObject.NULL)
        assertThrows(Exception::class.java) {ProjectScheduleSources.index(incomplete)}
        assertThrows(Exception::class.java) {ProjectScheduleSources.index(source().put("note","Not proof of absence"))}
    }
    @Test fun currentOwnerProjectMembershipLeaseAndActualBooleanCapabilityAreRequired() {
        assertNull(grant(member=false))
        for(header in listOf(projection().put("mobileScope","$stage:${owner.substringAfter(':')}"),projection().put("version","unknown"),
            projection().put("verified",now-OfflineGrant.DAY),projection().put("leaseMs",2*OfflineGrant.DAY),projection().put("module","project-workspaces:$stage")))assertNull(grant(header))
        val foreign=projection().apply {getJSONObject("projectAccess").put("organizationId",stage)};assertNull(grant(foreign))
        val coercion=projection().apply {getJSONObject("projectAccess").getJSONObject("schedule").put("submit","true")};assertNull(grant(coercion))
        val revoked=projection().apply {getJSONObject("projectAccess").getJSONObject("schedule").put("submit",false)}
        assertFalse(requireNotNull(grant(revoked)).writable)
    }
    @Test fun broadSitesAccessCannotExposeOrDeleteAProtectedScheduleWithoutItsCurrentExactSource() {
        val header=projection();val selected=requireNotNull(grant(header)).target
        val raw=JSONObject().put("form",JSONObject().put("planned_start","2027-01-01").put("planned_finish","2027-01-03").put("note","Retained"))
        val pending=JSONObject().put("key","scheduled").put("kind","site").put("state","pending").put("input",ProjectScheduleCommands.derive(selected,raw))
            .put("projectSchedule",JSONObject().put("format",1).put("sourceId",selected.id).put("epoch",UUID.randomUUID().toString()))
        fun policy(current:JSONObject,member:Boolean=true):EditorAccess.Policy {
            val sites=JSONObject().put("module","sites").put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
            val quote=JSONObject(sites.toString()).put("module","quotations").put("options",JSONObject())
            return EditorAccess.Policy(owner,menu,"session",now,true,{if(it=="sites")sites else current},{quote},{JSONObject()},{false},{member},{false})
        }
        assertTrue(policy(header).allows(pending));assertFalse(policy(header,false).allows(pending))
        val missing=JSONObject(header.toString()).apply {remove("scheduleMembers")}
        val denied=policy(missing);assertFalse(denied.allows(pending))
        val quote=JSONObject().put("key","quote").put("kind","quote").put("state","draft").put("input",JSONObject()).put("label","Current quote")
        val merged=ProjectScheduleCommands.merge(JSONArray().put(pending).put(quote),JSONArray().put(JSONObject(quote.toString()).put("label","Changed quote")),denied::allows,true)
        assertEquals(2,merged.length());assertEquals(pending.toString(),merged.getJSONObject(0).toString());assertEquals("Changed quote",merged.getJSONObject(1).getString("label"))
    }

    @Test fun canonicalIndicesTitlesAndUniqueSourcesAreStrictWhileFinalIntegerVersionRemainsReadable() {
        for(changed in listOf(source().put("index",-1),source().put("index",50),source().put("index","0"),source().put("id","$stage:work:00"),
            source().put("title"," Foundation work"),source().put("kind","unknown"),source().put("version",-1),source().put("version",2147483648L)))
            assertThrows(Exception::class.java) {ProjectScheduleSources.index(changed)}
        assertThrows(Exception::class.java) {ProjectScheduleSources.inventory(JSONArray().put(source()).put(source()))}
        val last=requireNotNull(grant(projection(module(JSONArray().put(source(ProjectScheduleSources.MAX_VERSION))))))
        assertEquals(ProjectScheduleSources.MAX_VERSION,last.target.version);assertFalse(last.writable)
        for(kind in ProjectScheduleSources.kinds) {
            val changed=source().put("kind",kind).put("id","$stage:$kind:0")
            assertEquals(kind,ProjectScheduleSources.index(changed).getString("kind"))
            assertNull(ProjectScheduleSources.grant(projection(),owner,project,"$stage:$kind:1",now,true))
        }
    }
    @Test fun rawDatesCanBeBlankOrOutOfOrderButSubmitRequiresBothCalendarDatesInOrder() {
        val target=requireNotNull(grant()).target
        fun raw(start:String,finish:String,note:String="  exact note\n保留  ")=JSONObject().put("form",JSONObject().put("planned_start",start).put("planned_finish",finish).put("note",note))
        for(value in listOf(raw("",""),raw("2027-02-03",""),raw("2027-02-03","2027-02-01"))) {
            ProjectScheduleCommands.validateValues(value)
            assertThrows(Exception::class.java) {ProjectScheduleCommands.derive(target,value)}
        }
        for(value in listOf(raw("2027-02-29","2027-03-01"),raw("0000-01-01","2027-03-01"),raw("2027-2-01","2027-03-01"),raw("2027-01-01","2027-01-01","x".repeat(501))))
            assertThrows(Exception::class.java) {ProjectScheduleCommands.validateValues(value)}
        val input=ProjectScheduleCommands.derive(target,raw("2028-02-29","2028-02-29"))
        assertEquals("  exact note\n保留  ",input.getJSONObject("values").getString("note"));assertTrue(ProjectScheduleCommands.valid(input))
    }
    @Test fun narrowGrantReadsNoBodiesAndOneExplicitSourceReadDoesNotDecryptTheProject() {
        val sources=JSONArray().put(source(3))
        for(i in 1..700)sources.put(source(1,"55555555-5555-4555-8555-"+i.toString().padStart(12,'0')))
        val (envelope,bodies)=RecordStore.split(moduleKey,module(sources));var reads=0
        val header=RecordStore.projectSchedule(envelope,"$stage:work:0",false){reads++;bodies.getValue(it)}
        assertEquals(0,reads);assertEquals(701,header.getJSONArray("scheduleMembers").length())
        assertEquals(3L,requireNotNull(grant(header)).target.version)
        val selected=RecordStore.projectSchedule(envelope,"$stage:work:0",true){reads++;bodies.getValue(it)}
        assertEquals(1,reads);assertEquals("2027-01-01",ProjectScheduleSources.seed(selected,requireNotNull(grant(selected))).getJSONObject("form").getString("planned_start"))
        assertFalse(selected.has("details"));assertFalse(selected.toString().contains("Unrelated body"))
        RecordStore.projectSchedule(envelope,"$stage:work:49",true){reads++;bodies.getValue(it)}
        assertEquals(1,reads)
    }
    @Test fun aMissingIndexCannotAuthorizeVersionZeroAndSelectedBodiesMustMatchTheirIndex() {
        val (original,bodies)=RecordStore.split(moduleKey,module());val changed=JSONObject(original.toString())
        val groups=changed.getJSONArray("groups")
        val group=(0 until groups.length()).map {groups.getJSONObject(it)}.single {it.getJSONArray("path").getString(2)=="scheduleSources"}
        group.remove("directory")
        assertNull(grant(RecordStore.projectSchedule(changed,"$stage:work:0",false){error("No fallback body reads")}))
        assertThrows(Exception::class.java) {RecordStore.projectSchedule(original,"$stage:work:0",true){source().put("title","Wrong body").toString().toByteArray()}}
        assertEquals(2,bodies.size)
    }
    @Test fun narrowSnapshotStampParticipatesInTheExistingTransactionAndDetectsEqualVersionPermissionChanges() {
        val app=RuntimeEnvironment.getApplication();val path=File(app.noBackupFilesDir,"schedule-${UUID.randomUUID()}.sqlite")
        fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"schedule-${LocalWork.digest(key)}.legacy"))
        WorkspaceDb(app,path).use {db ->
            db.saveJson(moduleKey,legacy(moduleKey),module()){_,bytes->bytes}
            var reads=0
            val before=db.projectSchedule(moduleKey,legacy(moduleKey),"$stage:work:0",false){key,bytes->if(key.contains(":item:"))reads++;bytes}
            assertEquals(0,reads);assertTrue(before.stamp.isNotEmpty())
            val storage="editor:$owner:$menu:project-schedule:$project:$stage:work:0"
            val old=JSONObject().put("raw","Unsent dates")
            db.saveJson(storage,legacy(storage),old){_,bytes->bytes}
            val saved=db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}
            val reduced=module().apply {getJSONObject("options").getJSONObject("props").getJSONObject("access").getJSONObject("schedule").put("submit",false)}
            db.saveJson(moduleKey,legacy(moduleKey),reduced){_,bytes->bytes}
            assertFalse(db.editorTransaction(mapOf(storage to saved.stamp,moduleKey to before.stamp),mapOf(storage to JSONObject().put("raw","Replacement")),::legacy,{true}){_,bytes->bytes})
            assertEquals(old.toString(),db.editorSnapshot(storage,legacy(storage)){_,bytes->bytes}.value.toString())
            val after=db.projectSchedule(moduleKey,legacy(moduleKey),"$stage:work:0",true){key,bytes->if(key.contains(":item:"))reads++;bytes}
            assertNotEquals(before.stamp,after.stamp);assertEquals(1,reads);assertFalse(requireNotNull(grant(after.value)).submit)
        }
    }
    @Test fun projectMembershipHeaderAndRuntimeProjectionPreserveBodiesAndStoredProps() {
        val directory=JSONObject().put("options",JSONObject().put("module","projects").put("props",JSONObject().put("projects",JSONArray().put(JSONObject().put("id",project).put("name","Unrelated project body")))))
        val (envelope,_)=RecordStore.split("editor:$owner:$menu:quotation-options:module:projects",directory)
        val header=RecordStore.moduleHeader(envelope,false){error("Project membership must not decrypt a row")}
        assertEquals(project,header.getJSONArray("directoryIds").getString(0))
        val props=module().getJSONObject("options").getJSONObject("props");val before=props.toString()
        val result=requireNotNull(ProjectWorkspaces.select(props,Uri.parse("/dashboard/projects/$project/timeline")))
        result.getJSONObject("scheduleAccess").put("submit",false);result.getJSONArray("scheduleSources").getJSONObject(0).put("title","Changed projection")
        assertEquals(before,props.toString())
    }
    @Test fun retainedScheduleSourcesUpgradeIncompleteIndexesOnceWithoutRewritingBodies() {
        val moduleName="project-workspaces:$project"
        fun ordering(values:JSONArray)=JSONArray().put(JSONObject().put("path",JSONArray(listOf("props","scheduleSources"))).put("order",values))
        val old=module(JSONArray().put(source(3)))
        old.getJSONObject("options").getJSONObject("props").remove("details")
        old.put("batches",ordering(JSONArray().put(LocalWork.digest("schedule-server-row"))))
        val (envelope,bodies)=RecordStore.split(moduleKey,old)
        val groups=envelope.getJSONArray("groups")
        val group=(0 until groups.length()).map {groups.getJSONObject(it)}.single {it.getJSONArray("path").toString()==JSONArray(listOf("options","props","scheduleSources")).toString()}
        val body=group.getJSONArray("order").getString(0)
        group.getJSONArray("directory").getJSONObject(0).remove("title")
        fun delta(version:String)=JSONObject().put("mobileScope",owner).put("version",version).put("options",JSONObject().put("module",moduleName)
            .put("props",JSONObject().put("access",old.getJSONObject("options").getJSONObject("props").getJSONObject("access")).put("scheduleSources",JSONArray())))
            .put("batches",ordering(JSONArray().put(0))).put("changes",JSONObject()).put("removed",JSONArray())
        var reads=0
        val upgraded=requireNotNull(ModuleRecords.apply(moduleKey,envelope,delta("c".repeat(64))){if(it==body)reads++;bodies.getValue(it)})
        assertEquals(1,reads);assertFalse(upgraded.writes.containsKey(body));assertTrue(upgraded.retained.contains(body))
        val available=bodies+upgraded.writes
        val next=requireNotNull(ModuleRecords.apply(moduleKey,upgraded.envelope,delta("d".repeat(64))){check(it!=body);available.getValue(it)})
        assertFalse(next.writes.containsKey(body));assertTrue(next.retained.contains(body))
        assertEquals("Foundation work",RecordStore.moduleHeader(next.envelope,false){error("No business body read")}.getJSONArray("scheduleMembers").getJSONObject(0).getString("title"))
    }

    @Test fun onlyPinnedSavesMayFinishAfterNavigationAndOtherActionsStayOnTheExactProject() {
        for(action in listOf("read","submit","start","startFresh","history")) {
            assertTrue(ProjectScheduleSources.route(Uri.parse("/dashboard/projects/$project/timeline"),project,action))
            for(path in listOf("/dashboard","/dashboard/projects/$stage/timeline","/dashboard/projects/$project/timeline?project=$project","/dashboard/projects/$project/%74imeline"))
                assertFalse(ProjectScheduleSources.route(Uri.parse(path),project,action))
        }
        assertTrue(ProjectScheduleSources.route(Uri.parse("/dashboard/projects/$stage"),project,"save"))
        assertTrue(ProjectScheduleSources.route(Uri.parse("/dashboard"),project,"save"))
        assertFalse(ProjectScheduleSources.route(Uri.parse("/login"),project,"save"))
    }
}
