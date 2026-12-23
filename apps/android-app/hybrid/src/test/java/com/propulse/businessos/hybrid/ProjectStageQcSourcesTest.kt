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

internal object QcFixture {
    const val owner="11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222"
    const val project="33333333-3333-4333-8333-333333333333"
    const val stage="44444444-4444-4444-8444-444444444444"
    const val media="55555555-5555-4555-8555-555555555555"
    const val operation="66666666-6666-4666-8666-666666666666"
    const val claim="77777777-7777-4777-8777-777777777777"
    const val request="88888888-8888-4888-8888-888888888888"
    const val upload="99999999-9999-4999-8999-999999999999"
    const val field="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    val menu="a".repeat(64);const val now=10000L
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:project-workspaces:$project"
    fun id(prefix:String,i:Int)="${prefix.repeat(2)}-$prefix-4${prefix.take(3)}-8${prefix.take(3)}-"+i.toString().padStart(12,'0')
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun target(version:Long=3,stage:String=this.stage,index:Int=0)=ProjectStageQcSources.Target(project,stage,"  Slab review 保留  ",index,"  Verify the retained grout  ",field,"passed",owner.substringBefore(':'),stage+":"+"a".repeat(32),version,"ready_for_qc")
    fun photo(id:String=media)=ProjectStageQcSources.Photo(id,field,2,"Original 保留 😀.jpg","image/jpeg",100,"b".repeat(64))
    fun values(photo:JSONObject?=photo().json().put("kind","existing"))=JSONObject().put("decision","passed").put("notes","  grout \n 保留 😀  ").put("onsite",true).put("photo",photo?:JSONObject.NULL)
    fun grant(target:ProjectStageQcSources.Target?=target())=ProjectStageQcSources.Grant(target,true,true,setOf("passed","failed"),listOf(photo()))
    fun source(target:ProjectStageQcSources.Target=target())=target.publicJson().put("decisions",JSONArray(if(target.version<=ProjectStageQcSources.MAX_WRITE_VERSION)listOf("passed","failed") else emptyList<String>())).put("blockers",JSONArray())
    fun storage(target:ProjectStageQcSources.Target=target())=ProjectStageQcDrafts.key(owner,menu,target)
    fun module(sources:JSONArray=JSONArray().put(source()),photos:JSONArray=JSONArray().put(photo().json()))=JSONObject()
        .put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module","project-workspaces:$project").put("props",JSONObject()
            .put("access",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':'))
                .put("stageQc",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true).put("upload",true)))
            .put("stageQcSources",sources).put("stageQcPhotos",photos)
            .put("details",JSONArray().put(JSONObject().put("id",project).put("data",JSONObject().put("org",owner.substringAfter(':'))
                .put("project",JSONObject().put("id",project)).put("commercial","Unrelated business body"))))))
    fun header(data:JSONObject=module()):JSONObject {
        val (envelope,_)=RecordStore.split(moduleKey,data)
        return RecordStore.moduleHeader(envelope,false){error("A grant must not open a business body")}
    }
    fun empty(target:ProjectStageQcSources.Target=target())=ProjectStageQcDrafts.document(owner,menu,target,JSONObject())
    fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectStageQcSources.Grant=grant())=ProjectStageQcDrafts.evidence(data,queue,grant)
    fun token(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectStageQcSources.Grant=grant())=ProjectStageQcDrafts.token(storage(),data,grant,evidence(data,queue,grant))
    fun raw(values:JSONObject=values(),target:ProjectStageQcSources.Target=target()):JSONObject {
        val empty=empty(target);val grant=grant(target);val evidence=ProjectStageQcDrafts.evidence(empty,JSONObject(),grant)
        return ProjectStageQcDrafts.save(storage(target),target,empty,grant,evidence,ProjectStageQcDrafts.token(storage(target),empty,grant,evidence),values)
    }
    data class Import(val bytes:ByteArray,val manifest:JSONObject,val chunks:Map<Int,JSONObject>,val data:JSONObject)
    fun imported(size:Int=ProjectStageQcFiles.CHUNK+7,complete:Boolean=true):Import {
        val bytes=ByteArray(size){(it%251).toByte()};val name="Camera/原始😀.jpg"
        val photo=JSONObject().put("kind","upload").put("filename",ProjectStageQcSources.uploadFilename(name)).put("mime","image/jpeg").put("byteSize",size).put("sha256",ProjectStageQcFiles.digest(bytes))
        var manifest=ProjectStageQcFiles.document(owner,menu,target(),upload,name,photo,JSONObject());val chunks=linkedMapOf<Int,JSONObject>()
        for(part in 0 until (size+ProjectStageQcFiles.CHUNK-1)/ProjectStageQcFiles.CHUNK) {
            val plan=ProjectStageQcFiles.append(manifest,part,bytes.copyOfRange(part*ProjectStageQcFiles.CHUNK,minOf((part+1)*ProjectStageQcFiles.CHUNK,size)),null)
            manifest=plan.manifest;chunks[part]=plan.chunk
        }
        if(complete)manifest=ProjectStageQcFiles.seal(manifest){chunks.getValue(it)}
        val empty=empty();val data=ProjectStageQcDrafts.beginAttachment(storage(),target(),empty,grant(),evidence(empty),token(empty),values(photo),manifest)
        return Import(bytes,manifest,chunks,data)
    }
    fun pending(data:JSONObject=raw(),file:JSONObject?=null,operation:String=this.operation):ProjectStageQcDrafts.Submission {
        val target=ProjectStageQcSources.target(data.getJSONObject("slot").getJSONObject("target"));val grant=grant(target)
        val queue=ProjectStageQcDrafts.retain(JSONObject(),project,target.stageId,target.index);val evidence=ProjectStageQcDrafts.evidence(data,queue,grant)
        return ProjectStageQcDrafts.submit(storage(target),target,data,grant,ProjectStageQcDrafts.token(storage(target),data,grant,evidence),operation,queue,file)
    }
    fun receipt(data:JSONObject=raw(),operation:String=this.operation):JSONObject {
        val slot=data.getJSONObject("slot");val target=ProjectStageQcSources.target(slot.getJSONObject("target"));val values=ProjectStageQcCommands.derive(target,slot.getJSONObject("values")).getJSONObject("values")
        return JSONObject().put("ok",true).put("operation","stage_qc").put("projectId",project).put("stageId",target.stageId).put("index",target.index).put("submissionId",operation)
            .put("reviewId","bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb").put("photoId",if(values.getJSONObject("photo").getString("kind")=="existing")values.getJSONObject("photo").getString("mediaId") else media)
            .put("target",target.publicJson()).put("values",values).put("reworkRequired",values.getString("decision")=="failed")
    }
    fun stamps(data:JSONObject,archive:Boolean=false):Map<String,String> {
        val target=ProjectStageQcSources.target(data.getJSONObject("slot").getJSONObject("target"));val storage=storage(target)
        val result=linkedMapOf(storage to "b".repeat(64),queueKey to "c".repeat(64),"$queueKey:quotation-options:module:projects" to "d".repeat(64),moduleKey to "e".repeat(64))
        if(archive)result["$storage:archive:${LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return result
    }
}

