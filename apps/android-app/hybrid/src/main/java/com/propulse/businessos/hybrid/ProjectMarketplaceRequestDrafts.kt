package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Exact quoted choices and original request receipts are independent from
 * refreshed materials/catalog rows. No refresh can reprice or replay a save. */
internal object ProjectMarketplaceRequestDrafts {
    const val UNSENT_REVIEW_MESSAGE="The material, supplier offer or an earlier project save needs review. The original supplier choice remains saved."
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    fun key(owner:String,menu:String,project:String,material:String):String {
        require(owner.length==73 && ProjectMarketplaceRequestSources.uuid(owner.substringBefore(':')) && ProjectMarketplaceRequestSources.uuid(owner.substringAfter(':')) &&
            hash.matches(menu) && ProjectMarketplaceRequestSources.uuid(project) && ProjectMarketplaceRequestSources.uuid(material))
        return "editor:$owner:$menu:project-marketplace-request:$project:$material"
    }
    fun key(owner:String,menu:String,target:ProjectMarketplaceRequestSources.Target)=key(owner,menu,target.projectId,target.id)
    fun document(owner:String,menu:String,project:String,material:String,stored:JSONObject):JSONObject {
        key(owner,menu,project,material)
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("projectId",project).put("sourceId",material).put("materialId",material)
        require(stored.opt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu && stored.getString("projectId")==project &&
            stored.getString("sourceId")==material && stored.getString("materialId")==material)
        return copy(stored)
    }
    fun document(owner:String,menu:String,target:ProjectMarketplaceRequestSources.Target,stored:JSONObject)=document(owner,menu,target.projectId,target.id,stored)
    private fun belongs(data:JSONObject,target:ProjectMarketplaceRequestSources.Target)=data.optString("projectId")==target.projectId && data.optString("sourceId")==target.id
    private fun slot(data:JSONObject):JSONObject? {
        if(!data.has("slot"))return null
        val value=data.getJSONObject("slot");val target=ProjectMarketplaceRequestSources.target(value.getJSONObject("target"))
        require(belongs(data,target) && ProjectMarketplaceRequestSources.uuid(value.optString("epoch")))
        ProjectMarketplaceRequestCommands.validateValues(value.getJSONObject("values"))
        if(value.has("submission"))value.getJSONObject("submission").let {
            require(it.optString("phase") in phases && ProjectMarketplaceRequestSources.uuid(it.optString("key")))
            ProjectMarketplaceRequestCommands.derive(target,value.getJSONObject("values"))
        }
        return value
    }
    private fun acknowledged(data:JSONObject,target:ProjectMarketplaceRequestSources.Target):Long {
        if(!data.has("acknowledgedVersion")) {require(!data.has("acknowledgedContext"));return -1}
        require(ProjectStageLifecycleSources.context(data.getString("acknowledgedContext")) && ProjectMarketplaceRequestSources.version(data.opt("acknowledgedVersion")))
        return if(data.getString("acknowledgedContext")==target.context)data.getLong("acknowledgedVersion") else -1
    }
    fun evidence(data:JSONObject,queue:JSONObject,target:ProjectMarketplaceRequestSources.Target,exclude:String?=slot(data)?.optJSONObject("submission")?.optString("key")):ProjectMarketplaceRequestCommands.Evidence {
        val found=ProjectMarketplaceRequestCommands.evidence(queue,target,exclude)
        return found.copy(acknowledgedVersion=maxOf(found.acknowledgedVersion,acknowledged(data,target)))
    }
    private fun selectedTarget(data:JSONObject,grant:ProjectMarketplaceRequestSources.Grant)=slot(data)?.let {ProjectMarketplaceRequestSources.target(it.getJSONObject("target"))}
        ?:requireNotNull(grant.target) {"This material is not currently available. No earlier supplier choice was found."}
    private fun evidence(data:JSONObject,queue:JSONObject,grant:ProjectMarketplaceRequestSources.Grant)=evidence(data,queue,grant.target?:selectedTarget(data,grant))
    fun token(storage:String,data:JSONObject,grant:ProjectMarketplaceRequestSources.Grant,evidence:ProjectMarketplaceRequestCommands.Evidence):String {
        val target=selectedTarget(data,grant)
        require(belongs(data,target) && storage==key(data.getString("owner"),data.getString("menu"),target) && (grant.target==null || belongs(data,grant.target)))
        val current=JSONObject().put("target",grant.target?.json()?:JSONObject.NULL).put("submit",grant.submit).put("offers",JSONArray(grant.offers.map {it.json()}))
        return LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(slot(data))+"\u0000"+EditorRecovery.fingerprint(current)+"\u0000"+evidence)
    }
    private fun receipt(value:JSONObject):Boolean=runCatching {
        val target=ProjectMarketplaceRequestSources.target(value.getJSONObject("target"));val submitted=value.getJSONObject("submission")
        submitted.getString("phase")=="done" && ProjectMarketplaceRequestCommands.receipt(ProjectMarketplaceRequestCommands.derive(target,value.getJSONObject("values")),
            submitted.getString("key"),submitted.getJSONObject("receipt"))
    }.getOrDefault(false)
    fun canStart(data:JSONObject,grant:ProjectMarketplaceRequestSources.Grant,evidence:ProjectMarketplaceRequestCommands.Evidence,fresh:Boolean):Boolean=runCatching {
        val original=requireNotNull(slot(data));val target=ProjectMarketplaceRequestSources.target(original.getJSONObject("target"));val current=requireNotNull(grant.target)
        require(grant.writable && ProjectMarketplaceRequestCommands.same(target,current) && !evidence.pending && evidence.acknowledgedVersion<current.version)
        if(fresh) {
            val offer=ProjectMarketplaceRequestCommands.selected(original.getJSONObject("values"))
            require(!original.has("submission") && (target!=current || offer!=null && !grant.current(offer)))
        } else require(receipt(original) && (target.context!=current.context || current.version>target.version))
        true
    }.getOrDefault(false)
    fun view(storage:String,data:JSONObject,grant:ProjectMarketplaceRequestSources.Grant,evidence:ProjectMarketplaceRequestCommands.Evidence):JSONObject {
        val value=slot(data);val target=selectedTarget(data,grant);val selected=value?.let {ProjectMarketplaceRequestCommands.selected(it.getJSONObject("values"))}
        val submission=value?.optJSONObject("submission");val phase=submission?.getString("phase")?:"draft"
        if(phase=="done")require(receipt(requireNotNull(value)))
        val conflict=!grant.writable || target!=grant.target || evidence.pending || evidence.acknowledgedVersion>=target.version || selected!=null && !grant.current(selected)
        val canSave=phase=="draft" && !conflict
        val message=when {
            phase=="done" -> "The original supplier request was acknowledged. This receipt does not confirm supplier acceptance, payment or delivery."
            phase=="pending" -> "The exact supplier request is queued. Its quantity, offer and price remain fixed."
            phase in setOf("sending","review") -> "The original request needs review. Check its saved receipt; it will not be submitted again."
            conflict -> "The material, supplier offer or purchasing permission changed. The original choice remains saved; review before starting a blank current choice."
            else -> ""
        }
        return JSONObject().put("supported",true).put("projectId",target.projectId).put("materialId",target.id).put("token",token(storage,data,grant,evidence))
            .put("target",target.publicJson()).put("currentTarget",grant.target?.publicJson()?:JSONObject.NULL).put("values",value?.getJSONObject("values")?:JSONObject.NULL)
            .put("currentValues",ProjectMarketplaceRequestSources.seed()).put("offers",JSONArray(grant.compatibleOffers().map {it.json()}))
            .put("status",phase).put("conflict",conflict).put("message",message).put("canSave",canSave).put("canSubmit",canSave && selected!=null)
            .put("canStartCurrent",canStart(data,grant,evidence,false)).put("canStartFresh",canStart(data,grant,evidence,true))
            .put("submissionId",submission?.getString("key")?:JSONObject.NULL).put("receipt",if(phase=="done")submission!!.getJSONObject("receipt") else JSONObject.NULL)
    }
    fun save(storage:String,requested:ProjectMarketplaceRequestSources.Target,data:JSONObject,grant:ProjectMarketplaceRequestSources.Grant,evidence:ProjectMarketplaceRequestCommands.Evidence,
             expected:String,values:JSONObject):JSONObject {
        val shown=view(storage,data,grant,evidence)
        require(shown.getString("token")==expected && shown.getBoolean("canSave") && requested==grant.target && selectedTarget(data,grant)==requested) {"This supplier choice changed or is held. Its original quote remains retained."}
        val offer=ProjectMarketplaceRequestCommands.selected(values);require(offer==null || grant.current(offer)) {"Choose a current compatible offer. No saved price was replaced."}
        return copy(data).put("slot",JSONObject().put("target",requested.json()).put("values",copy(values)).put("epoch",UUID.randomUUID().toString()))
    }
    private fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        require(hash.matches(id) && archive.opt("format")==1)
        for(field in listOf("owner","menu","projectId","sourceId"))require(archive.getString(field)==data.getString(field))
        val fingerprint=meta.getString("fingerprint");require(hash.matches(fingerprint) && archive.getString("fingerprint")==fingerprint)
        val parser=JSONTokener(archive.getString("raw"));val value=parser.nextValue()
        require(value is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(value)==fingerprint)
        val target=ProjectMarketplaceRequestSources.target(value.getJSONObject("target"))
        require(id==LocalWork.digest(key(data.getString("owner"),data.getString("menu"),target)+"\u0000"+fingerprint));slot(copy(data).put("slot",value))
        require(ProjectMarketplaceRequestSources.version(meta.opt("version")) && meta.getLong("version")==target.version && meta.getString("item")==target.item && meta.getString("context")==target.context)
        when(meta.getString("status")) {
            "draft" -> require(!value.has("submission"))
            "done" -> require(receipt(value))
            "cancelled" -> ProjectMarketplaceRequestCancellation.verifyArchive(data,value,archive)
            else -> error("Unknown saved supplier history")
        }
        return value
    }
    fun historyItem(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        val value=archived(data,id,meta,archive);val target=ProjectMarketplaceRequestSources.target(value.getJSONObject("target"))
        return JSONObject().put("id",id).put("status",meta.getString("status")).put("target",target.publicJson()).put("values",value.getJSONObject("values"))
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    fun restart(storage:String,requested:ProjectMarketplaceRequestSources.Target,data:JSONObject,grant:ProjectMarketplaceRequestSources.Grant,evidence:ProjectMarketplaceRequestCommands.Evidence,
                expected:String,request:String,values:JSONObject,fresh:Boolean):Restart {
        require(ProjectMarketplaceRequestSources.uuid(request) && requested==grant.target && grant.writable && !evidence.pending && evidence.acknowledgedVersion<requested.version)
        ProjectMarketplaceRequestCommands.validateValues(values);require(values.isNull("offer")) {"A new review starts with no supplier selected. The earlier quote remains archived."}
        val original=requireNotNull(slot(data));val mode=if(fresh)"fresh" else "acknowledged";val seed=ProjectMarketplaceRequestSources.seed();val prior=original.optJSONObject("restart")
        if(prior?.optString("request")==request) {
            require(prior.getString("mode")==mode && prior.getString("sourceToken")==expected && prior.getString("epoch")==original.getString("epoch") &&
                prior.getString("seed")==EditorRecovery.fingerprint(seed) && !original.has("submission") &&
                ProjectMarketplaceRequestSources.target(original.getJSONObject("target"))==requested && EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(seed))
            return Restart(data,prior.getString("archive"),null,true)
        }
        require(canStart(data,grant,evidence,fresh) && expected==token(storage,data,grant,evidence)) {"Only the reviewed original can start a blank current choice. Pending or uncertain requests remain held."}
        val fingerprint=EditorRecovery.fingerprint(original);val id=LocalWork.digest(storage+"\u0000"+fingerprint)
        val archive=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",original.toString())
        for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
        val next=copy(data);val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(id)) {"Earlier supplier history storage is full. No saved quote was removed."}
        val target=ProjectMarketplaceRequestSources.target(original.getJSONObject("target"))
        history.put(id,JSONObject().put("fingerprint",fingerprint).put("version",target.version).put("item",target.item).put("context",target.context).put("status",if(fresh)"draft" else "done"))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("target",requested.json()).put("values",copy(seed)).put("epoch",epoch)
            .put("restart",JSONObject().put("mode",mode).put("request",request).put("sourceToken",expected).put("epoch",epoch).put("archive",id).put("seed",EditorRecovery.fingerprint(seed))))
        return Restart(next,id,archive)
    }
    fun confirmArchive(storage:String,data:JSONObject,grant:ProjectMarketplaceRequestSources.Grant,evidence:ProjectMarketplaceRequestCommands.Evidence,expected:String,id:String,archive:JSONObject,fresh:Boolean) {
        val meta=data.getJSONObject("archives").getJSONObject(id);val original=archived(data,id,meta,archive);require(meta.getString("status")==if(fresh)"draft" else "done")
        val before=copy(data).put("slot",original)
        require(canStart(before,grant,evidence,fresh) && expected==token(storage,before,grant,evidence))
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,requested:ProjectMarketplaceRequestSources.Target,data:JSONObject,grant:ProjectMarketplaceRequestSources.Grant,expected:String,operation:String,queue:JSONObject):Submission {
        require(ProjectMarketplaceRequestSources.uuid(operation) && !ProjectMarketplaceRequestCancellation.retired(queue,operation))
        val value=requireNotNull(slot(data));require(ProjectMarketplaceRequestSources.target(value.getJSONObject("target"))==requested)
        val previous=value.optJSONObject("submission");val all=rows(queue.optJSONArray("rows"));require(all.size<=250 && all.map {it.getString("key")}.distinct().size==all.size)
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected && previous.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")))
            val row=all.singleOrNull {it.optString("key")==operation};require(row!=null || previous.getString("phase")=="done" && receipt(value))
            if(row!=null) {require(row.optString("state")==previous.getString("phase"));original(data,row)}
            return Submission(data,queue,row?:JSONObject(),true)
        }
        val shown=view(storage,data,grant,evidence(data,queue,grant))
        require(expected==shown.getString("token") && shown.getBoolean("canSubmit") && requested==grant.target && all.size<250 && all.none {it.optString("key")==operation})
        val values=value.getJSONObject("values");require(grant.current(requireNotNull(ProjectMarketplaceRequestCommands.selected(values))))
        val row=JSONObject().put("key",operation).put("kind","site").put("state","pending").put("created",System.currentTimeMillis()).put("label","Supplier request · ${requested.item}")
            .put("input",ProjectMarketplaceRequestCommands.derive(requested,values)).put("projectMarketplaceRequest",JSONObject().put("format",1).put("sourceId",requested.id).put("epoch",value.getString("epoch")))
        val next=copy(data);next.getJSONObject("slot").put("submission",JSONObject().put("key",operation).put("phase","pending").put("sourceToken",expected).put("fingerprint",EditorRecovery.fingerprint(values)))
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(all+row));require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    private fun protectedRow(row:JSONObject):Boolean=runCatching {
        ProjectMarketplaceRequestCommands.marked(row) && ProjectMarketplaceRequestCommands.marketplace(row) && !row.has("recovery") &&
            ProjectMarketplaceRequestSources.uuid(row.optString("key")) && ProjectMarketplaceRequestCommands.valid(row.getJSONObject("input")) &&
            row.getJSONObject("projectMarketplaceRequest").let {it.opt("format")==1 && ProjectMarketplaceRequestSources.uuid(it.optString("epoch")) &&
                it.optString("sourceId")==ProjectMarketplaceRequestCommands.target(row.getJSONObject("input")).id}
    }.getOrDefault(false)
    fun ready(row:JSONObject):Boolean=protectedRow(row) && row.optString("state")=="pending" && !row.has("claim") && !row.has("receipt") && !row.has("remote") &&
        !row.getJSONObject("projectMarketplaceRequest").has("receiptVersion")
    fun receiptReady(row:JSONObject):Boolean=protectedRow(row) && row.optString("state") in setOf("sending","review") && row.getJSONObject("projectMarketplaceRequest").opt("receiptVersion")==1
    private fun original(data:JSONObject,row:JSONObject):JSONObject {
        require(protectedRow(row));val value=requireNotNull(slot(data));val target=ProjectMarketplaceRequestSources.target(value.getJSONObject("target"))
        val submission=value.getJSONObject("submission");val marker=row.getJSONObject("projectMarketplaceRequest")
        require(marker.getString("sourceId")==target.id && marker.getString("epoch")==value.getString("epoch") && submission.getString("key")==row.getString("key") &&
            hash.matches(submission.getString("sourceToken")) && submission.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            EditorRecovery.fingerprint(ProjectMarketplaceRequestCommands.derive(target,value.getJSONObject("values")))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        if(marker.has("receiptVersion") || submission.has("receiptVersion"))require(marker.opt("receiptVersion")==1 && submission.opt("receiptVersion")==1)
        return value
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:ProjectMarketplaceRequestSources.Grant):Transition {
        require(ProjectMarketplaceRequestSources.uuid(claim) && !ProjectMarketplaceRequestCancellation.retired(queue,operation))
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(ready(row) && ProjectMarketplaceRequestCancellation.neverDispatched(data,row))
        val value=original(next,row);val submission=value.getJSONObject("submission");require(submission.getString("phase")=="pending" && !submission.has("receiptVersion") && !submission.has("receipt"))
        val target=ProjectMarketplaceRequestCommands.target(row.getJSONObject("input"));val evidence=evidence(data,queue,target,operation)
        val held=!grant.writable || grant.target!=target || !grant.current(requireNotNull(ProjectMarketplaceRequestCommands.selected(value.getJSONObject("values")))) || evidence.pending || evidence.acknowledgedVersion>=target.version
        val phase=if(held)"review" else "sending";row.put("state",phase)
        if(held)row.put("error",UNSENT_REVIEW_MESSAGE) else {
            row.put("claim",claim);row.getJSONObject("projectMarketplaceRequest").put("receiptVersion",1);submission.put("receiptVersion",1)
        }
        submission.put("phase",phase);saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,!held)
    }
    fun resolve(data:JSONObject,queue:JSONObject,operation:String,claim:String,result:JSONObject):Transition {
        require(ProjectMarketplaceRequestSources.uuid(claim));val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="sending")
        return finish(next,saved,row,value,result)
    }
    private fun finish(next:JSONObject,saved:JSONObject,row:JSONObject,value:JSONObject,result:JSONObject):Transition {
        val target=ProjectMarketplaceRequestCommands.target(row.getJSONObject("input"));val confirmed=ProjectMarketplaceRequestCommands.receipt(row.getJSONObject("input"),row.getString("key"),result)
        val phase=if(confirmed)"done" else "review";row.remove("claim");row.put("state",phase);val submission=value.getJSONObject("submission");submission.put("phase",phase)
        if(confirmed) {
            row.remove("error");row.put("remote",result.getString("orderId")).put("acknowledgedVersion",target.version).put("receipt",copy(result))
            submission.put("acknowledgedVersion",target.version).put("receipt",copy(result));next.put("acknowledgedVersion",maxOf(acknowledged(next,target),target.version)).put("acknowledgedContext",target.context)
        } else row.put("error",result.optString("message").take(240).ifBlank {"Request delivery unconfirmed. Check its original receipt; no second request will be sent."})
        saved.put("version",saved.optLong("version")+1);return Transition(next,saved,row,acknowledged=confirmed)
    }
    fun prepareReceipt(data:JSONObject,queue:JSONObject,operation:String,stamps:Map<String,String>):JSONObject {
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row)) {"This request has no recorded attempt. Its exact original remains held for review."}
        val value=original(data,row);require(value.getJSONObject("submission").optString("phase")==row.optString("state"))
        val target=ProjectMarketplaceRequestCommands.target(row.getJSONObject("input"));val owner=data.getString("owner");val menu=data.getString("menu");document(owner,menu,target,data)
        val base="editor:$owner:$menu:quotation-options"
        require(stamps.keys==setOf(key(owner,menu,target),EditorRecovery.store(owner,menu),"$base:module:projects","$base:module:${ProjectWorkspaces.PREFIX}${target.projectId}") && stamps.values.all(hash::matches))
        val proof=JSONObject();stamps.forEach {(key,value)->proof.put(key,value)}
        val ticket=LocalWork.digest("project-marketplace-receipt-v1\u0000"+owner+"\u0000"+menu+"\u0000"+operation+"\u0000"+EditorRecovery.fingerprint(value)+"\u0000"+
            EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(proof))
        return JSONObject().put("row",copy(row)).put("receiptProof",ticket)
    }
    fun reconcile(data:JSONObject,queue:JSONObject,operation:String,proof:String,result:JSONObject,stamps:Map<String,String>):Transition {
        val prepared=prepareReceipt(data,queue,operation,stamps);require(hash.matches(proof) && proof==prepared.getString("receiptProof"))
        val original=prepared.getJSONObject("row")
        if(!ProjectMarketplaceRequestCommands.receipt(original.getJSONObject("input"),operation,result))return Transition(data,queue,original)
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.getString("key")==operation};return finish(next,saved,row,original(next,row),result)
    }
    private const val SOURCE_INDEX="projectMarketplaceRequestSources"
    private fun sourceIndex(queue:JSONObject):JSONObject {
        if(!queue.has(SOURCE_INDEX))return JSONObject()
        return queue.getJSONObject(SOURCE_INDEX).also {entries->
            require(entries.length()<=1000)
            for(id in entries.keys().asSequence()) {
                val entry=entries.getJSONObject(id)
                require(entry.keys().asSequence().toSet()==setOf("projectId","materialId") && ProjectMarketplaceRequestSources.uuid(entry.optString("projectId")) &&
                    ProjectMarketplaceRequestSources.uuid(entry.optString("materialId")) && id==entry.getString("projectId")+":"+entry.getString("materialId"))
            }
        }
    }
    fun available(queue:JSONObject)=runCatching {sourceIndex(queue).length()>0}.getOrDefault(false)
    fun retain(queue:JSONObject,project:String,material:String):JSONObject {
        require(ProjectMarketplaceRequestSources.uuid(project) && ProjectMarketplaceRequestSources.uuid(material))
        val entries=sourceIndex(queue);val id="$project:$material";if(entries.has(id))return queue
        require(entries.length()<1000) {"Saved supplier source storage is full. Existing choices remain retained."}
        return copy(queue).put("version",queue.optLong("version")+1).put(SOURCE_INDEX,copy(entries).put(id,JSONObject().put("projectId",project).put("materialId",material)))
    }
    private fun space(c:Context,vararg values:JSONObject) {
        require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {"More phone storage is needed. The original supplier quote remains saved."}
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu))
        val action=request.getString("action")
        if(action=="list") {
            require(page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true)
            return list(c,owner,menu,request)
        }
        val project=request.getString("projectId");val material=request.getString("materialId")
        require(ProjectMarketplaceRequestSources.route(page,project,action))
        val extra=when(action) {
            "read" -> emptySet()
            "history" -> if(request.has("cursor"))setOf("cursor") else emptySet()
            "checkReceipt" -> setOf("token")
            "save" -> setOf("target","token","values")
            "submit" -> setOf("target","token","submission")
            "start","startFresh" -> setOf("target","token","restart","values")
            else -> error("Unknown saved supplier action")
        }
        require(request.keys().asSequence().toSet()==setOf("action","projectId","materialId")+extra)
        val storage=key(owner,menu,project,material);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,project,material,before.value)
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val proof=ProjectMarketplaceRequestSources.read(c,owner,menu,project,material);val grant=proof.grant
        fun permitted():Boolean {
            val current=ProjectMarketplaceRequestSources.read(c,owner,menu,project,material)
            return current.grant==grant && current.expected==proof.expected
        }
        fun stable()=permitted() && LocalWork.editorSnapshot(c,storage).stamp==before.stamp && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp
        fun answer(next:JSONObject,saved:JSONObject=queue.value)=view(storage,next,grant,evidence(next,saved,grant))
        if(action=="history") {
            val entries=data.optJSONObject("archives")?:JSONObject();require(entries.length()<=128)
            val ids=entries.keys().asSequence().sorted().toList();val raw=if(request.has("cursor"))request.getString("cursor") else "0"
            require(raw.matches(Regex("0|[1-9][0-9]{0,3}")));var cursor=raw.toInt();require(cursor in 0..ids.size);val items=JSONArray()
            while(cursor<ids.size && items.length()<4) {
                val id=ids[cursor++];require(hash.matches(id));items.put(historyItem(data,id,entries.getJSONObject(id),LocalWork.editorSnapshot(c,archiveKey(storage,id)).value))
            }
            require(stable())
            return JSONObject().put("supported",true).put("projectId",project).put("materialId",material)
                .put("history",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
        }
        if(action=="read")return answer(data).also {require(stable())}
        if(action=="checkReceipt") {
            val shown=answer(data)
            require(request.getString("token")==shown.getString("token") && shown.getString("status") in setOf("sending","review") && PhoneSync.enabled(c,owner)) {
                "Turn on Sync and review the exact original supplier request before checking its receipt. No second order is sent."
            }
            val operation=requireNotNull(slot(data)).getJSONObject("submission").getString("key");val receipt=prepareReceipt(c,owner,menu,operation)
            require(stable());DocumentSync.requestReceipt(queueKey,operation);runCatching {Edits.schedule(c)}
            DocumentSync.wakeReceipt(c,owner,menu,operation,receipt.getJSONObject("row"));return shown.put("receiptRequested",true)
        }
        val requested=ProjectMarketplaceRequestSources.selected(project,request.getJSONObject("target"));require(requested.id==material && permitted())
        val expected=request.getString("token");val stamps=mapOf(storage to before.stamp,queueKey to queue.stamp)+proof.expected
        if(action=="save") {
            val next=save(storage,requested,data,grant,evidence(data,queue.value,grant),expected,request.getJSONObject("values"));val saved=retain(queue.value,project,material)
            space(c,next,saved);val writes=linkedMapOf(storage to next);if(saved!==queue.value)writes[queueKey]=saved
            require(LocalWork.editorTransaction(c,stamps,writes,::permitted)) {"The source, supplier quote or queue changed before save. Earlier inputs remain retained."}
            return answer(next,saved)
        }
        if(action=="start" || action=="startFresh") {
            val fresh=action=="startFresh";val evidence=evidence(data,queue.value,grant)
            val next=restart(storage,requested,data,grant,evidence,expected,request.getString("restart"),request.getJSONObject("values"),fresh)
            val archiveKey=archiveKey(storage,next.archiveId);val prior=LocalWork.editorSnapshot(c,archiveKey);val archive=if(prior.value.length()==0)requireNotNull(next.archive) else prior.value
            confirmArchive(storage,next.data,grant,evidence,expected,next.archiveId,archive,fresh)
            val saved=retain(queue.value,project,material);val writes=linkedMapOf(storage to next.data)
            if(prior.value.length()==0)writes[archiveKey]=archive;if(saved!==queue.value)writes[queueKey]=saved
            space(c,next.data,archive,saved)
            require(LocalWork.editorTransaction(c,stamps+mapOf(archiveKey to prior.stamp),writes,::permitted)) {"The current supplier review changed. Earlier quotes remain archived."}
            return answer(next.data,saved)
        }
        require(action=="submit")
        val next=submit(storage,requested,data,grant,expected,request.getString("submission"),queue.value)
        if(!next.already) {
            val saved=retain(next.queue,project,material);space(c,next.data,saved)
            require(LocalWork.editorTransaction(c,stamps,mapOf(storage to next.data,queueKey to saved),::permitted)) {"The material or supplier changed before the request was queued. The original quote remains saved."}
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
            val locator=entries.getJSONObject(ids[cursor++]);val project=locator.getString("projectId");val material=locator.getString("materialId")
            val item=runCatching {
                val access=ProjectScheduleSources.readProject(c,owner,menu,project);val source=key(owner,menu,project,material);val stored=LocalWork.editorSnapshot(c,source)
                val data=document(owner,menu,project,material,stored.value);val active=slot(data)
                val retained=if(active!=null)active else {
                    val archives=data.getJSONObject("archives");require(archives.length() in 1..128)
                    val id=archives.keys().asSequence().sorted().last();archived(data,id,archives.getJSONObject(id),LocalWork.editorSnapshot(c,archiveKey(source,id)).value)
                }
                val target=ProjectMarketplaceRequestSources.target(retained.getJSONObject("target"))
                require(ProjectScheduleSources.readProject(c,owner,menu,project).expected==access.expected && LocalWork.editorSnapshot(c,source).stamp==stored.stamp)
                JSONObject().put("projectId",project).put("materialId",material).put("item",target.item)
            }.getOrNull()
            if(item!=null)items.put(item)
        }
        require(EditorRecovery.current(c,owner,menu) && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp)
        return JSONObject().put("supported",true).put("saved",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ready(row));val target=ProjectMarketplaceRequestCommands.target(row.getJSONObject("input"))
        val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val proof=ProjectMarketplaceRequestSources.read(c,owner,menu,target.projectId,target.id);val claim=UUID.randomUUID().toString();val next=claim(data,queue.value,operation,claim,proof.grant)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp)+proof.expected,mapOf(storage to next.data,queueKey to next.queue)) {
            val current=ProjectMarketplaceRequestSources.read(c,owner,menu,target.projectId,target.id)
            PhoneSync.enabled(c,owner) && current.grant==proof.grant && current.expected==proof.expected
        })
        return if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ProjectMarketplaceRequestCommands.marked(row))
        val target=ProjectMarketplaceRequestCommands.target(row.getJSONObject("input"));val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage)
        val data=document(owner,menu,target,before.value);val next=resolve(data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {EditorRecovery.current(c,owner,menu)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("projectId",target.projectId).put("sourceId",target.id)
    }
    fun dispatchable(c:Context,owner:String,menu:String,operation:String,claim:String):Boolean=runCatching {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val target=ProjectMarketplaceRequestCommands.target(row.getJSONObject("input"));val data=document(owner,menu,target,LocalWork.editorSnapshot(c,key(owner,menu,target)).value)
        val value=original(data,row);val grant=ProjectMarketplaceRequestSources.read(c,owner,menu,target.projectId,target.id).grant;val evidence=evidence(data,queue,target,operation)
        grant.writable && grant.target==target && grant.current(requireNotNull(ProjectMarketplaceRequestCommands.selected(value.getJSONObject("values")))) &&
            !evidence.pending && evidence.acknowledgedVersion<target.version
    }.getOrDefault(false)
    private data class ReceiptContext(val data:JSONObject,val queue:JSONObject,val target:ProjectMarketplaceRequestSources.Target,
                                      val storage:String,val queueKey:String,val stamps:Map<String,String>,val access:ProjectScheduleSources.ReadSnapshot)
    private fun receiptContext(c:Context,owner:String,menu:String,operation:String):ReceiptContext {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row));val target=ProjectMarketplaceRequestCommands.target(row.getJSONObject("input"))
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
            "The original supplier request changed before its receipt was recorded. All quotes remain retained."
        }
        return JSONObject().put("reconciled",true).put("acknowledged",next.acknowledged).put("projectId",context.target.projectId).put("sourceId",context.target.id)
    }
}
