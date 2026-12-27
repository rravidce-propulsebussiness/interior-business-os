package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Explicit local termination of a command proven never dispatched. An
 * attempted/ambiguous command can only use its original receipt workflow. */
internal object OperationInspectionCancellation {
    private val hash=Regex("[a-f0-9]{64}")
    private const val INDEX="operationInspectionCancelled"
    private val states=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    private fun uuid(value:String)=NativeCallUiPolicy.validConnection(value) && value==value.lowercase()
    private fun rows(queue:JSONObject):List<JSONObject> {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val list=queue.optJSONArray("rows")?:JSONArray()
        require(list.length()<=250)
        return (0 until list.length()).map {list.getJSONObject(it)}.also {require(it.map {row->row.getString("key")}.distinct().size==it.size)}
    }
    private fun index(queue:JSONObject):JSONObject {
        if(!queue.has(INDEX))return JSONObject()
        return queue.getJSONObject(INDEX).also {require(it.length()<=1000 && it.keys().asSequence().all(::uuid))}
    }
    fun available(queue:JSONObject)=runCatching {index(queue).length()>0}.getOrDefault(false)
    fun retired(queue:JSONObject,key:String)=index(queue).has(key)
    fun storage(owner:String,menu:String,project:String,material:String):String {
        require(owner.length==73 && uuid(owner.substringBefore(':')) && uuid(owner.substringAfter(':')) && hash.matches(menu) && uuid(project) && OperationInspectionSources.validLocator(project,material))
        return "editor:$owner:$menu:operation-inspection:$project:$material"
    }
    private fun scope(data:JSONObject,owner:String,menu:String,project:String,material:String) {
        storage(owner,menu,project,material)
        require(data.opt("format")==1 && data.optString("owner")==owner && data.optString("menu")==menu &&
            data.optString("projectId")==project && data.optString("sourceId")==material && data.optString("sourceKey")==material && OperationInspectionDrafts.identity(data)==OperationInspectionSources.locator(project,material))
    }
    data class Original(val target:OperationInspectionSources.Selection,val slot:JSONObject,val row:JSONObject)
    fun original(data:JSONObject,row:JSONObject):Original {
        require(OperationInspectionCommands.marked(row) && OperationInspectionCommands.inspection(row) &&
            OperationInspectionCommands.valid(row.getJSONObject("input")) && uuid(row.getString("key")))
        val target=OperationInspectionCommands.target(row)
        scope(data,data.getString("owner"),data.getString("menu"),target.projectId,target.id)
        val slot=requireNotNull(OperationInspectionDrafts.originalSlot(data));val submission=slot.getJSONObject("submission");val marker=row.getJSONObject("operationInspection")
        require(OperationInspectionSources.target(slot.getJSONObject("target"))==target && uuid(slot.getString("epoch")) &&
            marker.opt("format")==1 && marker.optString("sourceId")==target.id && marker.optString("recordId")==target.recordId && marker.optString("epoch")==slot.getString("epoch") &&
            submission.optString("key")==row.getString("key") && submission.optString("phase") in states && submission.optString("phase")==row.optString("state") &&
            hash.matches(submission.getString("sourceToken")) && submission.optString("fingerprint")==EditorRecovery.fingerprint(slot.getJSONObject("values")) &&
            EditorRecovery.fingerprint(OperationInspectionCommands.derive(target,slot.getJSONObject("values")))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        if(row.getString("state")=="done")require(OperationInspectionCommands.receipt(data.getString("owner"),row.getJSONObject("input"),row.getString("key"),row.getJSONObject("receipt"),slot.getJSONObject("source")) &&
            EditorRecovery.fingerprint(row.getJSONObject("receipt"))==EditorRecovery.fingerprint(submission.getJSONObject("receipt")))
        return Original(target,slot,row)
    }
    fun neverDispatched(data:JSONObject,row:JSONObject):Boolean=runCatching {
        val original=original(data,row);val phase=row.getString("state");val slot=original.slot
        require(phase in setOf("pending","review"))
        // Absence is accepted only within the exact native pre-claim formats in
        // BOTH documents. Unknown, null and contradictory attempt fields hold.
        require(fields(data).all {it in setOf("format","owner","menu","projectId","sourceId","sourceKey","identity","slot","archives","acknowledgement")} &&
            fields(slot)==setOf("target","values","source","review","epoch","submission") &&
            fields(slot.getJSONObject("submission"))==setOf("key","phase","sourceToken","fingerprint") &&
            fields(row.getJSONObject("operationInspection"))==setOf("format","sourceId","mode","recordId","epoch"))
        val expected=setOf("key","kind","state","created","label","input","operationInspection")+if(phase=="review")setOf("error") else emptySet()
        require(fields(row)==expected && (row.opt("created") is Long || row.opt("created") is Int) && row.getLong("created")>0 &&
            row.optString("label")=="Inspection · ${original.target.item}" &&
            (phase!="review" || row.opt("error")==OperationInspectionDrafts.UNSENT_REVIEW_MESSAGE))
        require(OperationInspectionDrafts.acknowledged(data,original.target)<original.target.version)
        true
    }.getOrDefault(false)
    private fun archiveId(data:JSONObject,slot:JSONObject)=LocalWork.digest(storage(data.getString("owner"),data.getString("menu"),
        data.getString("projectId"),data.getString("sourceKey"))+"\u0000"+EditorRecovery.fingerprint(slot))
    private fun archiveKey(data:JSONObject,id:String)=storage(data.getString("owner"),data.getString("menu"),data.getString("projectId"),data.getString("sourceKey"))+":archive:$id"
    private fun parse(raw:String):JSONObject {
        val parser=JSONTokener(raw);val value=parser.nextValue()
        require(value is JSONObject && parser.nextClean()==0.toChar());return value
    }
    /** Called by the existing archive reader after owner, source, raw digest,
     * metadata and archive-ID verification. It never trusts a cancelled label. */
    fun verifyArchive(data:JSONObject,slot:JSONObject,archive:JSONObject):JSONObject {
        val cancelled=archive.getJSONObject("cancellation")
        require(fields(cancelled)==setOf("format","key","request","token","status","queueFingerprint","queueRaw","sourceAcknowledgement","created") &&
            cancelled.opt("format")==1 && cancelled.optString("status")=="cancelled" && uuid(cancelled.getString("key")) &&
            uuid(cancelled.getString("request")) && hash.matches(cancelled.getString("token")) &&
            hash.matches(cancelled.getString("queueFingerprint")) && (cancelled.opt("created") is Long || cancelled.opt("created") is Int) && cancelled.getLong("created")>0)
        val acknowledgement=cancelled.getJSONObject("sourceAcknowledgement")
        require(acknowledgement.length()==0 || fields(acknowledgement)==setOf("acknowledgement"))
        // A later accepted command can advance the active source watermark.
        // Verify this archive against its captured pre-cancellation watermark,
        // never against mutable history on the current source document.
        val proof=JSONObject().put("format",1).put("slot",slot)
        for(field in listOf("owner","menu","projectId","sourceId")) {
            require(archive.getString(field)==data.getString(field));proof.put(field,archive.getString(field))
        }
        proof.put("sourceKey",OperationInspectionSources.target(slot.getJSONObject("target")).id).put("identity",OperationInspectionSources.target(slot.getJSONObject("target")).identity.json())
        acknowledgement.keys().asSequence().forEach {proof.put(it,acknowledgement.get(it))}
        val row=parse(cancelled.getString("queueRaw"))
        require(EditorRecovery.fingerprint(row)==cancelled.getString("queueFingerprint") && row.optString("key")==cancelled.getString("key") &&
            neverDispatched(proof,row))
        return cancelled
    }
    private fun token(data:JSONObject,row:JSONObject,stamps:Map<String,String>):String {
        val owner=data.getString("owner");val menu=data.getString("menu");val project=data.getString("projectId")
        val source=storage(owner,menu,project,data.getString("sourceKey"));val archived=archiveKey(data,archiveId(data,data.getJSONObject("slot")))
        require(stamps.keys==setOf(source,EditorRecovery.store(owner,menu),archived)+OperationInspectionSources.authorityKeys(owner,menu,project) &&
            stamps.all {(key,value)->hash.matches(value) || key==archived && value.isEmpty()})
        val proof=JSONObject();stamps.forEach {(key,value)->proof.put(key,value)}
        return LocalWork.digest("operation-inspection-cancel-never-dispatched-v1\u0000"+data.getString("owner")+"\u0000"+data.getString("menu")+"\u0000"+
            EditorRecovery.fingerprint(data.getJSONObject("slot"))+"\u0000"+EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(proof))
    }
    fun inspect(data:JSONObject,row:JSONObject,stamps:Map<String,String>):JSONObject {
        val original=original(data,row);val proof=token(data,row,stamps)
        val allowed=neverDispatched(data,row) && stamps[archiveKey(data,archiveId(data,original.slot))]==""
        val reason=when {
            allowed -> "Native storage confirms this inspection command was never dispatched. Cancelling archives its full original and removes only this queued action."
            row.getString("state")=="done" -> "The server acknowledged this inspection command. Its accepted receipt cannot be cancelled."
            else -> "This copy cannot prove the action was never dispatched. Keep the original and check its saved receipt; cancellation is unavailable."
        }
        return JSONObject().put("supported",true).put("operation",original.target.operation).put("projectId",original.target.projectId).put("mode",original.target.mode).put("recordId",original.target.recordId)
            .put("key",row.getString("key")).put("target",original.target.publicJson()).put("values",copy(original.slot.getJSONObject("values")))
            .put("source",OperationInspectionSources.projection(original.slot.getJSONObject("source"))).put("archive",JSONObject.NULL).put("cancellation",JSONObject.NULL).put("status",row.getString("state")).put("token",proof).put("canCancel",allowed).put("reason",reason)
    }
    fun terminal(data:JSONObject,queue:JSONObject,key:String,archive:JSONObject):JSONObject {
        val locator=index(queue).getJSONObject(key)
        require(fields(locator)==setOf("projectId","sourceKey","archive") && locator.getString("projectId")==data.getString("projectId") &&
            locator.getString("sourceKey")==data.getString("sourceKey") && hash.matches(locator.getString("archive")))
        val id=locator.getString("archive");val meta=data.getJSONObject("archives").getJSONObject(id)
        require(meta.optString("status")=="cancelled" && meta.optString("cancellation")==key && rows(queue).none {it.optString("key")==key})
        val slot=OperationInspectionDrafts.archived(data,id,meta,archive);val cancelled=verifyArchive(data,slot,archive)
        require(cancelled.getString("key")==key)
        val target=OperationInspectionSources.target(slot.getJSONObject("target"))
        return JSONObject().put("supported",true).put("operation",target.operation).put("projectId",target.projectId).put("mode",target.mode).put("recordId",target.recordId).put("key",key)
            .put("target",target.publicJson()).put("values",copy(slot.getJSONObject("values"))).put("status","cancelled").put("source",OperationInspectionSources.projection(slot.getJSONObject("source")))
            .put("token",cancelled.getString("token")).put("canCancel",false).put("reason","Cancelled before dispatch. The complete original remains archived on this phone; no inspection command was sent or retried.")
            .put("archive",id).put("cancellation",cancelled.getString("request"))
    }
    data class Plan(val data:JSONObject,val queue:JSONObject,val archive:JSONObject,val archiveId:String,val reply:JSONObject)
    fun cancel(data:JSONObject,queue:JSONObject,key:String,expected:String,request:String,stamps:Map<String,String>):Plan {
        require(uuid(key) && uuid(request) && hash.matches(expected))
        val row=rows(queue).single {it.optString("key")==key};val shown=inspect(data,row,stamps)
        require(shown.getBoolean("canCancel") && shown.getString("token")==expected) {"The original choice, queue or project access changed. Nothing was cancelled."}
        val original=data.getJSONObject("slot");val id=archiveId(data,original);val next=copy(data)
        val archives=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        val history=index(queue)
        require(archives.length()<128 && !archives.has(id) && history.length()<1000 && !history.has(key)) {"Cancellation history is full or already changed. No original was removed."}
        val archive=JSONObject().put("format",1).put("fingerprint",EditorRecovery.fingerprint(original)).put("raw",original.toString())
        for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
        val acknowledgement=JSONObject()
        for(field in listOf("acknowledgement"))if(data.has(field))acknowledgement.put(field,data.get(field))
        archive.put("cancellation",JSONObject().put("format",1).put("key",key).put("request",request).put("token",expected).put("status","cancelled")
            .put("queueFingerprint",EditorRecovery.fingerprint(row)).put("queueRaw",row.toString())
            .put("sourceAcknowledgement",acknowledgement).put("created",System.currentTimeMillis()))
        val target=OperationInspectionSources.target(original.getJSONObject("target"))
        archives.put(id,JSONObject().put("fingerprint",EditorRecovery.fingerprint(original)).put("version",target.version).put("item","Inspection")
            .put("context",target.context).put("status","cancelled").put("cancellation",key))
        next.remove("slot")
        val saved=copy(queue).put("rows",JSONArray(rows(queue).filter {it.getString("key")!=key})).put("version",queue.optLong("version")+1)
        saved.put(INDEX,copy(history).put(key,JSONObject().put("projectId",target.projectId).put("sourceKey",target.id).put("archive",id)))
        require(JsonUtf8.bytes(saved).size<=6*1024*1024)
        // Prove the completed archive before proposing removal of either live
        // copy; the caller commits all three documents in one guarded CAS.
        val reply=terminal(next,saved,key,archive)
        OperationInspectionBudget.requireFits(reply);OperationInspectionBudget.history(next,id,archives.getJSONObject(id),archive);OperationInspectionBudget.original(next,saved)
        return Plan(next,saved,archive,id,reply)
    }
    private data class Read(val data:JSONObject,val queue:JSONObject,val source:String,val queueKey:String,val archiveKey:String,
                            val archive:JSONObject,val stamps:Map<String,String>,val access:OperationInspectionSources.ReadSnapshot)
    private fun read(c:Context,owner:String,menu:String,project:String,material:String,key:String):Read {
        require(EditorRecovery.current(c,owner,menu) && uuid(key))
        val source=storage(owner,menu,project,material);val before=LocalWork.editorSnapshot(c,source)
        scope(before.value,owner,menu,project,material)
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val locator=index(queue.value).optJSONObject(key)
        val id=if(locator!=null) {
            require(locator.optString("projectId")==project && locator.optString("sourceKey")==material && hash.matches(locator.optString("archive")))
            locator.getString("archive")
        } else {
            val row=rows(queue.value).single {it.optString("key")==key};original(before.value,row)
            archiveId(before.value,before.value.getJSONObject("slot"))
        }
        val archiveKey=archiveKey(before.value,id);val archive=LocalWork.editorSnapshot(c,archiveKey)
        val access=OperationInspectionSources.readProject(c,owner,menu,project)
        return Read(before.value,queue.value,source,queueKey,archiveKey,archive.value,
            mapOf(source to before.stamp,queueKey to queue.stamp,archiveKey to archive.stamp)+access.expected,access)
    }
    private fun permitted(c:Context,owner:String,menu:String,project:String,read:Read)=runCatching {
        EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==read.access.session && OperationInspectionSources.readProject(c,owner,menu,project).expected==read.access.expected
    }.getOrDefault(false)
    private fun stable(c:Context,read:Read)=read.stamps.all {(key,stamp)->
        (if(key in read.access.expected)LocalWork.moduleSnapshot(c,key).stamp else LocalWork.editorSnapshot(c,key).stamp)==stamp
    }
    fun requestIdentity(request:JSONObject):OperationInspectionSources.Identity? {
        val action=request.getString("action")
        if(request.has("cursor"))require(request.opt("cursor") is String && request.getString("cursor").matches(Regex("0|[1-9][0-9]{0,3}")))
        if(action=="list") {require(fields(request) in setOf(setOf("action"),setOf("action","cursor")));return null}
        require(action in setOf("inspect","cancel"));val extra=if(action=="cancel")setOf("token","request","confirm") else emptySet()
        require(fields(request)==setOf("action","operation","projectId","mode","recordId","key")+extra)
        val id=OperationInspectionSources.identity(JSONObject().also {v->for(field in listOf("operation","projectId","mode","recordId"))v.put(field,request.get(field))})
        require(uuid(request.getString("key")))
        if(action=="cancel")require(hash.matches(request.getString("token")) && uuid(request.getString("request")) && request.optString("confirm")=="cancel_without_dispatch")
        return id
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu) &&
            (page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true))
        val action=request.getString("action");val requestedIdentity=requestIdentity(request)
        if(action=="list")return list(c,owner,menu,request)
        val identity=requireNotNull(requestedIdentity)
        val project=identity.projectId;val key=request.getString("key");val material=identity.sourceId
        val read=read(c,owner,menu,project,material,key)
        if(index(read.queue).has(key)) {
            val result=terminal(read.data,read.queue,key,read.archive)
            if(action=="cancel")require(request.optString("confirm")=="cancel_without_dispatch" && request.optString("token")==result.getString("token") &&
                request.optString("request")==result.getString("cancellation")) {"This cancellation belongs to a different review. The original archive is retained."}
            require(permitted(c,owner,menu,project,read) && stable(c,read));return result
        }
        val row=rows(read.queue).single {it.optString("key")==key}
        if(action=="inspect")return inspect(read.data,row,read.stamps).also {require(permitted(c,owner,menu,project,read) && stable(c,read))}
        require(request.optString("confirm")=="cancel_without_dispatch" && read.archive.length()==0 && read.stamps.getValue(read.archiveKey).isEmpty())
        val next=cancel(read.data,read.queue,key,request.getString("token"),request.getString("request"),read.stamps)
        val writes=linkedMapOf(read.archiveKey to next.archive,read.source to next.data,read.queueKey to next.queue)
        require(c.noBackupFilesDir.usableSpace>32L*1024*1024+writes.values.sumOf {JsonUtf8.bytes(it).size.toLong()}) {"More phone storage is needed to archive the original. Nothing was cancelled."}
        require(LocalWork.editorTransaction(c,read.stamps,writes) {permitted(c,owner,menu,project,read)}) {"The original choice, queue or project access changed. Nothing was cancelled."}
        return next.reply
    }
    private fun list(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        require(fields(request)==setOf("action") || fields(request)==setOf("action","cursor"))
        val raw=if(request.has("cursor"))request.getString("cursor") else "0";require(raw.matches(Regex("0|[1-9][0-9]{0,3}")))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey);val entries=index(queue.value)
        val ids=entries.keys().asSequence().sorted().toList();var position=raw.toInt();require(position in 0..ids.size)
        var visited=0;val items=JSONArray()
        while(position<ids.size && items.length()<4 && visited++<16) {
            val key=ids[position];val locator=entries.getJSONObject(key)
            val result=runCatching {
                val project=locator.getString("projectId");val read=read(c,owner,menu,project,locator.getString("sourceKey"),key)
                val terminal=terminal(read.data,read.queue,key,read.archive)
                require(permitted(c,owner,menu,project,read) && stable(c,read));terminal
            }.getOrNull()
            if(result!=null && !OperationInspectionBudget.append(items,result) {page->JSONObject().put("supported",true).put("history",JSONObject().put("items",page).put("nextCursor",(position+1).toString()))})break
            position++
        }
        require(EditorRecovery.current(c,owner,menu) && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp)
        return JSONObject().put("supported",true).put("history",JSONObject().put("items",items).put("nextCursor",if(position<ids.size)position.toString() else JSONObject.NULL))
    }
}
