package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Explicit local recovery. No network call, automatic claim or authoritative
 * business action belongs in this object. Original rows and chunks are retained. */
internal object EditorRecovery {
    private val hash=Regex("[0-9a-f]{64}")
    private val states=setOf("draft","pending","sending","review")
    private fun list(rows:JSONArray?)=(0 until (rows?.length()?:0)).map { rows!!.getJSONObject(it) }
    fun generation(key:String)=LocalWork.digest(key)
    fun merge(prior:JSONArray,submitted:JSONArray,allows:(JSONObject)->Boolean):JSONArray {
        val held=list(prior).filter {it.has("recovery")}.associateBy {it.getString("key")}
        val editable=JSONArray()
        for(row in list(submitted)) {
            val saved=held[row.optString("key")]
            if(saved!=null)require(fingerprint(saved)==fingerprint(row)) { "Review recovered work before changing it." }
            else {
                require(!row.has("recovery"))
                editable.put(row)
            }
        }
        return EditorAccess.merge(prior,editable) { !it.has("recovery") && allows(it) }
    }
    fun fingerprint(value:Any?):String=LocalWork.digest(canonical(value))
    private fun canonical(value:Any?):String=when(value) {
        null,JSONObject.NULL -> "null"
        is JSONObject -> value.keys().asSequence().toList().sorted().joinToString(",","{","}") {
            JSONObject.quote(it)+":"+canonical(value.get(it))
        }
        is JSONArray -> (0 until value.length()).joinToString(",","[","]") {canonical(value.get(it))}
        is String -> JSONObject.quote(value)
        else -> value.toString()
    }
    fun ledgerKey(owner:String)="editor:$owner:recovery"
    fun store(owner:String,menu:String)="editor:$owner:$menu"
    fun current(c:Context,owner:String,menu:String)=owner==ChatFiles.scope(c) &&
        QuotationRuntime.key(c)==store(owner,menu)+":quotation-options"
    fun ledger(owner:String,value:JSONObject):JSONObject {
        if(value.length()==0)return JSONObject().put("format",1).put("owner",owner).put("entries",JSONObject())
        require(value.getInt("format")==1 && value.getString("owner")==owner && value.getJSONObject("entries").length()<=1000)
        return value
    }
    fun menus(c:Context,owner:String):List<String> {
        val history=LocalWork.read(c,"editor:$owner:menu-history")
        if(history.length()==0)return emptyList()
        require(history.getInt("format")==1 && history.getString("owner")==owner)
        return (0 until history.getJSONArray("menus").length()).map { history.getJSONArray("menus").getString(it) }
            .also { require(it.all(hash::matches)) }.distinct().sorted()
    }
    fun available(c:Context,owner:String,menu:String)=runCatching {menus(c,owner).any {it!=menu}}.getOrDefault(false)

    private fun allowed(c:Context,owner:String,menu:String,row:JSONObject,exactVersion:Boolean=false)=
        current(c,owner,menu) && RecoveryAccess.allowed(c,owner,menu,row,exactVersion)
    private fun eligible(row:JSONObject)=row.optString("state") in states && row.optString("key").length in 1..160 &&
        row.optJSONObject("input")!=null
    private fun handle(owner:String,source:String,row:JSONObject)=LocalWork.digest(owner+"\u0000"+source+"\u0000"+
        row.getString("key")+"\u0000"+fingerprint(row))
    private fun summary(source:String,row:JSONObject)=JSONObject().put("source",source).put("key",row.getString("key"))
        .put("fingerprint",fingerprint(row)).put("kind",row.getString("kind")).put("label",row.optString("label").take(300))
        .put("state",row.getString("state")).put("file",row.optJSONObject("file"))

    fun page(c:Context,owner:String,menu:String,cursor:String):JSONObject {
        require(current(c,owner,menu))
        val sources=menus(c,owner).filter {it!=menu}
        val parts=cursor.ifEmpty {"0:0"}.split(':')
        require(parts.size==2)
        var m=parts[0].toInt();var r=parts[1].toInt()
        require(m in 0..sources.size && r in 0..250)
        val result=JSONArray()
        var visited=0
        while(m<sources.size && visited++<4 && result.length()<25) {
            val value=LocalWork.editorSnapshot(c,store(owner,sources[m])).value
            val rows=list(value.optJSONArray("rows"))
            require(rows.size<=250)
            val retained=CutlistLocalDrafts.protectedKeys(JSONArray(rows))
            while(r<rows.size && result.length()<25) {
                val row=rows[r++]
                if(row.optString("key") !in retained && eligible(row) && allowed(c,owner,menu,row))result.put(summary(sources[m],row)
                    .put("conflict",row.optJSONObject("recovery")?.optBoolean("conflict")==true || !allowed(c,owner,menu,row,true)))
            }
            if(r>=rows.size){m++;r=0}
        }
        require(current(c,owner,menu))
        return JSONObject().put("items",result).put("next",if(m<sources.size)"$m:$r" else JSONObject.NULL)
    }

