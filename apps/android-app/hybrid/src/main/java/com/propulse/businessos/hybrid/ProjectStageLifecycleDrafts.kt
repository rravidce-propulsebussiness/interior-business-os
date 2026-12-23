package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID

/** Stage choices, immutable claims and retained history use the existing
 * owner-scoped editor transaction. Saving a selection never creates a command. */
internal object ProjectStageLifecycleDrafts {
    const val UNSENT_REVIEW_MESSAGE="The stage context or an earlier project save needs review. Original stage choices remain saved."
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    fun key(owner:String,menu:String,target:ProjectStageLifecycleSources.Target)="editor:$owner:$menu:project-stage-lifecycle:${target.projectId}:${target.id}"
    fun document(owner:String,menu:String,target:ProjectStageLifecycleSources.Target,stored:JSONObject):JSONObject {
        ProjectStageLifecycleSources.target(target.json())
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) && NativeCallUiPolicy.validConnection(owner.substringAfter(':')) && hash.matches(menu))
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("projectId",target.projectId)
            .put("sourceId",target.id).put("stageId",target.stageId)
        require(stored.opt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu &&
            stored.getString("projectId")==target.projectId && stored.getString("sourceId")==target.id &&
            stored.getString("stageId")==target.stageId)
        return copy(stored)
    }
    private fun belongs(data:JSONObject,target:ProjectStageLifecycleSources.Target)=data.optString("projectId")==target.projectId && data.optString("sourceId")==target.id
    private fun slot(data:JSONObject):JSONObject? {
        if(!data.has("slot"))return null
        val value=data.getJSONObject("slot");val target=ProjectStageLifecycleSources.target(value.getJSONObject("target"))
        require(belongs(data,target) && NativeCallUiPolicy.validConnection(value.optString("epoch")))
        ProjectStageLifecycleCommands.validateValues(value.getJSONObject("values"))
        if(value.has("submission"))value.getJSONObject("submission").let {require(it.optString("phase") in phases && NativeCallUiPolicy.validConnection(it.optString("key")))}
        return value
    }
    private fun acknowledged(data:JSONObject,target:ProjectStageLifecycleSources.Target):Long {
        if(!data.has("acknowledgedVersion"))return 0
        require(ProjectStageLifecycleSources.context(data.getString("acknowledgedContext")))
        val value=data.get("acknowledgedVersion")
        require((value is Int || value is Long) && (value as Number).toLong() in 1..ProjectStageLifecycleSources.MAX_VERSION)
        if(data.getString("acknowledgedContext")!=target.context)return 0
        return (value as Number).toLong()
    }
    fun evidence(data:JSONObject,queue:JSONObject,target:ProjectStageLifecycleSources.Target,exclude:String?=slot(data)?.optJSONObject("submission")?.optString("key")):ProjectStageLifecycleCommands.Evidence {
        val found=ProjectStageLifecycleCommands.evidence(queue,target,exclude)
        return found.copy(acknowledgedVersion=maxOf(found.acknowledgedVersion,acknowledged(data,target)))
    }
    fun token(storage:String,requested:ProjectStageLifecycleSources.Target,data:JSONObject,grant:ProjectStageLifecycleSources.Grant,evidence:ProjectStageLifecycleCommands.Evidence):String {
        require(belongs(data,requested) && belongs(data,grant.target) && storage==key(data.getString("owner"),data.getString("menu"),requested))
        return LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(requested.json())+"\u0000"+
            EditorRecovery.fingerprint(grant.target.json())+"\u0000"+grant.submit+"\u0000"+ProjectStageLifecycleSources.actions.filter {it in grant.actions}.joinToString(",")+"\u0000"+EditorRecovery.fingerprint(slot(data))+"\u0000"+evidence)
    }
    private fun receipt(value:JSONObject):Boolean=runCatching {
        val target=ProjectStageLifecycleSources.target(value.getJSONObject("target"));val submitted=value.getJSONObject("submission")
        submitted.getString("phase")=="done" && ProjectStageLifecycleCommands.receipt(
            ProjectStageLifecycleCommands.derive(target,value.getJSONObject("values")),submitted.getString("key"),submitted.getJSONObject("receipt"))
    }.getOrDefault(false)
    fun canStart(data:JSONObject,requested:ProjectStageLifecycleSources.Target,grant:ProjectStageLifecycleSources.Grant,evidence:ProjectStageLifecycleCommands.Evidence,fresh:Boolean):Boolean=runCatching {
        val original=requireNotNull(slot(data));val target=ProjectStageLifecycleSources.target(original.getJSONObject("target"))
        require(grant.writable && requested==grant.target && ProjectStageLifecycleCommands.same(target,requested) &&
            !evidence.pending && evidence.acknowledgedVersion<=requested.version)
        if(fresh)require(!original.has("submission") && (target.context!=requested.context || target.version<requested.version))
        else require(receipt(original) && (target.context!=requested.context || requested.version>=target.version+1))
        true
    }.getOrDefault(false)
    fun view(storage:String,requested:ProjectStageLifecycleSources.Target,data:JSONObject,grant:ProjectStageLifecycleSources.Grant,evidence:ProjectStageLifecycleCommands.Evidence,seed:JSONObject?=ProjectStageLifecycleSources.seed()):JSONObject {
        val value=slot(data);val target=value?.let {ProjectStageLifecycleSources.target(it.getJSONObject("target"))}?:requested
        val phase=value?.optJSONObject("submission")?.getString("phase")?:"draft"
        val conflict=requested!=grant.target || target!=requested || !grant.writable || evidence.pending || evidence.acknowledgedVersion>requested.version
        val start=seed!=null && canStart(data,requested,grant,evidence,false)
        val fresh=seed!=null && canStart(data,requested,grant,evidence,true)
        val message=when {
            evidence.pending -> "An earlier project save needs confirmation. This stage choice remains saved for review."
            fresh -> "This unsent choice belongs to an earlier stage context. Review it before explicitly starting from the current stage."
            conflict -> "Stage scope, revision or permission changed. The original choice remains saved for comparison."
            phase in setOf("sending","review") -> "Delivery needs review. Check the original saved receipt; this action will not be submitted again."
            phase=="pending" -> "This stage action is queued. The original choice remains saved until confirmation."
            phase=="done" -> "This stage action was acknowledged. Review the current stage before starting another choice."
            else -> ""
        }
        return JSONObject().put("supported",true).put("projectId",requested.projectId).put("token",token(storage,requested,data,grant,evidence))
            .put("target",target.publicJson()).put("currentTarget",grant.target.publicJson())
            .put("values",value?.getJSONObject("values")?:JSONObject.NULL).put("currentValues",seed?:JSONObject.NULL)
            .put("actions",JSONArray(ProjectStageLifecycleSources.actions.filter {it in grant.actions}))
            .put("conflict",conflict).put("status",phase).put("message",message).put("canStartCurrent",start).put("canStartFresh",fresh)
    }
    fun save(storage:String,requested:ProjectStageLifecycleSources.Target,data:JSONObject,grant:ProjectStageLifecycleSources.Grant,evidence:ProjectStageLifecycleCommands.Evidence,expected:String,values:JSONObject):JSONObject {
        val checked=view(storage,requested,data,grant,evidence)
        require(expected==checked.getString("token") && !checked.getBoolean("conflict") && checked.getString("status")=="draft") {
            "This stage choice changed or is held. Earlier stage choices remain saved."
        }
        ProjectStageLifecycleCommands.validateValues(values)
        return copy(data).put("slot",JSONObject().put("target",requested.json()).put("values",copy(values)).put("epoch",UUID.randomUUID().toString()))
    }
    private fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        require(hash.matches(id) && archive.opt("format")==1)
        for(field in listOf("owner","menu","projectId","sourceId"))require(archive.getString(field)==data.getString(field))
        val fingerprint=meta.getString("fingerprint");require(hash.matches(fingerprint) && archive.getString("fingerprint")==fingerprint)
        val parser=JSONTokener(archive.getString("raw"));val value=parser.nextValue()
        require(value is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(value)==fingerprint)
        val target=ProjectStageLifecycleSources.target(value.getJSONObject("target"))
        require(id==LocalWork.digest(key(data.getString("owner"),data.getString("menu"),target)+"\u0000"+fingerprint))
        slot(copy(data).put("slot",value))
        require(ProjectStageLifecycleSources.version(meta.opt("version")) && meta.getLong("version")==target.version && meta.getString("title")==target.title && meta.getString("context")==target.context)
        when(meta.getString("status")) {
            "draft" -> require(!value.has("submission"))
            "done" -> require(receipt(value))
            "cancelled" -> ProjectStageLifecycleCancellation.verifyArchive(data,value,archive)
            else -> error("Unknown saved stage history")
        }
        return value
    }
    fun historyItem(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        val value=archived(data,id,meta,archive);val target=ProjectStageLifecycleSources.target(value.getJSONObject("target"))
        return JSONObject().put("id",id).put("status",meta.getString("status"))
            .put("target",target.publicJson()).put("values",value.getJSONObject("values"))
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    fun restart(storage:String,requested:ProjectStageLifecycleSources.Target,data:JSONObject,grant:ProjectStageLifecycleSources.Grant,evidence:ProjectStageLifecycleCommands.Evidence,
                expected:String,request:String,values:JSONObject,seed:JSONObject,fresh:Boolean):Restart {
        require(NativeCallUiPolicy.validConnection(request) && grant.writable && requested==grant.target && !evidence.pending && evidence.acknowledgedVersion<=requested.version)
        ProjectStageLifecycleCommands.validateValues(values);ProjectStageLifecycleCommands.validateValues(seed)
        require(seed.getString("action").isEmpty() && EditorRecovery.fingerprint(values)==EditorRecovery.fingerprint(seed)) {"Review the current stage and choose a new action; earlier choices remain saved."}
        val original=requireNotNull(slot(data));val mode=if(fresh)"fresh" else "acknowledged"
        val prior=original.optJSONObject("restart")
        if(prior?.optString("request")==request) {
            require(prior.getString("mode")==mode && prior.getString("sourceToken")==expected && prior.getString("epoch")==original.getString("epoch") &&
                prior.getString("seed")==EditorRecovery.fingerprint(seed) && !original.has("submission") &&
                ProjectStageLifecycleSources.target(original.getJSONObject("target"))==requested && EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(seed))
            return Restart(data,prior.getString("archive"),null,true)
        }
        require(canStart(data,requested,grant,evidence,fresh) && expected==token(storage,requested,data,grant,evidence)) {
            "Only the reviewed earlier copy can start from the current stage context. Pending or uncertain saves remain held."
        }
        val fingerprint=EditorRecovery.fingerprint(original);val archiveId=LocalWork.digest(storage+"\u0000"+fingerprint)
        val archive=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",original.toString())
        for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
        val next=copy(data);val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(archiveId)) {"Earlier stage history storage is full. No saved copy was removed."}
        val oldTarget=ProjectStageLifecycleSources.target(original.getJSONObject("target"))
        history.put(archiveId,JSONObject().put("fingerprint",fingerprint).put("version",oldTarget.version).put("title",oldTarget.title).put("context",oldTarget.context).put("status",if(fresh)"draft" else "done"))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("target",requested.json()).put("values",copy(seed)).put("epoch",epoch)
            .put("restart",JSONObject().put("mode",mode).put("request",request).put("sourceToken",expected).put("epoch",epoch)
                .put("archive",archiveId).put("seed",EditorRecovery.fingerprint(seed))))
        return Restart(next,archiveId,archive)
    }
    fun confirmArchive(storage:String,requested:ProjectStageLifecycleSources.Target,data:JSONObject,grant:ProjectStageLifecycleSources.Grant,evidence:ProjectStageLifecycleCommands.Evidence,
                       expected:String,id:String,archive:JSONObject,fresh:Boolean) {
        val meta=data.getJSONObject("archives").getJSONObject(id);val original=archived(data,id,meta,archive)
        require(meta.getString("status")==if(fresh)"draft" else "done")
        val before=copy(data).put("slot",original)
        require(canStart(before,requested,grant,evidence,fresh) && expected==token(storage,requested,before,grant,evidence))
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,requested:ProjectStageLifecycleSources.Target,data:JSONObject,grant:ProjectStageLifecycleSources.Grant,expected:String,operation:String,queue:JSONObject):Submission {
        require(NativeCallUiPolicy.validConnection(operation))
        require(!ProjectStageLifecycleCancellation.retired(queue,operation)) {"This submission was cancelled before dispatch. Review the current stage before making a new choice."}
        val value=requireNotNull(slot(data));val previous=value.optJSONObject("submission");val all=rows(queue.optJSONArray("rows"))
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected && previous.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")))
            val row=all.singleOrNull {it.optString("key")==operation}
            require(row!=null || previous.getString("phase")=="done")
            if(row!=null) {require(row.optString("state")==previous.getString("phase"));original(data,row)}
            return Submission(data,queue,row?:JSONObject(),true)
        }
        val checked=view(storage,requested,data,grant,evidence(data,queue,requested))
        require(expected==checked.getString("token") && !checked.getBoolean("conflict") && checked.getString("status")=="draft")
        require(all.size<250 && all.none {it.optString("key")==operation})
        val values=value.getJSONObject("values");require(values.getString("action") in grant.actions);val input=ProjectStageLifecycleCommands.derive(requested,values);val fingerprint=EditorRecovery.fingerprint(values)
        val row=JSONObject().put("key",operation).put("kind","site").put("state","pending").put("created",System.currentTimeMillis())
            .put("label","Stage action · ${requested.title}").put("input",input)
            .put("projectStageLifecycle",JSONObject().put("format",1).put("sourceId",requested.id).put("epoch",value.getString("epoch")))
        val next=copy(data)
        next.getJSONObject("slot").put("submission",JSONObject().put("key",operation).put("phase","pending").put("sourceToken",expected).put("fingerprint",fingerprint))
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(all+row))
        require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    private fun protectedRow(row:JSONObject):Boolean=ProjectStageLifecycleCommands.marked(row) && ProjectStageLifecycleCommands.lifecycle(row) &&
        !row.has("recovery") && NativeCallUiPolicy.validConnection(row.optString("key")) && row.optJSONObject("input")?.let(ProjectStageLifecycleCommands::valid)==true &&
        row.optJSONObject("projectStageLifecycle")?.let {it.opt("format")==1 && NativeCallUiPolicy.validConnection(it.optString("epoch")) && it.optString("sourceId")==ProjectStageLifecycleCommands.target(row.getJSONObject("input")).id}==true
    fun ready(row:JSONObject):Boolean=protectedRow(row) && row.optString("state")=="pending"
    fun receiptReady(row:JSONObject):Boolean=protectedRow(row) && row.optString("state") in setOf("sending","review") &&
        row.getJSONObject("projectStageLifecycle").opt("receiptVersion")==1
    private fun original(data:JSONObject,row:JSONObject):JSONObject {
        require(ProjectStageLifecycleCommands.lifecycle(row) && ProjectStageLifecycleCommands.valid(row.getJSONObject("input")))
        val value=requireNotNull(slot(data));val target=ProjectStageLifecycleSources.target(value.getJSONObject("target"))
        val submission=value.getJSONObject("submission");val marker=row.getJSONObject("projectStageLifecycle")
        require(marker.opt("format")==1 && marker.getString("sourceId")==target.id && marker.getString("epoch")==value.getString("epoch") &&
            submission.getString("key")==row.getString("key") && submission.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            EditorRecovery.fingerprint(ProjectStageLifecycleCommands.derive(target,value.getJSONObject("values")))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        if(marker.has("receiptVersion") || submission.has("receiptVersion"))require(marker.opt("receiptVersion")==1 && submission.opt("receiptVersion")==1)
        return value
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:ProjectStageLifecycleSources.Grant):Transition {
        require(NativeCallUiPolicy.validConnection(claim))
        require(!ProjectStageLifecycleCancellation.retired(queue,operation))
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(ready(row));val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="pending")
        val target=ProjectStageLifecycleCommands.target(row.getJSONObject("input"));val evidence=evidence(data,queue,target,operation)
        val held=!grant.writable || grant.target!=target || value.getJSONObject("values").getString("action") !in grant.actions || evidence.pending || evidence.acknowledgedVersion>target.version
        val phase=if(held)"review" else "sending"
        row.put("state",phase)
        if(held)row.put("error",UNSENT_REVIEW_MESSAGE) else row.put("claim",claim)
        if(!held) {
            row.getJSONObject("projectStageLifecycle").put("receiptVersion",1)
            value.getJSONObject("submission").put("receiptVersion",1)
        }
        value.getJSONObject("submission").put("phase",phase);saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,!held)
    }
    fun resolve(data:JSONObject,queue:JSONObject,operation:String,claim:String,result:JSONObject):Transition {
        require(NativeCallUiPolicy.validConnection(claim))
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(row.optString("state")=="sending" && row.optString("claim")==claim)
        val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="sending")
        return finish(next,saved,row,value,result)
    }
    private fun finish(next:JSONObject,saved:JSONObject,row:JSONObject,value:JSONObject,result:JSONObject):Transition {
        val target=ProjectStageLifecycleCommands.target(row.getJSONObject("input"))
        val confirmed=ProjectStageLifecycleCommands.receipt(row.getJSONObject("input"),row.getString("key"),result)
        val phase=if(confirmed)"done" else "review"
        row.remove("claim");row.put("state",phase);value.getJSONObject("submission").put("phase",phase)
        if(confirmed) {
            row.remove("error")
            row.put("remote",target.id).put("acknowledgedVersion",target.version+1).put("receipt",copy(result))
            value.getJSONObject("submission").put("acknowledgedVersion",target.version+1).put("receipt",copy(result))
            next.put("acknowledgedVersion",maxOf(acknowledged(next,target),target.version+1)).put("acknowledgedContext",target.context)
        } else row.put("error",result.optString("message").take(240).ifBlank {"Delivery unconfirmed. Review the original receipt before another submission."})
        saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,acknowledged=confirmed)
    }
    /** Read-only preparation binds the exact retained source and all current
     * read grants. It never claims, rearms or advances a queued operation. */
    fun prepareReceipt(data:JSONObject,queue:JSONObject,operation:String,stamps:Map<String,String>):JSONObject {
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation}
        require(receiptReady(row)) {"This earlier save has no recorded receipt lookup. Its original inputs remain held."}
        val value=original(data,row);require(value.getJSONObject("submission").optString("phase")==row.optString("state"))
        val target=ProjectStageLifecycleCommands.target(row.getJSONObject("input"));val owner=data.getString("owner");val menu=data.getString("menu")
        document(owner,menu,target,data)
        val base="editor:$owner:$menu:quotation-options"
        require(stamps.keys==setOf(key(owner,menu,target),EditorRecovery.store(owner,menu),"$base:module:projects","$base:module:${ProjectWorkspaces.PREFIX}${target.projectId}") &&
            stamps.values.all(hash::matches))
        val expected=JSONObject();for((id,stamp) in stamps)expected.put(id,stamp)
        val proof=LocalWork.digest("project-stage-lifecycle-receipt-v1\u0000"+owner+"\u0000"+menu+"\u0000"+operation+"\u0000"+
            EditorRecovery.fingerprint(value)+"\u0000"+EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(expected))
        return JSONObject().put("row",copy(row)).put("receiptProof",proof)
    }
    fun reconcile(data:JSONObject,queue:JSONObject,operation:String,proof:String,result:JSONObject,stamps:Map<String,String>):Transition {
        val prepared=prepareReceipt(data,queue,operation,stamps)
        require(hash.matches(proof) && prepared.getString("receiptProof")==proof) {"The saved copy or project access changed during receipt review. Original inputs remain held."}
        val prior=prepared.getJSONObject("row")
        // A missing, malformed or wrong receipt must leave even the original
        // sending/review phase and stamps unchanged.
        if(!ProjectStageLifecycleCommands.receipt(prior.getJSONObject("input"),prior.getString("key"),result))return Transition(data,queue,prior)
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        return finish(next,saved,row,original(next,row),result)
    }
    private fun space(c:Context,vararg values:JSONObject)=require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {
        "More phone storage is needed to preserve both stage choices. No saved copy was removed."
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        val target=ProjectStageLifecycleSources.selected(request.getString("projectId"),request.getJSONObject("target"));val action=request.getString("action")
        require(ProjectStageLifecycleSources.route(page,target.projectId,action))
        val extra=when(action) {
            "read" -> emptySet()
            "history" -> if(request.has("cursor"))setOf("cursor") else emptySet()
            "save" -> setOf("token","values")
            "submit" -> setOf("token","submission")
            "start","startFresh" -> setOf("token","restart","values")
            "checkReceipt" -> setOf("token")
            else -> error("Unknown stage choice action")
        }
        require(request.keys().asSequence().toSet()==setOf("action","projectId","target")+extra)
        val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val proof=ProjectStageLifecycleSources.read(c,owner,menu,target.projectId,target.id)
        val access=proof.grant;val evidence=evidence(data,queue.value,target)
        val seed=ProjectStageLifecycleSources.seed()
        fun permitted():Boolean {
            val current=ProjectStageLifecycleSources.read(c,owner,menu,target.projectId,target.id)
            return current.grant==access && current.expected==proof.expected
        }
        fun answer(next:JSONObject)=view(storage,target,next,access,evidence(next,queue.value,target),seed)
        if(action=="read")return answer(data).also {require(permitted())}
        if(action=="checkReceipt") {
            val shown=answer(data)
            require(request.getString("token")==shown.getString("token") && shown.getString("status") in setOf("sending","review") && PhoneSync.enabled(c,owner)) {
                "Turn on Sync and reopen the original saved choice to check its receipt. No action was submitted again."
            }
            val operation=requireNotNull(slot(data)).getJSONObject("submission").getString("key")
            val receipt=prepareReceipt(c,owner,menu,operation)
            require(permitted())
            DocumentSync.requestReceipt(queueKey,operation)
            runCatching {Edits.schedule(c)}
            DocumentSync.wakeReceipt(c,owner,menu,operation,receipt.getJSONObject("row"))
            return shown.put("receiptRequested",true)
        }
        if(action=="history") {
            val entries=data.optJSONObject("archives")?:JSONObject();val ids=entries.keys().asSequence().sorted().toList()
            val cursor=request.optString("cursor").ifEmpty {"0"}.toInt();require(cursor in 0..ids.size)
            val items=JSONArray();var last=cursor
            while(last<ids.size && items.length()<4) {
                val id=ids[last];require(hash.matches(id));items.put(historyItem(data,id,entries.getJSONObject(id),LocalWork.editorSnapshot(c,archiveKey(storage,id)).value));last++
            }
            require(permitted())
            return answer(data).put("history",JSONObject().put("items",items).put("next",if(last<ids.size)last.toString() else JSONObject.NULL))
        }
        require(action in setOf("save","submit","start","startFresh") && permitted())
        val expected=request.getString("token")
        val stamps=(mapOf(storage to before.stamp,queueKey to queue.stamp)+proof.expected)
        if(action=="save") {
            val next=save(storage,target,data,access,evidence,expected,request.getJSONObject("values"));space(c,next)
            require(LocalWork.editorTransaction(c,stamps,mapOf(storage to next),::permitted)) {"The stage draft changed before save. Earlier inputs remain retained."}
            return answer(next)
        }
        if(action=="start" || action=="startFresh") {
            val fresh=action=="startFresh"
            val next=restart(storage,target,data,access,evidence,expected,request.getString("restart"),request.getJSONObject("values"),requireNotNull(seed),fresh)
            val archiveId=archiveKey(storage,next.archiveId);val prior=LocalWork.editorSnapshot(c,archiveId)
            val archive=if(prior.value.length()==0)requireNotNull(next.archive) else prior.value
            confirmArchive(storage,target,next.data,access,evidence,expected,next.archiveId,archive,fresh)
            val writes=linkedMapOf(storage to next.data);if(prior.value.length()==0)writes[archiveId]=archive
            space(c,next.data,archive)
            require(LocalWork.editorTransaction(c,stamps+mapOf(archiveId to prior.stamp),writes,::permitted)) {"The saved stage context changed before restart. Earlier copies remain saved."}
            return answer(next.data)
        }
        val next=submit(storage,target,data,access,expected,request.getString("submission"),queue.value)
        if(!next.already) {
            space(c,next.data,next.queue)
            require(LocalWork.editorTransaction(c,stamps,mapOf(storage to next.data,queueKey to next.queue),::permitted)) {"The stage context changed before submission committed. Original inputs remain saved."}
            runCatching {Edits.schedule(c)}
        }
        return view(storage,target,next.data,access,evidence(next.data,next.queue,target))
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ready(row))
        val target=ProjectStageLifecycleCommands.target(row.getJSONObject("input"));val storage=key(owner,menu,target)
        val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val proof=ProjectStageLifecycleSources.read(c,owner,menu,target.projectId,target.id);val claim=UUID.randomUUID().toString()
        val next=claim(data,queue.value,operation,claim,proof.grant)
        require(LocalWork.editorTransaction(c,(mapOf(storage to before.stamp,queueKey to queue.stamp)+proof.expected),mapOf(storage to next.data,queueKey to next.queue)) {
            val current=ProjectStageLifecycleSources.read(c,owner,menu,target.projectId,target.id);PhoneSync.enabled(c,owner) && current.grant==proof.grant && current.expected==proof.expected
        })
        return if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation}
        require(ProjectStageLifecycleCommands.marked(row));val target=ProjectStageLifecycleCommands.target(row.getJSONObject("input"));val storage=key(owner,menu,target)
        val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val next=resolve(data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {EditorRecovery.current(c,owner,menu)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("projectId",target.projectId).put("sourceId",target.id)
    }
    /** Every network dispatch rechecks the retained sending claim and current
     * grant. A failed check holds the original instead of rearming it. */
    fun dispatchable(c:Context,owner:String,menu:String,operation:String,claim:String):Boolean=runCatching {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner))
        val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation}
        require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val target=ProjectStageLifecycleCommands.target(row.getJSONObject("input"))
        val data=document(owner,menu,target,LocalWork.editorSnapshot(c,key(owner,menu,target)).value)
        val value=original(data,row);val proof=ProjectStageLifecycleSources.read(c,owner,menu,target.projectId,target.id)
        val evidence=evidence(data,queue,target,operation)
        proof.grant.writable && proof.grant.target==target && value.getJSONObject("values").getString("action") in proof.grant.actions &&
            !evidence.pending && evidence.acknowledgedVersion<=target.version
    }.getOrDefault(false)
    private data class ReceiptContext(val data:JSONObject,val queue:JSONObject,val target:ProjectStageLifecycleSources.Target,
                                      val storage:String,val queueKey:String,val stamps:Map<String,String>,val access:ProjectScheduleSources.ReadSnapshot)
    private fun receiptContext(c:Context,owner:String,menu:String,operation:String):ReceiptContext {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row))
        val target=ProjectStageLifecycleCommands.target(row.getJSONObject("input"));val storage=key(owner,menu,target)
        val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val access=ProjectScheduleSources.readProject(c,owner,menu,target.projectId)
        return ReceiptContext(data,queue.value,target,storage,queueKey,mapOf(storage to before.stamp,queueKey to queue.stamp)+access.expected,access)
    }
    private fun receiptCurrent(c:Context,owner:String,menu:String,context:ReceiptContext):Boolean=runCatching {
        PhoneSync.enabled(c,owner) && EditorRecovery.current(c,owner,menu) &&
            ProjectScheduleSources.readProject(c,owner,menu,context.target.projectId).expected==context.access.expected
    }.getOrDefault(false)
    fun prepareReceipt(c:Context,owner:String,menu:String,operation:String):JSONObject {
        val context=receiptContext(c,owner,menu,operation)
        val result=prepareReceipt(context.data,context.queue,operation,context.stamps)
        require(receiptCurrent(c,owner,menu,context))
        return result
    }
    fun reconcile(c:Context,owner:String,menu:String,operation:String,proof:String,result:JSONObject):JSONObject {
        val context=receiptContext(c,owner,menu,operation)
        val next=reconcile(context.data,context.queue,operation,proof,result,context.stamps)
        require(receiptCurrent(c,owner,menu,context))
        if(next.acknowledged)require(LocalWork.editorTransaction(c,context.stamps,mapOf(context.storage to next.data,context.queueKey to next.queue)) {
            receiptCurrent(c,owner,menu,context)
        }) {"The original stage action changed before its receipt was recorded. All copies remain retained."}
        return JSONObject().put("reconciled",true).put("acknowledged",next.acknowledged).put("projectId",context.target.projectId).put("sourceId",context.target.id)
    }
}
