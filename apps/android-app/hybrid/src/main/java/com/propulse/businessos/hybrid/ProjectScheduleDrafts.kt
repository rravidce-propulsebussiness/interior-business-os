package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID

/** Planning inputs, immutable claims and retained history use the existing
 * owner-scoped editor transaction. Saving raw text never creates a command. */
internal object ProjectScheduleDrafts {
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    fun key(owner:String,menu:String,target:ProjectScheduleSources.Target)="editor:$owner:$menu:project-schedule:${target.projectId}:${target.id}"
    fun document(owner:String,menu:String,target:ProjectScheduleSources.Target,stored:JSONObject):JSONObject {
        ProjectScheduleSources.target(target.json())
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) && NativeCallUiPolicy.validConnection(owner.substringAfter(':')) && hash.matches(menu))
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("projectId",target.projectId)
            .put("sourceId",target.id).put("stageId",target.stageId).put("kind",target.kind).put("index",target.index)
        require(stored.opt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu &&
            stored.getString("projectId")==target.projectId && stored.getString("sourceId")==target.id &&
            stored.getString("stageId")==target.stageId && stored.getString("kind")==target.kind && stored.opt("index")==target.index)
        return copy(stored)
    }
    private fun belongs(data:JSONObject,target:ProjectScheduleSources.Target)=data.optString("projectId")==target.projectId && data.optString("sourceId")==target.id
    private fun slot(data:JSONObject):JSONObject? {
        if(!data.has("slot"))return null
        val value=data.getJSONObject("slot");val target=ProjectScheduleSources.target(value.getJSONObject("target"))
        require(belongs(data,target) && NativeCallUiPolicy.validConnection(value.optString("epoch")))
        ProjectScheduleCommands.validateValues(value.getJSONObject("values"))
        if(value.has("submission"))value.getJSONObject("submission").let {require(it.optString("phase") in phases && NativeCallUiPolicy.validConnection(it.optString("key")))}
        return value
    }
    private fun acknowledged(data:JSONObject):Long {
        if(!data.has("acknowledgedVersion"))return 0
        val value=data.get("acknowledgedVersion")
        require((value is Int || value is Long) && (value as Number).toLong() in 1..ProjectScheduleSources.MAX_VERSION)
        return (value as Number).toLong()
    }
    fun evidence(data:JSONObject,queue:JSONObject,target:ProjectScheduleSources.Target,exclude:String?=slot(data)?.optJSONObject("submission")?.optString("key")):ProjectScheduleCommands.Evidence {
        val found=ProjectScheduleCommands.evidence(queue,target,exclude)
        return found.copy(acknowledgedVersion=maxOf(found.acknowledgedVersion,acknowledged(data)))
    }
    fun token(storage:String,requested:ProjectScheduleSources.Target,data:JSONObject,grant:ProjectScheduleSources.Grant,evidence:ProjectScheduleCommands.Evidence):String {
        require(belongs(data,requested) && belongs(data,grant.target) && storage==key(data.getString("owner"),data.getString("menu"),requested))
        return LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(requested.json())+"\u0000"+
            EditorRecovery.fingerprint(grant.target.json())+"\u0000"+grant.submit+"\u0000"+EditorRecovery.fingerprint(slot(data))+"\u0000"+evidence)
    }
    private fun receipt(value:JSONObject):Boolean=runCatching {
        val target=ProjectScheduleSources.target(value.getJSONObject("target"));val submitted=value.getJSONObject("submission")
        require(submitted.getString("phase")=="done" && acknowledged(submitted)==target.version+1);true
    }.getOrDefault(false)
    fun canStart(data:JSONObject,requested:ProjectScheduleSources.Target,grant:ProjectScheduleSources.Grant,evidence:ProjectScheduleCommands.Evidence,fresh:Boolean):Boolean=runCatching {
        val original=requireNotNull(slot(data));val target=ProjectScheduleSources.target(original.getJSONObject("target"))
        require(grant.writable && requested==grant.target && requested.version>0 && ProjectScheduleCommands.same(target,requested) && target.title==requested.title &&
            !evidence.pending && evidence.acknowledgedVersion<=requested.version)
        if(fresh)require(!original.has("submission") && target.version<requested.version)
        else require(receipt(original) && requested.version>=acknowledged(original.getJSONObject("submission")))
        true
    }.getOrDefault(false)
    fun view(storage:String,requested:ProjectScheduleSources.Target,data:JSONObject,grant:ProjectScheduleSources.Grant,evidence:ProjectScheduleCommands.Evidence,seed:JSONObject?=null):JSONObject {
        val value=slot(data);val target=value?.let {ProjectScheduleSources.target(it.getJSONObject("target"))}?:requested
        val phase=value?.optJSONObject("submission")?.getString("phase")?:"draft"
        val conflict=requested!=grant.target || target!=requested || !grant.writable || evidence.pending || evidence.acknowledgedVersion>requested.version
        val start=seed!=null && canStart(data,requested,grant,evidence,false)
        val fresh=seed!=null && canStart(data,requested,grant,evidence,true)
        val message=when {
            target.title!=grant.target.title -> "This item's title changed. The original dates and note remain saved under their original title; they cannot be applied to the renamed item."
            evidence.pending -> "An earlier project save needs confirmation. These dates and note remain saved for review."
            fresh -> "These unsent dates belong to an earlier schedule version. Review them before explicitly starting from the current saved dates."
            conflict -> "Planning permission or the saved schedule changed. Earlier dates and notes remain retained for comparison."
            phase in setOf("sending","review") -> "Delivery needs review. Check the online dates before another submission; the original inputs remain saved."
            phase=="pending" -> "These dates are pending confirmation. The original inputs remain saved."
            phase=="done" -> "These dates were acknowledged. Review the current saved schedule before starting a new edit."
            else -> ""
        }
        return JSONObject().put("supported",true).put("token",token(storage,requested,data,grant,evidence))
            .put("target",target.json()).put("currentTarget",grant.target.json()).put("version",target.version).put("currentVersion",grant.target.version)
            .put("values",value?.getJSONObject("values")?:JSONObject.NULL).put("currentValues",seed?:JSONObject.NULL)
            .put("conflict",conflict).put("status",phase).put("message",message).put("canStartCurrent",start).put("canStartFresh",fresh)
    }
    fun save(storage:String,requested:ProjectScheduleSources.Target,data:JSONObject,grant:ProjectScheduleSources.Grant,evidence:ProjectScheduleCommands.Evidence,expected:String,values:JSONObject):JSONObject {
        val checked=view(storage,requested,data,grant,evidence)
        require(expected==checked.getString("token") && !checked.getBoolean("conflict") && checked.getString("status")=="draft") {
            "This planning form changed or is held. Earlier dates and notes remain saved."
        }
        ProjectScheduleCommands.validateValues(values)
        return copy(data).put("slot",JSONObject().put("target",requested.json()).put("values",copy(values)).put("epoch",UUID.randomUUID().toString()))
    }
    private fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        require(hash.matches(id) && archive.opt("format")==1)
        for(field in listOf("owner","menu","projectId","sourceId"))require(archive.getString(field)==data.getString(field))
        val fingerprint=meta.getString("fingerprint");require(hash.matches(fingerprint) && archive.getString("fingerprint")==fingerprint)
        val parser=JSONTokener(archive.getString("raw"));val value=parser.nextValue()
        require(value is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(value)==fingerprint)
        val target=ProjectScheduleSources.target(value.getJSONObject("target"))
        require(id==LocalWork.digest(key(data.getString("owner"),data.getString("menu"),target)+"\u0000"+fingerprint))
        slot(copy(data).put("slot",value))
        require(ProjectScheduleSources.version(meta.opt("version")) && meta.getLong("version")==target.version && meta.getString("title")==target.title)
        when(meta.getString("status")) {
            "draft" -> require(!value.has("submission"))
            "done" -> require(receipt(value))
            else -> error("Unknown saved planning history")
        }
        return value
    }
    fun historyItem(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        val value=archived(data,id,meta,archive);val target=ProjectScheduleSources.target(value.getJSONObject("target"))
        return JSONObject().put("id",id).put("version",target.version).put("status",meta.getString("status"))
            .put("target",target.json()).put("values",value.getJSONObject("values"))
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    fun restart(storage:String,requested:ProjectScheduleSources.Target,data:JSONObject,grant:ProjectScheduleSources.Grant,evidence:ProjectScheduleCommands.Evidence,
                expected:String,request:String,values:JSONObject,seed:JSONObject,fresh:Boolean):Restart {
        require(NativeCallUiPolicy.validConnection(request) && grant.writable && requested==grant.target && requested.version>0 && !evidence.pending && evidence.acknowledgedVersion<=requested.version)
        ProjectScheduleCommands.validateValues(values);ProjectScheduleCommands.validateValues(seed)
        require(EditorRecovery.fingerprint(values)==EditorRecovery.fingerprint(seed)) {"The current saved dates changed. Reopen to compare; earlier inputs remain saved."}
        val original=requireNotNull(slot(data));val mode=if(fresh)"fresh" else "acknowledged"
        val prior=original.optJSONObject("restart")
        if(prior?.optString("request")==request) {
            require(prior.getString("mode")==mode && prior.getString("sourceToken")==expected && prior.getString("epoch")==original.getString("epoch") &&
                prior.getString("seed")==EditorRecovery.fingerprint(seed) && !original.has("submission") &&
                ProjectScheduleSources.target(original.getJSONObject("target"))==requested && EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(seed))
            return Restart(data,prior.getString("archive"),null,true)
        }
        require(canStart(data,requested,grant,evidence,fresh) && expected==token(storage,requested,data,grant,evidence)) {
            "Only the reviewed earlier copy can start from the current dates. Pending or uncertain saves remain held."
        }
        val fingerprint=EditorRecovery.fingerprint(original);val archiveId=LocalWork.digest(storage+"\u0000"+fingerprint)
        val archive=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",original.toString())
        for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
        val next=copy(data);val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(archiveId)) {"Earlier planning storage is full. No saved copy was removed."}
        val oldTarget=ProjectScheduleSources.target(original.getJSONObject("target"))
        history.put(archiveId,JSONObject().put("fingerprint",fingerprint).put("version",oldTarget.version).put("title",oldTarget.title).put("status",if(fresh)"draft" else "done"))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("target",requested.json()).put("values",copy(seed)).put("epoch",epoch)
            .put("restart",JSONObject().put("mode",mode).put("request",request).put("sourceToken",expected).put("epoch",epoch)
                .put("archive",archiveId).put("seed",EditorRecovery.fingerprint(seed))))
        return Restart(next,archiveId,archive)
    }
    fun confirmArchive(storage:String,requested:ProjectScheduleSources.Target,data:JSONObject,grant:ProjectScheduleSources.Grant,evidence:ProjectScheduleCommands.Evidence,
                       expected:String,id:String,archive:JSONObject,fresh:Boolean) {
        val meta=data.getJSONObject("archives").getJSONObject(id);val original=archived(data,id,meta,archive)
        require(meta.getString("status")==if(fresh)"draft" else "done")
        val before=copy(data).put("slot",original)
        require(canStart(before,requested,grant,evidence,fresh) && expected==token(storage,requested,before,grant,evidence))
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,requested:ProjectScheduleSources.Target,data:JSONObject,grant:ProjectScheduleSources.Grant,expected:String,operation:String,queue:JSONObject):Submission {
        require(NativeCallUiPolicy.validConnection(operation))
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
        val values=value.getJSONObject("values");val input=ProjectScheduleCommands.derive(requested,values);val fingerprint=EditorRecovery.fingerprint(values)
        val row=JSONObject().put("key",operation).put("kind","site").put("state","pending").put("created",System.currentTimeMillis())
            .put("label","Work dates · ${requested.title}").put("input",input)
            .put("projectSchedule",JSONObject().put("format",1).put("sourceId",requested.id).put("epoch",value.getString("epoch")))
        val next=copy(data)
        next.getJSONObject("slot").put("submission",JSONObject().put("key",operation).put("phase","pending").put("sourceToken",expected).put("fingerprint",fingerprint))
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(all+row))
        require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    private fun protectedRow(row:JSONObject):Boolean=ProjectScheduleCommands.marked(row) && ProjectScheduleCommands.schedule(row) &&
        !row.has("recovery") && NativeCallUiPolicy.validConnection(row.optString("key")) && row.optJSONObject("input")?.let(ProjectScheduleCommands::valid)==true &&
        row.optJSONObject("projectSchedule")?.let {it.opt("format")==1 && NativeCallUiPolicy.validConnection(it.optString("epoch")) && it.optString("sourceId")==ProjectScheduleCommands.target(row.getJSONObject("input")).id}==true
    fun ready(row:JSONObject):Boolean=protectedRow(row) && row.optString("state")=="pending"
    fun receiptReady(row:JSONObject):Boolean=protectedRow(row) && row.optString("state") in setOf("sending","review") &&
        row.getJSONObject("projectSchedule").opt("receiptVersion")==1
    private fun original(data:JSONObject,row:JSONObject):JSONObject {
        require(ProjectScheduleCommands.schedule(row) && ProjectScheduleCommands.valid(row.getJSONObject("input")))
        val value=requireNotNull(slot(data));val target=ProjectScheduleSources.target(value.getJSONObject("target"))
        val submission=value.getJSONObject("submission");val marker=row.getJSONObject("projectSchedule")
        require(marker.opt("format")==1 && marker.getString("sourceId")==target.id && marker.getString("epoch")==value.getString("epoch") &&
            submission.getString("key")==row.getString("key") && submission.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            EditorRecovery.fingerprint(ProjectScheduleCommands.derive(target,value.getJSONObject("values")))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        if(marker.has("receiptVersion") || submission.has("receiptVersion"))require(marker.opt("receiptVersion")==1 && submission.opt("receiptVersion")==1)
        return value
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:ProjectScheduleSources.Grant):Transition {
        require(NativeCallUiPolicy.validConnection(claim))
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(ready(row));val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="pending")
        val target=ProjectScheduleCommands.target(row.getJSONObject("input"));val evidence=evidence(data,queue,target,operation)
        val held=!grant.writable || grant.target!=target || evidence.pending || evidence.acknowledgedVersion>target.version
        val phase=if(held)"review" else "sending"
        row.put("state",phase)
        if(held)row.put("error","The planning source or an earlier project save needs review. Original dates and notes remain saved.") else row.put("claim",claim)
        if(!held) {
            row.getJSONObject("projectSchedule").put("receiptVersion",1)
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
        val target=ProjectScheduleCommands.target(row.getJSONObject("input"))
        val confirmed=ProjectScheduleCommands.receipt(row.getJSONObject("input"),result)
        val phase=if(confirmed)"done" else "review"
        row.remove("claim");row.put("state",phase);value.getJSONObject("submission").put("phase",phase)
        if(confirmed) {
            row.remove("error")
            row.put("remote",target.id).put("acknowledgedVersion",target.version+1)
            value.getJSONObject("submission").put("acknowledgedVersion",target.version+1)
            next.put("acknowledgedVersion",maxOf(acknowledged(next),target.version+1))
        } else row.put("error",result.optString("message").take(240).ifBlank {"Delivery unconfirmed. Review the online dates before another submission."})
        saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,acknowledged=confirmed)
    }
    /** Read-only preparation binds the exact retained source and all current
     * read grants. It never claims, rearms or advances a queued operation. */
    fun prepareReceipt(data:JSONObject,queue:JSONObject,operation:String,stamps:Map<String,String>):JSONObject {
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation}
        require(receiptReady(row)) {"This earlier save has no recorded receipt lookup. Its original inputs remain held."}
        val value=original(data,row);require(value.getJSONObject("submission").optString("phase")==row.optString("state"))
        val target=ProjectScheduleCommands.target(row.getJSONObject("input"));val owner=data.getString("owner");val menu=data.getString("menu")
        document(owner,menu,target,data)
        val base="editor:$owner:$menu:quotation-options"
        require(stamps.keys==setOf(key(owner,menu,target),EditorRecovery.store(owner,menu),"$base:module:projects","$base:module:${ProjectWorkspaces.PREFIX}${target.projectId}") &&
            stamps.values.all(hash::matches))
        val expected=JSONObject();for((id,stamp) in stamps)expected.put(id,stamp)
        val proof=LocalWork.digest("project-schedule-receipt-v1\u0000"+owner+"\u0000"+menu+"\u0000"+operation+"\u0000"+
            EditorRecovery.fingerprint(value)+"\u0000"+EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(expected))
        return JSONObject().put("row",copy(row)).put("receiptProof",proof)
    }
    fun reconcile(data:JSONObject,queue:JSONObject,operation:String,proof:String,result:JSONObject,stamps:Map<String,String>):Transition {
        val prepared=prepareReceipt(data,queue,operation,stamps)
        require(hash.matches(proof) && prepared.getString("receiptProof")==proof) {"The saved copy or project access changed during receipt review. Original inputs remain held."}
        val prior=prepared.getJSONObject("row")
        // A missing, malformed or wrong receipt must leave even the original
        // sending/review phase and stamps unchanged.
        if(!ProjectScheduleCommands.receipt(prior.getJSONObject("input"),result))return Transition(data,queue,prior)
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        return finish(next,saved,row,original(next,row),result)
    }
    private fun space(c:Context,vararg values:JSONObject)=require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {
        "More phone storage is needed to preserve both planning copies. No saved copy was removed."
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        val target=ProjectScheduleSources.target(request.getJSONObject("target"));val action=request.getString("action")
        require(ProjectScheduleSources.route(page,target.projectId,action))
        val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val proof=ProjectScheduleSources.read(c,owner,menu,target.projectId,target.id,action in setOf("read","start","startFresh"))
        val access=proof.grant;val evidence=evidence(data,queue.value,target)
        val seed=if(proof.value.optJSONObject("scheduleSource")?.has("plannedStart")==true && access.target.version in 1 until ProjectScheduleSources.MAX_VERSION)
            ProjectScheduleSources.seed(proof.value,access) else null
        fun permitted():Boolean {
            val current=ProjectScheduleSources.read(c,owner,menu,target.projectId,target.id)
            return current.grant==access && current.stamp==proof.stamp
        }
        fun answer(next:JSONObject)=view(storage,target,next,access,evidence(next,queue.value,target),seed)
        if(action=="read")return answer(data).also {require(permitted())}
        if(action=="history") {
            val entries=data.optJSONObject("archives")?:JSONObject();val ids=entries.keys().asSequence().sorted().toList()
            val cursor=request.optString("cursor").ifEmpty {"0"}.toInt();require(cursor in 0..ids.size)
            val items=JSONArray();var last=cursor
            while(last<ids.size && items.length()<4) {
                val id=ids[last];require(hash.matches(id));items.put(historyItem(data,id,entries.getJSONObject(id),LocalWork.editorSnapshot(c,archiveKey(storage,id)).value));last++
            }
            require(permitted())
            return answer(data).put("values",JSONObject.NULL).put("history",JSONObject().put("items",items).put("next",if(last<ids.size)last.toString() else JSONObject.NULL))
        }
        require(action in setOf("save","submit","start","startFresh") && permitted())
        val expected=request.getString("token")
        val stamps=mapOf(storage to before.stamp,queueKey to queue.stamp,proof.key to proof.stamp)
        if(action=="save") {
            val next=save(storage,target,data,access,evidence,expected,request.getJSONObject("values"));space(c,next)
            require(LocalWork.editorTransaction(c,stamps,mapOf(storage to next),::permitted)) {"The planning draft changed before save. Earlier inputs remain retained."}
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
            require(LocalWork.editorTransaction(c,stamps+mapOf(archiveId to prior.stamp),writes,::permitted)) {"The saved dates changed before restart. Earlier copies remain saved."}
            return answer(next.data)
        }
        val next=submit(storage,target,data,access,expected,request.getString("submission"),queue.value)
        if(!next.already) {
            space(c,next.data,next.queue)
            require(LocalWork.editorTransaction(c,stamps,mapOf(storage to next.data,queueKey to next.queue),::permitted)) {"The planning source changed before submission committed. Original inputs remain saved."}
            runCatching {Edits.schedule(c)}
        }
        return view(storage,target,next.data,access,evidence(next.data,next.queue,target))
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject {
        require(EditorRecovery.current(c,owner,menu))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ready(row))
        val target=ProjectScheduleCommands.target(row.getJSONObject("input"));val storage=key(owner,menu,target)
        val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val proof=ProjectScheduleSources.read(c,owner,menu,target.projectId,target.id);val claim=UUID.randomUUID().toString()
        val next=claim(data,queue.value,operation,claim,proof.grant)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp,proof.key to proof.stamp),mapOf(storage to next.data,queueKey to next.queue)) {
            val current=ProjectScheduleSources.read(c,owner,menu,target.projectId,target.id);current.grant==proof.grant && current.stamp==proof.stamp
        })
        return if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation}
        require(ProjectScheduleCommands.marked(row));val target=ProjectScheduleCommands.target(row.getJSONObject("input"));val storage=key(owner,menu,target)
        val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val next=resolve(data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {EditorRecovery.current(c,owner,menu)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("projectId",target.projectId).put("sourceId",target.id)
    }
    private data class ReceiptContext(val data:JSONObject,val queue:JSONObject,val target:ProjectScheduleSources.Target,
                                      val storage:String,val queueKey:String,val stamps:Map<String,String>,val access:ProjectScheduleSources.ReadSnapshot)
    private fun receiptContext(c:Context,owner:String,menu:String,operation:String):ReceiptContext {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row))
        val target=ProjectScheduleCommands.target(row.getJSONObject("input"));val storage=key(owner,menu,target)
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
        }) {"The original planning save changed before its receipt was recorded. All copies remain retained."}
        return JSONObject().put("reconciled",true).put("acknowledged",next.acknowledged).put("projectId",context.target.projectId).put("sourceId",context.target.id)
    }
}