    private fun source(c:Context,owner:String,menu:String,request:JSONObject):Pair<WorkspaceDb.EditorSnapshot,JSONObject> {
        val old=request.getString("source")
        require(old!=menu && hash.matches(old) && old in menus(c,owner))
        val snapshot=LocalWork.editorSnapshot(c,store(owner,old))
        val rows=list(snapshot.value.optJSONArray("rows"))
        require(rows.size<=250)
        val row=rows.single {it.optString("key")==request.getString("key")}
        require(row.getString("key") !in CutlistLocalDrafts.protectedKeys(JSONArray(rows))) {"This project creation and its panel draft must remain together in their original workspace."}
        require(eligible(row) && fingerprint(row)==request.getString("fingerprint") && allowed(c,owner,menu,row))
        row.optJSONObject("recovery")?.let { hold ->
            val book=ledger(owner,LocalWork.read(c,ledgerKey(owner))).getJSONObject("entries").getJSONObject(hold.getString("handle"))
            require(book.getString("target")==old && book.getString("phase")=="committed" &&
                book.getString("restoredFingerprint")==fingerprint(row))
        }
        return snapshot to row
    }

    fun inspect(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        val row=source(c,owner,menu,request).second
        val conflict=row.optJSONObject("recovery")?.optBoolean("conflict")==true || !allowed(c,owner,menu,row,true)
        require(allowed(c,owner,menu,row))
        return JSONObject().put("row",JSONObject(row.toString())).put("conflict",conflict)
    }

    private fun intent(row:JSONObject):String {
        val copy=JSONObject(row.toString())
        for(field in listOf("state","error","claim","remote","created","label","recovery"))copy.remove(field)
        return fingerprint(copy)
    }

    // Pure queue plan: conflicts never overwrite a current copy. A source row
    // is archived before retirement; its attachment index/files are untouched.
    fun plan(owner:String,sourceMenu:String,targetMenu:String,source:JSONObject,target:JSONObject,row:JSONObject,
             attachment:String?=null,conflict:Boolean=false):Triple<JSONObject,JSONObject,JSONObject> {
        require(sourceMenu!=targetMenu && hash.matches(sourceMenu) && hash.matches(targetMenu))
        val from=JSONObject(source.toString());val to=JSONObject(target.toString())
        val sourceRows=list(from.optJSONArray("rows"));val targetRows=list(to.optJSONArray("rows"))
        require(sourceRows.size<=250 && targetRows.size<=250 && sourceRows.map {it.getString("key")}.distinct().size==sourceRows.size &&
            targetRows.map {it.getString("key")}.distinct().size==targetRows.size)
        require(sourceRows.any {fingerprint(it)==fingerprint(row)})
        require(row.getString("key") !in CutlistLocalDrafts.protectedKeys(JSONArray(sourceRows)) &&
            row.getString("key") !in CutlistLocalDrafts.protectedKeys(JSONArray(targetRows))) {"This project creation and its panel draft must remain together in their original workspace."}
        val same=targetRows.find {it.optString("key")==row.getString("key")}
        if(same!=null)require(!row.has("file") && !same.has("file") && !row.has("claim") && !same.has("claim") &&
            row.optString("state") in setOf("draft","pending") && same.optString("state")==row.optString("state") && intent(same)==intent(row)) {
            "A different phone copy uses this operation ID. Both copies are retained for review."
        }
        val id=handle(owner,sourceMenu,row)
        val hold=row.optJSONObject("recovery")
        val priorState=hold?.getString("state")?:row.getString("state")
        val ambiguous=hold?.getBoolean("ambiguous") ?: (row.has("claim") || row.optString("state") in setOf("sending","review"))
        val stale=conflict || hold?.optBoolean("conflict")==true
        val entry=JSONObject().put("source",sourceMenu).put("key",row.getString("key")).put("fingerprint",fingerprint(row))
            .put("target",targetMenu).put("phase","committed").put("state",priorState)
            .put("ambiguous",ambiguous)
            .put("conflict",stale)
            .put("duplicate",same!=null)
        if(same==null)require(targetRows.size<250)
        // An identical local operation is one copy, but it still enters the
        // same explicit hold so recovery never leaves a new replay path.
        val restored=JSONObject((same?:row).toString()).put("state","review").put("recovery",JSONObject()
                .put("handle",id).put("state",priorState).put("ambiguous",entry.getBoolean("ambiguous")).put("conflict",stale))
                .put("error",if(stale)"The server record changed. Recovered copy is held for comparison; nothing has been sent."
                    else "Recovered phone copy. Review before continuing; nothing has been sent.")
        if(attachment!=null)restored.getJSONObject("file").put("key",attachment)
        entry.put("restoredFingerprint",fingerprint(restored))
        to.put("rows",JSONArray(if(same==null)targetRows+restored else targetRows.map {if(it===same)restored else it}))
            .put("version",to.optLong("version")+1)
        from.put("rows",JSONArray(sourceRows.filterNot {it.getString("key")==row.getString("key")}))
            .put("version",from.optLong("version")+1)
        require(from.toString().length<=6*1024*1024 && to.toString().length<=6*1024*1024)
        return Triple(from,to,entry)
    }

