package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID

/** One unfinished gate-entry form per project; submitted originals can move
 * into independently addressed documents without changing their delivery. */
internal object ProjectGateDrafts {
    private const val RETAINED_LIMIT=128
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(queue:JSONObject)=(0 until (queue.optJSONArray("rows")?.length()?:0)).map {queue.getJSONArray("rows").getJSONObject(it)}
    fun key(owner:String,menu:String,project:String)="editor:$owner:$menu:project-gate:$project"
    fun indexKey(storage:String)="$storage:submitted-index"
    fun childKey(storage:String,id:String):String {
        require(NativeCallUiPolicy.validConnection(id));return "$storage:submitted:$id"
    }
    fun document(owner:String,menu:String,project:String,stored:JSONObject):JSONObject {
        require(owner.length==73 && NativeCallUiPolicy.validConnection(owner.substringBefore(':')) && NativeCallUiPolicy.validConnection(owner.substringAfter(':')) &&
            hash.matches(menu) && NativeCallUiPolicy.validConnection(project))
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("projectId",project).put("sourceId",ProjectGateCommands.sourceId(project))
        require(stored.opt("format") in setOf(1,2) && stored.getString("owner")==owner && stored.getString("menu")==menu && stored.getString("projectId")==project &&
            stored.getString("sourceId")==ProjectGateCommands.sourceId(project))
        return copy(stored)
    }
    private fun slot(data:JSONObject):JSONObject? {
        if(!data.has("slot"))return null
        val value=data.getJSONObject("slot");require(NativeCallUiPolicy.validConnection(value.optString("epoch")))
        if(value.has("draftId"))require(NativeCallUiPolicy.validConnection(value.optString("draftId")))
        ProjectGateCommands.validateValues(value.getJSONObject("values"))
        if(value.has("submission"))value.getJSONObject("submission").let {
            require(it.optString("phase") in phases && NativeCallUiPolicy.validConnection(it.optString("key")))
            if(it.optString("phase")=="done")require(confirmed(data,value))
        }
        return value
    }
    fun draftId(data:JSONObject):String?=slot(data)?.let {it.optString("draftId").ifEmpty {it.getString("epoch")}}
    private fun immutable(value:JSONObject):JSONObject {
        val result=JSONObject().put("draftId",value.optString("draftId").ifEmpty {value.getString("epoch")})
            .put("epoch",value.getString("epoch")).put("values",copy(value.getJSONObject("values")))
        value.optJSONObject("submission")?.let {submitted->
            result.put("submission",JSONObject().put("key",submitted.getString("key")).put("sourceToken",submitted.getString("sourceToken"))
                .put("fingerprint",submitted.getString("fingerprint")))
        }
        return result
    }
    fun index(owner:String,menu:String,project:String,stored:JSONObject):JSONObject {
        val data=document(owner,menu,project,stored)
        require(data.opt("format")==1 && !data.has("slot") && !data.has("archives"))
        if(!data.has("entries"))data.put("entries",JSONObject())
        val entries=data.getJSONObject("entries");require(entries.length()<=RETAINED_LIMIT)
        val storage=key(owner,menu,project)
        for(id in entries.keys()) {
            val ref=entries.getJSONObject(id)
            require(ref.keys().asSequence().toSet()==setOf("key","draftId","epoch","fingerprint","inputFingerprint") &&
                ref.getString("key")==childKey(storage,id) && NativeCallUiPolicy.validConnection(ref.getString("draftId")) &&
                NativeCallUiPolicy.validConnection(ref.getString("epoch")) && hash.matches(ref.getString("fingerprint")) && hash.matches(ref.getString("inputFingerprint")))
        }
        return data
    }
    fun reference(storage:String,data:JSONObject):JSONObject {
        require(storage==key(data.getString("owner"),data.getString("menu"),data.getString("projectId")))
        val value=requireNotNull(slot(data));val submitted=value.getJSONObject("submission")
        return JSONObject().put("key",childKey(storage,submitted.getString("key"))).put("draftId",draftId(data)).put("epoch",value.getString("epoch"))
            .put("fingerprint",EditorRecovery.fingerprint(immutable(value)))
            .put("inputFingerprint",EditorRecovery.fingerprint(ProjectGateCommands.derive(data.getString("projectId"),value.getJSONObject("values"))))
    }
    fun child(data:JSONObject,index:JSONObject,id:String,stored:JSONObject):JSONObject {
        val checked=document(data.getString("owner"),data.getString("menu"),data.getString("projectId"),stored)
        require(stored.length()>0 && checked.getJSONObject("slot").getJSONObject("submission").getString("key")==id)
        val ref=index.getJSONObject("entries").getJSONObject(id)
        require(EditorRecovery.fingerprint(ref)==EditorRecovery.fingerprint(checked.getJSONObject("retained")) &&
            EditorRecovery.fingerprint(ref)==EditorRecovery.fingerprint(reference(key(data.getString("owner"),data.getString("menu"),data.getString("projectId")),checked)))
        return checked
    }
    private fun indexedPending(index:JSONObject,row:JSONObject):Boolean=runCatching {
        require(ready(row))
        val ref=index.getJSONObject("entries").getJSONObject(row.getString("key"))
        ref.getString("epoch")==row.getJSONObject("projectGate").getString("epoch") &&
            ref.getString("inputFingerprint")==EditorRecovery.fingerprint(row.getJSONObject("input"))
    }.getOrDefault(false)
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
    private fun own(data:JSONObject,queue:JSONObject):Boolean {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val submitted=slot(data)?.optJSONObject("submission")
        if(submitted!=null) {
            val matches=rows(queue).filter {it.optString("key")==submitted.getString("key")};require(matches.size<=1)
            if(matches.isEmpty() && submitted.getString("phase")!="done")return false
            if(matches.isNotEmpty()) {
                original(data,matches.single());require(matches.single().getString("state")==submitted.getString("phase"))
            }
        }
        return true
    }
    fun held(data:JSONObject,queue:JSONObject,knownPending:(JSONObject)->Boolean={false}):Boolean =
        !own(data,queue) || ProjectGateCommands.held(queue,data.getString("projectId"),slot(data)?.optJSONObject("submission")?.getString("key"),knownPending)
    // Keep the previous pure helper argument for old fixtures; delivery holds
    // deliberately carry no authority to replace an unfinished form's token.
    @Suppress("UNUSED_PARAMETER")
    fun token(storage:String,data:JSONObject,submit:Boolean,blocked:Boolean):String {
        require(storage==key(data.getString("owner"),data.getString("menu"),data.getString("projectId")))
        return LocalWork.digest("gate-draft-v2\u0000"+storage+"\u0000"+submit+"\u0000"+EditorRecovery.fingerprint(slot(data)?.let(::immutable)))
    }
    fun view(storage:String,data:JSONObject,submit:Boolean,queue:JSONObject,knownPending:(JSONObject)->Boolean={false},retained:Int=0):JSONObject {
        val value=slot(data);val phase=value?.optJSONObject("submission")?.getString("phase")?:"draft";val blocked=runCatching {held(data,queue,knownPending)}.getOrDefault(true)
        val room=(data.optJSONObject("archives")?.length()?:0)+retained<RETAINED_LIMIT
        val canStart=submit && !blocked && value!=null && confirmed(data,value)
        val message=when {
            !submit -> "Gate-entry permission is unavailable. Earlier text remains saved for review."
            blocked -> "An earlier project save needs confirmation. Unfinished text can stay on this phone; another submission remains held."
            phase in setOf("sending","review") -> "Delivery needs confirmation. Sync can check the original receipt; this entry will not be submitted again."
            phase=="pending" -> "This entry is pending confirmation. Its original text remains saved."
            phase=="done" -> "This entry was acknowledged. Start another entry explicitly when you are ready."
            else -> ""
        }
        return JSONObject().put("supported",true).put("token",token(storage,data,submit,blocked)).put("projectId",data.getString("projectId"))
            .put("draftId",draftId(data)?:JSONObject.NULL).put("values",value?.getJSONObject("values")?:JSONObject.NULL).put("status",phase).put("conflict",!submit)
            .put("message",message).put("canStartAnother",canStart && room).put("canSaveDraft",submit && phase=="draft")
            .put("canSubmit",submit && phase=="draft" && !blocked).put("canWriteNext",submit && phase!="draft" && own(data,queue) && room)
    }
    @Suppress("UNUSED_PARAMETER") // Queue delivery cannot authorize or invalidate a raw save.
    fun save(storage:String,data:JSONObject,submit:Boolean,queue:JSONObject,expected:String,values:JSONObject):JSONObject {
        require(token(storage,data,submit,false)==expected && submit && slot(data)?.has("submission")!=true) {"This gate-entry form changed or is held. Its earlier text remains saved."}
        ProjectGateCommands.validateValues(values)
        return copy(data).put("slot",JSONObject().put("values",copy(values)).put("draftId",draftId(data)?:UUID.randomUUID().toString()).put("epoch",UUID.randomUUID().toString()))
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,data:JSONObject,allowed:Boolean,queue:JSONObject,expected:String,operation:String,knownPending:(JSONObject)->Boolean={false}):Submission {
        require(NativeCallUiPolicy.validConnection(operation));val value=requireNotNull(slot(data));val previous=value.optJSONObject("submission")
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected && previous.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")))
            val row=rows(queue).singleOrNull {it.optString("key")==operation};require(row!=null || confirmed(data,value))
            if(row!=null) {original(data,row);require(row.getString("state")==previous.getString("phase"))}
            return Submission(data,queue,row?:JSONObject(),true)
        }
        val checked=view(storage,data,allowed,queue,knownPending);require(checked.getString("token")==expected && checked.getBoolean("canSubmit"))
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
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,submit:Boolean,knownPending:(JSONObject)->Boolean={false}):Transition {
        require(NativeCallUiPolicy.validConnection(claim));val next=copy(data);val saved=copy(queue);val row=rows(saved).single {it.optString("key")==operation}
        require(ready(row));val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="pending")
        if(!submit || held(data,queue,knownPending))return Transition(data,queue,rows(queue).single {it.optString("key")==operation})
        row.put("state","sending");value.getJSONObject("submission").put("phase","sending")
        row.put("claim",claim).getJSONObject("projectGate").put("receiptVersion",1);value.getJSONObject("submission").put("receiptVersion",1)
        saved.put("version",saved.optLong("version")+1);return Transition(next,saved,row,true)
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
        val storage=key(owner,menu,project);val retainedKey=childKey(storage,operation)
        val common=setOf(EditorRecovery.store(owner,menu),"$base:module:projects","$base:module:${ProjectWorkspaces.PREFIX}$project")
        if(data.has("retained")) {
            require(EditorRecovery.fingerprint(data.getJSONObject("retained"))==EditorRecovery.fingerprint(reference(storage,data)))
            require(stamps.keys==common+setOf(retainedKey,indexKey(storage)) && stamps.values.all(hash::matches))
        } else if(stamps.containsKey(indexKey(storage))) {
            require(stamps.keys==common+setOf(storage,indexKey(storage),retainedKey) && stamps.getValue(retainedKey).isEmpty() &&
                stamps.all {(id,stamp)->id==retainedKey || id==indexKey(storage) && stamp.isEmpty() || hash.matches(stamp)})
        } else require(stamps.keys==common+storage && stamps.values.all(hash::matches)) // Existing single-source pure protocol.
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
    fun startAnother(storage:String,data:JSONObject,submit:Boolean,queue:JSONObject,expected:String,request:String,knownPending:(JSONObject)->Boolean={false},retained:Int=0):Restart {
        require(NativeCallUiPolicy.validConnection(request) && submit && !held(data,queue,knownPending));val original=requireNotNull(slot(data));val previous=original.optJSONObject("restart")
        if(previous?.optString("request")==request) {
            require(previous.getString("sourceToken")==expected && previous.getString("epoch")==original.getString("epoch") && !original.has("submission") &&
                EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(ProjectGateCommands.seed()))
            return Restart(data,previous.getString("archive"),null,true)
        }
        require(view(storage,data,submit,queue,knownPending,retained).getBoolean("canStartAnother") && expected==token(storage,data,submit,false))
        val fingerprint=EditorRecovery.fingerprint(original);val archiveId=LocalWork.digest(storage+"\u0000"+fingerprint)
        val archive=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",original.toString())
        for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
        val next=copy(data);val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()+retained<RETAINED_LIMIT || history.has(archiveId)) {"Earlier gate-entry storage is full. All saved entries remain retained."}
        val receipt=original.getJSONObject("submission").getJSONObject("receipt")
        history.put(archiveId,JSONObject().put("fingerprint",fingerprint).put("status","done").put("entryId",receipt.getString("entryId")).put("submissionId",receipt.getString("submissionId")))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("values",ProjectGateCommands.seed()).put("draftId",UUID.randomUUID().toString()).put("epoch",epoch).put("restart",JSONObject().put("request",request)
            .put("sourceToken",expected).put("epoch",epoch).put("archive",archiveId)))
        return Restart(next,archiveId,archive)
    }
    data class NextEntry(val data:JSONObject,val index:JSONObject,val id:String,val child:JSONObject?,val already:Boolean=false)
    fun writeNext(storage:String,data:JSONObject,index:JSONObject,queue:JSONObject,submit:Boolean,expected:String,request:String):NextEntry {
        require(NativeCallUiPolicy.validConnection(request) && submit)
        val original=requireNotNull(slot(data));val previous=original.optJSONObject("nextFrom")
        if(previous?.optString("request")==request) {
            require(previous.getString("sourceToken")==expected && previous.getString("draftId")==draftId(data) && previous.getString("epoch")==original.getString("epoch") &&
                !original.has("submission") && EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(ProjectGateCommands.seed()))
            val id=previous.getString("submissionId");val ref=index.getJSONObject("entries").getJSONObject(id)
            require(ref.getString("draftId")==previous.getString("sourceDraftId") && ref.getString("epoch")==previous.getString("sourceEpoch") &&
                ref.getString("fingerprint")==previous.getString("sourceFingerprint"))
            return NextEntry(data,index,id,null,true)
        }
        require(expected==token(storage,data,submit,false) && original.has("submission") && own(data,queue))
        val id=original.getJSONObject("submission").getString("key");val entries=index.getJSONObject("entries")
        require(!entries.has(id) && entries.length()+(data.optJSONObject("archives")?.length()?:0)<RETAINED_LIMIT) {
            "Earlier gate-entry storage is full or needs review. All original entries remain saved."
        }
        val ref=reference(storage,data);val retained=document(data.getString("owner"),data.getString("menu"),data.getString("projectId"),JSONObject())
            .put("slot",copy(original)).put("retained",copy(ref))
        val nextIndex=copy(index);nextIndex.getJSONObject("entries").put(id,ref)
        val draftId=UUID.randomUUID().toString();val epoch=UUID.randomUUID().toString()
        val next=copy(data).put("format",2).put("slot",JSONObject().put("draftId",draftId).put("epoch",epoch).put("values",ProjectGateCommands.seed())
            .put("nextFrom",JSONObject().put("request",request).put("sourceToken",expected).put("submissionId",id)
                .put("sourceDraftId",ref.getString("draftId")).put("sourceEpoch",ref.getString("epoch")).put("sourceFingerprint",ref.getString("fingerprint"))
                .put("draftId",draftId).put("epoch",epoch)))
        return NextEntry(next,nextIndex,id,retained)
    }
    fun retainedHistory(data:JSONObject,index:JSONObject,id:String,stored:JSONObject,queue:JSONObject):JSONObject {
        val source=child(data,index,id,stored);require(own(source,queue))
        val value=requireNotNull(slot(source));val submitted=value.getJSONObject("submission")
        val result=JSONObject().put("id",id).put("status",submitted.getString("phase")).put("values",copy(value.getJSONObject("values"))).put("submissionId",id)
        if(submitted.getString("phase")=="done")result.put("entryId",submitted.getJSONObject("receipt").getString("entryId"))
        return result
    }
    data class Located(val data:JSONObject,val index:JSONObject,val storage:String,val stamps:Map<String,String>)
    fun locate(owner:String,menu:String,project:String,operation:String?,read:(String)->WorkspaceDb.EditorSnapshot):Located {
        val base=key(owner,menu,project);val inventory=read(indexKey(base));val index=ProjectGateDrafts.index(owner,menu,project,inventory.value)
        val expected=linkedMapOf(indexKey(base) to inventory.stamp);val storage:String;val data:JSONObject
        if(operation!=null && index.getJSONObject("entries").has(operation)) {
            storage=childKey(base,operation);val saved=read(storage);expected[storage]=saved.stamp
            data=child(index,index,operation,saved.value)
        } else {
            storage=base;val saved=read(base);expected[base]=saved.stamp
            data=document(owner,menu,project,saved.value)
            require(data.opt("format")!=2 || inventory.stamp.isNotEmpty()) {"The retained entry index is unavailable. All saved copies remain held."}
            slot(data)?.optJSONObject("submission")?.let {require(!index.getJSONObject("entries").has(it.getString("key")))}
            if(operation!=null) {
                val absent=read(childKey(base,operation));require(absent.value.length()==0 && absent.stamp.isEmpty())
                expected[childKey(base,operation)]=absent.stamp
            }
        }
        return Located(data,index,storage,expected)
    }
    private data class ContextSnapshot(val data:JSONObject,val queue:JSONObject,val index:JSONObject,val base:String,val storage:String,val queueKey:String,
                                       val access:ProjectScheduleSources.ReadSnapshot,val stamps:Map<String,String>,val submit:Boolean)
    private fun context(c:Context,owner:String,menu:String,project:String,operation:String?=null):ContextSnapshot {
        require(EditorRecovery.current(c,owner,menu));val base=key(owner,menu,project);val queueKey=EditorRecovery.store(owner,menu)
        val queue=LocalWork.editorSnapshot(c,queueKey);val location=locate(owner,menu,project,operation){LocalWork.editorSnapshot(c,it)}
        val access=ProjectScheduleSources.readProject(c,owner,menu,project)
        if(operation!=null)original(location.data,rows(queue.value).single {it.optString("key")==operation})
        return ContextSnapshot(location.data,queue.value,location.index,base,location.storage,queueKey,access,
            mapOf(queueKey to queue.stamp)+location.stamps+access.expected,ProjectGateCommands.writable(access.header))
    }
    data class PendingProofs(val ids:Set<String>,val stamps:Map<String,String>) {
        fun contains(row:JSONObject)=row.optString("key") in ids
    }
    fun pending(data:JSONObject,queue:JSONObject,index:JSONObject,base:String,read:(String)->WorkspaceDb.EditorSnapshot):PendingProofs {
        val known=mutableSetOf<String>();val expected=linkedMapOf<String,String>()
        val exclude=slot(data)?.optJSONObject("submission")?.optString("key")
        val project=data.getString("projectId")
        for(row in rows(queue)) {
            if(row.optString("key")==exclude || !ready(row) || row.getJSONObject("input").getString("projectId")!=project)continue
            val id=row.getString("key")
            runCatching {
                val storage=childKey(base,id);val saved=read(storage)
                val source=if(index.getJSONObject("entries").has(id))child(data,index,id,saved.value)
                else {
                    require(saved.stamp.isEmpty() && saved.value.length()==0)
                    val root=read(base)
                    val original=document(data.getString("owner"),data.getString("menu"),project,root.value)
                    require(original.getJSONObject("slot").getJSONObject("submission").getString("key")==id)
                    expected[base]=root.stamp;original
                }
                require(original(source,row).getJSONObject("submission").getString("phase")=="pending")
                expected[storage]=saved.stamp;known.add(id)
            }
        }
        return PendingProofs(known,expected)
    }
    private fun pending(c:Context,context:ContextSnapshot)=pending(context.data,context.queue,context.index,context.base){LocalWork.editorSnapshot(c,it)}
    private fun current(c:Context,owner:String,menu:String,context:ContextSnapshot,write:Boolean=false,sync:Boolean=false):Boolean=runCatching {
        (!sync || PhoneSync.enabled(c,owner)) && EditorRecovery.current(c,owner,menu) && (!write || context.submit) &&
            ProjectScheduleSources.readProject(c,owner,menu,context.data.getString("projectId")).expected==context.access.expected
    }.getOrDefault(false)
    private fun space(c:Context,vararg values:JSONObject)=require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {
        "More phone storage is needed to retain both gate-entry copies. No entry was removed."
    }
    fun route(page:Uri,project:String,action:String):Boolean {
        if(!NativeCallUiPolicy.validConnection(project) || action !in setOf("read","save","submit","startAnother","writeNext","history"))return false
        if(action=="save")return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return ProjectWorkspaces.module(page)==ProjectWorkspaces.PREFIX+project && page.encodedPath=="/dashboard/projects/$project/labour"
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        val project=request.getString("projectId");val action=request.getString("action")
        require(route(page,project,action))
        val context=context(c,owner,menu,project)
        fun permitted(write:Boolean=false)=current(c,owner,menu,context,write)
        fun answer(data:JSONObject,queue:JSONObject=context.queue,index:JSONObject=context.index,known:(JSONObject)->Boolean={indexedPending(index,it)})=
            view(context.base,data,context.submit,queue,known,index.getJSONObject("entries").length())
        if(action=="read") {
            val proofs=pending(c,context)
            return answer(context.data,known=proofs::contains).also {require(permitted())}
        }
        if(action=="history") {
            val archives=context.data.optJSONObject("archives")?:JSONObject();val retained=context.index.getJSONObject("entries")
            val ids=(archives.keys().asSequence().map {"a:$it"}+retained.keys().asSequence().map {"s:$it"}).sorted().toList()
            val cursor=request.optString("cursor");val start=when {
                cursor.isEmpty()->0
                cursor.startsWith("g1:")-> {val id=cursor.removePrefix("g1:");require(id in ids);ids.indexOf(id)+1}
                retained.length()==0->cursor.toInt().also {require(it in 0..ids.size)}
                else->error("Reopen the retained gate-entry list.")
            }
            val chosen=ids.drop(start).take(4);val items=JSONArray()
            for(id in chosen) {
                val raw=id.substring(2)
                if(id.startsWith("a:"))items.put(historyItem(context.data,raw,archives.getJSONObject(raw),LocalWork.editorSnapshot(c,archiveKey(context.base,raw)).value))
                else items.put(retainedHistory(context.data,context.index,raw,LocalWork.editorSnapshot(c,childKey(context.base,raw)).value,context.queue))
            }
            require(permitted());return answer(context.data).put("values",JSONObject.NULL).put("history",JSONObject().put("items",items)
                .put("next",if(start+chosen.size<ids.size)"g1:"+chosen.last() else JSONObject.NULL))
        }
        require(action in setOf("save","submit","startAnother","writeNext") && permitted(true));val expected=request.getString("token")
        if(action=="save") {
            val next=save(context.base,context.data,context.submit,context.queue,expected,request.getJSONObject("values"));space(c,next)
            // An earlier entry's delivery changes neither this raw token nor its
            // CAS. Queue and retained-source admission are rechecked on Submit.
            val rawExpected=mapOf(context.base to context.stamps.getValue(context.base))+context.access.expected
            require(LocalWork.editorTransaction(c,rawExpected,mapOf(context.base to next)) {permitted(true)}) {"This gate entry changed before save. Its original text remains saved."}
            return answer(next)
        }
        if(action=="writeNext") {
            val next=writeNext(context.base,context.data,context.index,context.queue,context.submit,expected,request.getString("next"))
            val retainedKey=childKey(context.base,next.id);val before=LocalWork.editorSnapshot(c,retainedKey)
            val source=if(next.already)child(next.data,next.index,next.id,before.value) else {
                require(before.stamp.isEmpty() && before.value.length()==0);requireNotNull(next.child)
            }
            require(expected==token(context.base,source,context.submit,false))
            val writes=linkedMapOf(context.base to next.data)
            if(!next.already) {writes[indexKey(context.base)]=next.index;writes[retainedKey]=source}
            space(c,*writes.values.toTypedArray())
            // An explicit lost-ack retry CASes the same root contents too. It
            // cannot acknowledge a blank B after another binding saved B text.
            require(LocalWork.editorTransaction(c,context.stamps+mapOf(retainedKey to before.stamp),writes) {permitted(true)}) {
                "This entry changed before the next form opened. All original copies remain saved."
            }
            return answer(next.data,index=next.index)
        }
        val proofs=pending(c,context);val expectedAll=context.stamps+proofs.stamps
        if(action=="startAnother") {
            val next=startAnother(context.base,context.data,context.submit,context.queue,expected,request.getString("restart"),proofs::contains,context.index.getJSONObject("entries").length())
            val archiveId=archiveKey(context.base,next.archiveId);val before=LocalWork.editorSnapshot(c,archiveId);val archive=if(before.value.length()==0)requireNotNull(next.archive) else before.value
            val original=archived(next.data,next.archiveId,next.data.getJSONObject("archives").getJSONObject(next.archiveId),archive)
            require(expected==token(context.base,copy(next.data).put("slot",original),context.submit,false))
            if(next.already)return answer(next.data).also {require(permitted(true))}
            val writes=linkedMapOf(context.base to next.data);if(before.value.length()==0)writes[archiveId]=archive;space(c,next.data,archive)
            require(LocalWork.editorTransaction(c,expectedAll+mapOf(archiveId to before.stamp),writes) {permitted(true)}) {"The acknowledged entry changed before restart. All original copies remain saved."}
            return answer(next.data)
        }
        val next=submit(context.base,context.data,context.submit,context.queue,expected,request.getString("submission"),proofs::contains)
        if(!next.already) {
            space(c,next.data,next.queue);require(LocalWork.editorTransaction(c,expectedAll,mapOf(context.base to next.data,context.queueKey to next.queue)) {permitted(true)})
            runCatching {Edits.schedule(c)}
        }
        return answer(next.data,next.queue)
    }
    private fun commandContext(c:Context,owner:String,menu:String,operation:String):ContextSnapshot {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner))
        val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value;val row=rows(queue).single {it.optString("key")==operation}
        require(protectedRow(row));return context(c,owner,menu,row.getJSONObject("input").getString("projectId"),operation)
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject {
        val context=commandContext(c,owner,menu,operation);val proofs=pending(c,context);val claim=UUID.randomUUID().toString()
        val next=claim(context.data,context.queue,operation,claim,context.submit,proofs::contains)
        if(!next.claimed)return JSONObject().put("held",true)
        require(LocalWork.editorTransaction(c,context.stamps+proofs.stamps,mapOf(context.storage to next.data,context.queueKey to next.queue)) {current(c,owner,menu,context,write=true,sync=true)})
        return JSONObject().put("row",next.row).put("claim",claim)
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