@RunWith(RobolectricTestRunner::class)
@Config(sdk=[34],application=Application::class)
class ProjectStageQcSourcesTest {
    private val f=QcFixture
    private fun grant(header:JSONObject=f.header(),member:Boolean=true)=ProjectStageQcSources.grant(header,f.owner,f.project,f.stage,0,f.now,member)
    @Test fun exactUnicodeTargetsBoundsAndEvidenceMetadataDoNotCoerceSourceIdentity() {
        val original=f.target().publicJson();assertEquals(original.toString(),ProjectStageQcSources.selected(f.project,original).publicJson().toString())
        for(field in listOf("stageTitle","title"))for(value in listOf("  ab  ","x".repeat(201),"a\u0000b","a\uD800b"))
            assertThrows(Exception::class.java){ProjectStageQcSources.selected(f.project,f.copy(original).put(field,value))}
        val padded=" ".repeat(1500)+"  保留 😀  ";assertEquals(padded,ProjectStageQcSources.selected(f.project,f.copy(original).put("title",padded)).title)
        for(value in listOf(f.copy(original).put("index",1.0),f.copy(original).put("index",1000),f.copy(original).put("version","3"),f.copy(original).put("fieldActor","bad"),
            f.copy(original).put("context",f.stage),f.copy(original).put("status","completed"),f.copy(original).put("extra",true)))assertThrows(Exception::class.java){ProjectStageQcSources.selected(f.project,value)}
        assertEquals(2147483647L,ProjectStageQcSources.selected(f.project,f.target(2147483647L).publicJson()).version)
        for(value in listOf(f.photo().json().put("byteSize",0),f.photo().json().put("mime","image/gif"),f.photo().json().put("filename","a/b.jpg"),f.photo().json().put("sha256","B".repeat(64)),f.photo().json().put("generation","bad")))
            assertThrows(Exception::class.java){ProjectStageQcSources.photo(value)}
    }
    @Test fun membershipCompleteInventoriesAndExactCurrentGrantAreRequiredWithoutInventingIndependenceRules() {
        val granted=requireNotNull(grant());assertTrue(granted.writable);assertTrue(granted.upload)
        // The canonical all-rounder grant may permit the original field actor.
        assertEquals(f.owner.substringBefore(':'),granted.target!!.fieldActor);assertTrue("passed" in granted.decisions)
        assertNull(grant(member=false));assertNull(grant(f.header().put("verified",f.now-OfflineGrant.DAY)))
        for(field in listOf("stageQcMembers","stageQcPhotos"))assertNull(grant(f.header().apply {remove(field)}))
        for(field in listOf("complete","submit","upload"))assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("stageQc").put(field,"true")}))
        assertNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("stageQc").put("complete",false)}))
        assertFalse(requireNotNull(grant(f.header().apply {getJSONObject("projectAccess").getJSONObject("stageQc").put("submit",false)})).writable)
        assertNull(requireNotNull(grant(f.header(f.module(JSONArray())))).target)
        assertNull(grant(f.header(f.module(JSONArray().put(f.source().put("fieldStatus","failed"))))))
        val blocked=requireNotNull(grant(f.header(f.module(JSONArray().put(f.source(f.target(2147483647L)))))));assertFalse(blocked.writable)
    }
    @Test fun completeIndexesKeepAllTwoThousandChecksAndFifteenHundredPhotosWithoutBodyReads() {
        val sources=JSONArray();val photos=JSONArray()
        repeat(2000){i->sources.put(f.source(f.target(3,f.id("cccc",i/1000),i%1000)))}
        repeat(1500){i->photos.put(f.photo(f.id("dddd",i)).json())}
        val (envelope,bodies)=RecordStore.split(f.moduleKey,f.module(sources,photos));val header=RecordStore.moduleHeader(envelope,false){error("No business bodies")}
        assertEquals(2000,header.getJSONArray("stageQcMembers").length());assertEquals(1500,header.getJSONArray("stageQcPhotos").length());assertFalse(header.toString().contains("Unrelated business body"))
        val last=ProjectStageQcSources.selected(f.project,JSONObject(sources.getJSONObject(1999).toString()).apply {remove("decisions");remove("blockers")})
        assertEquals(last,requireNotNull(ProjectStageQcSources.grant(header,f.owner,f.project,last.stageId,last.index,f.now,true)).target)
        val query=DirectoryQuery("project-workspaces:${f.project}",Uri.parse("/dashboard/projects/${f.project}/timeline"))
        assertEquals(2000,query.select(listOf("options","props","stageQcSources"),header.getJSONArray("stageQcMembers")).size)
        assertEquals(1500,query.select(listOf("options","props","stageQcPhotos"),header.getJSONArray("stageQcPhotos")).size)
        val joined=RecordStore.join(f.copy(envelope),0,Int.MAX_VALUE,{bodies.getValue(it)},query).getJSONObject("options").getJSONObject("props")
        assertEquals(sources.getJSONObject(1999).toString(),joined.getJSONArray("stageQcSources").getJSONObject(1999).toString())
        assertEquals(photos.getJSONObject(1499).toString(),joined.getJSONArray("stageQcPhotos").getJSONObject(1499).toString())
        assertNull(grant(f.header(f.module(JSONArray(sources.toString()).put(f.source()),photos))))
        assertNull(grant(f.header(f.module(sources,JSONArray(photos.toString()).put(f.photo().json())))))
        assertNull(grant(f.header(f.module(JSONArray().put(f.source()).put(f.source())))))
        assertNull(grant(f.header(f.module(photos=JSONArray().put(f.photo().json()).put(f.photo().json())))))
    }
    @Test fun allIncomingQcInventoriesSurviveTheTwelveThousandReusableVersionWindow() {
        val schedules=JSONArray();val scheduleVersions=JSONArray();val lifecycle=JSONArray();val market=JSONArray();val offers=JSONArray();val sources=JSONArray();val photos=JSONArray()
        fun revision(i:Int)=i.toString(16).padStart(64,'0')
        repeat(11999){i->val parent=f.id("cccc",i/50);schedules.put(JSONObject().put("id","$parent:work:${i%50}").put("stageId",parent).put("kind","work").put("index",i%50)
            .put("title","Planning work ${i%50}").put("version",0).put("plannedStart",JSONObject.NULL).put("plannedFinish",JSONObject.NULL).put("note",""));scheduleVersions.put(revision(i+1))}
        repeat(2000){i->lifecycle.put(JSONObject().put("stageId",f.id("dddd",i)).put("title","Retained stage $i").put("context",f.stage+":"+"a".repeat(32)).put("version",0)
            .put("status","not_started").put("actions",JSONArray().put("start")).put("blockers",JSONArray()))}
        repeat(250){market.put(MarketplaceFixture.target(3,f.id("eeee",it)).publicJson())};repeat(100){offers.put(MarketplaceFixture.offer(4,f.id("ffff",it)).json())}
        repeat(2000){sources.put(f.source(f.target(3,f.id("aaaa",it/1000),it%1000)))};repeat(1500){photos.put(f.photo(f.id("bbbb",it)).json())}
        fun batch(field:String,order:JSONArray)=JSONObject().put("path",JSONArray(listOf("props",field))).put("order",order)
        val original=f.module(sources,photos);val props=original.getJSONObject("options").getJSONObject("props");val detail=props.getJSONArray("details")
        for(field in listOf("stageQcSources","stageQcPhotos","details"))props.remove(field)
        props.put("scheduleSources",schedules).put("details",detail).put("lifecycleSources",lifecycle).put("marketplaceRequestSources",market).put("marketplaceRequestOffers",offers).put("stageQcSources",sources).put("stageQcPhotos",photos)
        val batches=JSONArray().put(batch("scheduleSources",scheduleVersions)).put(batch("details",JSONArray().put(revision(12000))));val deltaBatches=JSONArray().put(batch("scheduleSources",JSONArray((0 until 11999).toList()))).put(batch("details",JSONArray().put(11999)))
        val changes=JSONObject();var nextVersion=12001
        for(field in listOf("lifecycleSources","marketplaceRequestSources","marketplaceRequestOffers","stageQcSources","stageQcPhotos")) {
            val rows=props.getJSONArray(field);val order=JSONArray()
            repeat(rows.length()){val version=revision(nextVersion++);order.put(version);changes.put(version,rows.getJSONObject(it))}
            batches.put(batch(field,order));deltaBatches.put(batch(field,JSONArray(order.toString())))
        }
        original.put("batches",batches);val (envelope,bodies)=RecordStore.split(f.moduleKey,original)
        val before=RecordStore.moduleHeader(envelope,true){bodies.getValue(it)};assertEquals(12000,ModuleChanges.inventory(before).getJSONArray("versions").length())
        val options=JSONObject().put("module","project-workspaces:${f.project}").put("props",JSONObject().put("access",props.getJSONObject("access")))
        for(field in listOf("scheduleSources","details","lifecycleSources","marketplaceRequestSources","marketplaceRequestOffers","stageQcSources","stageQcPhotos"))options.getJSONObject("props").put(field,JSONArray())
        val delta=JSONObject().put("mobileScope",f.owner).put("version","c".repeat(64)).put("verified",f.now).put("leaseMs",OfflineGrant.DAY).put("options",options).put("batches",deltaBatches).put("changes",changes).put("removed",JSONArray())
        val applied=requireNotNull(ModuleRecords.apply(f.moduleKey,envelope,f.copy(delta)){bodies.getValue(it)})
        val header=RecordStore.moduleHeader(applied.envelope,false){error("Grant indexes cannot open bodies")}
        for((field,count) in listOf("scheduleMembers" to 11999,"lifecycleMembers" to 2000,"marketplaceRequestMembers" to 250,"marketplaceRequestOffers" to 100,"stageQcMembers" to 2000,"stageQcPhotos" to 1500))assertEquals(count,header.getJSONArray(field).length())
        val available=bodies+applied.writes;val restored=RecordStore.join(f.copy(applied.envelope),0,Int.MAX_VALUE,{available.getValue(it)},DirectoryQuery("project-workspaces:${f.project}",Uri.parse("/dashboard/projects/${f.project}/timeline"))).getJSONObject("options").getJSONObject("props")
        val legacy=ModuleChanges.apply(f.copy(original),f.copy(delta)).getJSONObject("options").getJSONObject("props")
        for(result in listOf(restored,legacy)) {
            assertEquals(2000,result.getJSONArray("stageQcSources").length());assertEquals(1500,result.getJSONArray("stageQcPhotos").length())
            assertEquals(sources.getJSONObject(1999).toString(),result.getJSONArray("stageQcSources").getJSONObject(1999).toString())
            assertEquals(photos.getJSONObject(1499).toString(),result.getJSONArray("stageQcPhotos").getJSONObject(1499).toString())
        }
    }
    @Test fun incompleteQcMetadataUpgradesEachBodyOnceAndThenReusesOnlyValidatedIndexes() {
        for(field in listOf("stageQcSources","stageQcPhotos")) {
            val old=f.module();val props=old.getJSONObject("options").getJSONObject("props");props.remove("details");props.put(if(field=="stageQcSources")"stageQcPhotos" else "stageQcSources",JSONArray())
            fun batch(order:JSONArray)=JSONArray().put(JSONObject().put("path",JSONArray(listOf("props",field))).put("order",order))
            old.put("batches",batch(JSONArray().put(LocalWork.digest("qc-$field"))))
            val (envelope,bodies)=RecordStore.split(f.moduleKey,old);val groups=envelope.getJSONArray("groups")
            val group=(0 until groups.length()).map {groups.getJSONObject(it)}.single {it.getJSONArray("path").toString()==JSONArray(listOf("options","props",field)).toString()}
            val body=group.getJSONArray("order").getString(0);group.getJSONArray("directory").getJSONObject(0).remove(if(field=="stageQcSources")"context" else "generation")
            fun delta(version:String)=JSONObject().put("mobileScope",f.owner).put("version",version).put("verified",f.now).put("leaseMs",OfflineGrant.DAY)
                .put("options",JSONObject().put("module","project-workspaces:${f.project}").put("props",JSONObject().put("access",props.getJSONObject("access")).put(field,JSONArray())))
                .put("batches",batch(JSONArray().put(0))).put("changes",JSONObject()).put("removed",JSONArray())
            assertFalse(RecordStore.moduleHeader(envelope,false){error("Metadata only")}.has(if(field=="stageQcSources")"stageQcMembers" else field))
            var reads=0;val upgraded=requireNotNull(ModuleRecords.apply(f.moduleKey,envelope,delta("c".repeat(64))){if(it==body)reads++;bodies.getValue(it)})
            assertEquals(1,reads);val available=bodies+upgraded.writes
            val reused=requireNotNull(ModuleRecords.apply(f.moduleKey,upgraded.envelope,delta("d".repeat(64))){check(it!=body);available.getValue(it)})
            assertEquals(1,RecordStore.moduleHeader(reused.envelope,false){error("Metadata only")}.getJSONArray(if(field=="stageQcSources")"stageQcMembers" else field).length())
        }
    }
    @Test fun genericHostedAndBundledWorkflowsCannotInventMutateReplayOrDismissQcCommands() {
        val pending=f.pending();val plain=f.copy(pending.row).apply {remove("projectStageQc")}
        val menu=JSONArray().put(JSONObject().put("href","/dashboard/projects"));val workspace=JSONObject().put("scope",f.owner).put("session","session").put("time",f.now).put("menu",menu)
        for(bundled in listOf(true,false)) {
            val policy=EditorAccess.Policy(f.owner,LocalWork.digest(menu.toString()),"session",f.now,bundled,{f.header(f.module(JSONArray(),JSONArray()))},{JSONObject()},{workspace},{false},{true},{false})
            assertTrue(policy.allows(pending.row));assertFalse(policy.allows(plain))
            for(row in listOf(pending.row,plain)) {
                assertThrows(Exception::class.java){CutlistLocalDrafts.merge(JSONArray(),JSONArray().put(row),{true},bundled)}
                assertThrows(Exception::class.java){ProjectStageQcCommands.merge(JSONArray().put(row),JSONArray().put(f.copy(row).put("state","done")),{true},bundled)}
                assertEquals(row.toString(),ProjectStageQcCommands.merge(JSONArray().put(row),JSONArray(),{true},bundled).getJSONObject(0).toString())
                assertThrows(Exception::class.java){DocumentSync.resolve(f.copy(row),f.receipt())}
            }
        }
    }
    @Test fun everyQcBridgeActionRejectsStaleGenerationBeforeDecryptingOrSchedulingAnything() {
        val app=RuntimeEnvironment.getApplication();val owner="${UUID.randomUUID()}:${UUID.randomUUID()}";val queue=EditorRecovery.store(owner,f.menu)
        CookieManager.getInstance().setCookie(app.getString(R.string.business_os_origin),"session=qc-generation; Path=/")
        ChatFiles.bind(app,owner);app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().putString("menu",f.menu).commit();assertTrue(PhoneSync.set(app,owner,false))
        val db=WorkspaceDb.open(app);fun legacy(key:String)=AtomicFile(File(app.noBackupFilesDir,"qc-generation-${LocalWork.digest(key)}"))
        db.saveJson(queue,legacy(queue),JSONObject().put("raw","Never decrypt this fixture")){_,bytes->bytes};val before=db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp
        try {
            for((field,actions) in listOf("projectStageQcDraft" to listOf("list","read","save","submit","start","startFresh","history","checkReceipt"),
                "projectStageQcAttachment" to listOf("begin","part","seal","read"),"projectStageQcCancellation" to listOf("list","inspect","cancel")))for(action in actions)for(generation in listOf<String?>(null,"","f".repeat(64))) {
                val request=JSONObject().put("id",UUID.randomUUID().toString()).put("owner",owner).put(field,JSONObject().put("action",action))
                if(generation!=null)request.put("generation",generation)
                val response=JSONObject(EditorStore.handle(app,owner,request.toString(),Uri.parse("/dashboard")))
                assertFalse(response.getBoolean("ok"));assertEquals("Workspace changed. Reopen before saving.",response.getString("message"));assertEquals(before,db.editorSnapshot(queue,legacy(queue)){_,bytes->bytes}.stamp);assertFalse(PhoneSync.enabled(app,owner))
            }
        } finally {
            db.forget(queue,legacy(queue));app.getSharedPreferences("phone_sync",Context.MODE_PRIVATE).edit().clear().commit()
            app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().commit();CookieManager.getInstance().removeAllCookies(null)
        }
    }
}
