package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Raw observations, on-site confirmation and independent photo evidence stay
 * separate from the one immutable canonical QC decision and its receipt. */
internal object ProjectStageQcDrafts {
    const val UNSENT_REVIEW_MESSAGE="The field check, photo evidence or an earlier project save needs review. The original QC entry remains saved."
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    fun key(owner:String,menu:String,project:String,stage:String,index:Int):String {
        require(owner.length==73 && ProjectStageQcSources.uuid(owner.substringBefore(':')) && ProjectStageQcSources.uuid(owner.substringAfter(':')) &&
            hash.matches(menu) && ProjectStageQcSources.uuid(project) && ProjectStageQcSources.uuid(stage) && index in 0..999)
        return "editor:$owner:$menu:project-stage-qc:$project:$stage:$index"
    }
    fun key(owner:String,menu:String,target:ProjectStageQcSources.Target)=key(owner,menu,target.projectId,target.stageId,target.index)
    fun document(owner:String,menu:String,project:String,stage:String,index:Int,stored:JSONObject):JSONObject {
        key(owner,menu,project,stage,index)
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("projectId",project).put("sourceId","$stage:$index").put("stageId",stage).put("index",index)
        require(stored.opt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu && stored.getString("projectId")==project &&
            stored.getString("sourceId")=="$stage:$index" && stored.getString("stageId")==stage && ProjectStageQcSources.index(stored.opt("index")) && stored.getInt("index")==index)
        return copy(stored)
    }
    fun document(owner:String,menu:String,target:ProjectStageQcSources.Target,stored:JSONObject)=document(owner,menu,target.projectId,target.stageId,target.index,stored)
    private fun belongs(data:JSONObject,target:ProjectStageQcSources.Target)=data.optString("projectId")==target.projectId && data.optString("sourceId")==target.id
    fun slot(data:JSONObject):JSONObject? {
        if(!data.has("slot"))return null
        val value=data.getJSONObject("slot");val target=ProjectStageQcSources.target(value.getJSONObject("target"))
        require(belongs(data,target) && ProjectStageQcSources.uuid(value.optString("epoch")))
        ProjectStageQcCommands.validateValues(value.getJSONObject("values"))
        if(value.getJSONObject("values").optJSONObject("photo")?.optString("kind")=="upload") {
            val binding=value.getJSONObject("attachment")
            require(binding.keys().asSequence().toSet()==setOf("key","name") && ProjectStageQcSources.uuid(binding.optString("key")) && binding.opt("name") is String &&
                binding.getString("name").length in 1..1024 && ProjectStageQcSources.unicode(binding.getString("name")) &&
                value.getJSONObject("values").getJSONObject("photo").getString("filename")==ProjectStageQcSources.uploadFilename(binding.getString("name")))
        } else require(!value.has("attachment"))
        if(value.has("submission"))value.getJSONObject("submission").let {
            require(it.optString("phase") in phases && ProjectStageQcSources.uuid(it.optString("key")))
            ProjectStageQcCommands.derive(target,value.getJSONObject("values"))
            if(value.has("attachment"))require(ProjectStageQcFiles.descriptorMatches(value,it.getJSONObject("attachment")) && it.getJSONObject("attachment").opt("complete")==true)
            else require(!it.has("attachment"))
        }
        return value
    }
    private fun acknowledged(data:JSONObject,target:ProjectStageQcSources.Target):Long {
        if(!data.has("acknowledgedVersion")) {require(!data.has("acknowledgedContext"));return -1}
        require(ProjectStageLifecycleSources.context(data.getString("acknowledgedContext")) && ProjectStageQcSources.version(data.opt("acknowledgedVersion")))
        return if(data.getString("acknowledgedContext")==target.context)data.getLong("acknowledgedVersion") else -1
    }
    fun evidence(data:JSONObject,queue:JSONObject,target:ProjectStageQcSources.Target,exclude:String?=slot(data)?.optJSONObject("submission")?.optString("key")):ProjectStageQcCommands.Evidence {
        val found=ProjectStageQcCommands.evidence(queue,target,exclude)
        return found.copy(acknowledgedVersion=maxOf(found.acknowledgedVersion,acknowledged(data,target)))
    }
    private fun selectedTarget(data:JSONObject,grant:ProjectStageQcSources.Grant)=slot(data)?.let {ProjectStageQcSources.target(it.getJSONObject("target"))}
        ?:requireNotNull(grant.target) {"This field check is not currently available. No earlier QC entry was found."}
    fun evidence(data:JSONObject,queue:JSONObject,grant:ProjectStageQcSources.Grant)=evidence(data,queue,grant.target?:selectedTarget(data,grant))
    fun token(storage:String,data:JSONObject,grant:ProjectStageQcSources.Grant,evidence:ProjectStageQcCommands.Evidence):String {
        val target=selectedTarget(data,grant)
        require(belongs(data,target) && storage==key(data.getString("owner"),data.getString("menu"),target) && (grant.target==null || belongs(data,grant.target)))
        val current=JSONObject().put("target",grant.target?.json()?:JSONObject.NULL).put("submit",grant.submit).put("upload",grant.upload)
            .put("decisions",JSONArray(ProjectStageQcSources.decisions.filter {it in grant.decisions})).put("photos",JSONArray(grant.photos.map {it.json()}))
        return LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(slot(data))+"\u0000"+EditorRecovery.fingerprint(current)+"\u0000"+evidence)
    }
    private fun receipt(value:JSONObject):Boolean=runCatching {
        val target=ProjectStageQcSources.target(value.getJSONObject("target"));val submitted=value.getJSONObject("submission")
        submitted.getString("phase")=="done" && ProjectStageQcCommands.receipt(ProjectStageQcCommands.derive(target,value.getJSONObject("values")),
            submitted.getString("key"),submitted.getJSONObject("receipt"))
    }.getOrDefault(false)
    fun canStart(data:JSONObject,grant:ProjectStageQcSources.Grant,evidence:ProjectStageQcCommands.Evidence,fresh:Boolean):Boolean=runCatching {
        val original=requireNotNull(slot(data));val target=ProjectStageQcSources.target(original.getJSONObject("target"));val current=requireNotNull(grant.target)
        require(grant.writable && ProjectStageQcCommands.same(target,current) && !evidence.pending && evidence.acknowledgedVersion<current.version)
        if(fresh) {
            val values=original.getJSONObject("values");val photo=values.optJSONObject("photo");val decision=values.getString("decision")
            require(!original.has("submission") && (target!=current || photo!=null && !grant.currentPhoto(photo) || decision.isNotEmpty() && decision !in grant.decisions))
        } else require(receipt(original) && (target.context!=current.context || current.version>target.version))
        true
    }.getOrDefault(false)
    fun attachment(slot:JSONObject?,file:JSONObject?):JSONObject? {
        if(slot?.has("attachment")!=true) {require(file==null);return null}
        val descriptor=slot.optJSONObject("submission")?.getJSONObject("attachment")?:requireNotNull(file)
        require(ProjectStageQcFiles.descriptorMatches(slot,descriptor));return copy(descriptor)
    }
    fun view(storage:String,data:JSONObject,grant:ProjectStageQcSources.Grant,evidence:ProjectStageQcCommands.Evidence,file:JSONObject?=null):JSONObject {
        val value=slot(data);val target=selectedTarget(data,grant);val selected=value?.getJSONObject("values")?.optJSONObject("photo")
        val decision=value?.getJSONObject("values")?.getString("decision").orEmpty();val attachment=attachment(value,file)
        val submission=value?.optJSONObject("submission");val phase=submission?.getString("phase")?:"draft"
        if(phase=="done")require(receipt(requireNotNull(value)))
        val conflict=!grant.writable || target!=grant.target || evidence.pending || evidence.acknowledgedVersion>=target.version || selected!=null && !grant.currentPhoto(selected) || decision.isNotEmpty() && decision !in grant.decisions
        val canSave=phase=="draft" && !conflict
        val canSubmit=canSave && value!=null && runCatching {ProjectStageQcCommands.derive(target,value.getJSONObject("values"))}.isSuccess &&
            (selected?.optString("kind")!="upload" || attachment?.opt("complete")==true)
        val message=when {
            phase=="done" -> "The original QC decision was acknowledged. Its exact observations and evidence remain retained."
            phase=="pending" -> "The reviewed QC decision is queued. Its field check, notes, on-site confirmation and photograph remain fixed."
            phase in setOf("sending","review") -> "Delivery needs review. Check the original saved receipt; the photo and decision will not be submitted again."
            conflict -> "The field check, photo or QC permission changed. The original observations remain saved for explicit review."
            else -> ""
        }
        return JSONObject().put("supported",true).put("projectId",target.projectId).put("stageId",target.stageId).put("index",target.index).put("token",token(storage,data,grant,evidence))
            .put("target",target.publicJson()).put("currentTarget",grant.target?.publicJson()?:JSONObject.NULL).put("values",value?.getJSONObject("values")?:JSONObject.NULL)
            .put("currentValues",ProjectStageQcSources.seed()).put("decisions",JSONArray(if(grant.target==null)emptyList<String>() else ProjectStageQcSources.decisions.filter {it in grant.decisions}))
            .put("photos",JSONArray(if(grant.target==null)emptyList<JSONObject>() else grant.photos.map {it.json()})).put("attachment",attachment?:JSONObject.NULL)
            .put("status",phase).put("conflict",conflict).put("message",message).put("canSave",canSave).put("canSubmit",canSubmit).put("canUpload",canSave && grant.upload)
            .put("canStartCurrent",canStart(data,grant,evidence,false)).put("canStartFresh",canStart(data,grant,evidence,true))
            .put("submissionId",submission?.getString("key")?:JSONObject.NULL).put("receipt",if(phase=="done")submission!!.getJSONObject("receipt") else JSONObject.NULL)
    }
    fun save(storage:String,requested:ProjectStageQcSources.Target,data:JSONObject,grant:ProjectStageQcSources.Grant,evidence:ProjectStageQcCommands.Evidence,
             expected:String,values:JSONObject,file:JSONObject?=null):JSONObject {
        val shown=view(storage,data,grant,evidence,file)
        require(shown.getString("token")==expected && shown.getBoolean("canSave") && requested==grant.target && selectedTarget(data,grant)==requested) {"This QC choice changed or is held. Its original review remains retained."}
        ProjectStageQcCommands.validateValues(values);val photo=values.optJSONObject("photo");val decision=values.getString("decision")
        require((photo==null || grant.currentPhoto(photo)) && (decision.isEmpty() || decision in grant.decisions))
        val next=JSONObject().put("target",requested.json()).put("values",copy(values)).put("epoch",UUID.randomUUID().toString())
        if(photo?.optString("kind")=="upload") {
            val original=requireNotNull(slot(data));require(EditorRecovery.fingerprint(original.getJSONObject("values").optJSONObject("photo"))==EditorRecovery.fingerprint(photo))
            next.put("attachment",copy(original.getJSONObject("attachment")));require(ProjectStageQcFiles.descriptorMatches(next,requireNotNull(file)))
        }
        return copy(data).put("slot",next)
    }
    fun beginAttachment(storage:String,requested:ProjectStageQcSources.Target,data:JSONObject,grant:ProjectStageQcSources.Grant,evidence:ProjectStageQcCommands.Evidence,
                        expected:String,values:JSONObject,manifest:JSONObject,currentFile:JSONObject?=null):JSONObject {
        val shown=view(storage,data,grant,evidence,currentFile)
        require(shown.getString("token")==expected && shown.getBoolean("canUpload") && requested==grant.target && selectedTarget(data,grant)==requested)
        ProjectStageQcCommands.validateValues(values);val photo=values.getJSONObject("photo");ProjectStageQcFiles.validate(manifest)
        require(photo.optString("kind")=="upload" && grant.currentPhoto(photo) && (values.getString("decision").isEmpty() || values.getString("decision") in grant.decisions) &&
            manifest.getString("owner")==data.getString("owner") && manifest.getString("menu")==data.getString("menu") && ProjectStageQcSources.target(manifest.getJSONObject("target"))==requested &&
            EditorRecovery.fingerprint(photo)==EditorRecovery.fingerprint(manifest.getJSONObject("photo")))
        val next=JSONObject().put("target",requested.json()).put("values",copy(values)).put("epoch",UUID.randomUUID().toString()).put("attachment",ProjectStageQcFiles.binding(manifest))
        return copy(data).put("slot",next)
    }
    fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        require(hash.matches(id) && archive.opt("format")==1)
        for(field in listOf("owner","menu","projectId","sourceId"))require(archive.getString(field)==data.getString(field))
        val fingerprint=meta.getString("fingerprint");require(hash.matches(fingerprint) && archive.getString("fingerprint")==fingerprint)
        val parser=JSONTokener(archive.getString("raw"));val value=parser.nextValue()
        require(value is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(value)==fingerprint)
        val target=ProjectStageQcSources.target(value.getJSONObject("target"))
        require(id==LocalWork.digest(key(data.getString("owner"),data.getString("menu"),target)+"\u0000"+fingerprint));slot(copy(data).put("slot",value))
        require(ProjectStageQcSources.version(meta.opt("version")) && meta.getLong("version")==target.version && meta.getString("title")==target.title && meta.getString("context")==target.context)
        when(meta.getString("status")) {
            "draft" -> require(!value.has("submission"))
            "done" -> require(receipt(value))
            "cancelled" -> ProjectStageQcCancellation.verifyArchive(data,value,archive)
            else -> error("Unknown saved QC history")
        }
        return value
    }
    fun historyItem(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject,file:JSONObject?=null):JSONObject {
        val value=archived(data,id,meta,archive);val target=ProjectStageQcSources.target(value.getJSONObject("target"))
        return JSONObject().put("id",id).put("status",meta.getString("status")).put("target",target.publicJson()).put("values",value.getJSONObject("values")).put("attachment",attachment(value,file)?:JSONObject.NULL)
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    fun restart(storage:String,requested:ProjectStageQcSources.Target,data:JSONObject,grant:ProjectStageQcSources.Grant,evidence:ProjectStageQcCommands.Evidence,
                expected:String,request:String,values:JSONObject,fresh:Boolean):Restart {
        require(ProjectStageQcSources.uuid(request) && requested==grant.target && grant.writable && !evidence.pending && evidence.acknowledgedVersion<requested.version)
        ProjectStageQcCommands.validateValues(values);require(EditorRecovery.fingerprint(values)==EditorRecovery.fingerprint(ProjectStageQcSources.seed())) {"A new review starts with no decision, notes, on-site confirmation or photo. The earlier evidence remains archived."}
        val original=requireNotNull(slot(data));val mode=if(fresh)"fresh" else "acknowledged";val seed=ProjectStageQcSources.seed();val prior=original.optJSONObject("restart")
        if(prior?.optString("request")==request) {
            require(prior.getString("mode")==mode && prior.getString("sourceToken")==expected && prior.getString("epoch")==original.getString("epoch") &&
                prior.getString("seed")==EditorRecovery.fingerprint(seed) && !original.has("submission") &&
                ProjectStageQcSources.target(original.getJSONObject("target"))==requested && EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(seed))
            return Restart(data,prior.getString("archive"),null,true)
        }
        require(canStart(data,grant,evidence,fresh) && expected==token(storage,data,grant,evidence)) {"Only the reviewed original can start a blank current choice. Pending or uncertain requests remain held."}
        val fingerprint=EditorRecovery.fingerprint(original);val id=LocalWork.digest(storage+"\u0000"+fingerprint)
        val archive=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",original.toString())
        for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
        val next=copy(data);val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(id)) {"Earlier QC history storage is full. No saved review was removed."}
        val target=ProjectStageQcSources.target(original.getJSONObject("target"))
        history.put(id,JSONObject().put("fingerprint",fingerprint).put("version",target.version).put("title",target.title).put("context",target.context).put("status",if(fresh)"draft" else "done"))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("target",requested.json()).put("values",copy(seed)).put("epoch",epoch)
            .put("restart",JSONObject().put("mode",mode).put("request",request).put("sourceToken",expected).put("epoch",epoch).put("archive",id).put("seed",EditorRecovery.fingerprint(seed))))
        return Restart(next,id,archive)
    }
    fun confirmArchive(storage:String,data:JSONObject,grant:ProjectStageQcSources.Grant,evidence:ProjectStageQcCommands.Evidence,expected:String,id:String,archive:JSONObject,fresh:Boolean) {
        val meta=data.getJSONObject("archives").getJSONObject(id);val original=archived(data,id,meta,archive);require(meta.getString("status")==if(fresh)"draft" else "done")
        val before=copy(data).put("slot",original)
        require(canStart(before,grant,evidence,fresh) && expected==token(storage,before,grant,evidence))
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,requested:ProjectStageQcSources.Target,data:JSONObject,grant:ProjectStageQcSources.Grant,expected:String,operation:String,queue:JSONObject,file:JSONObject?=null):Submission {
        require(ProjectStageQcSources.uuid(operation) && !ProjectStageQcCancellation.retired(queue,operation))
        val value=requireNotNull(slot(data));require(ProjectStageQcSources.target(value.getJSONObject("target"))==requested)
        val previous=value.optJSONObject("submission");val all=rows(queue.optJSONArray("rows"));require(all.size<=250 && all.map {it.getString("key")}.distinct().size==all.size)
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected && previous.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")))
            val row=all.singleOrNull {it.optString("key")==operation};require(row!=null || previous.getString("phase")=="done" && receipt(value))
            if(row!=null) {require(row.optString("state")==previous.getString("phase"));original(data,row)}
            return Submission(data,queue,row?:JSONObject(),true)
        }
        val shown=view(storage,data,grant,evidence(data,queue,grant),file)
        require(expected==shown.getString("token") && shown.getBoolean("canSubmit") && requested==grant.target && all.size<250 && all.none {it.optString("key")==operation})
        val values=value.getJSONObject("values");require(grant.currentPhoto(values.getJSONObject("photo")) && values.getString("decision") in grant.decisions)
        val row=JSONObject().put("key",operation).put("kind","site").put("state","pending").put("created",System.currentTimeMillis()).put("label","QC review · ${requested.stageTitle} · ${requested.title}")
            .put("input",ProjectStageQcCommands.derive(requested,values)).put("projectStageQc",JSONObject().put("format",1).put("sourceId",requested.id).put("epoch",value.getString("epoch")))
        val next=copy(data);next.getJSONObject("slot").put("submission",JSONObject().put("key",operation).put("phase","pending").put("sourceToken",expected).put("fingerprint",EditorRecovery.fingerprint(values)))
        if(value.has("attachment")) {
            val ready=requireNotNull(attachment(value,file));require(ready.opt("complete")==true)
            row.getJSONObject("projectStageQc").put("attachment",copy(ready));next.getJSONObject("slot").getJSONObject("submission").put("attachment",copy(ready))
        }
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(all+row));require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    private fun protectedRow(row:JSONObject):Boolean=runCatching {
        ProjectStageQcCommands.marked(row) && ProjectStageQcCommands.qc(row) && !row.has("recovery") &&
            ProjectStageQcSources.uuid(row.optString("key")) && ProjectStageQcCommands.valid(row.getJSONObject("input")) &&
            row.getJSONObject("projectStageQc").let {it.opt("format")==1 && ProjectStageQcSources.uuid(it.optString("epoch")) &&
                it.optString("sourceId")==ProjectStageQcCommands.target(row.getJSONObject("input")).id}
    }.getOrDefault(false)
    fun ready(row:JSONObject):Boolean=protectedRow(row) && row.optString("state")=="pending" && !row.has("claim") && !row.has("receipt") && !row.has("remote") &&
        !row.getJSONObject("projectStageQc").has("receiptVersion")
    fun receiptReady(row:JSONObject):Boolean=protectedRow(row) && row.optString("state") in setOf("sending","review") && row.getJSONObject("projectStageQc").opt("receiptVersion")==1
    fun original(data:JSONObject,row:JSONObject):JSONObject {
        require(protectedRow(row));val value=requireNotNull(slot(data));val target=ProjectStageQcSources.target(value.getJSONObject("target"))
        val submission=value.getJSONObject("submission");val marker=row.getJSONObject("projectStageQc")
        require(marker.getString("sourceId")==target.id && marker.getString("epoch")==value.getString("epoch") && submission.getString("key")==row.getString("key") &&
            hash.matches(submission.getString("sourceToken")) && submission.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            EditorRecovery.fingerprint(ProjectStageQcCommands.derive(target,value.getJSONObject("values")))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        if(marker.has("receiptVersion") || submission.has("receiptVersion"))require(marker.opt("receiptVersion")==1 && submission.opt("receiptVersion")==1)
        if(value.has("attachment"))require(ProjectStageQcFiles.descriptorMatches(value,marker.getJSONObject("attachment")) &&
            marker.getJSONObject("attachment").opt("complete")==true && EditorRecovery.fingerprint(marker.getJSONObject("attachment"))==EditorRecovery.fingerprint(submission.getJSONObject("attachment")))
        else require(!marker.has("attachment") && !submission.has("attachment"))
        return value
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:ProjectStageQcSources.Grant,file:JSONObject?=null):Transition {
        require(ProjectStageQcSources.uuid(claim) && !ProjectStageQcCancellation.retired(queue,operation))
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(ready(row) && ProjectStageQcCancellation.neverDispatched(data,row))
        val value=original(next,row);val submission=value.getJSONObject("submission");require(submission.getString("phase")=="pending" && !submission.has("receiptVersion") && !submission.has("receipt"))
        val target=ProjectStageQcCommands.target(row.getJSONObject("input"));val evidence=evidence(data,queue,target,operation)
        val held=!authorized(value,grant,file) || evidence.pending || evidence.acknowledgedVersion>=target.version
        val phase=if(held)"review" else "sending";row.put("state",phase)
        if(held)row.put("error",UNSENT_REVIEW_MESSAGE) else {
            row.put("claim",claim);row.getJSONObject("projectStageQc").put("receiptVersion",1);submission.put("receiptVersion",1)
        }
        submission.put("phase",phase);saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,!held)
    }
    fun authorized(value:JSONObject,grant:ProjectStageQcSources.Grant,file:JSONObject?):Boolean=runCatching {
        val target=ProjectStageQcSources.target(value.getJSONObject("target"));val values=value.getJSONObject("values")
        grant.writable && grant.target==target && values.getString("decision") in grant.decisions && grant.currentPhoto(values.getJSONObject("photo")) &&
            (!value.has("attachment") || file!=null && file.opt("complete")==true && ProjectStageQcFiles.descriptorMatches(value,file) &&
                EditorRecovery.fingerprint(file)==EditorRecovery.fingerprint(value.getJSONObject("submission").getJSONObject("attachment")))
    }.getOrDefault(false)
    fun resolve(data:JSONObject,queue:JSONObject,operation:String,claim:String,result:JSONObject):Transition {
        require(ProjectStageQcSources.uuid(claim));val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="sending")
        return finish(next,saved,row,value,result)
    }
    private fun finish(next:JSONObject,saved:JSONObject,row:JSONObject,value:JSONObject,result:JSONObject):Transition {
        val target=ProjectStageQcCommands.target(row.getJSONObject("input"));val confirmed=ProjectStageQcCommands.receipt(row.getJSONObject("input"),row.getString("key"),result)
        val phase=if(confirmed)"done" else "review";row.remove("claim");row.put("state",phase);val submission=value.getJSONObject("submission");submission.put("phase",phase)
        if(confirmed) {
            row.remove("error");row.put("remote",result.getString("reviewId")).put("acknowledgedVersion",target.version).put("receipt",copy(result))
            submission.put("acknowledgedVersion",target.version).put("receipt",copy(result));next.put("acknowledgedVersion",maxOf(acknowledged(next,target),target.version)).put("acknowledgedContext",target.context)
        } else row.put("error",result.optString("message").take(240).ifBlank {"Request delivery unconfirmed. Check its original receipt; no second request will be sent."})
        saved.put("version",saved.optLong("version")+1);return Transition(next,saved,row,acknowledged=confirmed)
    }
    fun prepareReceipt(data:JSONObject,queue:JSONObject,operation:String,stamps:Map<String,String>):JSONObject {
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row)) {"This request has no recorded attempt. Its exact original remains held for review."}
        val value=original(data,row);require(value.getJSONObject("submission").optString("phase")==row.optString("state"))
        val target=ProjectStageQcCommands.target(row.getJSONObject("input"));val owner=data.getString("owner");val menu=data.getString("menu");document(owner,menu,target,data)
        val base="editor:$owner:$menu:quotation-options"
        require(stamps.keys==setOf(key(owner,menu,target),EditorRecovery.store(owner,menu),"$base:module:projects","$base:module:${ProjectWorkspaces.PREFIX}${target.projectId}") && stamps.values.all(hash::matches))
        val proof=JSONObject();stamps.forEach {(key,value)->proof.put(key,value)}
        val ticket=LocalWork.digest("project-stage-qc-receipt-v1\u0000"+owner+"\u0000"+menu+"\u0000"+operation+"\u0000"+EditorRecovery.fingerprint(value)+"\u0000"+
            EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(proof))
        return JSONObject().put("row",copy(row)).put("receiptProof",ticket)
    }
    fun reconcile(data:JSONObject,queue:JSONObject,operation:String,proof:String,result:JSONObject,stamps:Map<String,String>):Transition {
        val prepared=prepareReceipt(data,queue,operation,stamps);require(hash.matches(proof) && proof==prepared.getString("receiptProof"))
        val original=prepared.getJSONObject("row")
        if(!ProjectStageQcCommands.receipt(original.getJSONObject("input"),operation,result))return Transition(data,queue,original)
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.getString("key")==operation};return finish(next,saved,row,original(next,row),result)
    }
    private const val SOURCE_INDEX="projectStageQcSources"
    private fun sourceIndex(queue:JSONObject):JSONObject {
        if(!queue.has(SOURCE_INDEX))return JSONObject()
        return queue.getJSONObject(SOURCE_INDEX).also {entries->
            require(entries.length()<=1000)
            for(id in entries.keys().asSequence()) {
                val entry=entries.getJSONObject(id)
                require(entry.keys().asSequence().toSet()==setOf("projectId","stageId","index") && ProjectStageQcSources.uuid(entry.optString("projectId")) &&
                    ProjectStageQcSources.uuid(entry.optString("stageId")) && ProjectStageQcSources.index(entry.opt("index")) &&
                    id==entry.getString("projectId")+":"+entry.getString("stageId")+":"+entry.getInt("index"))
            }
        }
    }
    fun available(queue:JSONObject)=runCatching {sourceIndex(queue).length()>0}.getOrDefault(false)
    fun retain(queue:JSONObject,project:String,stage:String,index:Int):JSONObject {
        require(ProjectStageQcSources.uuid(project) && ProjectStageQcSources.uuid(stage) && index in 0..999)
        val entries=sourceIndex(queue);val id="$project:$stage:$index";if(entries.has(id))return queue
        require(entries.length()<1000) {"Saved QC source storage is full. Existing observations remain retained."}
        return copy(queue).put("version",queue.optLong("version")+1).put(SOURCE_INDEX,copy(entries).put(id,JSONObject().put("projectId",project).put("stageId",stage).put("index",index)))
    }
    fun space(c:Context,vararg values:JSONObject) {
        require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {"More phone storage is needed. Original QC observations and photographs remain saved."}
    }
    data class Read(val data:JSONObject,val queue:JSONObject,val storage:String,val queueKey:String,val sourceStamp:String,val queueStamp:String,
                    val proof:ProjectStageQcSources.Snapshot) {
        val stamps get()=mapOf(storage to sourceStamp,queueKey to queueStamp)+proof.expected
    }
    fun read(c:Context,owner:String,menu:String,project:String,stage:String,index:Int):Read {
        require(EditorRecovery.current(c,owner,menu));val proof=ProjectStageQcSources.read(c,owner,menu,project,stage,index)
        val storage=key(owner,menu,project,stage,index);val source=LocalWork.editorSnapshot(c,storage)
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        return Read(document(owner,menu,project,stage,index,source.value),queue.value,storage,queueKey,source.stamp,queue.stamp,proof)
    }
    fun permitted(c:Context,owner:String,menu:String,read:Read):Boolean=runCatching {
        val current=ProjectStageQcSources.read(c,owner,menu,read.data.getString("projectId"),read.data.getString("stageId"),read.data.getInt("index"))
        EditorRecovery.current(c,owner,menu) && current.grant==read.proof.grant && current.expected==read.proof.expected
    }.getOrDefault(false)
    fun stable(c:Context,owner:String,menu:String,read:Read,extra:Map<String,String> = emptyMap())=permitted(c,owner,menu,read) &&
        (mapOf(read.storage to read.sourceStamp,read.queueKey to read.queueStamp)+extra).all {(key,stamp)->LocalWork.editorSnapshot(c,key).stamp==stamp}
    fun file(c:Context,owner:String,menu:String,data:JSONObject,verify:Boolean=false):ProjectStageQcFiles.Snapshot? {
        val value=slot(data)?:return null
        if(value.has("submission") && !verify)return null
        return ProjectStageQcFiles.read(c,owner,menu,value,verify)
    }
    fun answer(read:Read,next:JSONObject=read.data,saved:JSONObject=read.queue,file:JSONObject?=null)=view(read.storage,next,read.proof.grant,evidence(next,saved,read.proof.grant),file)
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val action=request.getString("action")
        if(action=="list") {
            require(page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true);return list(c,owner,menu,request)
        }
        val project=request.getString("projectId");val stage=request.getString("stageId");require(ProjectStageQcSources.index(request.opt("index")));val index=request.getInt("index")
        require(ProjectStageQcSources.route(page,project,action))
        val extra=when(action) {
            "read" -> emptySet()
            "history" -> if(request.has("cursor"))setOf("cursor") else emptySet()
            "checkReceipt" -> setOf("token")
            "save" -> setOf("target","token","values")
            "submit" -> setOf("target","token","submission")
            "start","startFresh" -> setOf("target","token","restart","values")
            else -> error("Unknown saved QC action")
        }
        require(request.keys().asSequence().toSet()==setOf("action","projectId","stageId","index")+extra)
        val read=read(c,owner,menu,project,stage,index);val data=read.data;val grant=read.proof.grant
        if(action=="history") {
            val entries=data.optJSONObject("archives")?:JSONObject();require(entries.length()<=128)
            val ids=entries.keys().asSequence().sorted().toList();val raw=if(request.has("cursor"))request.getString("cursor") else "0"
            require(raw.matches(Regex("0|[1-9][0-9]{0,3}")));var cursor=raw.toInt();require(cursor in 0..ids.size);val items=JSONArray();val stamps=linkedMapOf<String,String>()
            while(cursor<ids.size && items.length()<4) {
                val id=ids[cursor++];require(hash.matches(id));val archiveKey=archiveKey(read.storage,id);val archive=LocalWork.editorSnapshot(c,archiveKey);stamps[archiveKey]=archive.stamp
                val retained=archived(data,id,entries.getJSONObject(id),archive.value)
                val file=if(retained.has("submission"))null else ProjectStageQcFiles.read(c,owner,menu,retained)
                if(file!=null)stamps.putAll(file.expected)
                items.put(historyItem(data,id,entries.getJSONObject(id),archive.value,file?.descriptor))
            }
            require(stable(c,owner,menu,read,stamps))
            return JSONObject().put("supported",true).put("projectId",project).put("stageId",stage).put("index",index)
                .put("history",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
        }
        val file=file(c,owner,menu,data,action=="submit" && slot(data)?.has("submission")!=true)
        if(action=="read")return answer(read,file=file?.descriptor).also {require(stable(c,owner,menu,read,file?.expected?:emptyMap()))}
        if(action=="checkReceipt") {
            val shown=answer(read)
            require(request.getString("token")==shown.getString("token") && shown.getString("status") in setOf("sending","review") && PhoneSync.enabled(c,owner)) {
                "Turn on Sync and review the original QC finding before checking its receipt. No photo or decision is submitted again."
            }
            val operation=requireNotNull(slot(data)).getJSONObject("submission").getString("key");val receipt=prepareReceipt(c,owner,menu,operation)
            require(stable(c,owner,menu,read));DocumentSync.requestReceipt(read.queueKey,operation);runCatching {Edits.schedule(c)}
            DocumentSync.wakeReceipt(c,owner,menu,operation,receipt.getJSONObject("row"));return shown.put("receiptRequested",true)
        }
        val requested=ProjectStageQcSources.selected(project,request.getJSONObject("target"));require(requested.stageId==stage && requested.index==index && permitted(c,owner,menu,read))
        val expected=request.getString("token");val stamps=read.stamps+(file?.expected?:emptyMap())
        if(action=="save") {
            val next=save(read.storage,requested,data,grant,evidence(data,read.queue,grant),expected,request.getJSONObject("values"),file?.descriptor)
            val saved=retain(read.queue,project,stage,index);space(c,next,saved);val writes=linkedMapOf(read.storage to next);if(saved!==read.queue)writes[read.queueKey]=saved
            require(LocalWork.editorTransaction(c,stamps,writes) {permitted(c,owner,menu,read)}) {"The field result, photo or queue changed before save. Earlier observations remain retained."}
            return answer(read,next,saved,if(slot(next)?.has("attachment")==true)file?.descriptor else null)
        }
        if(action=="start" || action=="startFresh") {
            val fresh=action=="startFresh";val evidence=evidence(data,read.queue,grant)
            val next=restart(read.storage,requested,data,grant,evidence,expected,request.getString("restart"),request.getJSONObject("values"),fresh)
            val archiveKey=archiveKey(read.storage,next.archiveId);val prior=LocalWork.editorSnapshot(c,archiveKey);val archive=if(prior.value.length()==0)requireNotNull(next.archive) else prior.value
            confirmArchive(read.storage,next.data,grant,evidence,expected,next.archiveId,archive,fresh)
            val saved=retain(read.queue,project,stage,index);val writes=linkedMapOf(read.storage to next.data)
            if(prior.value.length()==0)writes[archiveKey]=archive;if(saved!==read.queue)writes[read.queueKey]=saved
            space(c,next.data,archive,saved)
            require(LocalWork.editorTransaction(c,stamps+mapOf(archiveKey to prior.stamp),writes) {permitted(c,owner,menu,read)}) {"The current QC review changed. Earlier observations and photographs remain archived."}
            return answer(read,next.data,saved)
        }
        require(action=="submit")
        val next=submit(read.storage,requested,data,grant,expected,request.getString("submission"),read.queue,file?.descriptor)
        if(!next.already) {
            val saved=retain(next.queue,project,stage,index);space(c,next.data,saved)
            require(LocalWork.editorTransaction(c,stamps,mapOf(read.storage to next.data,read.queueKey to saved)) {permitted(c,owner,menu,read)}) {"The field check or photo changed before the finding was queued. The original observations remain saved."}
            runCatching {Edits.schedule(c)};return answer(read,next.data,saved)
        }
        require(stable(c,owner,menu,read));return answer(read,next.data,next.queue)
    }
    private fun list(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        val fields=request.keys().asSequence().toSet();require(fields==setOf("action") || fields==setOf("action","cursor"))
        val raw=if(request.has("cursor"))request.getString("cursor") else "0";require(raw.matches(Regex("0|[1-9][0-9]{0,3}")))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey);val entries=sourceIndex(queue.value)
        val ids=entries.keys().asSequence().sorted().toList();var cursor=raw.toInt();require(cursor in 0..ids.size);var visited=0;val items=JSONArray()
        while(cursor<ids.size && items.length()<4 && visited++<16) {
            val locator=entries.getJSONObject(ids[cursor++]);val project=locator.getString("projectId");val stage=locator.getString("stageId");val index=locator.getInt("index")
            val item=runCatching {
                val read=read(c,owner,menu,project,stage,index);val active=slot(read.data)
                val retained=if(active!=null)active else {
                    val archives=read.data.getJSONObject("archives");require(archives.length() in 1..128)
                    val id=archives.keys().asSequence().sorted().last();archived(read.data,id,archives.getJSONObject(id),LocalWork.editorSnapshot(c,archiveKey(read.storage,id)).value)
                }
                val target=ProjectStageQcSources.target(retained.getJSONObject("target"));require(stable(c,owner,menu,read))
                JSONObject().put("projectId",project).put("stageId",stage).put("index",index).put("stageTitle",target.stageTitle).put("title",target.title)
            }.getOrNull()
            if(item!=null)items.put(item)
        }
        require(EditorRecovery.current(c,owner,menu) && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp)
        return JSONObject().put("supported",true).put("saved",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu))
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ready(row));val target=ProjectStageQcCommands.target(row.getJSONObject("input"))
        val read=read(c,owner,menu,target.projectId,target.stageId,target.index);require(read.queueStamp==queue.stamp)
        val value=original(read.data,row)
        // Missing/corrupt bytes cannot authorize dispatch. The never-attempted
        // review remains explicitly cancellable, retaining all available bytes.
        val file=runCatching {ProjectStageQcFiles.read(c,owner,menu,value,true)}.getOrNull()
        val claim=UUID.randomUUID().toString();val next=claim(read.data,read.queue,operation,claim,read.proof.grant,file?.descriptor)
        require(LocalWork.editorTransaction(c,read.stamps+(file?.expected?:emptyMap()),mapOf(read.storage to next.data,read.queueKey to next.queue)) {
            PhoneSync.enabled(c,owner) && permitted(c,owner,menu,read)
        })
        return if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ProjectStageQcCommands.marked(row))
        val target=ProjectStageQcCommands.target(row.getJSONObject("input"));val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage)
        val data=document(owner,menu,target,before.value);val next=resolve(data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {EditorRecovery.current(c,owner,menu)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("projectId",target.projectId).put("sourceId",target.id)
    }
    fun dispatchable(c:Context,owner:String,menu:String,operation:String,claim:String):Boolean=runCatching {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val target=ProjectStageQcCommands.target(row.getJSONObject("input"));val read=read(c,owner,menu,target.projectId,target.stageId,target.index)
        val value=original(read.data,row);val file=ProjectStageQcFiles.read(c,owner,menu,value);val evidence=evidence(read.data,queue,target,operation)
        authorized(value,read.proof.grant,file?.descriptor) && !evidence.pending && evidence.acknowledgedVersion<target.version && stable(c,owner,menu,read,file?.expected?:emptyMap())
    }.getOrDefault(false)
    fun upload(c:Context,owner:String,menu:String,operation:String,claim:String):SiteUpload? {
        require(dispatchable(c,owner,menu,operation,claim));val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation};val target=ProjectStageQcCommands.target(row.getJSONObject("input"))
        val data=document(owner,menu,target,LocalWork.editorSnapshot(c,key(owner,menu,target)).value);val value=original(data,row)
        return if(value.has("attachment"))ProjectStageQcFiles.upload(c,owner,menu,value) else null
    }
    private data class ReceiptContext(val data:JSONObject,val queue:JSONObject,val target:ProjectStageQcSources.Target,
                                      val storage:String,val queueKey:String,val stamps:Map<String,String>,val access:ProjectScheduleSources.ReadSnapshot)
    private fun receiptContext(c:Context,owner:String,menu:String,operation:String):ReceiptContext {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row));val target=ProjectStageQcCommands.target(row.getJSONObject("input"))
        val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value);val access=ProjectScheduleSources.readProject(c,owner,menu,target.projectId)
        return ReceiptContext(data,queue.value,target,storage,queueKey,mapOf(storage to before.stamp,queueKey to queue.stamp)+access.expected,access)
    }
    private fun receiptCurrent(c:Context,owner:String,menu:String,context:ReceiptContext):Boolean=runCatching {
        EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner) && ProjectScheduleSources.readProject(c,owner,menu,context.target.projectId).expected==context.access.expected
    }.getOrDefault(false)
    fun prepareReceipt(c:Context,owner:String,menu:String,operation:String):JSONObject {
        val context=receiptContext(c,owner,menu,operation);val result=prepareReceipt(context.data,context.queue,operation,context.stamps)
        require(receiptCurrent(c,owner,menu,context));return result
    }
    fun reconcile(c:Context,owner:String,menu:String,operation:String,proof:String,result:JSONObject):JSONObject {
        val context=receiptContext(c,owner,menu,operation);val next=reconcile(context.data,context.queue,operation,proof,result,context.stamps)
        require(receiptCurrent(c,owner,menu,context))
        if(next.acknowledged)require(LocalWork.editorTransaction(c,context.stamps,mapOf(context.storage to next.data,context.queueKey to next.queue)) {receiptCurrent(c,owner,menu,context)}) {
            "The original QC finding changed before its receipt was recorded. All observations and photographs remain retained."
        }
        return JSONObject().put("reconciled",true).put("acknowledged",next.acknowledged).put("projectId",context.target.projectId).put("sourceId",context.target.id)
    }
}
