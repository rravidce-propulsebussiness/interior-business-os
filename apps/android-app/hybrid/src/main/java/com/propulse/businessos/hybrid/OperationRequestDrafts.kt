package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Independent local request preparations retain full original sources and choices.
 * A submitted creation keeps its local identity even after a server ID is returned. */
internal object OperationRequestDrafts {
    const val UNSENT_REVIEW_MESSAGE="The request source, complete choices, permission or an earlier project save needs review. The exact original inputs remain saved."
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    fun stamps(vararg observations:Map<String,String>):Map<String,String> {
        val result=linkedMapOf<String,String>()
        for(observed in observations)for((key,value) in observed) {
            require(!result.containsKey(key) || result.getValue(key)==value) {"An original request changed while its dependencies were inspected."}
            result[key]=value
        }
        return result
    }
    fun key(owner:String,menu:String,project:String,material:String):String {
        require(owner.length==73 && OperationRequestSources.uuid(owner.substringBefore(':')) && OperationRequestSources.uuid(owner.substringAfter(':')) &&
            hash.matches(menu) && OperationRequestSources.uuid(project) && OperationRequestSources.validLocator(project,material))
        return "editor:$owner:$menu:operation-request:$project:$material"
    }
    fun key(owner:String,menu:String,target:OperationRequestSources.Target)=key(owner,menu,target.projectId,target.id)
    fun document(owner:String,menu:String,project:String,material:String,stored:JSONObject):JSONObject {
        key(owner,menu,project,material)
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("projectId",project).put("sourceId",material).put("sourceKey",material)
        require(stored.opt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu && stored.getString("projectId")==project &&
            stored.getString("sourceId")==material && stored.getString("sourceKey")==material)
        return copy(stored)
    }
    fun document(owner:String,menu:String,target:OperationRequestSources.Target,stored:JSONObject)=document(owner,menu,target.projectId,target.id,stored)
    private fun belongs(data:JSONObject,target:OperationRequestSources.Target)=data.optString("projectId")==target.projectId && data.optString("sourceId")==target.id
    private fun slot(data:JSONObject):JSONObject? {
        if(!data.has("slot"))return null
        val value=data.getJSONObject("slot");val target=OperationRequestSources.target(value.getJSONObject("target"))
        require(belongs(data,target) && OperationRequestSources.uuid(value.optString("epoch")))
        OperationRequestCommands.validateValues(target.operation,value.getJSONObject("values"))
        val source=OperationRequestSources.source(value.getJSONObject("source"));OperationRequestSources.choices(value.getJSONObject("choices"),target.projectId)
        require(EditorRecovery.fingerprint(source.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()))
        if(value.has("submission"))value.getJSONObject("submission").let {
            require(it.optString("phase") in phases && OperationRequestSources.uuid(it.optString("key")))
            OperationRequestCommands.validateSubmission(target,value.getJSONObject("values"),source,value.getJSONObject("choices"))
        }
        return value
    }
    private fun acknowledged(data:JSONObject,target:OperationRequestSources.Target):Long {
        if(!data.has("acknowledgedVersion")) {require(!data.has("acknowledgedContext"));return -1}
        require(ProjectStageLifecycleSources.context(data.getString("acknowledgedContext")) && OperationRequestSources.version(data.opt("acknowledgedVersion")))
        return if(data.getString("acknowledgedContext")==target.context)data.getLong("acknowledgedVersion") else -1
    }
    fun candidate(data:JSONObject,target:OperationRequestSources.Target):JSONObject?=runCatching {
        val value=requireNotNull(slot(data));require(OperationRequestSources.target(value.getJSONObject("target"))==target)
        OperationRequestCommands.derive(target,value.getJSONObject("values"))
    }.getOrNull()
    fun evidence(data:JSONObject,queue:JSONObject,target:OperationRequestSources.Target,exclude:String?=slot(data)?.optJSONObject("submission")?.optString("key"),
                 input:JSONObject?=candidate(data,target),independent:(JSONObject)->Boolean={false}):OperationRequestCommands.Evidence {
        val found=OperationRequestCommands.evidence(queue,target,exclude,input,independent)
        return found.copy(acknowledgedVersion=maxOf(found.acknowledgedVersion,acknowledged(data,target)))
    }
    /** Different preparations are independent only after their own encrypted
     * source, local identity, epoch and immutable queued input agree. */
    fun queueEvidence(owner:String,menu:String,queue:JSONObject,target:OperationRequestSources.Target,exclude:String?=null,input:JSONObject?=null,
                      load:(String)->ProtectedOriginals.Observation):ProtectedOriginals.EvidenceScan {
        val expected=linkedMapOf<String,String>();var found=ProtectedOriginals.Evidence()
        return try {
            val index=sourceIndex(queue);val cache=linkedMapOf<String,JSONObject>()
            fun source(sourceId:String):JSONObject {
                require(index.has(target.projectId+":"+sourceId))
                return cache.getOrPut(sourceId) {
                    val key=key(owner,menu,target.projectId,sourceId);val stored=load(key);expected[key]=stored.stamp
                    require(stored.value.length()>0);document(owner,menu,target.projectId,sourceId,stored.value).also {inspectOriginal(it,queue)}
                }
            }
            val e=OperationRequestCommands.evidence(queue,target,exclude,input) {row->
                runCatching {val other=OperationRequestCommands.target(row);OperationRequestCancellation.original(source(other.id),row);true}.getOrDefault(false)
            }
            found=ProtectedOriginals.Evidence(e.pending,e.acknowledgedVersion)
            // Watermarks survive removal of an acknowledged queue row. All
            // actions on one canonical request share the same interlock.
            for(id in index.keys().asSequence()) {
                val entry=index.getJSONObject(id);if(entry.getString("projectId")!=target.projectId)continue
                val (action,record)=OperationRequestSources.locator(entry.getString("sourceKey"))
                if(record!=target.recordId || (action==OperationRequestSources.CREATE)!=(target.requestId==null))continue
                val data=source(entry.getString("sourceKey"));val original=slot(data);val submitted=original?.optJSONObject("submission")
                if(submitted!=null && submitted.getString("key")!=exclude && submitted.getString("phase")!="done")found=found.merge(ProtectedOriginals.Evidence(pending=true))
                found=found.merge(ProtectedOriginals.Evidence(acknowledgedVersion=acknowledged(data,target)))
            }
            ProtectedOriginals.EvidenceScan(found,expected)
        } catch(_:Exception) {ProtectedOriginals.EvidenceScan(found.merge(ProtectedOriginals.Evidence(pending=true)),expected)}
    }
    private data class LocalEvidence(val evidence:ProtectedOriginals.Evidence,val expected:Map<String,String>,val stock:OperationStockInterlocks.Guard) {fun current(c:Context)=stock.current(c)}
    private fun localEvidence(c:Context,owner:String,menu:String,data:JSONObject,queue:JSONObject,target:OperationRequestSources.Target,
                              exclude:String?=slot(data)?.optJSONObject("submission")?.optString("key")):LocalEvidence {
        val local=queueEvidence(owner,menu,queue,target,exclude,candidate(data,target)) {key->LocalWork.editorSnapshot(c,key).let {ProtectedOriginals.Observation(it.value,it.stamp)}}
        val stock=OperationStockInterlocks.read(c,owner,menu,OperationStockInterlocks.Request(target))
        return LocalEvidence(local.evidence.merge(stock.evidence),stamps(local.expected,stock.expected),stock)
    }
    private fun ProtectedOriginals.Evidence.request()=OperationRequestCommands.Evidence(pending,acknowledgedVersion)
    private fun selectedTarget(data:JSONObject,grant:OperationRequestSources.Grant)=slot(data)?.let {OperationRequestSources.target(it.getJSONObject("target"))}
        ?:requireNotNull(grant.target) {"This request source is not currently available. No earlier material request draft was found."}
    private fun evidence(data:JSONObject,queue:JSONObject,grant:OperationRequestSources.Grant)=evidence(data,queue,grant.target?:selectedTarget(data,grant))
    fun token(storage:String,data:JSONObject,grant:OperationRequestSources.Grant,evidence:OperationRequestCommands.Evidence):String {
        val target=selectedTarget(data,grant)
        require(grant.operation==target.operation && belongs(data,target) && storage==key(data.getString("owner"),data.getString("menu"),target) && (grant.target==null || belongs(data,grant.target)))
        val current=JSONObject().put("target",grant.target?.json()?:JSONObject.NULL).put("submit",grant.submit)
            .put("source",grant.source()?:JSONObject.NULL).put("choices",grant.choices()).put("currentValues",grant.seed())
        return LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(slot(data))+"\u0000"+EditorRecovery.fingerprint(current)+"\u0000"+evidence)
    }
    private fun receipt(value:JSONObject):Boolean=runCatching {
        val target=OperationRequestSources.target(value.getJSONObject("target"));val submitted=value.getJSONObject("submission")
        submitted.getString("phase")=="done" && OperationRequestCommands.receipt(OperationRequestCommands.derive(target,value.getJSONObject("values")),
            submitted.getString("key"),submitted.getJSONObject("receipt"))
    }.getOrDefault(false)
    private fun sameSource(value:JSONObject,grant:OperationRequestSources.Grant)=
        EditorRecovery.fingerprint(value.getJSONObject("source"))==EditorRecovery.fingerprint(grant.source()) &&
            EditorRecovery.fingerprint(value.getJSONObject("choices"))==EditorRecovery.fingerprint(grant.choices())
    fun canStart(data:JSONObject,grant:OperationRequestSources.Grant,evidence:OperationRequestCommands.Evidence,fresh:Boolean):Boolean=runCatching {
        val original=requireNotNull(slot(data));val target=OperationRequestSources.target(original.getJSONObject("target"));val current=requireNotNull(grant.target)
        require(grant.writable && OperationRequestCommands.same(target,current) && !evidence.pending && evidence.acknowledgedVersion<current.version)
        if(fresh) {
            require(!original.has("submission") && (target!=current || !sameSource(original,grant)))
        } else require(target.operation!=OperationRequestSources.CREATE && receipt(original) && (target.context!=current.context || current.version>target.version))
        true
    }.getOrDefault(false)
    fun view(storage:String,data:JSONObject,grant:OperationRequestSources.Grant,evidence:OperationRequestCommands.Evidence):JSONObject {
        val value=slot(data);val target=selectedTarget(data,grant)
        val submission=value?.optJSONObject("submission");val phase=submission?.getString("phase")?:"draft"
        if(phase=="done")require(receipt(requireNotNull(value)))
        val sourceChanged=!grant.writable || target!=grant.target || value!=null && !sameSource(value,grant)
        val outcomeHeld=evidence.pending || evidence.acknowledgedVersion>=target.version
        val conflict=sourceChanged || outcomeHeld
        val canSave=phase=="draft" && !sourceChanged
        val message=when {
            phase=="done" -> "The original material request command was acknowledged. Its exact inputs and result remain retained."
            phase=="pending" -> "The reviewed material request command is queued. Its original material state and raw inputs remain fixed."
            phase in setOf("sending","review") -> "The original request needs review. Check its saved receipt; it will not be submitted again."
            conflict -> "The material request source or permission changed. The original inputs remain saved; review before starting a current draft."
            else -> ""
        }
        return JSONObject().put("supported",true).put("operation",target.operation).put("projectId",target.projectId).put("recordId",target.recordId).put("token",token(storage,data,grant,evidence))
            .put("target",target.publicJson()).put("currentTarget",grant.target?.publicJson()?:JSONObject.NULL).put("values",value?.getJSONObject("values")?:JSONObject.NULL)
            .put("currentValues",grant.seed()).put("source",value?.getJSONObject("source")?:requireNotNull(grant.source()))
            .put("currentSource",grant.source()?:JSONObject.NULL).put("choices",value?.getJSONObject("choices")?:grant.choices()).put("currentChoices",grant.choices())
            .put("status",phase).put("conflict",conflict).put("message",message).put("canSave",canSave).put("canSubmit",canSave && !outcomeHeld && value!=null && grant.accepts(value.getJSONObject("values")) && runCatching {OperationRequestCommands.derive(target,value.getJSONObject("values"))}.isSuccess)
            .put("canStartCurrent",canStart(data,grant,evidence,false)).put("canStartFresh",canStart(data,grant,evidence,true))
            .put("submissionId",submission?.getString("key")?:JSONObject.NULL).put("receipt",if(phase=="done")submission!!.getJSONObject("receipt") else JSONObject.NULL)
    }
    fun save(storage:String,requested:OperationRequestSources.Target,data:JSONObject,grant:OperationRequestSources.Grant,evidence:OperationRequestCommands.Evidence,
             expected:String,values:JSONObject):JSONObject {
        val shown=view(storage,data,grant,evidence)
        require(shown.getString("token")==expected && shown.getBoolean("canSave") && requested==grant.target && selectedTarget(data,grant)==requested) {"This material request draft changed or is held. Its original material request inputs remain retained."}
        OperationRequestCommands.validateValues(requested.operation,values)
        return copy(data).put("slot",JSONObject().put("target",requested.json()).put("values",copy(values)).put("source",requireNotNull(grant.source())).put("choices",grant.choices()).put("epoch",UUID.randomUUID().toString()))
    }
    private fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        require(hash.matches(id) && archive.opt("format")==1)
        for(field in listOf("owner","menu","projectId","sourceId"))require(archive.getString(field)==data.getString(field))
        val fingerprint=meta.getString("fingerprint");require(hash.matches(fingerprint) && archive.getString("fingerprint")==fingerprint)
        val parser=JSONTokener(archive.getString("raw"));val value=parser.nextValue()
        require(value is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(value)==fingerprint)
        val target=OperationRequestSources.target(value.getJSONObject("target"))
        require(id==LocalWork.digest(key(data.getString("owner"),data.getString("menu"),target)+"\u0000"+fingerprint));slot(copy(data).put("slot",value))
        require(OperationRequestSources.version(meta.opt("version")) && meta.getLong("version")==target.version && meta.getString("item")==target.item && meta.getString("context")==target.context)
        when(meta.getString("status")) {
            "draft" -> require(!value.has("submission"))
            "done" -> require(receipt(value))
            "cancelled" -> OperationRequestCancellation.verifyArchive(data,value,archive)
            else -> error("Unknown saved material request history")
        }
        return value
    }
    fun historyItem(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        val value=archived(data,id,meta,archive);val target=OperationRequestSources.target(value.getJSONObject("target"))
        val submitted=value.optJSONObject("submission")
        return JSONObject().put("id",id).put("status",meta.getString("status")).put("target",target.publicJson()).put("values",value.getJSONObject("values"))
            .put("submissionId",submitted?.optString("key")?:JSONObject.NULL)
            .put("receipt",if(meta.getString("status")=="done")submitted!!.getJSONObject("receipt") else JSONObject.NULL)
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    fun restart(storage:String,requested:OperationRequestSources.Target,data:JSONObject,grant:OperationRequestSources.Grant,evidence:OperationRequestCommands.Evidence,
                expected:String,request:String,values:JSONObject,fresh:Boolean,lineage:ProtectedOriginals.Evidence=ProtectedOriginals.Evidence()):Restart {
        require(OperationRequestSources.uuid(request) && requested==grant.target && grant.writable && !evidence.pending && evidence.acknowledgedVersion<requested.version && lineage.allows(requested.version))
        OperationRequestCommands.validateValues(requested.operation,values);val seed=grant.seed()
        require(EditorRecovery.fingerprint(values)==EditorRecovery.fingerprint(seed)) {"A new review starts from the exact current material request defaults. Earlier raw inputs remain archived."}
        val original=requireNotNull(slot(data));val mode=if(fresh)"fresh" else "acknowledged";val prior=original.optJSONObject("restart")
        if(prior?.optString("request")==request) {
            require(prior.getString("mode")==mode && prior.getString("sourceToken")==expected && prior.getString("epoch")==original.getString("epoch") &&
                prior.getString("seed")==EditorRecovery.fingerprint(seed) && !original.has("submission") &&
                OperationRequestSources.target(original.getJSONObject("target"))==requested && EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(seed))
            return Restart(data,prior.getString("archive"),null,true)
        }
        require(canStart(data,grant,evidence,fresh) && expected==token(storage,data,grant,evidence)) {"Only the reviewed original can start a blank current choice. Pending or uncertain requests remain held."}
        val fingerprint=EditorRecovery.fingerprint(original);val id=LocalWork.digest(storage+"\u0000"+fingerprint)
        val archive=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",original.toString())
        for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
        val next=copy(data);val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(id)) {"Earlier material request history storage is full. No saved material request inputs were removed."}
        val target=OperationRequestSources.target(original.getJSONObject("target"))
        history.put(id,JSONObject().put("fingerprint",fingerprint).put("version",target.version).put("item",target.item).put("context",target.context).put("status",if(fresh)"draft" else "done"))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("target",requested.json()).put("values",copy(seed)).put("source",requireNotNull(grant.source())).put("choices",grant.choices()).put("epoch",epoch)
            .put("restart",JSONObject().put("mode",mode).put("request",request).put("sourceToken",expected).put("epoch",epoch).put("archive",id).put("seed",EditorRecovery.fingerprint(seed))))
        return Restart(next,id,archive)
    }
    fun confirmArchive(storage:String,data:JSONObject,grant:OperationRequestSources.Grant,evidence:OperationRequestCommands.Evidence,expected:String,id:String,archive:JSONObject,fresh:Boolean) {
        val meta=data.getJSONObject("archives").getJSONObject(id);val original=archived(data,id,meta,archive);require(meta.getString("status")==if(fresh)"draft" else "done")
        val before=copy(data).put("slot",original)
        require(canStart(before,grant,evidence,fresh) && expected==token(storage,before,grant,evidence))
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,requested:OperationRequestSources.Target,data:JSONObject,grant:OperationRequestSources.Grant,expected:String,operation:String,queue:JSONObject,lineage:ProtectedOriginals.Evidence=ProtectedOriginals.Evidence(),observed:OperationRequestCommands.Evidence?=null):Submission {
        require(OperationRequestSources.uuid(operation) && !OperationRequestCancellation.retired(queue,operation))
        val value=requireNotNull(slot(data));require(OperationRequestSources.target(value.getJSONObject("target"))==requested)
        val previous=value.optJSONObject("submission");val all=rows(queue.optJSONArray("rows"));require(all.size<=250 && all.map {it.getString("key")}.distinct().size==all.size)
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected && previous.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")))
            val row=all.singleOrNull {it.optString("key")==operation};require(row!=null || previous.getString("phase")=="done" && receipt(value))
            if(row!=null) {require(row.optString("state")==previous.getString("phase"));original(data,row)}
            return Submission(data,queue,row?:JSONObject(),true)
        }
        require(lineage.allows(requested.version)) {"An earlier workspace original must be resolved before another submission."}
        val shown=view(storage,data,grant,observed?:evidence(data,queue,grant))
        require(expected==shown.getString("token") && shown.getBoolean("canSubmit") && requested==grant.target && all.size<250 && all.none {it.optString("key")==operation})
        val values=value.getJSONObject("values");require(grant.accepts(values))
        val row=JSONObject().put("key",operation).put("kind","site").put("state","pending").put("created",System.currentTimeMillis()).put("label","Material request · ${requested.item}")
            .put("input",OperationRequestCommands.derive(requested,values)).put("operationRequest",JSONObject().put("format",1).put("sourceId",requested.id).put("recordId",requested.recordId).put("epoch",value.getString("epoch")))
        val next=copy(data);next.getJSONObject("slot").remove("restart");next.getJSONObject("slot").put("submission",JSONObject().put("key",operation).put("phase","pending").put("sourceToken",expected).put("fingerprint",EditorRecovery.fingerprint(values)))
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(all+row));require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    private fun protectedRow(row:JSONObject):Boolean=runCatching {
        OperationRequestCommands.marked(row) && OperationRequestCommands.request(row) && !row.has("recovery") &&
            OperationRequestSources.uuid(row.optString("key")) && OperationRequestCommands.valid(row.getJSONObject("input")) &&
            row.getJSONObject("operationRequest").let {it.opt("format")==1 && OperationRequestSources.uuid(it.optString("epoch")) &&
                it.optString("sourceId")==OperationRequestCommands.target(row).id}
    }.getOrDefault(false)
    fun ready(row:JSONObject):Boolean=protectedRow(row) && row.optString("state")=="pending" && !row.has("claim") && !row.has("receipt") && !row.has("remote") &&
        !row.getJSONObject("operationRequest").has("receiptVersion")
    fun receiptReady(row:JSONObject):Boolean=protectedRow(row) && row.optString("state") in setOf("sending","review") && row.getJSONObject("operationRequest").opt("receiptVersion")==1
    private fun original(data:JSONObject,row:JSONObject):JSONObject {
        require(protectedRow(row));val value=requireNotNull(slot(data));val target=OperationRequestSources.target(value.getJSONObject("target"))
        val submission=value.getJSONObject("submission");val marker=row.getJSONObject("operationRequest")
        require(marker.getString("sourceId")==target.id && marker.getString("recordId")==target.recordId && marker.getString("epoch")==value.getString("epoch") && submission.getString("key")==row.getString("key") &&
            hash.matches(submission.getString("sourceToken")) && submission.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            EditorRecovery.fingerprint(OperationRequestCommands.derive(target,value.getJSONObject("values")))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        if(marker.has("receiptVersion") || submission.has("receiptVersion"))require(marker.opt("receiptVersion")==1 && submission.opt("receiptVersion")==1)
        return value
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:OperationRequestSources.Grant,lineage:ProtectedOriginals.Evidence=ProtectedOriginals.Evidence(),observed:OperationRequestCommands.Evidence?=null):Transition {
        require(OperationRequestSources.uuid(claim) && !OperationRequestCancellation.retired(queue,operation))
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(ready(row) && OperationRequestCancellation.neverDispatched(data,row))
        val value=original(next,row);val submission=value.getJSONObject("submission");require(submission.getString("phase")=="pending" && !submission.has("receiptVersion") && !submission.has("receipt"))
        val target=OperationRequestCommands.target(row);val evidence=observed?:evidence(data,queue,target,operation)
        val held=!lineage.allows(target.version) || !grant.writable || grant.target!=target || (!sameSource(value,grant) || !grant.accepts(value.getJSONObject("values"))) || evidence.pending || evidence.acknowledgedVersion>=target.version
        val phase=if(held)"review" else "sending";row.put("state",phase)
        if(held)row.put("error",UNSENT_REVIEW_MESSAGE) else {
            row.put("claim",claim);row.getJSONObject("operationRequest").put("receiptVersion",1);submission.put("receiptVersion",1)
        }
        submission.put("phase",phase);saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,!held)
    }
    fun resolve(data:JSONObject,queue:JSONObject,operation:String,claim:String,result:JSONObject):Transition {
        require(OperationRequestSources.uuid(claim));val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="sending")
        return finish(next,saved,row,value,result)
    }
    private fun finish(next:JSONObject,saved:JSONObject,row:JSONObject,value:JSONObject,result:JSONObject):Transition {
        val target=OperationRequestCommands.target(row);val confirmed=OperationRequestCommands.receipt(row.getJSONObject("input"),row.getString("key"),result)
        val phase=if(confirmed)"done" else "review";row.remove("claim");row.put("state",phase);val submission=value.getJSONObject("submission");submission.put("phase",phase)
        if(confirmed) {
            row.remove("error");row.put("remote",result.getJSONObject("result").getString("id")).put("acknowledgedVersion",target.version).put("receipt",copy(result))
            submission.put("acknowledgedVersion",target.version).put("receipt",copy(result));next.put("acknowledgedVersion",maxOf(acknowledged(next,target),target.version)).put("acknowledgedContext",target.context)
        } else row.put("error",result.optString("message").take(240).ifBlank {"Request delivery unconfirmed. Check its original receipt; no second request will be sent."})
        saved.put("version",saved.optLong("version")+1);return Transition(next,saved,row,acknowledged=confirmed)
    }
    fun prepareReceipt(data:JSONObject,queue:JSONObject,operation:String,stamps:Map<String,String>,authorityMenu:String=data.getString("menu")):JSONObject {
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row)) {"This request has no recorded attempt. Its exact original remains held for review."}
        val value=original(data,row);require(value.getJSONObject("submission").optString("phase")==row.optString("state"))
        val target=OperationRequestCommands.target(row);val owner=data.getString("owner");val menu=data.getString("menu");document(owner,menu,target,data)
        require(hash.matches(authorityMenu))
        val lineage=if(authorityMenu==menu)emptySet<String>() else setOf("editor:$owner:menu-history")
        require(stamps.keys==setOf(key(owner,menu,target),EditorRecovery.store(owner,menu))+OperationRequestSources.authorityKeys(owner,authorityMenu,target.projectId)+lineage && stamps.values.all(hash::matches))
        val proof=JSONObject();stamps.forEach {(key,value)->proof.put(key,value)}
        val ticket=LocalWork.digest("operation-request-receipt-v1\u0000"+owner+"\u0000"+menu+"\u0000"+authorityMenu+"\u0000"+operation+"\u0000"+EditorRecovery.fingerprint(value)+"\u0000"+
            EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(proof))
        return JSONObject().put("row",copy(row)).put("receiptProof",ticket)
    }
    fun reconcile(data:JSONObject,queue:JSONObject,operation:String,proof:String,result:JSONObject,stamps:Map<String,String>,authorityMenu:String=data.getString("menu")):Transition {
        val prepared=prepareReceipt(data,queue,operation,stamps,authorityMenu);require(hash.matches(proof) && proof==prepared.getString("receiptProof"))
        val original=prepared.getJSONObject("row")
        if(!OperationRequestCommands.receipt(original.getJSONObject("input"),operation,result))return Transition(data,queue,original)
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.getString("key")==operation};return finish(next,saved,row,original(next,row),result)
    }
    /** Original inspection validates the retained slot against its own queue, never a current write grant. */
    fun inspectOriginal(data:JSONObject,queue:JSONObject):JSONObject {
        val entries=data.optJSONObject("archives")?:JSONObject().also {require(!data.has("archives"))}
        require(entries.length()<=128 && entries.keys().asSequence().all(hash::matches))
        val value=slot(data);val submission=value?.optJSONObject("submission")
        val phase=submission?.getString("phase")?:if(value==null)"history" else "draft"
        require(value!=null || entries.length()>0) {"No retained original was found for this source."}
        var attempted=false
        if(submission!=null) {
            val matching=rows(queue.optJSONArray("rows")).filter {it.optString("key")==submission.getString("key")}
            require(matching.size<=1)
            val row=matching.singleOrNull()
            if(row==null)require(phase=="done" && receipt(value!!))
            else {
                require(row.optString("state")==phase);original(data,row)
                if(phase=="done")require(receipt(value!!) && OperationRequestCommands.receipt(row.getJSONObject("input"),row.getString("key"),row.getJSONObject("receipt")) &&
                    EditorRecovery.fingerprint(row.getJSONObject("receipt"))==EditorRecovery.fingerprint(submission.getJSONObject("receipt")))
                attempted=receiptReady(row)
            }
        }
        return JSONObject().put("status",phase).put("target",value?.let {OperationRequestSources.target(value.getJSONObject("target")).publicJson()}?:JSONObject.NULL)
            .put("values",value?.getJSONObject("values")?.let(::copy)?:JSONObject.NULL)
            .put("submissionId",submission?.getString("key")?:JSONObject.NULL)
            .put("receipt",if(phase=="done")copy(submission!!.getJSONObject("receipt")) else JSONObject.NULL)
            .put("canCheckReceipt",attempted).put("hasHistory",entries.length()>0)
    }
    fun originalSlot(data:JSONObject):JSONObject?=slot(data)?.let(::copy)
    fun originalHistory(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        val value=archived(data,id,meta,archive);val submitted=value.optJSONObject("submission")
        return JSONObject().put("id",id).put("status",meta.getString("status")).put("target",OperationRequestSources.target(value.getJSONObject("target")).publicJson())
            .put("values",copy(value.getJSONObject("values"))).put("submissionId",submitted?.getString("key")?:JSONObject.NULL)
            .put("receipt",if(meta.getString("status")=="done")copy(submitted!!.getJSONObject("receipt")) else JSONObject.NULL)
    }
    private const val SOURCE_INDEX="operationRequestSources"
    fun sourceIndex(queue:JSONObject):JSONObject {
        if(!queue.has(SOURCE_INDEX))return JSONObject()
        return queue.getJSONObject(SOURCE_INDEX).also {entries->
            require(entries.length()<=1000)
            for(id in entries.keys().asSequence()) {
                val entry=entries.getJSONObject(id)
                require(entry.keys().asSequence().toSet()==setOf("projectId","sourceKey") && OperationRequestSources.uuid(entry.optString("projectId")) &&
                    OperationRequestSources.validLocator(entry.getString("projectId"),entry.optString("sourceKey")) && id==entry.getString("projectId")+":"+entry.getString("sourceKey"))
            }
        }
    }
    fun available(queue:JSONObject)=runCatching {sourceIndex(queue).length()>0}.getOrDefault(false)
    fun retain(queue:JSONObject,project:String,material:String):JSONObject {
        require(OperationRequestSources.uuid(project) && OperationRequestSources.validLocator(project,material))
        val entries=sourceIndex(queue);val id="$project:$material";if(entries.has(id))return queue
        require(entries.length()<1000) {"Saved request source storage is full. Existing choices remain retained."}
        return copy(queue).put("version",queue.optLong("version")+1).put(SOURCE_INDEX,copy(entries).put(id,JSONObject().put("projectId",project).put("sourceKey",material)))
    }
    private fun space(c:Context,vararg values:JSONObject) {
        require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {"More phone storage is needed. The original material request inputs remain saved."}
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu))
        val action=request.getString("action")
        if(action=="list") {
            require(page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true)
            return list(c,owner,menu,request)
        }
        val operation=request.getString("operation");val project=request.getString("projectId");val record=request.getString("recordId")
        val material=OperationRequestSources.sourceId(operation,record)
        require(OperationRequestSources.route(page,project,action,operation,record))
        val extra=when(action) {
            "read" -> emptySet()
            "history" -> if(request.has("cursor"))setOf("cursor") else emptySet()
            "checkReceipt" -> setOf("token")
            "save" -> setOf("target","token","values")
            "submit" -> setOf("target","token","submission")
            "start","startFresh" -> setOf("target","token","request","values")
            else -> error("Unknown saved material request command")
        }
        require(request.keys().asSequence().toSet()==setOf("action","operation","projectId","recordId")+extra)
        val storage=key(owner,menu,project,material);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,project,material,before.value)
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val session=LocalWork.session(c);val proof=OperationRequestSources.read(c,owner,menu,project,material);val grant=proof.grant
        fun permitted():Boolean {
            val current=OperationRequestSources.read(c,owner,menu,project,material)
            return EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session && current.grant==grant && current.expected==proof.expected
        }
        fun stable()=permitted() && LocalWork.editorSnapshot(c,storage).stamp==before.stamp && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp
        fun answer(next:JSONObject,saved:JSONObject=queue.value):JSONObject {
            val selected=grant.target?:selectedTarget(next,grant)
            val local=localEvidence(c,owner,menu,next,saved,selected)
            val shown=view(storage,next,grant,local.evidence.request())
            return ProtectedOriginals.held(shown,ProtectedOriginals.evidence(c,owner,menu,selected,candidate(next,selected)).evidence,selected.version)
        }
        if(action=="history") {
            val entries=data.optJSONObject("archives")?:JSONObject();require(entries.length()<=128)
            val ids=entries.keys().asSequence().sorted().toList();val raw=if(request.has("cursor"))request.getString("cursor") else "0"
            require(raw.matches(Regex("0|[1-9][0-9]{0,3}")));var cursor=raw.toInt();require(cursor in 0..ids.size);val items=JSONArray()
            while(cursor<ids.size && items.length()<4) {
                val id=ids[cursor++];require(hash.matches(id));items.put(historyItem(data,id,entries.getJSONObject(id),LocalWork.editorSnapshot(c,archiveKey(storage,id)).value))
            }
            require(stable())
            return JSONObject().put("supported",true).put("operation",operation).put("projectId",project).put("recordId",record)
                .put("history",JSONObject().put("items",items).put("nextCursor",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
        }
        if(action=="read")return answer(data).also {require(stable())}
        if(action=="checkReceipt") {
            val shown=answer(data)
            require(request.getString("token")==shown.getString("token") && shown.getString("status") in setOf("sending","review") && PhoneSync.enabled(c,owner)) {
                "Turn on Sync and review the exact original material request command before checking its receipt. No second command is sent."
            }
            val operation=requireNotNull(slot(data)).getJSONObject("submission").getString("key");val receipt=prepareReceipt(c,owner,menu,operation)
            require(stable());DocumentSync.wakeOperationRequestReceipt(c,owner,menu,operation,receipt.getJSONObject("row"));return shown.put("receiptRequested",true)
        }
        val requested=OperationRequestSources.selected(operation,project,record,request.getJSONObject("target"));require(requested.id==material && permitted())
        val local=localEvidence(c,owner,menu,data,queue.value,requested)
        val lineage=if(action in setOf("start","startFresh","submit"))ProtectedOriginals.evidence(c,owner,menu,requested,candidate(data,requested)) else null
        fun mutationCurrent()=permitted() && local.current(c) && (lineage?.current(c)!=false)
        val expected=request.getString("token");val stamps=stamps(mapOf(storage to before.stamp,queueKey to queue.stamp),proof.expected,local.expected,lineage?.expected?:emptyMap())
        if(action=="save") {
            val next=save(storage,requested,data,grant,local.evidence.request(),expected,request.getJSONObject("values"));val saved=retain(queue.value,project,material)
            space(c,next,saved);val writes=linkedMapOf(storage to next);if(saved!==queue.value)writes[queueKey]=saved
            require(LocalWork.editorTransaction(c,stamps,writes,::mutationCurrent)) {"The source, material request inputs or queue changed before save. Earlier inputs remain retained."}
            return answer(next,saved)
        }
        if(action=="start" || action=="startFresh") {
            val fresh=action=="startFresh";val evidence=local.evidence.request()
            val next=restart(storage,requested,data,grant,evidence,expected,request.getString("request"),request.getJSONObject("values"),fresh,requireNotNull(lineage).evidence)
            val archiveKey=archiveKey(storage,next.archiveId);val prior=LocalWork.editorSnapshot(c,archiveKey);val archive=if(prior.value.length()==0)requireNotNull(next.archive) else prior.value
            confirmArchive(storage,next.data,grant,evidence,expected,next.archiveId,archive,fresh)
            val saved=retain(queue.value,project,material);val writes=linkedMapOf(storage to next.data)
            if(prior.value.length()==0)writes[archiveKey]=archive;if(saved!==queue.value)writes[queueKey]=saved
            space(c,next.data,archive,saved)
            require(LocalWork.editorTransaction(c,stamps+mapOf(archiveKey to prior.stamp),writes,::mutationCurrent)) {"The current material request review changed. Earlier inputs remain archived."}
            return answer(next.data,saved)
        }
        require(action=="submit")
        val next=submit(storage,requested,data,grant,expected,request.getString("submission"),queue.value,requireNotNull(lineage).evidence,local.evidence.request())
        if(!next.already) {
            val saved=retain(next.queue,project,material);space(c,next.data,saved)
            require(LocalWork.editorTransaction(c,stamps,mapOf(storage to next.data,queueKey to saved),::mutationCurrent)) {"The material request source or permission changed before the request was queued. The original material request inputs remain saved."}
            runCatching {Edits.schedule(c)};return answer(next.data,saved)
        }
        require(stable());return answer(next.data,next.queue)
    }
    private fun list(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        val fields=request.keys().asSequence().toSet();require(fields==setOf("action") || fields==setOf("action","cursor"))
        val raw=if(request.has("cursor"))request.getString("cursor") else "0";require(raw.matches(Regex("0|[1-9][0-9]{0,3}")))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey);val entries=sourceIndex(queue.value)
        val ids=entries.keys().asSequence().sorted().toList();var cursor=raw.toInt();require(cursor in 0..ids.size);var visited=0;val items=JSONArray()
        while(cursor<ids.size && items.length()<4 && visited++<16) {
            val locator=entries.getJSONObject(ids[cursor++]);val project=locator.getString("projectId");val material=locator.getString("sourceKey")
            val item=runCatching {
                val access=OperationRequestSources.readProject(c,owner,menu,project);val source=key(owner,menu,project,material);val stored=LocalWork.editorSnapshot(c,source)
                val data=document(owner,menu,project,material,stored.value);val active=slot(data)
                val retained=if(active!=null)active else {
                    val archives=data.getJSONObject("archives");require(archives.length() in 1..128)
                    val id=archives.keys().asSequence().sorted().last();archived(data,id,archives.getJSONObject(id),LocalWork.editorSnapshot(c,archiveKey(source,id)).value)
                }
                val target=OperationRequestSources.target(retained.getJSONObject("target"))
                require(OperationRequestSources.readProject(c,owner,menu,project).expected==access.expected && LocalWork.editorSnapshot(c,source).stamp==stored.stamp)
                JSONObject().put("operation",target.operation).put("projectId",project).put("recordId",target.recordId).put("title",target.item)
            }.getOrNull()
            if(item!=null)items.put(item)
        }
        require(EditorRecovery.current(c,owner,menu) && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp)
        return JSONObject().put("supported",true).put("saved",JSONObject().put("items",items).put("nextCursor",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ready(row));val target=OperationRequestCommands.target(row)
        val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val proof=OperationRequestSources.read(c,owner,menu,target.projectId,target.id);val local=localEvidence(c,owner,menu,data,queue.value,target,operation)
        val lineage=ProtectedOriginals.evidence(c,owner,menu,target,candidate(data,target));val claim=UUID.randomUUID().toString();val next=claim(data,queue.value,operation,claim,proof.grant,lineage.evidence,local.evidence.request())
        require(LocalWork.editorTransaction(c,stamps(mapOf(storage to before.stamp,queueKey to queue.stamp),proof.expected,local.expected,lineage.expected),mapOf(storage to next.data,queueKey to next.queue)) {
            val current=OperationRequestSources.read(c,owner,menu,target.projectId,target.id)
            PhoneSync.enabled(c,owner) && lineage.current(c) && local.current(c) && current.grant==proof.grant && current.expected==proof.expected
        })
        return if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(OperationRequestCommands.marked(row))
        val target=OperationRequestCommands.target(row);val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage)
        val data=document(owner,menu,target,before.value);val next=resolve(data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {EditorRecovery.current(c,owner,menu)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("projectId",target.projectId).put("sourceId",target.id)
    }
    fun dispatchable(c:Context,owner:String,menu:String,operation:String,claim:String):Boolean=runCatching {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val target=OperationRequestCommands.target(row);val data=document(owner,menu,target,LocalWork.editorSnapshot(c,key(owner,menu,target)).value)
        val value=original(data,row);val grant=OperationRequestSources.read(c,owner,menu,target.projectId,target.id).grant
        val local=localEvidence(c,owner,menu,data,queue,target,operation);val evidence=local.evidence
        val lineage=ProtectedOriginals.evidence(c,owner,menu,target,candidate(data,target))
        lineage.allows(target.version) && lineage.current(c) && local.current(c) && local.expected.all {(key,stamp)->LocalWork.editorSnapshot(c,key).stamp==stamp} && grant.writable && grant.target==target && sameSource(value,grant) && grant.accepts(value.getJSONObject("values")) &&
            !evidence.pending && evidence.acknowledgedVersion<target.version
    }.getOrDefault(false)
    private data class ReceiptContext(val data:JSONObject,val queue:JSONObject,val target:OperationRequestSources.Target,
                                      val storage:String,val queueKey:String,val stamps:Map<String,String>,val access:OperationRequestSources.ReadSnapshot)
    private fun receiptContext(c:Context,owner:String,menu:String,operation:String):ReceiptContext {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row));val target=OperationRequestCommands.target(row)
        val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value);val access=OperationRequestSources.readProject(c,owner,menu,target.projectId)
        return ReceiptContext(data,queue.value,target,storage,queueKey,mapOf(storage to before.stamp,queueKey to queue.stamp)+access.expected,access)
    }
    private fun receiptCurrent(c:Context,owner:String,menu:String,context:ReceiptContext):Boolean=runCatching {
        EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner) && OperationRequestSources.readProject(c,owner,menu,context.target.projectId).expected==context.access.expected
    }.getOrDefault(false)
    fun prepareReceipt(c:Context,owner:String,menu:String,operation:String):JSONObject {
        val context=receiptContext(c,owner,menu,operation);val result=prepareReceipt(context.data,context.queue,operation,context.stamps)
        require(receiptCurrent(c,owner,menu,context));return result
    }
    fun reconcile(c:Context,owner:String,menu:String,operation:String,proof:String,result:JSONObject):JSONObject {
        val context=receiptContext(c,owner,menu,operation);val next=reconcile(context.data,context.queue,operation,proof,result,context.stamps)
        require(receiptCurrent(c,owner,menu,context))
        if(next.acknowledged)require(LocalWork.editorTransaction(c,context.stamps,mapOf(context.storage to next.data,context.queueKey to next.queue)) {receiptCurrent(c,owner,menu,context)}) {
            "The original material request command changed before its receipt was recorded. All original inputs remain retained."
        }
        return JSONObject().put("reconciled",true).put("acknowledged",next.acknowledged).put("projectId",context.target.projectId).put("sourceId",context.target.id)
    }
}
