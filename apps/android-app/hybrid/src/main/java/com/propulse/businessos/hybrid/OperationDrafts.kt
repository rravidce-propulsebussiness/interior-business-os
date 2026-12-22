package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID

/** The only native milestone submission path. Raw text and immutable delivery
 * evidence share the existing owner-scoped editor transaction. */
internal object OperationDrafts {
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    data class Grant(val version:Long,val project:String,val status:String,val submit:Boolean)
    fun key(owner:String,menu:String,id:String)="editor:$owner:$menu:operation-draft:${OperationWorkspaces.ACTION}:$id"
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    fun grant(header:JSONObject,owner:String,id:String,now:Long,member:Boolean,parentSubmit:Boolean):Grant? {
        if(!member || !OperationWorkspaces.valid(header,owner,id,now))return null
        val access=header.getJSONObject("operationAccess")
        return Grant(access.getLong("sourceVersion"),access.getString("projectId"),access.getString("sourceStatus"),
            parentSubmit && access.getJSONObject("permissions").getBoolean("submit") && access.getString("sourceStatus") !in OperationWorkspaces.finalStatuses)
    }
    private fun currentGrant(c:Context,owner:String,menu:String,id:String):Grant {
        require(EditorRecovery.current(c,owner,menu))
        val base="editor:$owner:$menu:quotation-options"
        val header=LocalWork.header(c,"$base:module:${OperationWorkspaces.PREFIX}$id")
        val register=OperationWorkspaces.register(c,base,owner)
        val access=header.optJSONObject("operationAccess")
        val member=access!=null && rows(register.getJSONArray("rows")).any {OperationWorkspaces.matches(it,access)}
        return requireNotNull(grant(header,owner,id,System.currentTimeMillis(),member,register.getBoolean("submit"))) {
            "Current milestone access is needed. Earlier inputs remain saved on this phone."
        }.also {require(EditorRecovery.current(c,owner,menu))}
    }
    fun document(owner:String,menu:String,id:String,stored:JSONObject):JSONObject {
        require(owner.length==73 && hash.matches(menu) && NativeCallUiPolicy.validConnection(id))
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu)
            .put("operation",OperationWorkspaces.ACTION).put("sourceId",id)
        require(stored.opt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu &&
            stored.getString("operation")==OperationWorkspaces.ACTION && stored.getString("sourceId")==id)
        return copy(stored)
    }
    private fun slot(data:JSONObject):JSONObject? {
        val value=data.optJSONObject("slot")?:return null
        require(OperationWorkspaces.version(value.opt("version")) && NativeCallUiPolicy.validConnection(value.optString("projectId")) &&
            value.optJSONObject("values")!=null && NativeCallUiPolicy.validConnection(value.optString("epoch")))
        OperationCommands.validateValues(value.getJSONObject("values"))
        value.optJSONObject("submission")?.let {
            require(it.optString("phase") in phases && NativeCallUiPolicy.validConnection(it.optString("key")))
        }
        return value
    }
    fun token(storage:String,version:Long,data:JSONObject,grant:Grant)=LocalWork.digest(storage+"\u0000"+version+"\u0000"+
        grant.version+"\u0000"+grant.project+"\u0000"+grant.status+"\u0000"+grant.submit+"\u0000"+EditorRecovery.fingerprint(slot(data)))
    fun view(storage:String,version:Long,data:JSONObject,grant:Grant,legacy:Boolean=false):JSONObject {
        require(version in 1..OperationWorkspaces.MAX_VERSION)
        val value=slot(data)
        val conflict=grant.version!=version || !grant.submit || legacy ||
            value!=null && (value.getLong("version")!=version || value.getString("projectId")!=grant.project)
        val phase=value?.optJSONObject("submission")?.getString("phase")?:"draft"
        val receipt=value?.optJSONObject("submission")
        val acknowledged=receipt?.optLong("acknowledgedVersion")?:0
        val canStartCurrent=!legacy && grant.submit && grant.version==version && phase=="done" && value!=null &&
            receipt?.opt("acknowledgedVersion").let {it is Int || it is Long} && acknowledged==value.getLong("version")+1 &&
            version>=acknowledged && value.getString("projectId")==grant.project
        val message=when {
            legacy -> "An earlier milestone command needs confirmation. These inputs remain saved; review the earlier phone save before submitting."
            conflict -> "The milestone version, status or permission changed. Earlier inputs are retained for comparison and cannot be submitted."
            phase in setOf("sending","review") -> "Delivery needs review. Check the online milestone before another submission; these original inputs remain saved."
            phase=="pending" -> "This milestone update is pending confirmation. Its original inputs remain saved."
            phase=="done" -> "This milestone update was acknowledged. Refresh the milestone before starting a new edit."
            else -> ""
        }
        return JSONObject().put("supported",true).put("token",token(storage,version,data,grant)).put("currentVersion",grant.version)
            .put("values",value?.getJSONObject("values")?:JSONObject.NULL).put("version",value?.getLong("version")?:version)
            .put("conflict",conflict).put("status",phase).put("message",message).put("canStartCurrent",canStartCurrent)
    }
    fun save(storage:String,version:Long,data:JSONObject,grant:Grant,expected:String,values:JSONObject,legacy:Boolean=false):JSONObject {
        val prior=view(storage,version,data,grant,legacy)
        require(expected==prior.getString("token") && !prior.getBoolean("conflict") && prior.getString("status")=="draft") {
            "This milestone form changed or is held. Reopen it before saving; earlier inputs are retained."
        }
        OperationCommands.validateValues(values)
        return copy(data).put("slot",JSONObject().put("version",version).put("projectId",grant.project).put("values",copy(values))
            .put("epoch",UUID.randomUUID().toString()))
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    private fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(owner:String,menu:String,id:String,fingerprint:String,value:JSONObject):JSONObject {
        require(value.opt("format")==1 && value.getString("owner")==owner && value.getString("menu")==menu &&
            value.getString("sourceId")==id && value.getString("operation")==OperationWorkspaces.ACTION && value.getString("fingerprint")==fingerprint)
        val parser=JSONTokener(value.getString("raw"));val original=parser.nextValue()
        require(original is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(original)==fingerprint)
        return original
    }
    fun restart(storage:String,version:Long,data:JSONObject,grant:Grant,expected:String,request:String,values:JSONObject,legacy:Boolean=false):Restart {
        require(NativeCallUiPolicy.validConnection(request) && grant.version==version && grant.submit && !legacy)
        OperationCommands.validateValues(values)
        val original=requireNotNull(slot(data))
        val receipt=original.optJSONObject("restart")
        if(receipt?.optString("request")==request) {
            require(receipt.getString("sourceToken")==expected && receipt.getString("epoch")==original.getString("epoch") &&
                !original.has("submission") && original.getLong("version")==version && original.getString("projectId")==grant.project &&
                EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(values))
            return Restart(data,receipt.getString("archive"),null,true)
        }
        require(expected==token(storage,version,data,grant) && original.optJSONObject("submission")?.optString("phase")=="done" &&
            original.getJSONObject("submission").optLong("acknowledgedVersion")>original.getLong("version") &&
            version>=original.getJSONObject("submission").getLong("acknowledgedVersion") && original.getString("projectId")==grant.project) {
            "Only an acknowledged update can start a new draft after the current milestone is refreshed. Other inputs remain held."
        }
        val fp=EditorRecovery.fingerprint(original)
        val archiveId=LocalWork.digest(storage+"\u0000"+fp)
        val archive=JSONObject().put("format",1).put("owner",data.getString("owner")).put("menu",data.getString("menu"))
            .put("sourceId",data.getString("sourceId")).put("operation",OperationWorkspaces.ACTION).put("fingerprint",fp).put("raw",original.toString())
        val next=copy(data)
        val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(archiveId)) {"Earlier milestone storage is full. No saved copy was removed."}
        history.put(archiveId,JSONObject().put("version",original.getLong("version")).put("fingerprint",fp))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("version",version).put("projectId",grant.project).put("values",copy(values)).put("epoch",epoch)
            .put("restart",JSONObject().put("request",request).put("sourceToken",expected).put("epoch",epoch).put("archive",archiveId)))
        return Restart(next,archiveId,archive)
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,version:Long,data:JSONObject,grant:Grant,expected:String,operation:String,queue:JSONObject,legacy:Boolean=false):Submission {
        require(NativeCallUiPolicy.validConnection(operation))
        val value=requireNotNull(slot(data));val previous=value.optJSONObject("submission")
        val all=rows(queue.optJSONArray("rows"))
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected &&
                previous.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")))
            val row=all.singleOrNull {it.optString("key")==operation}
            require(row!=null || previous.getString("phase")=="done")
            if(row!=null) {require(row.optString("state")==previous.getString("phase"));original(data,row)}
            return Submission(data,queue,row?:JSONObject(),true)
        }
        val checked=view(storage,version,data,grant,legacy)
        require(expected==checked.getString("token") && !checked.getBoolean("conflict") && checked.getString("status")=="draft")
        require(all.size<250 && all.none {it.optString("key")==operation ||
            OperationCommands.target(it)==data.getString("sourceId") && it.optString("state")!="done"}) {
            "Another saved milestone update needs confirmation. This draft remains saved."
        }
        val values=value.getJSONObject("values")
        val input=OperationCommands.derive(data.getString("sourceId"),version,values)
        val fp=EditorRecovery.fingerprint(values)
        val row=JSONObject().put("key",operation).put("kind","operation").put("state","pending").put("created",System.currentTimeMillis())
            .put("label","Milestone progress").put("input",input)
            .put("operationDraft",JSONObject().put("fingerprint",fp).put("projectId",grant.project))
        val next=copy(data)
        next.getJSONObject("slot").put("epoch",UUID.randomUUID().toString()).put("submission",JSONObject().put("key",operation)
            .put("phase","pending").put("sourceToken",expected).put("fingerprint",fp))
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(all+row))
        require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    fun ready(row:JSONObject):Boolean=row.optString("kind")=="operation" && row.optString("state")=="pending" &&
        !row.has("recovery") && NativeCallUiPolicy.validConnection(row.optString("key")) && row.optJSONObject("input")?.let(OperationCommands::valid)==true &&
        row.optJSONObject("operationDraft")?.let {hash.matches(it.optString("fingerprint")) && NativeCallUiPolicy.validConnection(it.optString("projectId"))}==true
    private fun original(data:JSONObject,row:JSONObject):JSONObject {
        require(row.optString("kind")=="operation" && OperationCommands.valid(row.getJSONObject("input")))
        val value=requireNotNull(slot(data));val input=row.getJSONObject("input").getJSONObject("input")
        val submission=value.getJSONObject("submission");val marker=row.getJSONObject("operationDraft")
        require(input.getString("id")==data.getString("sourceId") && input.getLong("version")==value.getLong("version") &&
            submission.getString("key")==row.getString("key") && marker.getString("projectId")==value.getString("projectId") &&
            marker.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            submission.getString("fingerprint")==marker.getString("fingerprint") &&
            EditorRecovery.fingerprint(OperationCommands.derive(data.getString("sourceId"),value.getLong("version"),value.getJSONObject("values")))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        return value
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:Grant,legacy:Boolean=false):Transition {
        require(NativeCallUiPolicy.validConnection(claim))
        val next=copy(data);val saved=copy(queue);val all=rows(saved.optJSONArray("rows"))
        val row=all.single {it.optString("key")==operation};require(ready(row))
        val value=original(next,row);val input=row.getJSONObject("input").getJSONObject("input")
        require(value.getJSONObject("submission").getString("phase")=="pending")
        val blocked=all.any {it.optString("key")!=operation && OperationCommands.target(it)==input.getString("id") && it.optString("state")!="done"}
        val newer=next.optLong("acknowledgedVersion")>input.getLong("version") || all.any {
            OperationCommands.target(it)==input.getString("id") && it.optString("state")=="done" && it.optLong("acknowledgedVersion")>input.getLong("version")
        }
        val held=legacy || blocked || newer || !grant.submit || grant.version!=input.getLong("version") || grant.project!=value.getString("projectId")
        val phase=if(held)"review" else "sending"
        row.put("state",phase)
        if(held)row.put("error","The milestone or an earlier submission needs review. Original inputs remain saved.") else row.put("claim",claim)
        value.getJSONObject("submission").put("phase",phase);value.put("epoch",UUID.randomUUID().toString())
        saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,!held)
    }
    fun resolve(data:JSONObject,queue:JSONObject,operation:String,claim:String,result:JSONObject):Transition {
        require(NativeCallUiPolicy.validConnection(claim))
        val next=copy(data);val saved=copy(queue)
        val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(row.optString("state")=="sending" && row.optString("claim")==claim)
        val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="sending")
        val input=row.getJSONObject("input").getJSONObject("input")
        val confirmed=result.opt("ok")==true && result.optString("id")==input.getString("id") && result.optString("entity")==OperationWorkspaces.ENTITY &&
            result.opt("version").let {it is Int || it is Long} && result.optLong("version")==input.getLong("version")+1
        val phase=if(confirmed)"done" else "review"
        row.remove("claim");row.put("state",phase)
        if(confirmed)row.put("remote",input.getString("id")).put("acknowledgedVersion",result.getLong("version"))
        else row.put("error",result.optString("message").take(240).ifBlank {"Delivery unconfirmed. Check the online milestone before another submission."})
        value.getJSONObject("submission").put("phase",phase)
        if(confirmed) {
            value.getJSONObject("submission").put("acknowledgedVersion",result.getLong("version"))
            next.put("acknowledgedVersion",maxOf(next.optLong("acknowledgedVersion"),result.getLong("version")))
        }
        value.put("epoch",UUID.randomUUID().toString());saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,acknowledged=confirmed)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean):JSONArray {
        val old=rows(prior).associateBy {it.getString("key")}
        for(row in rows(incoming)) {
            val before=old[row.getString("key")]
            if(row.optString("kind")=="operation" || before?.optString("kind")=="operation")require(before!=null &&
                EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {"Milestone updates use their dedicated save and confirmation controls."}
        }
        val merged=QuotationDrafts.merge(prior,incoming,allows)
        val ids=rows(merged).map {it.getString("key")}.toSet()
        for(row in old.values)if(row.optString("kind")=="operation" && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250)
        return merged
    }

    private fun legacy(c:Context,owner:String,id:String)=OperationCommands.legacy(Edits.read(c),owner,id)
    private fun space(c:Context,vararg values:JSONObject)=require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {
        "More phone storage is needed to retain both copies. Earlier milestone inputs remain saved."
    }
    fun route(page:Uri,id:String,action:String):Boolean {
        if(!NativeCallUiPolicy.validConnection(id) || action !in setOf("read","save","submit","start","history"))return false
        // A hidden Activity may flush after pushState changed web.url. Only
        // raw SAVE may finish on another authorized dashboard page; its source
        // token/version/epoch and current exact grant are still checked below.
        if(action=="save")return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return OperationWorkspaces.module(page)==OperationWorkspaces.PREFIX+id
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        val id=request.getString("id");require(request.getString("operation")==OperationWorkspaces.ACTION && OperationWorkspaces.version(request.opt("version")))
        val version=request.getLong("version")
        val action=request.getString("action")
        require(route(page,id,action))
        val storage=key(owner,menu,id);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,id,before.value)
        val access=currentGrant(c,owner,menu,id)
        if(action!="save")require(page.getQueryParameter("project")==null || page.getQueryParameter("project")?.lowercase()==access.project)
        val held=legacy(c,owner,id)
        if(action=="read")return view(storage,version,data,access,held).also {require(access==currentGrant(c,owner,menu,id))}
        if(action=="history") {
            val entries=data.optJSONObject("archives")?:JSONObject();val ids=entries.keys().asSequence().sorted().toList()
            val cursor=request.optString("cursor").ifEmpty {"0"}.toInt();require(cursor in 0..ids.size)
            val found=JSONArray();var last=cursor
            while(last<ids.size && found.length()<4) {
                val archiveId=ids[last];require(hash.matches(archiveId))
                val meta=entries.getJSONObject(archiveId)
                val original=archived(owner,menu,id,meta.getString("fingerprint"),LocalWork.editorSnapshot(c,archiveKey(storage,archiveId)).value)
                require(original.getLong("version")==meta.getLong("version") && original.getJSONObject("submission").getString("phase")=="done")
                found.put(JSONObject().put("id",archiveId).put("version",original.getLong("version")).put("status","done").put("values",original.getJSONObject("values")))
                last++
            }
            require(access==currentGrant(c,owner,menu,id))
            return view(storage,version,data,access,held).put("values",JSONObject.NULL)
                .put("history",JSONObject().put("items",found).put("next",if(last<ids.size)last.toString() else JSONObject.NULL))
        }
        require(action in setOf("save","submit","start"))
        val expected=request.getString("token")
        // Edits uses this lock before WorkspaceDb. Keep the same order while
        // rechecking the legacy queue inside the owner-scoped transaction.
        return synchronized(Edits) {
            fun permitted()=access==currentGrant(c,owner,menu,id) && !legacy(c,owner,id)
            require(permitted()) {"An earlier milestone command needs review. This draft remains saved."}
            if(action=="save") {
                val next=save(storage,version,data,access,expected,request.getJSONObject("values"),held);space(c,next)
                require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp),mapOf(storage to next),::permitted)) {"The milestone draft changed before save. Reopen to review."}
                return@synchronized view(storage,version,next,access)
            }
            if(action=="start") {
                val next=restart(storage,version,data,access,expected,request.getString("restart"),request.getJSONObject("values"),held)
                if(next.already)return@synchronized view(storage,version,next.data,access)
                val archiveId=archiveKey(storage,next.archiveId);val prior=LocalWork.editorSnapshot(c,archiveId);val archive=requireNotNull(next.archive)
                val writes=linkedMapOf(storage to next.data)
                if(prior.value.length()==0)writes[archiveId]=archive else archived(owner,menu,id,archive.getString("fingerprint"),prior.value)
                space(c,next.data,archive)
                require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,archiveId to prior.stamp),writes,::permitted)) {"The acknowledged update changed before restart. Earlier copies remain saved."}
                return@synchronized view(storage,version,next.data,access)
            }
            val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
            val next=submit(storage,version,data,access,expected,request.getString("submission"),queue.value,held)
            if(!next.already) {
                space(c,next.data,next.queue)
                require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue),::permitted)) {"The milestone changed before submission committed. Original inputs remain saved."}
                runCatching {Edits.schedule(c)}
            }
            view(storage,version,next.data,access)
        }
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject=synchronized(Edits) {
        require(EditorRecovery.current(c,owner,menu))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ready(row))
        val id=row.getJSONObject("input").getJSONObject("input").getString("id")
        val storage=key(owner,menu,id);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,id,before.value)
        val access=currentGrant(c,owner,menu,id);val legacyHeld=legacy(c,owner,id);val claim=UUID.randomUUID().toString()
        val next=claim(data,queue.value,operation,claim,access,legacyHeld)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {
            access==currentGrant(c,owner,menu,id) && legacyHeld==legacy(c,owner,id)
        })
        if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation}
        require(row.optString("kind")=="operation")
        val id=row.getJSONObject("input").getJSONObject("input").getString("id")
        val storage=key(owner,menu,id);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,id,before.value)
        val next=resolve(data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {EditorRecovery.current(c,owner,menu)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("sourceId",id).put("projectId",next.row.getJSONObject("operationDraft").getString("projectId"))
    }
}
