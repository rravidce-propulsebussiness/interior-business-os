package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Terminal cancellation is local and limited to an exact native report that
 * was never claimed. Submitted children keep their own cancellation identity. */
internal object ProjectDailyReportCancellation {
    private const val INDEX="projectDailyReportCancelled"
    private val hash=Regex("[a-f0-9]{64}")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun fields(value:JSONObject)=value.keys().asSequence().toSet()
    private fun uuid(value:String)=ProjectDailyReportSources.uuid(value)
    private fun index(queue:JSONObject):JSONObject {
        if(!queue.has(INDEX))return JSONObject()
        return queue.getJSONObject(INDEX).also {require(it.length()<=1000 && it.keys().asSequence().all(::uuid))}
    }
    fun available(queue:JSONObject)=runCatching {index(queue).length()>0}.getOrDefault(false)
    fun retired(queue:JSONObject,operation:String)=index(queue).has(operation)
    private fun storage(data:JSONObject,operation:String):String {
        val base=ProjectDailyReportDrafts.key(data.getString("owner"),data.getString("menu"),data.getString("projectId"))
        return if(data.has("retained"))ProjectDailyReportDrafts.childKey(base,operation) else base
    }
    fun original(data:JSONObject,row:JSONObject):JSONObject {
        ProjectDailyReportDrafts.document(data.getString("owner"),data.getString("menu"),data.getString("projectId"),data)
        return ProjectDailyReportDrafts.original(data,row)
    }
    fun neverDispatched(data:JSONObject,row:JSONObject):Boolean=runCatching {
        val value=original(data,row);val phase=row.getString("state");require(phase in setOf("pending","review") && data.opt("format")==2)
        require(fields(data).all {it in setOf("format","owner","menu","projectId","sourceId","projectTitle","slot","archives","retained")} &&
            fields(value)==setOf("target","values","epoch","submission") && fields(value.getJSONObject("submission"))==setOf("key","phase","sourceToken","fingerprint") &&
            fields(row.getJSONObject("projectDailyReport"))==setOf("format","sourceId","epoch"))
        require(fields(row)==setOf("key","kind","state","created","label","input","projectDailyReport")+if(phase=="review")setOf("error") else emptySet())
        require((row.opt("created") is Int || row.opt("created") is Long) && row.getLong("created")>0 &&
            row.optString("label")=="Daily report · ${value.getJSONObject("values").getString("report_date")}" && (phase!="review" || row.opt("error")==ProjectDailyReportDrafts.UNSENT_REVIEW_MESSAGE))
        true
    }.getOrDefault(false)
    private fun archiveId(data:JSONObject,value:JSONObject)=LocalWork.digest(storage(data,value.getJSONObject("submission").getString("key"))+"\u0000"+EditorRecovery.fingerprint(value))
    private fun archiveKey(data:JSONObject,id:String)=ProjectDailyReportDrafts.archiveKey(storage(data,data.getJSONObject("slot").getJSONObject("submission").getString("key")),id)
    private fun parse(raw:String):JSONObject {
        val parser=JSONTokener(raw);val value=parser.nextValue();require(value is JSONObject && parser.nextClean()==0.toChar());return value
    }
    fun verifyArchive(data:JSONObject,value:JSONObject,archive:JSONObject):JSONObject {
        val cancellation=archive.getJSONObject("cancellation")
        require(fields(cancellation)==setOf("format","key","request","token","status","queueFingerprint","queueRaw","sourceMetadata","created") && cancellation.opt("format")==1 && cancellation.optString("status")=="cancelled" &&
            uuid(cancellation.optString("key")) && uuid(cancellation.optString("request")) && hash.matches(cancellation.optString("token")) && hash.matches(cancellation.optString("queueFingerprint")) &&
            (cancellation.opt("created") is Int || cancellation.opt("created") is Long) && cancellation.getLong("created")>0)
        val metadata=cancellation.getJSONObject("sourceMetadata");require(metadata.opt("format")==2 && fields(metadata).all {it in setOf("format","projectTitle","retained")})
        val proof=copy(metadata).put("slot",value)
        for(field in listOf("owner","menu","projectId","sourceId")) {require(archive.getString(field)==data.getString(field));proof.put(field,archive.getString(field))}
        val row=parse(cancellation.getString("queueRaw"));require(row.optString("key")==cancellation.getString("key") && EditorRecovery.fingerprint(row)==cancellation.getString("queueFingerprint") && neverDispatched(proof,row))
        require(data.has("retained")==proof.has("retained") && (!proof.has("retained") || EditorRecovery.fingerprint(proof.getJSONObject("retained"))==EditorRecovery.fingerprint(data.getJSONObject("retained"))))
        return cancellation
    }
    fun token(data:JSONObject,row:JSONObject,stamps:Map<String,String>):String {
        val operation=row.getString("key");val id=archiveId(data,data.getJSONObject("slot"));val archive=archiveKey(data,id)
        require(stamps.keys==ProjectDailyReportDrafts.proofKeys(data,operation)+archive && stamps.all {(key,stamp)->hash.matches(stamp) || stamp.isEmpty() &&
            (key==archive || !data.has("retained") && key==ProjectDailyReportDrafts.childKey(storage(data,operation),operation))})
        val proof=JSONObject();stamps.forEach {(key,value)->proof.put(key,value)}
        return LocalWork.digest("daily-report-cancel-never-dispatched-v1\u0000"+storage(data,operation)+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot"))+"\u0000"+
            EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(proof))
    }
    fun inspect(data:JSONObject,row:JSONObject,stamps:Map<String,String>):JSONObject {
        val value=original(data,row);val token=token(data,row,stamps);val allowed=neverDispatched(data,row) && stamps[archiveKey(data,archiveId(data,value))]==""
        return JSONObject().put("supported",true).put("projectId",data.getString("projectId")).put("key",row.getString("key"))
            .put("target",ProjectDailyReportSources.target(value.getJSONObject("target")).publicJson()).put("values",copy(value.getJSONObject("values"))).put("status",row.getString("state"))
            .put("token",token).put("canCancel",allowed).put("reason",if(allowed)"This exact report was never dispatched. Cancellation archives its original text and removes only its own queued action."
                else "This report cannot be proven unsent. Its exact original remains retained for receipt review.")
    }
    fun terminal(data:JSONObject,inventory:JSONObject,queue:JSONObject,operation:String,archive:JSONObject):JSONObject {
        val locator=index(queue).getJSONObject(operation);require(fields(locator)==setOf("projectId","archive","retained") && locator.opt("retained") is Boolean &&
            locator.getString("projectId")==data.getString("projectId") && hash.matches(locator.optString("archive")) && locator.getBoolean("retained")==data.has("retained"))
        val id=locator.getString("archive");val metadata=data.getJSONObject("archives").getJSONObject(id)
        require(metadata.optString("status")=="cancelled" && metadata.optString("cancellation")==operation && ProjectDailyReportDrafts.rows(queue).none {it.getString("key")==operation})
        val value=ProjectDailyReportDrafts.archived(data,storage(data,operation),id,metadata,archive);val cancellation=verifyArchive(data,value,archive);require(cancellation.getString("key")==operation)
        if(data.has("retained")) {
            val ref=inventory.getJSONObject("entries").getJSONObject(operation);require(ref.getString("cancelled")==id)
            val original=copy(ref).apply {remove("cancelled")};require(EditorRecovery.fingerprint(original)==EditorRecovery.fingerprint(data.getJSONObject("retained")) &&
                EditorRecovery.fingerprint(original)==EditorRecovery.fingerprint(ProjectDailyReportDrafts.reference(ProjectDailyReportDrafts.key(data.getString("owner"),data.getString("menu"),data.getString("projectId")),copy(data).put("slot",value))))
        } else require(!inventory.getJSONObject("entries").has(operation))
        return JSONObject().put("supported",true).put("projectId",data.getString("projectId")).put("key",operation).put("target",ProjectDailyReportSources.target(value.getJSONObject("target")).publicJson())
            .put("values",copy(value.getJSONObject("values"))).put("status","cancelled").put("token",cancellation.getString("token")).put("canCancel",false)
            .put("reason","Cancelled before dispatch. This report's complete original remains archived on the phone.").put("archive",id).put("cancellation",cancellation.getString("request"))
    }
    data class Plan(val data:JSONObject,val index:JSONObject,val queue:JSONObject,val archive:JSONObject,val archiveId:String,val reply:JSONObject)
    fun cancel(data:JSONObject,inventory:JSONObject,queue:JSONObject,operation:String,expected:String,request:String,stamps:Map<String,String>):Plan {
        require(uuid(operation) && uuid(request) && hash.matches(expected));val row=ProjectDailyReportDrafts.rows(queue).single {it.getString("key")==operation};val shown=inspect(data,row,stamps)
        require(shown.getBoolean("canCancel") && shown.getString("token")==expected) {"The report, queue or project access changed. No original was cancelled."}
        val value=data.getJSONObject("slot");val id=archiveId(data,value);val next=copy(data);val archives=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)};val history=index(queue)
        require(archives.length()<ProjectDailyReportDrafts.LIMIT && !archives.has(id) && history.length()<1000 && !history.has(operation))
        val archive=JSONObject().put("format",1).put("fingerprint",EditorRecovery.fingerprint(value)).put("raw",value.toString())
        for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
        val metadata=JSONObject().put("format",2);for(field in listOf("projectTitle","retained"))if(data.has(field))metadata.put(field,data.get(field))
        archive.put("cancellation",JSONObject().put("format",1).put("key",operation).put("request",request).put("token",expected).put("status","cancelled")
            .put("queueFingerprint",EditorRecovery.fingerprint(row)).put("queueRaw",row.toString()).put("sourceMetadata",metadata).put("created",System.currentTimeMillis()))
        archives.put(id,JSONObject().put("fingerprint",EditorRecovery.fingerprint(value)).put("status","cancelled").put("cancellation",operation));next.remove("slot")
        val nextIndex=if(data.has("retained"))copy(inventory).also {it.getJSONObject("entries").getJSONObject(operation).put("cancelled",id)} else inventory
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(ProjectDailyReportDrafts.rows(queue).filter {it.getString("key")!=operation}))
            .put(INDEX,copy(history).put(operation,JSONObject().put("projectId",data.getString("projectId")).put("archive",id).put("retained",data.has("retained"))))
        require(saved.toString().toByteArray().size<=6*1024*1024)
        val reply=terminal(next,nextIndex,saved,operation,archive)
        return Plan(next,nextIndex,saved,archive,id,reply)
    }
    private data class Read(val data:JSONObject,val index:JSONObject,val queue:JSONObject,val storage:String,val indexKey:String,val queueKey:String,val archiveKey:String,
                            val archive:JSONObject,val stamps:Map<String,String>,val access:ProjectScheduleSources.ReadSnapshot)
    private fun read(c:Context,owner:String,menu:String,project:String,operation:String):Read {
        require(EditorRecovery.current(c,owner,menu) && uuid(operation));val base=ProjectDailyReportDrafts.key(owner,menu,project);val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val locator=index(queue.value).optJSONObject(operation);val data:JSONObject;val inventory:JSONObject;val storage:String;val expected=linkedMapOf(queueKey to queue.stamp)
        if(locator!=null) {
            require(locator.optString("projectId")==project && locator.opt("retained") is Boolean && hash.matches(locator.optString("archive")))
            val savedIndex=LocalWork.editorSnapshot(c,ProjectDailyReportDrafts.indexKey(base));inventory=ProjectDailyReportDrafts.index(owner,menu,project,savedIndex.value);expected[ProjectDailyReportDrafts.indexKey(base)]=savedIndex.stamp
            storage=if(locator.getBoolean("retained"))ProjectDailyReportDrafts.childKey(base,operation) else base
            val source=LocalWork.editorSnapshot(c,storage);data=ProjectDailyReportDrafts.document(owner,menu,project,source.value);require(source.stamp.isNotEmpty());expected[storage]=source.stamp
        } else {
            val source=ProjectDailyReportDrafts.locate(owner,menu,project,operation){LocalWork.editorSnapshot(c,it)};data=source.data;inventory=source.index;storage=source.storage;expected.putAll(source.stamps)
            original(data,ProjectDailyReportDrafts.rows(queue.value).single {it.getString("key")==operation})
        }
        val id=locator?.getString("archive")?:archiveId(data,data.getJSONObject("slot"));val key=ProjectDailyReportDrafts.archiveKey(storage,id);val archive=LocalWork.editorSnapshot(c,key);expected[key]=archive.stamp
        val access=ProjectScheduleSources.readProject(c,owner,menu,project);expected.putAll(access.expected)
        return Read(data,inventory,queue.value,storage,ProjectDailyReportDrafts.indexKey(base),queueKey,key,archive.value,expected,access)
    }
    private fun permitted(c:Context,owner:String,menu:String,project:String,read:Read)=runCatching {
        EditorRecovery.current(c,owner,menu) && ProjectScheduleSources.readProject(c,owner,menu,project).expected==read.access.expected
    }.getOrDefault(false)
    private fun stable(c:Context,read:Read)=read.stamps.all {(key,stamp)->(if(key in read.access.expected)LocalWork.moduleSnapshot(c,key).stamp else LocalWork.editorSnapshot(c,key).stamp)==stamp}
    fun terminalFor(c:Context,owner:String,menu:String,project:String,operation:String):JSONObject {
        val read=read(c,owner,menu,project,operation);val reply=terminal(read.data,read.index,read.queue,operation,read.archive)
        require(permitted(c,owner,menu,project,read) && stable(c,read));return reply
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu) && (page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true))
        if(request.optString("action")=="list")return list(c,owner,menu,request)
        val action=request.getString("action");require(action in setOf("inspect","cancel"));val extra=if(action=="cancel")setOf("token","cancellation","confirm") else emptySet()
        require(fields(request)==setOf("action","projectId","key")+extra);val project=request.getString("projectId");val operation=request.getString("key");val read=read(c,owner,menu,project,operation)
        if(retired(read.queue,operation)) {
            val reply=terminal(read.data,read.index,read.queue,operation,read.archive)
            if(action=="cancel")require(request.optString("confirm")=="cancel_without_dispatch" && request.optString("token")==reply.getString("token") && request.optString("cancellation")==reply.getString("cancellation"))
            require(permitted(c,owner,menu,project,read) && stable(c,read));return reply
        }
        val row=ProjectDailyReportDrafts.rows(read.queue).single {it.getString("key")==operation}
        if(action=="inspect")return inspect(read.data,row,read.stamps).also {require(permitted(c,owner,menu,project,read) && stable(c,read))}
        require(request.optString("confirm")=="cancel_without_dispatch" && read.archive.length()==0 && read.stamps.getValue(read.archiveKey).isEmpty())
        val next=cancel(read.data,read.index,read.queue,operation,request.getString("token"),request.getString("cancellation"),read.stamps)
        val writes=linkedMapOf(read.archiveKey to next.archive,read.storage to next.data,read.queueKey to next.queue);if(next.index!==read.index)writes[read.indexKey]=next.index
        ProjectDailyReportDrafts.space(c,*writes.values.toTypedArray());require(LocalWork.editorTransaction(c,read.stamps,writes){permitted(c,owner,menu,project,read)}) {"The original report or read authority changed. Nothing was cancelled."}
        return next.reply
    }
    private fun list(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        require(fields(request)==setOf("action") || fields(request)==setOf("action","cursor"));val raw=if(request.has("cursor"))request.getString("cursor") else "0";require(raw.matches(Regex("0|[1-9][0-9]{0,3}")))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey);val entries=index(queue.value);val ids=entries.keys().asSequence().sorted().toList()
        var cursor=raw.toInt();require(cursor in 0..ids.size);var visited=0;val items=JSONArray()
        while(cursor<ids.size && items.length()<4 && visited++<16) {
            val operation=ids[cursor++];val locator=entries.getJSONObject(operation)
            runCatching {terminalFor(c,owner,menu,locator.getString("projectId"),operation)}.getOrNull()?.let(items::put)
        }
        require(EditorRecovery.current(c,owner,menu) && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp)
        return JSONObject().put("supported",true).put("history",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
    }
}