    // Each copied chunk is authenticated using its old key, sealed using the
    // new key, and read back before a queue can reference it. Retries compare.
    fun copyFile(file:JSONObject,sourceIndex:JSONObject,targetIndex:JSONObject,targetId:String,
                 read:(Boolean,String,Int)->ByteArray?,write:(String,Int,ByteArray)->Unit,current:()->Boolean):JSONObject {
        val old=file.getString("key")
        val size=file.getInt("size")
        require(UUID.fromString(old).toString()==old && UUID.fromString(targetId).toString()==targetId && size in 1..16*1024*1024)
        require(sourceIndex.getJSONObject(old).getInt("size")==size)
        require(targetIndex.length()<256 && !targetIndex.has(targetId))
        require(targetIndex.keys().asSequence().sumOf {targetIndex.getJSONObject(it).getLong("size")}+size<=256L*1024*1024)
        var remaining=size;var i=0
        while(remaining>0) {
            check(current()) { "Workspace access changed" }
            val bytes=requireNotNull(read(false,old,i)) { "Original attachment is incomplete. Its saved bytes were retained." }
            require(bytes.size==minOf(EditorFiles.CHUNK,remaining))
            val previous=read(true,targetId,i)
            if(previous==null)write(targetId,i,bytes) else require(previous.contentEquals(bytes))
            require(read(true,targetId,i)?.contentEquals(bytes)==true)
            remaining-=bytes.size;i++
        }
        check(current()) { "Workspace access changed" }
        return JSONObject(targetIndex.toString()).put(targetId,JSONObject().put("size",size).put("time",System.currentTimeMillis()))
    }

    fun confirmed(entry:JSONObject,menu:String,rows:JSONArray,id:String) {
        require(entry.getString("target")==menu) { "This copy was recovered in another workspace version. Find the newer saved copy." }
        require(entry.getString("phase") in setOf("committed","continued"))
        if(entry.getString("phase")=="committed") {
            val row=list(rows).single {it.optString("key")==entry.getString("key")}
            require(row.optJSONObject("recovery")?.optString("handle")==id &&
                entry.getString("restoredFingerprint")==fingerprint(row)) { "The recovered copy changed. Reopen phone saves." }
        }
    }

    fun continuation(row:JSONObject,entry:JSONObject,menu:String,reviewed:String):String {
        require(row.getJSONObject("recovery").getString("handle")==reviewed) { "The reviewed copy changed. Reopen before continuing." }
        require(!entry.optBoolean("conflict")) { "The server record changed. Keep this copy for review and reconcile it with the current record." }
        require(entry.getString("target")==menu && entry.getString("key")==row.getString("key") &&
            entry.getString("phase")=="committed" && !entry.getBoolean("ambiguous")) {
            "Delivery was unconfirmed. Check the online record; this copy cannot be automatically resubmitted."
        }
        val state=entry.getString("state")
        require(entry.getString("restoredFingerprint")==fingerprint(row) && state in setOf("draft","pending"))
        return state
    }

