package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** Raw setting decisions and original receipts survive refreshes, source
 * removal and permission changes. Only explicit review creates another draft. */
internal object CompanySettingsDrafts {
    const val UNSENT_REVIEW_MESSAGE="The current settings source, section permission or an earlier settings save needs review. The exact original inputs remain saved."
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    fun key(owner:String,menu:String,organization:String,setting:String):String {
        require(owner.length==73 && CompanySettingsSources.uuid(owner.substringBefore(':')) && CompanySettingsSources.uuid(owner.substringAfter(':')) &&
            hash.matches(menu) && CompanySettingsSources.uuid(organization) && owner.substringAfter(':')==organization && CompanySettingsSources.section(setting)!=null)
        return "editor:$owner:$menu:company-settings:$organization:$setting"
    }
    fun key(owner:String,menu:String,target:CompanySettingsSources.Target)=key(owner,menu,target.organizationId,target.id)
    fun document(owner:String,menu:String,organization:String,setting:String,stored:JSONObject):JSONObject {
        key(owner,menu,organization,setting)
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("organizationId",organization).put("sourceId",setting).put("sourceKey",setting)
        require(stored.opt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu && stored.getString("organizationId")==organization &&
            stored.getString("sourceId")==setting && stored.getString("sourceKey")==setting)
        return copy(stored)
    }
    fun document(owner:String,menu:String,target:CompanySettingsSources.Target,stored:JSONObject)=document(owner,menu,target.organizationId,target.id,stored)
    private fun belongs(data:JSONObject,target:CompanySettingsSources.Target)=data.optString("organizationId")==target.organizationId && data.optString("sourceId")==target.id
    fun slot(data:JSONObject):JSONObject? {
        if(!data.has("slot"))return null
        val value=data.getJSONObject("slot");val target=CompanySettingsSources.target(value.getJSONObject("target"))
        require(belongs(data,target) && CompanySettingsSources.uuid(value.optString("epoch")))
        CompanySettingsCommands.validateValues(target.section,value.getJSONObject("values"),historical=true);CompanySettingsFiles.bindings(value)
        if(value.has("submission"))value.getJSONObject("submission").let {
            require(it.optString("phase") in phases && CompanySettingsSources.uuid(it.optString("key")))
            CompanySettingsCommands.original(target,value.getJSONObject("values"));require(CompanySettingsFiles.ready(value,it.getJSONObject("attachments")))
        }
        return value
    }
    private fun acknowledged(data:JSONObject,target:CompanySettingsSources.Target):Long {
        if(!data.has("acknowledgedVersion")) {require(!data.has("acknowledgedContext"));return -1}
        require(ProjectStageLifecycleSources.context(data.getString("acknowledgedContext")) && CompanySettingsSources.version(data.opt("acknowledgedVersion")))
        return if(data.getString("acknowledgedContext")==target.context)data.getLong("acknowledgedVersion") else -1
    }
    fun evidence(data:JSONObject,queue:JSONObject,target:CompanySettingsSources.Target,exclude:String?=slot(data)?.optJSONObject("submission")?.optString("key")):CompanySettingsCommands.Evidence {
        val found=CompanySettingsCommands.evidence(queue,target,exclude)
        return found.copy(acknowledgedVersion=maxOf(found.acknowledgedVersion,acknowledged(data,target)))
    }
    private fun selectedTarget(data:JSONObject,grant:CompanySettingsSources.Grant)=slot(data)?.let {CompanySettingsSources.target(it.getJSONObject("target"))}
        ?:requireNotNull(grant.target) {"This setting is not currently available. No earlier setting choice was found."}
    fun evidence(data:JSONObject,queue:JSONObject,grant:CompanySettingsSources.Grant)=evidence(data,queue,grant.target?:selectedTarget(data,grant))
    fun token(storage:String,data:JSONObject,grant:CompanySettingsSources.Grant,evidence:CompanySettingsCommands.Evidence):String {
        val target=selectedTarget(data,grant)
        require(belongs(data,target) && storage==key(data.getString("owner"),data.getString("menu"),target) && (grant.target==null || belongs(data,grant.target)))
        val current=JSONObject().put("target",grant.target?.json()?:JSONObject.NULL).put("submit",grant.submit)
            .put("templates",JSONArray(grant.templateIds.sorted())).put("currentValues",grant.seed()?:JSONObject.NULL)
        return LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(slot(data))+"\u0000"+EditorRecovery.fingerprint(current)+"\u0000"+evidence)
    }
    fun receipt(value:JSONObject):Boolean=runCatching {
        val target=CompanySettingsSources.target(value.getJSONObject("target"));val submitted=value.getJSONObject("submission")
        submitted.getString("phase")=="done" && CompanySettingsCommands.receipt(CompanySettingsCommands.original(target,value.getJSONObject("values")),
            submitted.getString("key"),submitted.getJSONObject("receipt"))
    }.getOrDefault(false)
    fun canStart(data:JSONObject,grant:CompanySettingsSources.Grant,evidence:CompanySettingsCommands.Evidence,fresh:Boolean):Boolean=runCatching {
        val original=requireNotNull(slot(data));val target=CompanySettingsSources.target(original.getJSONObject("target"));val current=requireNotNull(grant.target)
        require(grant.writable && CompanySettingsCommands.same(target,current) && !evidence.pending && evidence.acknowledgedVersion<current.version)
        if(fresh) {
            require(!original.has("submission") && (target!=current || target.section=="invoice_template" && original.getJSONObject("values").optString("templateId") !in grant.templateIds))
        } else require(receipt(original) && (target.context!=current.context || current.version>target.version))
        true
    }.getOrDefault(false)
    fun view(storage:String,data:JSONObject,grant:CompanySettingsSources.Grant,evidence:CompanySettingsCommands.Evidence,files:JSONObject=JSONObject()):JSONObject {
        val value=slot(data);val target=selectedTarget(data,grant)
        val submission=value?.optJSONObject("submission");val phase=submission?.getString("phase")?:"draft"
        if(phase=="done")require(receipt(requireNotNull(value)))
        val conflict=!grant.writable || target!=grant.target || evidence.pending || evidence.acknowledgedVersion>=target.version
        val canSave=phase=="draft" && !conflict
        val message=when {
            phase=="done" -> "The original setting action was acknowledged. Its exact inputs and result remain retained."
            phase=="pending" -> "The reviewed setting action is queued. Its original setting state and raw inputs remain fixed."
            phase in setOf("sending","review") -> "The original request needs review. Check its saved receipt; it will not be submitted again."
            conflict -> "The setting or action permission changed. The original inputs remain saved; review before starting a current draft."
            else -> ""
        }
        return JSONObject().put("supported",true).put("organizationId",target.organizationId).put("key",target.id).put("token",token(storage,data,grant,evidence))
            .put("target",target.publicJson()).put("currentTarget",grant.target?.publicJson()?:JSONObject.NULL).put("values",value?.getJSONObject("values")?:JSONObject.NULL)
            .put("currentValues",grant.seed()?:JSONObject.NULL).put("currentValuesHash",grant.valuesHash()?:JSONObject.NULL).put("attachments",files)
            .put("status",phase).put("conflict",conflict).put("message",message).put("canSave",canSave).put("canSubmit",canSave && value!=null && CompanySettingsFiles.ready(value,files) && grant.accepts(value.getJSONObject("values")) && runCatching {CompanySettingsCommands.derive(target,value.getJSONObject("values"))}.isSuccess)
            .put("canStartCurrent",canStart(data,grant,evidence,false)).put("canStartFresh",canStart(data,grant,evidence,true))
            .put("submissionId",submission?.getString("key")?:JSONObject.NULL).put("receipt",if(phase=="done")submission!!.getJSONObject("receipt") else JSONObject.NULL)
    }
    fun save(storage:String,requested:CompanySettingsSources.Target,data:JSONObject,grant:CompanySettingsSources.Grant,evidence:CompanySettingsCommands.Evidence,
             expected:String,values:JSONObject,files:JSONObject=JSONObject()):JSONObject {
        val shown=view(storage,data,grant,evidence,files)
        require(shown.getString("token")==expected && shown.getBoolean("canSave") && requested==grant.target && selectedTarget(data,grant)==requested) {"This settings draft changed or is held. Its original values remain retained."}
        CompanySettingsCommands.validateValues(requested.section,values)
        val old=slot(data);val original=old?.getJSONObject("values")?:requireNotNull(grant.seed())
        if(requested.section=="branding")require(CompanySettingsValues.imageLimits.keys.all {values.getString(it)==original.getString(it)}) {"Branding image changes require the dedicated retained-original preparation controls."}
        val next=JSONObject().put("target",requested.json()).put("values",copy(values)).put("epoch",UUID.randomUUID().toString())
        old?.optJSONObject("attachments")?.let {next.put("attachments",copy(it))}
        return copy(data).put("slot",next)
    }
    fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        require(hash.matches(id) && archive.opt("format")==1)
        for(field in listOf("owner","menu","organizationId","sourceId"))require(archive.getString(field)==data.getString(field))
        val fingerprint=meta.getString("fingerprint");require(hash.matches(fingerprint) && archive.getString("fingerprint")==fingerprint)
        val parser=JSONTokener(archive.getString("raw"));val value=parser.nextValue()
        require(value is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(value)==fingerprint)
        val target=CompanySettingsSources.target(value.getJSONObject("target"))
        require(id==LocalWork.digest(key(data.getString("owner"),data.getString("menu"),target)+"\u0000"+fingerprint));slot(copy(data).put("slot",value))
        require(CompanySettingsSources.version(meta.opt("version")) && meta.getLong("version")==target.version && meta.getString("title")==target.title && meta.getString("context")==target.context)
        when(meta.getString("status")) {
            "draft" -> require(!value.has("submission"))
            "done" -> require(receipt(value))
            "cancelled" -> CompanySettingsCancellation.verifyArchive(data,value,archive)
            else -> error("Unknown saved setting history")
        }
        return value
    }
    fun historyItem(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject,files:JSONObject=JSONObject()):JSONObject {
        val value=archived(data,id,meta,archive);val target=CompanySettingsSources.target(value.getJSONObject("target"))
        return JSONObject().put("id",id).put("status",meta.getString("status")).put("target",target.publicJson()).put("values",value.getJSONObject("values")).put("attachments",files)
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    fun restart(storage:String,requested:CompanySettingsSources.Target,data:JSONObject,grant:CompanySettingsSources.Grant,evidence:CompanySettingsCommands.Evidence,
                expected:String,request:String,values:JSONObject,fresh:Boolean,lineage:ProtectedOriginals.Evidence=ProtectedOriginals.Evidence()):Restart {
        require(CompanySettingsSources.uuid(request) && requested==grant.target && grant.writable && !evidence.pending && evidence.acknowledgedVersion<requested.version && lineage.allows(requested.version))
        CompanySettingsCommands.validateValues(requested.section,values,historical=true);val seed=requireNotNull(grant.seed())
        require(EditorRecovery.fingerprint(values)==EditorRecovery.fingerprint(seed)) {"A new review starts from the exact current setting defaults. Earlier raw inputs remain archived."}
        val original=requireNotNull(slot(data));val mode=if(fresh)"fresh" else "acknowledged";val prior=original.optJSONObject("restart")
        if(prior?.optString("request")==request) {
            require(prior.getString("mode")==mode && prior.getString("sourceToken")==expected && prior.getString("epoch")==original.getString("epoch") &&
                prior.getString("seed")==EditorRecovery.fingerprint(seed) && !original.has("submission") &&
                CompanySettingsSources.target(original.getJSONObject("target"))==requested && EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(seed))
            return Restart(data,prior.getString("archive"),null,true)
        }
        require(canStart(data,grant,evidence,fresh) && expected==token(storage,data,grant,evidence)) {"Only the reviewed original can start a blank current choice. Pending or uncertain requests remain held."}
        val fingerprint=EditorRecovery.fingerprint(original);val id=LocalWork.digest(storage+"\u0000"+fingerprint)
        val archive=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",original.toString())
        for(field in listOf("owner","menu","organizationId","sourceId"))archive.put(field,data.getString(field))
        val next=copy(data);val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(id)) {"Earlier setting history storage is full. No saved setting inputs was removed."}
        val target=CompanySettingsSources.target(original.getJSONObject("target"))
        history.put(id,JSONObject().put("fingerprint",fingerprint).put("version",target.version).put("title",target.title).put("context",target.context).put("status",if(fresh)"draft" else "done"))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("target",requested.json()).put("values",copy(seed)).put("epoch",epoch)
            .put("restart",JSONObject().put("mode",mode).put("request",request).put("sourceToken",expected).put("epoch",epoch).put("archive",id).put("seed",EditorRecovery.fingerprint(seed))))
        return Restart(next,id,archive)
    }
    fun confirmArchive(storage:String,data:JSONObject,grant:CompanySettingsSources.Grant,evidence:CompanySettingsCommands.Evidence,expected:String,id:String,archive:JSONObject,fresh:Boolean) {
        val meta=data.getJSONObject("archives").getJSONObject(id);val original=archived(data,id,meta,archive);require(meta.getString("status")==if(fresh)"draft" else "done")
        val before=copy(data).put("slot",original)
        require(canStart(before,grant,evidence,fresh) && expected==token(storage,before,grant,evidence))
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,requested:CompanySettingsSources.Target,data:JSONObject,grant:CompanySettingsSources.Grant,expected:String,operation:String,queue:JSONObject,files:JSONObject=JSONObject(),lineage:ProtectedOriginals.Evidence=ProtectedOriginals.Evidence()):Submission {
        require(CompanySettingsSources.uuid(operation) && !CompanySettingsCancellation.retired(queue,operation))
        val value=requireNotNull(slot(data));require(CompanySettingsSources.target(value.getJSONObject("target"))==requested)
        val previous=value.optJSONObject("submission");val all=rows(queue.optJSONArray("rows"));require(all.size<=250 && all.map {it.getString("key")}.distinct().size==all.size)
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected && previous.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")))
            val row=all.singleOrNull {it.optString("key")==operation};require(row!=null || previous.getString("phase")=="done" && receipt(value))
            if(row!=null) {require(row.optString("state")==previous.getString("phase"));original(data,row)}
            return Submission(data,queue,row?:JSONObject(),true)
        }
        require(lineage.allows(requested.version)) {"An earlier workspace original must be resolved before another submission."}
        val shown=view(storage,data,grant,evidence(data,queue,grant),files)
        require(expected==shown.getString("token") && shown.getBoolean("canSubmit") && requested==grant.target && all.size<250 && all.none {it.optString("key")==operation})
        val values=value.getJSONObject("values");require(grant.accepts(values))
        val row=JSONObject().put("key",operation).put("kind","record").put("state","pending").put("created",System.currentTimeMillis()).put("label","Company settings · ${requested.title}")
            .put("input",CompanySettingsCommands.derive(requested,values)).put("companySettings",JSONObject().put("format",1).put("sourceId",requested.id).put("epoch",value.getString("epoch")))
        val next=copy(data);next.getJSONObject("slot").remove("restart");next.getJSONObject("slot").put("submission",JSONObject().put("key",operation).put("phase","pending").put("sourceToken",expected).put("fingerprint",EditorRecovery.fingerprint(values)).put("attachments",copy(files)))
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(all+row));require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    private fun protectedRow(row:JSONObject):Boolean=runCatching {
        CompanySettingsCommands.marked(row) && CompanySettingsCommands.settings(row) && !row.has("recovery") &&
            CompanySettingsSources.uuid(row.optString("key")) && CompanySettingsCommands.original(row.getJSONObject("input")) &&
            row.getJSONObject("companySettings").let {it.opt("format")==1 && CompanySettingsSources.uuid(it.optString("epoch")) &&
                it.optString("sourceId")==CompanySettingsCommands.target(row.getJSONObject("input")).id}
    }.getOrDefault(false)
    fun ready(row:JSONObject):Boolean=protectedRow(row) && row.optString("state")=="pending" && !row.has("claim") && !row.has("receipt") && !row.has("remote") &&
        !row.getJSONObject("companySettings").has("receiptVersion")
    fun receiptReady(row:JSONObject):Boolean=protectedRow(row) && row.optString("state") in setOf("sending","review") && row.getJSONObject("companySettings").opt("receiptVersion")==1
    private fun original(data:JSONObject,row:JSONObject):JSONObject {
        require(protectedRow(row));val value=requireNotNull(slot(data));val target=CompanySettingsSources.target(value.getJSONObject("target"))
        val submission=value.getJSONObject("submission");val marker=row.getJSONObject("companySettings")
        require(marker.getString("sourceId")==target.id && marker.getString("epoch")==value.getString("epoch") && submission.getString("key")==row.getString("key") &&
            hash.matches(submission.getString("sourceToken")) && submission.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            EditorRecovery.fingerprint(CompanySettingsCommands.original(target,value.getJSONObject("values")))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        if(marker.has("receiptVersion") || submission.has("receiptVersion"))require(marker.opt("receiptVersion")==1 && submission.opt("receiptVersion")==1)
        return value
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:CompanySettingsSources.Grant,files:JSONObject=JSONObject(),lineage:ProtectedOriginals.Evidence=ProtectedOriginals.Evidence()):Transition {
        require(CompanySettingsSources.uuid(claim) && !CompanySettingsCancellation.retired(queue,operation))
        val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(ready(row) && CompanySettingsCancellation.neverDispatched(data,row))
        val value=original(next,row);val submission=value.getJSONObject("submission");require(submission.getString("phase")=="pending" && !submission.has("receiptVersion") && !submission.has("receipt"))
        val target=CompanySettingsCommands.target(row.getJSONObject("input"));val evidence=evidence(data,queue,target,operation)
        val held=!CompanySettingsCommands.valid(row.getJSONObject("input")) || !lineage.allows(target.version) || !grant.writable || grant.target!=target || !CompanySettingsFiles.ready(value,files) || !grant.accepts(value.getJSONObject("values")) || evidence.pending || evidence.acknowledgedVersion>=target.version
        val phase=if(held)"review" else "sending";row.put("state",phase)
        if(held)row.put("error",UNSENT_REVIEW_MESSAGE) else {
            row.put("claim",claim);row.getJSONObject("companySettings").put("receiptVersion",1);submission.put("receiptVersion",1)
        }
        submission.put("phase",phase);saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,!held)
    }
    fun resolve(data:JSONObject,queue:JSONObject,operation:String,claim:String,result:JSONObject):Transition {
        require(CompanySettingsSources.uuid(claim));val next=copy(data);val saved=copy(queue);val row=rows(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val value=original(next,row);require(value.getJSONObject("submission").getString("phase")=="sending")
        return finish(next,saved,row,value,result)
    }
    private fun finish(next:JSONObject,saved:JSONObject,row:JSONObject,value:JSONObject,result:JSONObject):Transition {
        val target=CompanySettingsCommands.target(row.getJSONObject("input"));val confirmed=CompanySettingsCommands.receipt(row.getJSONObject("input"),row.getString("key"),result)
        val phase=if(confirmed)"done" else "review";row.remove("claim");row.put("state",phase);val submission=value.getJSONObject("submission");submission.put("phase",phase)
        if(confirmed) {
            row.remove("error");row.put("remote",result.getJSONObject("result").getString("recordId")).put("acknowledgedVersion",target.version).put("receipt",copy(result))
            submission.put("acknowledgedVersion",target.version).put("receipt",copy(result));next.put("acknowledgedVersion",maxOf(acknowledged(next,target),target.version)).put("acknowledgedContext",target.context)
        } else row.put("error",result.optString("message").take(240).ifBlank {"Request delivery unconfirmed. Check its original receipt; no second request will be sent."})
        saved.put("version",saved.optLong("version")+1);return Transition(next,saved,row,acknowledged=confirmed)
    }
    fun prepareReceipt(data:JSONObject,queue:JSONObject,operation:String,stamps:Map<String,String>,authorityMenu:String=data.getString("menu")):JSONObject {
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row)) {"This request has no recorded attempt. Its exact original remains held for review."}
        val value=original(data,row);require(value.getJSONObject("submission").optString("phase")==row.optString("state"))
        val target=CompanySettingsCommands.target(row.getJSONObject("input"));val owner=data.getString("owner");val menu=data.getString("menu");document(owner,menu,target,data)
        require(hash.matches(authorityMenu));val base="editor:$owner:$authorityMenu:quotation-options"
        val lineage=if(authorityMenu==menu)emptySet<String>() else setOf("editor:$owner:menu-history")
        require(stamps.keys==setOf(key(owner,menu,target),EditorRecovery.store(owner,menu),"$base:module:settings")+lineage && stamps.values.all(hash::matches))
        val proof=JSONObject();stamps.forEach {(key,value)->proof.put(key,value)}
        val ticket=LocalWork.digest("company-settings-receipt-v1\u0000"+owner+"\u0000"+menu+"\u0000"+authorityMenu+"\u0000"+operation+"\u0000"+EditorRecovery.fingerprint(value)+"\u0000"+
            EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(proof))
        return JSONObject().put("row",copy(row)).put("receiptProof",ticket)
    }
    fun reconcile(data:JSONObject,queue:JSONObject,operation:String,proof:String,result:JSONObject,stamps:Map<String,String>,authorityMenu:String=data.getString("menu")):Transition {
        val prepared=prepareReceipt(data,queue,operation,stamps,authorityMenu);require(hash.matches(proof) && proof==prepared.getString("receiptProof"))
        val original=prepared.getJSONObject("row")
        if(!CompanySettingsCommands.receipt(original.getJSONObject("input"),operation,result))return Transition(data,queue,original)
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
                if(phase=="done")require(receipt(value!!) && CompanySettingsCommands.receipt(row.getJSONObject("input"),row.getString("key"),row.getJSONObject("receipt")) &&
                    EditorRecovery.fingerprint(row.getJSONObject("receipt"))==EditorRecovery.fingerprint(submission.getJSONObject("receipt")))
                attempted=receiptReady(row)
            }
        }
        return JSONObject().put("status",phase).put("target",value?.let {CompanySettingsSources.target(value.getJSONObject("target")).publicJson()}?:JSONObject.NULL)
            .put("values",value?.getJSONObject("values")?.let(::copy)?:JSONObject.NULL)
            .put("submissionId",submission?.getString("key")?:JSONObject.NULL)
            .put("receipt",if(phase=="done")copy(submission!!.getJSONObject("receipt")) else JSONObject.NULL)
            .put("canCheckReceipt",attempted).put("hasHistory",entries.length()>0)
    }
    fun originalSlot(data:JSONObject):JSONObject?=slot(data)?.let(::copy)
    fun originalHistory(data:JSONObject,id:String,meta:JSONObject,archive:JSONObject):JSONObject {
        val value=archived(data,id,meta,archive);val submitted=value.optJSONObject("submission")
        return JSONObject().put("id",id).put("status",meta.getString("status")).put("target",CompanySettingsSources.target(value.getJSONObject("target")).publicJson())
            .put("values",copy(value.getJSONObject("values"))).put("submissionId",submitted?.getString("key")?:JSONObject.NULL)
            .put("receipt",if(meta.getString("status")=="done")copy(submitted!!.getJSONObject("receipt")) else JSONObject.NULL)
    }
    private const val SOURCE_INDEX="companySettingsSources"
    fun sourceIndex(queue:JSONObject):JSONObject {
        if(!queue.has(SOURCE_INDEX))return JSONObject()
        return queue.getJSONObject(SOURCE_INDEX).also {entries->
            require(entries.length()<=1000)
            for(id in entries.keys().asSequence()) {
                val entry=entries.getJSONObject(id)
                require(entry.keys().asSequence().toSet()==setOf("organizationId","sourceKey") && CompanySettingsSources.uuid(entry.optString("organizationId")) &&
                    CompanySettingsSources.section(entry.optString("sourceKey"))!=null && id==entry.getString("organizationId")+":"+entry.getString("sourceKey"))
            }
        }
    }
    fun available(queue:JSONObject)=runCatching {sourceIndex(queue).length()>0}.getOrDefault(false)
    fun retain(queue:JSONObject,organization:String,setting:String):JSONObject {
        require(CompanySettingsSources.uuid(organization) && CompanySettingsSources.section(setting)!=null)
        val entries=sourceIndex(queue);val id="$organization:$setting";if(entries.has(id))return queue
        require(entries.length()<1000) {"Saved setting source storage is full. Existing choices remain retained."}
        return copy(queue).put("version",queue.optLong("version")+1).put(SOURCE_INDEX,copy(entries).put(id,JSONObject().put("organizationId",organization).put("sourceKey",setting)))
    }
    fun space(c:Context,vararg values:JSONObject) {
        require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {"More phone storage is needed. The original setting inputs remain saved."}
    }
    data class Read(val storage:String,val data:JSONObject,val queueKey:String,val queue:JSONObject,val proof:CompanySettingsSources.Snapshot,val stamps:Map<String,String>)
    fun read(c:Context,owner:String,menu:String,organization:String,setting:String):Read {
        val storage=key(owner,menu,organization,setting);val source=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,organization,setting,source.value)
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey);val proof=CompanySettingsSources.read(c,owner,menu,organization,setting)
        return Read(storage,data,queueKey,queue.value,proof,mapOf(storage to source.stamp,queueKey to queue.stamp)+proof.expected)
    }
    fun permitted(c:Context,owner:String,menu:String,read:Read):Boolean=runCatching {
        val current=CompanySettingsSources.read(c,owner,menu,read.data.getString("organizationId"),read.data.getString("sourceId"))
        EditorRecovery.current(c,owner,menu) && current.grant==read.proof.grant && current.expected==read.proof.expected && current.session==read.proof.session
    }.getOrDefault(false)
    fun stable(c:Context,owner:String,menu:String,read:Read,extra:Map<String,String> = emptyMap())=permitted(c,owner,menu,read) &&
        (read.stamps+extra).all {(key,stamp)->(if(key in read.proof.expected)LocalWork.moduleSnapshot(c,key) else LocalWork.editorSnapshot(c,key)).stamp==stamp}
    fun answer(c:Context,owner:String,menu:String,read:Read,data:JSONObject=read.data,queue:JSONObject=read.queue):JSONObject {
        val files=slot(data)?.let {CompanySettingsFiles.read(c,owner,menu,it).descriptors}?:JSONObject()
        val shown=view(read.storage,data,read.proof.grant,evidence(data,queue,read.proof.grant),files)
        return read.proof.grant.target?.let {ProtectedOriginals.held(shown,ProtectedOriginals.evidence(c,owner,menu,it).evidence,it.version)}?:shown
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu))
        val action=request.getString("action")
        if(action=="list") {
            require(page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true)
            return list(c,owner,menu,request)
        }
        val organization=request.getString("organizationId");val setting=request.getString("key")
        require(CompanySettingsSources.route(page,organization,action,setting))
        val extra=when(action) {
            "read" -> emptySet()
            "history" -> if(request.has("cursor"))setOf("cursor") else emptySet()
            "checkReceipt" -> setOf("token")
            "save" -> setOf("target","token","values")
            "submit" -> setOf("target","token","submission")
            "start","startFresh" -> setOf("target","token","restart","values")
            else -> error("Unknown saved setting action")
        }
        require(request.keys().asSequence().toSet()==setOf("action","organizationId","key")+extra)
        val storage=key(owner,menu,organization,setting);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,organization,setting,before.value)
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val proof=CompanySettingsSources.read(c,owner,menu,organization,setting);val grant=proof.grant
        fun permitted():Boolean {
            val current=CompanySettingsSources.read(c,owner,menu,organization,setting)
            return current.grant==grant && current.expected==proof.expected && current.session==proof.session
        }
        fun stable()=permitted() && LocalWork.editorSnapshot(c,storage).stamp==before.stamp && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp
        val files=slot(data)?.let {CompanySettingsFiles.read(c,owner,menu,it)}?:CompanySettingsFiles.Snapshots(JSONObject(),emptyMap())
        fun answer(next:JSONObject,saved:JSONObject=queue.value):JSONObject {
            val current=slot(next)?.let {CompanySettingsFiles.read(c,owner,menu,it).descriptors}?:JSONObject()
            val shown=view(storage,next,grant,evidence(next,saved,grant),current)
            return grant.target?.let {ProtectedOriginals.held(shown,ProtectedOriginals.evidence(c,owner,menu,it).evidence,it.version)}?:shown
        }
        if(action=="history") {
            val entries=data.optJSONObject("archives")?:JSONObject();require(entries.length()<=128)
            val ids=entries.keys().asSequence().sorted().toList();val raw=if(request.has("cursor"))request.getString("cursor") else "0"
            require(raw.matches(Regex("0|[1-9][0-9]{0,3}")));var cursor=raw.toInt();require(cursor in 0..ids.size);val items=JSONArray()
            while(cursor<ids.size && items.length()<4) {
                val id=ids[cursor++];require(hash.matches(id));val archive=LocalWork.editorSnapshot(c,archiveKey(storage,id)).value
                val original=archived(data,id,entries.getJSONObject(id),archive);val retained=CompanySettingsFiles.read(c,owner,menu,original)
                items.put(historyItem(data,id,entries.getJSONObject(id),archive,retained.descriptors))
            }
            require(stable())
            return JSONObject().put("supported",true).put("organizationId",organization).put("key",setting)
                .put("history",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
        }
        if(action=="read")return answer(data).also {require(stable())}
        if(action=="checkReceipt") {
            val shown=answer(data)
            require(request.getString("token")==shown.getString("token") && shown.getString("status") in setOf("sending","review") && PhoneSync.enabled(c,owner)) {
                "Turn on Sync and review the exact original setting transition before checking its receipt. No second command is sent."
            }
            val operation=requireNotNull(slot(data)).getJSONObject("submission").getString("key");val receipt=prepareReceipt(c,owner,menu,operation)
            require(stable());DocumentSync.requestReceipt(queueKey,operation);runCatching {Edits.schedule(c)}
            DocumentSync.wakeReceipt(c,owner,menu,operation,receipt.getJSONObject("row"));return shown.put("receiptRequested",true)
        }
        val requested=CompanySettingsSources.selected(organization,request.getJSONObject("target"));require(requested.id==setting && permitted())
        val lineage=if(action in setOf("start","startFresh","submit"))ProtectedOriginals.evidence(c,owner,menu,requested) else null
        fun mutationCurrent()=permitted() && (lineage?.current(c)!=false)
        val expected=request.getString("token");val stamps=mapOf(storage to before.stamp,queueKey to queue.stamp)+proof.expected+files.expected+(lineage?.expected?:emptyMap())
        if(action=="save") {
            val next=save(storage,requested,data,grant,evidence(data,queue.value,grant),expected,request.getJSONObject("values"),files.descriptors);val saved=retain(queue.value,organization,setting)
            space(c,next,saved);val writes=linkedMapOf(storage to next);if(saved!==queue.value)writes[queueKey]=saved
            require(LocalWork.editorTransaction(c,stamps,writes,::mutationCurrent)) {"The source, setting inputs or queue changed before save. Earlier inputs remain retained."}
            return answer(next,saved)
        }
        if(action=="start" || action=="startFresh") {
            val fresh=action=="startFresh";val evidence=evidence(data,queue.value,grant)
            val next=restart(storage,requested,data,grant,evidence,expected,request.getString("restart"),request.getJSONObject("values"),fresh,requireNotNull(lineage).evidence)
            val archiveKey=archiveKey(storage,next.archiveId);val prior=LocalWork.editorSnapshot(c,archiveKey);val archive=if(prior.value.length()==0)requireNotNull(next.archive) else prior.value
            confirmArchive(storage,next.data,grant,evidence,expected,next.archiveId,archive,fresh)
            val saved=retain(queue.value,organization,setting);val writes=linkedMapOf(storage to next.data)
            if(prior.value.length()==0)writes[archiveKey]=archive;if(saved!==queue.value)writes[queueKey]=saved
            space(c,next.data,archive,saved)
            require(LocalWork.editorTransaction(c,stamps+mapOf(archiveKey to prior.stamp),writes,::mutationCurrent)) {"The current setting review changed. Earlier inputs remain archived."}
            return answer(next.data,saved)
        }
        require(action=="submit")
        val verified=slot(data)?.let {CompanySettingsFiles.read(c,owner,menu,it,true)}?:CompanySettingsFiles.Snapshots(JSONObject(),emptyMap())
        val next=submit(storage,requested,data,grant,expected,request.getString("submission"),queue.value,verified.descriptors,requireNotNull(lineage).evidence)
        if(!next.already) {
            val saved=retain(next.queue,organization,setting);space(c,next.data,saved)
            require(LocalWork.editorTransaction(c,stamps+verified.expected,mapOf(storage to next.data,queueKey to saved),::mutationCurrent)) {"The setting or permission changed before the request was queued. The original setting inputs remain saved."}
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
            val locator=entries.getJSONObject(ids[cursor++]);val organization=locator.getString("organizationId");val setting=locator.getString("sourceKey")
            val item=runCatching {
                val access=CompanySettingsSources.readSection(c,owner,menu,organization,setting);val source=key(owner,menu,organization,setting);val stored=LocalWork.editorSnapshot(c,source)
                val data=document(owner,menu,organization,setting,stored.value);val active=slot(data)
                val retained=if(active!=null)active else {
                    val archives=data.getJSONObject("archives");require(archives.length() in 1..128)
                    val id=archives.keys().asSequence().sorted().last();archived(data,id,archives.getJSONObject(id),LocalWork.editorSnapshot(c,archiveKey(source,id)).value)
                }
                val target=CompanySettingsSources.target(retained.getJSONObject("target"))
                require(CompanySettingsSources.readSection(c,owner,menu,organization,setting).expected==access.expected && LocalWork.editorSnapshot(c,source).stamp==stored.stamp)
                JSONObject().put("organizationId",organization).put("key",setting).put("section",target.section).put("title",target.title)
            }.getOrNull()
            if(item!=null)items.put(item)
        }
        require(EditorRecovery.current(c,owner,menu) && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp)
        return JSONObject().put("supported",true).put("saved",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ready(row));val target=CompanySettingsCommands.target(row.getJSONObject("input"))
        val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value)
        val proof=CompanySettingsSources.read(c,owner,menu,target.organizationId,target.id);val files=CompanySettingsFiles.read(c,owner,menu,requireNotNull(slot(data)),true)
        val lineage=ProtectedOriginals.evidence(c,owner,menu,target);val claim=UUID.randomUUID().toString();val next=claim(data,queue.value,operation,claim,proof.grant,files.descriptors,lineage.evidence)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp)+proof.expected+files.expected+lineage.expected,mapOf(storage to next.data,queueKey to next.queue)) {
            val current=CompanySettingsSources.read(c,owner,menu,target.organizationId,target.id)
            PhoneSync.enabled(c,owner) && lineage.current(c) && current.grant==proof.grant && current.expected==proof.expected && current.session==proof.session
        })
        return if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(CompanySettingsCommands.marked(row))
        val target=CompanySettingsCommands.target(row.getJSONObject("input"));val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage)
        val data=document(owner,menu,target,before.value);val next=resolve(data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {EditorRecovery.current(c,owner,menu)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("organizationId",target.organizationId).put("sourceId",target.id)
    }
    fun dispatchable(c:Context,owner:String,menu:String,operation:String,claim:String):Boolean=runCatching {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value
        val row=rows(queue.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val target=CompanySettingsCommands.target(row.getJSONObject("input"));val data=document(owner,menu,target,LocalWork.editorSnapshot(c,key(owner,menu,target)).value)
        val value=original(data,row);val grant=CompanySettingsSources.read(c,owner,menu,target.organizationId,target.id).grant;val evidence=evidence(data,queue,target,operation)
        val lineage=ProtectedOriginals.evidence(c,owner,menu,target)
        CompanySettingsCommands.valid(row.getJSONObject("input")) && lineage.allows(target.version) && lineage.current(c) && grant.writable && grant.target==target && CompanySettingsFiles.ready(value,CompanySettingsFiles.read(c,owner,menu,value,true).descriptors) && grant.accepts(value.getJSONObject("values")) &&
            !evidence.pending && evidence.acknowledgedVersion<target.version
    }.getOrDefault(false)
    private data class ReceiptContext(val data:JSONObject,val queue:JSONObject,val target:CompanySettingsSources.Target,
                                      val storage:String,val queueKey:String,val stamps:Map<String,String>,val access:CompanySettingsSources.ReadSnapshot)
    private fun receiptContext(c:Context,owner:String,menu:String,operation:String):ReceiptContext {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(receiptReady(row));val target=CompanySettingsCommands.target(row.getJSONObject("input"))
        val storage=key(owner,menu,target);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,target,before.value);val access=CompanySettingsSources.readSection(c,owner,menu,target.organizationId,target.id)
        return ReceiptContext(data,queue.value,target,storage,queueKey,mapOf(storage to before.stamp,queueKey to queue.stamp)+access.expected,access)
    }
    private fun receiptCurrent(c:Context,owner:String,menu:String,context:ReceiptContext):Boolean=runCatching {
        EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner) && CompanySettingsSources.readSection(c,owner,menu,context.target.organizationId,context.target.id).let {it.expected==context.access.expected && it.session==context.access.session}
    }.getOrDefault(false)
    fun prepareReceipt(c:Context,owner:String,menu:String,operation:String):JSONObject {
        val context=receiptContext(c,owner,menu,operation);val result=prepareReceipt(context.data,context.queue,operation,context.stamps)
        require(receiptCurrent(c,owner,menu,context));return result
    }
    fun reconcile(c:Context,owner:String,menu:String,operation:String,proof:String,result:JSONObject):JSONObject {
        val context=receiptContext(c,owner,menu,operation);val next=reconcile(context.data,context.queue,operation,proof,result,context.stamps)
        require(receiptCurrent(c,owner,menu,context))
        if(next.acknowledged)require(LocalWork.editorTransaction(c,context.stamps,mapOf(context.storage to next.data,context.queueKey to next.queue)) {receiptCurrent(c,owner,menu,context)}) {
            "The original setting transition changed before its receipt was recorded. All original inputs remain retained."
        }
        return JSONObject().put("reconciled",true).put("acknowledged",next.acknowledged).put("organizationId",context.target.organizationId).put("sourceId",context.target.id)
    }
}
