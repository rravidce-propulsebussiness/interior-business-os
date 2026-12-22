package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID

/** One retained gate-entry form per project. Appends, receipt checks and an
 * explicit acknowledged restart never replace another unconfirmed entry. */
internal object ProjectGateDrafts {
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(queue:JSONObject)=(0 until (queue.optJSONArray("rows")?.length()?:0)).map {queue.getJSONArray("rows").getJSONObject(it)}
    fun key(owner:String,menu:String,project:String)="editor:$owner:$menu:project-gate:$project"
    fun document(owner:String,menu:String,project:String,stored:JSONObject):JSONObject {
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) && NativeCallUiPolicy.validConnection(owner.substringAfter(':')) &&
            hash.matches(menu) && NativeCallUiPolicy.validConnection(project))
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("projectId",project).put("sourceId",ProjectGateCommands.sourceId(project))
        require(stored.opt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu && stored.getString("projectId")==project &&
            stored.getString("sourceId")==ProjectGateCommands.sourceId(project))
        return copy(stored)
    }
    private fun slot(data:JSONObject):JSONObject? {
        if(!data.has("slot"))return null
        val value=data.getJSONObject("slot");require(NativeCallUiPolicy.validConnection(value.optString("epoch")))
        ProjectGateCommands.validateValues(value.getJSONObject("values"))
        if(value.has("submission"))value.getJSONObject("submission").let {
            require(it.optString("phase") in phases && NativeCallUiPolicy.validConnection(it.optString("key")))
            if(it.optString("phase")=="done")require(confirmed(data,value))
        }
        return value
    }
    private fun protectedRow(row:JSONObject)=ProjectGateCommands.marked(row) && ProjectGateCommands.gate(row) && !row.has("file") && !row.has("recovery") &&
        NativeCallUiPolicy.validConnection(row.optString("key")) && row.optJSONObject("input")?.let(ProjectGateCommands::valid)==true &&
        row.optJSONObject("projectGate")?.let {it.opt("format")==1 && NativeCallUiPolicy.validConnection(it.optString("epoch")) &&
            it.optString("sourceId")==ProjectGateCommands.sourceId(row.getJSONObject("input").getString("projectId"))}==true
    fun ready(row:JSONObject)=protectedRow(row) && row.optString("state")=="pending"
    fun receiptReady(row:JSONObject)=protectedRow(row) && row.optString("state") in setOf("sending","review") && row.getJSONObject("projectGate").opt("receiptVersion")==1
    private fun confirmed(data:JSONObject,value:JSONObject):Boolean=runCatching {
        val submitted=value.getJSONObject("submission")
        submitted.optString("phase")=="done" && submitted.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            ProjectGateCommands.receipt(ProjectGateCommands.derive(data.getString("projectId"),value.getJSONObject("values")),submitted.getString("key"),submitted.getJSONObject("receipt"))
    }.getOrDefault(false)
    private fun original(data:JSONObject,row:JSONObject):JSONObject {
        require(protectedRow(row));val value=requireNotNull(slot(data));val input=row.getJSONObject("input");val marker=row.getJSONObject("projectGate")
        val submitted=value.getJSONObject("submission")
        require(input.getString("projectId")==data.getString("projectId") && marker.getString("sourceId")==data.getString("sourceId") &&
            marker.getString("epoch")==value.getString("epoch") && submitted.getString("key")==row.getString("key") &&
            submitted.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            EditorRecovery.fingerprint(ProjectGateCommands.derive(data.getString("projectId"),value.getJSONObject("values")))==EditorRecovery.fingerprint(input))
        if(marker.has("receiptVersion") || submitted.has("receiptVersion"))require(marker.opt("receiptVersion")==1 && submitted.opt("receiptVersion")==1)
        if(submitted.optString("phase")=="done")require(confirmed(data,value) && EditorRecovery.fingerprint(row.optJSONObject("receipt"))==EditorRecovery.fingerprint(submitted.getJSONObject("receipt")))
        return value
    }
    fun held(data:JSONObject,queue:JSONObject):Boolean {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val submitted=slot(data)?.optJSONObject("submission")
        if(submitted!=null) {
            val matches=rows(queue).filter {it.optString("key")==submitted.getString("key")};require(matches.size<=1)
            if(matches.isEmpty() && submitted.getString("phase")!="done")return true
            if(matches.isNotEmpty()) {
                original(data,matches.single());require(matches.single().getString("state")==submitted.getString("phase"))
            }
        }
        return ProjectGateCommands.held(queue,data.getString("projectId"),submitted?.getString("key"))
    }
    fun token(storage:String,data:JSONObject,submit:Boolean,blocked:Boolean):String {
        require(storage==key(data.getString("owner"),data.getString("menu"),data.getString("projectId")))
        return LocalWork.digest(storage+"\u0000"+submit+"\u0000"+blocked+"\u0000"+EditorRecovery.fingerprint(slot(data)))
    }
    fun view(storage:String,data:JSONObject,submit:Boolean,queue:JSONObject):JSONObject {
        val value=slot(data);val phase=value?.optJSONObject("submission")?.getString("phase")?:"draft";val blocked=held(data,queue)
        val canStart=submit && !blocked && value!=null && confirmed(data,value)
        val message=when {
            !submit -> "Gate-entry permission is unavailable. Earlier text remains saved for review."
            blocked -> "An earlier project save needs confirmation. This entry remains saved."
            phase in setOf("sending","review") -> "Delivery needs confirmation. Sync can check the original receipt; this entry will not be submitted again."
            phase=="pending" -> "This entry is pending confirmation. Its original text remains saved."
            phase=="done" -> "This entry was acknowledged. Start another entry explicitly when you are ready."
            else -> ""
        }
        return JSONObject().put("supported",true).put("token",token(storage,data,submit,blocked)).put("projectId",data.getString("projectId"))
            .put("values",value?.getJSONObject("values")?:JSONObject.NULL).put("status",phase).put("conflict",!submit || blocked)
            .put("message",message).put("canStartAnother",canStart)
    }
    fun save(storage:String,data:JSONObject,submit:Boolean,queue:JSONObject,expected:String,values:JSONObject):JSONObject {
        val checked=view(storage,data,submit,queue)
        require(checked.getString("token")==expected && !checked.getBoolean("conflict") && checked.getString("status")=="draft") {"This gate-entry form changed or is held. Its earlier text remains saved."}
        ProjectGateCommands.validateValues(values)
        return copy(data).put("slot",JSONObject().put("values",copy(values)).put("epoch",UUID.randomUUID().toString()))
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,data:JSONObject,allowed:Boolean,queue:JSONObject,expected:String,operation:String):Submission {
        require(NativeCallUiPolicy.validConnection(operation));val value=requireNotNull(slot(data));val previous=value.optJSONObject("submission")
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected && previous.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")))
            val row=rows(queue).singleOrNull {it.optString("key")==operation};require(row!=null || confirmed(data,value))
            if(row!=null) {original(data,row);require(row.getString("state")==previous.getString("phase"))}
            return Submission(data,queue,row?:JSONObject(),true)
        }
        val checked=view(storage,data,allowed,queue);require(checked.getString("token")==expected && !checked.getBoolean("conflict") && checked.getString("status")=="draft")
        val all=rows(queue);require(all.size<250 && all.none {it.optString("key")==operation})
        val values=value.getJSONObject("values");val input=ProjectGateCommands.derive(data.getString("projectId"),values)
        val row=JSONObject().put("key",operation).put("kind","site").put("state","pending").put("created",System.currentTimeMillis()).put("label","Gate entry · ${input.getJSONObject("values").getString("kind")}")
            .put("input",input).put("projectGate",JSONObject().put("format",1).put("sourceId",data.getString("sourceId")).put("epoch",value.getString("epoch")))
        val next=copy(data);next.getJSONObject("slot").put("submission",JSONObject().put("key",operation).put("phase","pending").put("sourceToken",expected)
            .put("fingerprint",EditorRecovery.fingerprint(values)))
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(all+row));require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,submit:Boolean):Transition {
        require(NativeCallUiPolicy.validConnection(claim));val next=copy(data);val saved=copy(queue);val row=rows(saved).single {it.optString("key")==operation}
        require(ready(row));val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="pending")
        val blocked=!submit || held(data,queue);val phase=if(blocked)"review" else "sending"
        row.put("state",phase);value.getJSONObject("submission").put("phase",phase)
        if(blocked)row.put("error","Gate access or an earlier project save needs review. The original entry remains saved.")
        else {row.put("claim",claim).getJSONObject("projectGate").put("receiptVersion",1);value.getJSONObject("submission").put("receiptVersion",1)}
        saved.put("version",saved.optLong("version")+1);return Transition(next,saved,row,!blocked)
    }
    private fun finish(next:JSONObject,saved:JSONObject,row:JSONObject,result:JSONObject):Transition {
        val value=original(next,row);val acknowledged=ProjectGateCommands.receipt(row.getJSONObject("input"),row.getString("key"),result)
        val phase=if(acknowledged)"done" else "review";row.remove("claim");row.put("state",phase);value.getJSONObject("submission").put("phase",phase)
        if(acknowledged) {
            row.remove("error");row.put("remote",result.getString("entryId")).put("receipt",copy(result))
            value.getJSONObject("submission").put("receipt",copy(result))
        } else row.put("error",result.optString("message").take(240).ifBlank {"Delivery is unconfirmed. The original entry remains saved for receipt review."})
        saved.put("version",saved.optLong("version")+1);return Transition(next,saved,row,acknowledged=acknowledged)
    }
    fun resolve(data:JSONObject,queue:JSONObject,operation:String,claim:String,result:JSONObject):Transition {
        require(NativeCallUiPolicy.validConnection(claim));val next=copy(data);val saved=copy(queue);val row=rows(saved).single {it.optString("key")==operation}
        require(row.optString("state")=="sending" && row.optString("claim")==claim && original(next,row).getJSONObject("submission").getString("phase")=="sending")
        return finish(next,saved,row,result)
    }
    fun prepareReceipt(data:JSONObject,queue:JSONObject,operation:String,stamps:Map<String,String>):JSONObject {
        val row=rows(queue).single {it.optString("key")==operation};require(receiptReady(row))
        val value=original(data,row);require(value.getJSONObject("submission").getString("phase")==row.getString("state"))
        val owner=data.getString("owner");val menu=data.getString("menu");val project=data.getString("projectId");document(owner,menu,project,data)
        val base="editor:$owner:$menu:quotation-options"
        require(stamps.keys==setOf(key(owner,menu,project),EditorRecovery.store(owner,menu),"$base:module:projects","$base:module:${ProjectWorkspaces.PREFIX}$project") && stamps.values.all(hash::matches))
        val expected=JSONObject();for((id,stamp) in stamps)expected.put(id,stamp)
        val proof=LocalWork.digest("project-gate-receipt-v1\u0000"+owner+"\u0000"+menu+"\u0000"+operation+"\u0000"+
            EditorRecovery.fingerprint(value)+"\u0000"+EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(expected))
        return JSONObject().put("row",copy(row)).put("receiptProof",proof)
    }
    fun reconcile(data:JSONObject,queue:JSONObject,operation:String,proof:String,result:JSONObject,stamps:Map<String,String>):Transition {
        val prepared=prepareReceipt(data,queue,operation,stamps);require(hash.matches(proof) && prepared.getString("receiptProof")==proof)
        val row=prepared.getJSONObject("row")
        if(!ProjectGateCommands.receipt(row.getJSONObject("input"),operation,result))return Transition(data,queue,row)
        val next=copy(data);val saved=copy(queue);return finish(next,saved,rows(saved).single {it.optString("key")==operation},result)
    }
    private fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(data:JSONObject,id:String,metadata:JSONObject,archive:JSONObject):JSONObject {
        require(hash.matches(id) && archive.opt("format")==1)
        for(field in listOf("owner","menu","projectId","sourceId"))require(archive.getString(field)==data.getString(field))
        val parser=JSONTokener(archive.getString("raw"));val original=parser.nextValue()
        require(original is JSONObject && parser.nextClean()==0.toChar() && archive.getString("fingerprint")==EditorRecovery.fingerprint(original) &&
            metadata.getString("fingerprint")==archive.getString("fingerprint") && metadata.getString("status")=="done")
        slot(copy(data).put("slot",original));require(confirmed(data,original))
        val receipt=original.getJSONObject("submission").getJSONObject("receipt")
        require(metadata.getString("entryId")==receipt.getString("entryId") && metadata.getString("submissionId")==receipt.getString("submissionId") &&
            id==LocalWork.digest(key(data.getString("owner"),data.getString("menu"),data.getString("projectId"))+"\u0000"+archive.getString("fingerprint")))
        return original
    }
    fun historyItem(data:JSONObject,id:String,metadata:JSONObject,archive:JSONObject):JSONObject {
        val value=archived(data,id,metadata,archive);val receipt=value.getJSONObject("submission").getJSONObject("receipt")
        return JSONObject().put("id",id).put("status","done").put("values",value.getJSONObject("values"))
            .put("entryId",receipt.getString("entryId")).put("submissionId",receipt.getString("submissionId"))
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    fun startAnother(storage:String,data:JSONObject,submit:Boolean,queue:JSONObject,expected:String,request:String):Restart {
        require(NativeCallUiPolicy.validConnection(request) && submit && !held(data,queue));val original=requireNotNull(slot(data));val previous=original.optJSONObject("restart")
        if(previous?.optString("request")==request) {
            require(previous.getString("sourceToken")==expected && previous.getString("epoch")==original.getString("epoch") && !original.has("submission") &&
                EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(ProjectGateCommands.seed()))
            return Restart(data,previous.getString("archive"),null,true)
        }
        require(view(storage,data,submit,queue).getBoolean("canStartAnother") && expected==token(storage,data,submit,false))
        val fingerprint=EditorRecovery.fingerprint(original);val archiveId=LocalWork.digest(storage+"\u0000"+fingerprint)
        val archive=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",original.toString())
        for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
        val next=copy(data);val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(archiveId)) {"Earlier gate-entry storage is full. All saved entries remain retained."}
        val receipt=original.getJSONObject("submission").getJSONObject("receipt")
        history.put(archiveId,JSONObject().put("fingerprint",fingerprint).put("status","done").put("entryId",receipt.getString("entryId")).put("submissionId",receipt.getString("submissionId")))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("values",ProjectGateCommands.seed()).put("epoch",epoch).put("restart",JSONObject().put("request",request)
            .put("sourceToken",expected).put("epoch",epoch).put("archive",archiveId)))
        return Restart(next,archiveId,archive)
    }
    private data class ContextSnapshot(val data:JSONObject,val queue:JSONObject,val storage:String,val queueKey:String,val access:ProjectScheduleSources.ReadSnapshot,
                                       val stamps:Map<String,String>,val submit:Boolean)
    private fun context(c:Context,owner:String,menu:String,project:String):ContextSnapshot {
        require(EditorRecovery.current(c,owner,menu));val storage=key(owner,menu,project);val queueKey=EditorRecovery.store(owner,menu)
        val source=LocalWork.editorSnapshot(c,storage);val queue=LocalWork.editorSnapshot(c,queueKey);val access=ProjectScheduleSources.readProject(c,owner,menu,project)
        return ContextSnapshot(document(owner,menu,project,source.value),queue.value,storage,queueKey,access,
            mapOf(storage to source.stamp,queueKey to queue.stamp)+access.expected,ProjectGateCommands.writable(access.header))
    }
    private fun current(c:Context,owner:String,menu:String,context:ContextSnapshot,write:Boolean=false,sync:Boolean=false):Boolean=runCatching {
        (!sync || PhoneSync.enabled(c,owner)) && EditorRecovery.current(c,owner,menu) && (!write || context.submit) &&
            ProjectScheduleSources.readProject(c,owner,menu,context.data.getString("projectId")).expected==context.access.expected
    }.getOrDefault(false)
    private fun space(c:Context,vararg values:JSONObject)=require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {
        "More phone storage is needed to retain both gate-entry copies. No entry was removed."
    }
    fun route(page:Uri,project:String,action:String):Boolean {
        if(!NativeCallUiPolicy.validConnection(project) || action !in setOf("read","save","submit","startAnother","history"))return false
        if(action=="save")return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return ProjectWorkspaces.module(page)==ProjectWorkspaces.PREFIX+project && page.encodedPath=="/dashboard/projects/$project/labour"
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        val project=request.getString("projectId");val action=request.getString("action")
        require(route(page,project,action))
        val context=context(c,owner,menu,project)
        fun permitted(write:Boolean=false)=current(c,owner,menu,context,write)
        fun answer(data:JSONObject,queue:JSONObject=context.queue)=view(context.storage,data,context.submit,queue)
        if(action=="read")return answer(context.data).also {require(permitted())}
        if(action=="history") {
            val history=context.data.optJSONObject("archives")?:JSONObject();val ids=history.keys().asSequence().sorted().toList()
            var cursor=request.optString("cursor").ifEmpty {"0"}.toInt();require(cursor in 0..ids.size);val items=JSONArray()
            while(cursor<ids.size && items.length()<4) {val id=ids[cursor++];items.put(historyItem(context.data,id,history.getJSONObject(id),LocalWork.editorSnapshot(c,archiveKey(context.storage,id)).value))}
            require(permitted());return answer(context.data).put("values",JSONObject.NULL).put("history",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
        }
        require(action in setOf("save","submit","startAnother") && permitted(true));val expected=request.getString("token")
        if(action=="save") {
            val next=save(context.storage,context.data,context.submit,context.queue,expected,request.getJSONObject("values"));space(c,next)
            require(LocalWork.editorTransaction(c,context.stamps,mapOf(context.storage to next)) {permitted(true)}) {"This gate entry changed before save. Its original text remains saved."}
            return answer(next)
        }
        if(action=="startAnother") {
            val next=startAnother(context.storage,context.data,context.submit,context.queue,expected,request.getString("restart"))
            val archiveId=archiveKey(context.storage,next.archiveId);val before=LocalWork.editorSnapshot(c,archiveId);val archive=if(before.value.length()==0)requireNotNull(next.archive) else before.value
            val original=archived(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),archive)
            require(expected==token(context.storage,copy(next.data).put("slot",original),context.submit,false))
            if(next.already)return answer(next.data).also {require(permitted(true))}
            val writes=linkedMapOf(context.storage to next.data);if(before.value.length()==0)writes[archiveId]=archive;space(c,next.data,archive)
            require(LocalWork.editorTransaction(c,context.stamps+mapOf(archiveId to before.stamp),writes) {permitted(true)}) {"The acknowledged entry changed before restart. All original copies remain saved."}
            return answer(next.data)
        }
        val next=submit(context.storage,context.data,context.submit,context.queue,expected,request.getString("submission"))
        if(!next.already) {
            space(c,next.data,next.queue);require(LocalWork.editorTransaction(c,context.stamps,mapOf(context.storage to next.data,context.queueKey to next.queue)) {permitted(true)})
            runCatching {Edits.schedule(c)}
        }
        return answer(next.data,next.queue)
    }
    private fun commandContext(c:Context,owner:String,menu:String,operation:String):ContextSnapshot {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner))
        val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value;val row=rows(queue).single {it.optString("key")==operation}
        require(protectedRow(row));return context(c,owner,menu,row.getJSONObject("input").getString("projectId"))
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject {
        val context=commandContext(c,owner,menu,operation);val claim=UUID.randomUUID().toString();val next=claim(context.data,context.queue,operation,claim,context.submit)
        require(LocalWork.editorTransaction(c,context.stamps,mapOf(context.storage to next.data,context.queueKey to next.queue)) {current(c,owner,menu,context,sync=true)})
        return if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        val context=commandContext(c,owner,menu,operation);val next=resolve(context.data,context.queue,operation,claim,result)
        require(LocalWork.editorTransaction(c,context.stamps,mapOf(context.storage to next.data,context.queueKey to next.queue)) {current(c,owner,menu,context,sync=true)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("projectId",context.data.getString("projectId"))
    }
    fun prepareReceipt(c:Context,owner:String,menu:String,operation:String):JSONObject {
        val context=commandContext(c,owner,menu,operation);val answer=prepareReceipt(context.data,context.queue,operation,context.stamps)
        require(current(c,owner,menu,context,sync=true));return answer
    }
    fun reconcile(c:Context,owner:String,menu:String,operation:String,proof:String,result:JSONObject):JSONObject {
        val context=commandContext(c,owner,menu,operation);val next=reconcile(context.data,context.queue,operation,proof,result,context.stamps)
        require(current(c,owner,menu,context,sync=true))
        if(next.acknowledged)require(LocalWork.editorTransaction(c,context.stamps,mapOf(context.storage to next.data,context.queueKey to next.queue)) {current(c,owner,menu,context,sync=true)})
        return JSONObject().put("reconciled",true).put("acknowledged",next.acknowledged).put("projectId",context.data.getString("projectId"))
    }
}