    fun restore(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        val sourceMenu=request.getString("source")
        require(hash.matches(sourceMenu) && hash.matches(request.getString("fingerprint")) && current(c,owner,menu))
        val requestedId=LocalWork.digest(owner+"\u0000"+sourceMenu+"\u0000"+request.getString("key")+"\u0000"+request.getString("fingerprint"))
        val existing=ledger(owner,LocalWork.read(c,ledgerKey(owner))).getJSONObject("entries").optJSONObject(requestedId)
        if(existing?.optString("phase") in setOf("committed","continued")) {
            val archive=LocalWork.read(c,"editor:$owner:recovery-copy:$requestedId")
            require(archive.getString("owner")==owner && archive.getString("source")==sourceMenu)
            require(allowed(c,owner,menu,JSONObject(archive.getString("raw"))))
            confirmed(requireNotNull(existing),menu,LocalWork.editorSnapshot(c,store(owner,menu)).value.optJSONArray("rows")?:JSONArray(),requestedId)
            return JSONObject().put("restored",true).put("already",true).put("continued",existing.getString("phase")=="continued")
        }
        val (original,row)=source(c,owner,menu,request)
        val fromKey=store(owner,sourceMenu);val toKey=store(owner,menu)
        val id=handle(owner,sourceMenu,row)
        val ledgerId=ledgerKey(owner)
        var book=LocalWork.editorSnapshot(c,ledgerId)
        var value=ledger(owner,book.value)
        val entries=value.getJSONObject("entries")
        val previous=entries.optJSONObject(id)
        require(previous?.optString("phase")!="committed") { "This copy was already recovered." }
        require(entries.length()<1000 || previous!=null)
        val copies=previous?.optJSONObject("copies")?:JSONObject()
        if(row.has("file") && !copies.has(menu)) {
            require(copies.length()<8)
            copies.put(menu,UUID.randomUUID().toString())
        }
        entries.put(id,JSONObject().put("source",sourceMenu).put("key",row.getString("key"))
            .put("fingerprint",fingerprint(row)).put("phase","preparing").put("copies",copies))
        require(value.toString().length<=2*1024*1024)
        require(LocalWork.editorTransaction(c,mapOf(ledgerId to book.stamp),mapOf(ledgerId to value)) {
            allowed(c,owner,menu,row)
        }) { "Recovery changed. Reopen the saved copy." }
        book=LocalWork.editorSnapshot(c,ledgerId);value=ledger(owner,book.value)
        val target=LocalWork.editorSnapshot(c,toKey)
        val targetUploads=LocalWork.editorSnapshot(c,"$toKey:uploads")
        val sourceUploads=LocalWork.editorSnapshot(c,"$fromKey:uploads")
        var uploads=targetUploads.value
        val file=row.optJSONObject("file")
        val fileId=if(file!=null)copies.getString(menu) else null
        // Detect conflicting target rows before copying large attachments.
        val (from,to,entry)=plan(owner,sourceMenu,menu,original.value,target.value,row,fileId,!allowed(c,owner,menu,row,true))
        if(file!=null) {
            val descriptor=JSONObject(file.toString()).put("key",file.optString("key",row.getString("key")))
            require(c.noBackupFilesDir.usableSpace>descriptor.getLong("size")+32L*1024*1024) { "More phone storage is needed. Original work is retained." }
            uploads=copyFile(descriptor,sourceUploads.value,targetUploads.value,requireNotNull(fileId),{dest,key,index->
                LocalWork.bytes(c,"${if(dest)toKey else fromKey}:file:$key:$index")
            },{key,index,bytes->LocalWork.saveBytes(c,"$toKey:file:$key:$index",bytes)},{current(c,owner,menu)})
        }
        entry.put("copies",copies)
        value.getJSONObject("entries").put(id,entry)
        val archiveId="editor:$owner:recovery-copy:$id"
        val archive=LocalWork.editorSnapshot(c,archiveId)
        require(archive.value.length()==0)
        val saved=JSONObject().put("format",1).put("owner",owner).put("source",sourceMenu)
            .put("raw",row.toString()).put("fingerprint",fingerprint(row))
        val expected=mapOf(fromKey to original.stamp,toKey to target.stamp,ledgerId to book.stamp,
            "$fromKey:uploads" to sourceUploads.stamp,"$toKey:uploads" to targetUploads.stamp,archiveId to archive.stamp)
        val writes=mapOf(fromKey to from,toKey to to,ledgerId to value,"$toKey:uploads" to uploads,archiveId to saved)
        require(LocalWork.editorTransaction(c,expected,writes) {
            allowed(c,owner,menu,row) && (entry.getBoolean("conflict") || allowed(c,owner,menu,row,true))
        }) {
            "Recovery changed before commit. Original work is retained; reopen to retry."
        }
        return JSONObject().put("restored",true).put("duplicate",entry.getBoolean("duplicate"))
    }

    fun release(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        val key=store(owner,menu);val bookKey=ledgerKey(owner)
        val saved=LocalWork.editorSnapshot(c,key);val book=LocalWork.editorSnapshot(c,bookKey)
        val data=ledger(owner,book.value)
        val row=list(saved.value.optJSONArray("rows")).single {it.optString("key")==request.getString("key")}
        val hold=row.getJSONObject("recovery")
        val entry=data.getJSONObject("entries").getJSONObject(hold.getString("handle"))
        val state=continuation(row,entry,menu,request.getString("handle"))
        require(allowed(c,owner,menu,row,true)) { "The server record changed or access expired. Keep this copy for review and reopen the current record." }
        row.remove("recovery");row.remove("error");row.put("state",state)
        entry.put("phase","continued")
        saved.value.put("version",saved.value.optLong("version")+1)
        require(LocalWork.editorTransaction(c,mapOf(key to saved.stamp,bookKey to book.stamp),mapOf(key to saved.value,bookKey to data)) {
            allowed(c,owner,menu,row,true)
        }) { "Recovery changed. Reopen before continuing." }
        return JSONObject().put("continued",true)
    }
}
