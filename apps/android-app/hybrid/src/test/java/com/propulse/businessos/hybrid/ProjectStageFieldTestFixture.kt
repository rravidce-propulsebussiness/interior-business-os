package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

internal object FieldFixture {
    const val owner=QcFixture.owner
    const val project=QcFixture.project
    const val stage=QcFixture.stage
    const val media=QcFixture.media
    const val operation=QcFixture.operation
    const val claim=QcFixture.claim
    const val request=QcFixture.request
    const val upload=QcFixture.upload
    const val field=QcFixture.field
    val menu=QcFixture.menu
    const val now=QcFixture.now
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:project-workspaces:$project"
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun photo(id:String=media)=QcFixture.photo(id)
    fun target(version:Long=3,kind:String="work",stage:String=this.stage,index:Int=0)=ProjectStageFieldSources.Target(
        project,stage,"  Slab work 保留  ",kind,index,"  Install retained reinforcement  ",this.stage+":"+"a".repeat(32),version,
        "in_progress","pending",null,null,null,null)
    fun values(action:String="start",photo:JSONObject?=null)=ProjectStageFieldSources.seed().put("action",action)
        .put("note","  Observation 保留 😀  ").put("photo",photo?:JSONObject.NULL)
    fun defaults(kind:String="work")=ProjectStageFieldSources.seed().put("note",if(kind=="work")"" else "Existing field note")
        .put("crew",if(kind=="work")"Original crew" else "")
        .put("measurements",if(kind=="work")JSONArray().put(JSONObject().put("label","Span").put("value","2.50").put("unit","m")) else JSONArray())
    fun grant(target:ProjectStageFieldSources.Target?=target())=ProjectStageFieldSources.Grant(target,true,true,
        ProjectStageFieldSources.actionsForKind(target?.kind?:"work").toSet(),listOf(photo()),defaults(target?.kind?:"work").toString())
    fun source(target:ProjectStageFieldSources.Target=target())=target.publicJson().put("actions",JSONArray(
        if(target.version<=ProjectStageFieldSources.MAX_WRITE_VERSION)ProjectStageFieldSources.actionsForKind(target.kind) else emptyList<String>()))
        .put("blockers",JSONArray()).put("currentValues",defaults(target.kind))
    fun storage(target:ProjectStageFieldSources.Target=target())=ProjectStageFieldDrafts.key(owner,menu,target)
    fun module(sources:JSONArray=JSONArray().put(source()),photos:JSONArray=JSONArray().put(photo().json()))=JSONObject()
        .put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module","project-workspaces:$project").put("props",JSONObject()
            .put("access",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':'))
                .put("stageField",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true).put("upload",true)))
            .put("stageFieldSources",sources).put("stageFieldPhotos",photos)
            .put("details",JSONArray().put(JSONObject().put("id",project).put("data",JSONObject().put("org",owner.substringAfter(':'))
                .put("project",JSONObject().put("id",project)).put("commercial","Unrelated business body"))))))
    fun header(data:JSONObject=module()):JSONObject {
        val (envelope,_)=RecordStore.split(moduleKey,data)
        return RecordStore.moduleHeader(envelope,false){error("A field grant cannot read a business body")}
    }
    fun empty(target:ProjectStageFieldSources.Target=target())=ProjectStageFieldDrafts.document(owner,menu,target,JSONObject())
    fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectStageFieldSources.Grant=grant())=ProjectStageFieldDrafts.evidence(data,queue,grant)
    fun token(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectStageFieldSources.Grant=grant()):String {
        val target=ProjectStageFieldDrafts.slot(data)?.let {ProjectStageFieldSources.target(it.getJSONObject("target"))}?:requireNotNull(grant.target)
        return ProjectStageFieldDrafts.token(storage(target),data,grant,evidence(data,queue,grant))
    }
    fun raw(values:JSONObject=values(),target:ProjectStageFieldSources.Target=target()):JSONObject {
        val empty=empty(target);val grant=grant(target)
        return ProjectStageFieldDrafts.save(storage(target),target,empty,grant,evidence(empty,grant=grant),token(empty,grant=grant),values)
    }
    data class Import(val bytes:ByteArray,val manifest:JSONObject,val chunks:Map<Int,JSONObject>,val data:JSONObject)
    fun imported(size:Int=ProjectStageFieldFiles.CHUNK+7,complete:Boolean=true,action:String="complete",target:ProjectStageFieldSources.Target=target(),parts:Int?=null):Import {
        val bytes=ByteArray(size){(it%251).toByte()};val name="Camera/原始😀.jpg"
        val photo=JSONObject().put("kind","upload").put("filename",ProjectStageFieldSources.uploadFilename(name)).put("mime","image/jpeg")
            .put("byteSize",size).put("sha256",ProjectStageFieldFiles.digest(bytes))
        var manifest=ProjectStageFieldFiles.document(owner,menu,target,upload,name,photo,JSONObject());val chunks=linkedMapOf<Int,JSONObject>()
        val count=parts?:((size+ProjectStageFieldFiles.CHUNK-1)/ProjectStageFieldFiles.CHUNK)
        for(part in 0 until count) {
            val plan=ProjectStageFieldFiles.append(manifest,part,bytes.copyOfRange(part*ProjectStageFieldFiles.CHUNK,minOf((part+1)*ProjectStageFieldFiles.CHUNK,size)),null)
            manifest=plan.manifest;chunks[part]=plan.chunk
        }
        if(complete)manifest=ProjectStageFieldFiles.seal(manifest){chunks.getValue(it)}
        val empty=empty(target);val grant=grant(target)
        val data=ProjectStageFieldDrafts.beginAttachment(storage(target),target,empty,grant,evidence(empty,grant=grant),token(empty,grant=grant),values(action,photo),manifest)
        return Import(bytes,manifest,chunks,data)
    }
    fun pending(data:JSONObject=raw(),file:JSONObject?=null,operation:String=this.operation):ProjectStageFieldDrafts.Submission {
        val target=ProjectStageFieldSources.target(data.getJSONObject("slot").getJSONObject("target"));val grant=grant(target)
        val queue=ProjectStageFieldDrafts.retain(JSONObject(),project,target.stageId,target.kind,target.index)
        return ProjectStageFieldDrafts.submit(storage(target),target,data,grant,token(data,queue,grant),operation,queue,file)
    }
    fun receipt(data:JSONObject=raw(),operation:String=this.operation):JSONObject {
        val slot=data.getJSONObject("slot");val target=ProjectStageFieldSources.target(slot.getJSONObject("target"));val values=copy(slot.getJSONObject("values"));val action=values.getString("action")
        val photo=if(ProjectStageFieldCommands.usesPhoto(target,action))values.optJSONObject("photo") else null
        val photoId=if(action=="add_optional")null else if(photo?.optString("kind")=="upload")media else photo?.optString("mediaId")?:target.photo?.mediaId
        return JSONObject().put("ok",true).put("operation","stage_field").put("projectId",project).put("stageId",target.stageId).put("kind",target.kind)
            .put("index",target.index).put("submissionId",operation).put("target",target.publicJson()).put("values",values)
            .put("recordId",if(target.kind=="check")target.recordId?:field else JSONObject.NULL)
            .put("resultIndex",if(action=="add_optional")maxOf(1000,target.index+1) else target.index)
            .put("status",ProjectStageFieldCommands.expectedStatus(target,action)).put("photoId",photoId?:JSONObject.NULL)
    }
    fun stamps(data:JSONObject,archive:Boolean=false):Map<String,String> {
        val target=ProjectStageFieldSources.target(data.getJSONObject("slot").getJSONObject("target"));val storage=storage(target)
        val result=linkedMapOf(storage to "b".repeat(64),queueKey to "c".repeat(64),"$queueKey:quotation-options:module:projects" to "d".repeat(64),moduleKey to "e".repeat(64))
        if(archive)result["$storage:archive:${LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return result
    }
}
