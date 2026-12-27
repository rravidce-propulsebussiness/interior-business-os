package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID

/** Independent unfinished forms. A section is never a command until its
 * mounted token explicitly converts its saved payload in one transaction. */
internal object QuotationDrafts {
    val sections=setOf("terms","payments","custom-pricing","interior")
    private val sendable=setOf("terms","payments")
    private val phases=setOf("pending","sending","review","done")
    private val hash=Regex("[a-f0-9]{64}")
    private val terms=setOf("validUntil","inclusions","exclusions","warranty","additional","workProgramme",
        "termination","disputeResolution","customerNotes","internalNotes","discount")

    fun key(owner:String,menu:String,id:String)="editor:$owner:$menu:quotation-drafts:$id"
    private fun indexKey(owner:String,menu:String)="editor:$owner:$menu:quotation-drafts"
    data class Grant(val version:Long,val capabilities:JSONObject,val actions:JSONObject=JSONObject())
    fun grant(header:JSONObject,owner:String,id:String,version:Long,section:String,now:Long,member:Boolean):Grant? {
        if(section !in sections || !member || !QuotationEdits.allowed(header,owner,id,version,now,section=="custom-pricing",false))return null
        val access=header.getJSONObject("quotationAccess")
        val permission=access.getJSONObject("permissions")
        val capabilities=JSONObject().put("edit",true)
        if(section=="terms")capabilities.put("discount",permission.getBoolean("discount"))
        if(section in setOf("custom-pricing","interior"))capabilities.put("price",permission.getBoolean("price"))
        return Grant(access.getLong("revisionVersion"),capabilities,
            access.optJSONObject("quotationActions")?.let {JSONObject(it.toString())}?:JSONObject())
    }
    private fun currentGrant(c:Context,owner:String,menu:String,id:String,version:Long,section:String):Grant {
        require(EditorRecovery.current(c,owner,menu))
        val base="editor:$owner:$menu:quotation-options"
        val header=LocalWork.header(c,"$base:module:${QuotationWorkspaces.PREFIX}$id")
        val current=grant(header,owner,id,version,section,System.currentTimeMillis(),QuotationWorkspaces.member(c,base,owner,id,
            header.optJSONObject("quotationAccess")?.optString("quotationId")))
        require(current!=null && EditorRecovery.current(c,owner,menu)) {
            "Current quotation editing access is needed. Earlier inputs remain saved on this phone."
        }
        return current
    }
    private fun same(a:Grant,b:Grant)=a.version==b.version && EditorRecovery.fingerprint(a.capabilities)==EditorRecovery.fingerprint(b.capabilities) &&
        EditorRecovery.fingerprint(a.actions)==EditorRecovery.fingerprint(b.actions)
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun list(rows:JSONArray?)=(0 until (rows?.length()?:0)).map {rows!!.getJSONObject(it)}

    fun document(owner:String,menu:String,id:String,stored:JSONObject):JSONObject {
        require(owner.length==73 && hash.matches(menu) && NativeCallUiPolicy.validConnection(id))
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu)
            .put("revisionId",id).put("sections",JSONObject())
        require(stored.getInt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu &&
            stored.getString("revisionId")==id && stored.optJSONObject("sections")!=null)
        return copy(stored)
    }
    private fun slot(data:JSONObject,section:String):JSONObject? {
        require(section in sections)
        val value=data.getJSONObject("sections").optJSONObject(section)?:return null
        require(value.opt("version").let {it is Int || it is Long} && value.getLong("version")>0 &&
            value.optJSONObject("values")!=null && value.optJSONObject("capabilities")!=null &&
            NativeCallUiPolicy.validConnection(value.optString("epoch")))
        value.optJSONObject("submission")?.let {require(it.optString("phase") in phases && NativeCallUiPolicy.validConnection(it.optString("key")))}
        return value
    }
    fun token(storage:String,section:String,version:Long,data:JSONObject,grant:Grant)=LocalWork.digest(
        storage+"\u0000"+section+"\u0000"+version+"\u0000"+grant.version+"\u0000"+
            EditorRecovery.fingerprint(grant.capabilities)+"\u0000"+EditorRecovery.fingerprint(grant.actions)+"\u0000"+EditorRecovery.fingerprint(slot(data,section)))
    private fun lost(value:JSONObject?,grant:Grant):Boolean {
        val prior=value?.optJSONObject("capabilities")?:return false
        return prior.keys().asSequence().any {prior.opt(it)==true && grant.capabilities.opt(it)!=true}
    }
    fun view(storage:String,section:String,version:Long,data:JSONObject,grant:Grant):JSONObject {
        require(version>0)
        val value=slot(data,section)
        val conflict=grant.version!=version || value!=null && value.getLong("version")!=version || lost(value,grant)
        val phase=value?.optJSONObject("submission")?.getString("phase")?:"draft"
        val message=when {
            conflict -> "The quotation version or editing permission changed. These earlier inputs are retained for comparison and cannot be submitted."
            phase=="review" || phase=="sending" -> "Delivery needs review. These inputs remain saved; check the online quotation before making another submission."
            phase=="pending" -> "This section is pending confirmation. Its original inputs remain saved."
            phase=="done" -> "This section was acknowledged. Its original inputs remain saved; review the current quotation before a new edit."
            else -> ""
        }
        return JSONObject().put("supported",true).put("token",token(storage,section,version,data,grant))
            .put("values",value?.getJSONObject("values")?:JSONObject.NULL).put("version",value?.getLong("version")?:version)
            .put("currentVersion",grant.version)
            .put("conflict",conflict).put("status",phase).put("message",message)
    }
    fun validateValues(section:String,values:JSONObject) {
        require(section in sections && values.toString().length<=600000 && values.getJSONObject("form").toString().length<=300000)
        require(values.keys().asSequence().toSet()==if(section in sendable)setOf("form","conditions") else setOf("form"))
        if(section in sendable) {
            val conditions=values.getJSONObject("conditions")
            require(conditions.toString().length<=300000 && conditions.getString("kind")==section)
            if(section=="terms") {
                require(conditions.keys().asSequence().toSet()==terms+"kind" && values.getJSONObject("form").keys().asSequence().toSet()==terms)
                for(name in terms)require(EditorRecovery.fingerprint(conditions.get(name))==EditorRecovery.fingerprint(values.getJSONObject("form").get(name)))
                require((terms-"discount").all {conditions.opt(it) is String} && conditions.optJSONObject("discount")!=null)
            } else require(conditions.keys().asSequence().all {it in setOf("kind","stages","program","stageRequirements","milestoneFlow")} &&
                conditions.optJSONArray("stages")!=null)
        }
    }
    private fun discount(c:Context,owner:String,menu:String,id:String,version:Long):JSONObject {
        val data=detail(c,owner,menu,id,version)
        val value=data.getJSONObject("conditions").optJSONObject("discount")?:JSONObject().put("kind","none").put("value","0")
        require(value.optString("kind") in setOf("none","fixed","percentage") && value.opt("value") is String)
        return value
    }
    private fun detail(c:Context,owner:String,menu:String,id:String,version:Long):JSONObject {
        val base="editor:$owner:$menu:quotation-options"
        val name=QuotationWorkspaces.PREFIX+id
        val uri=Uri.parse("/dashboard/quotations/$id/studio")
        val cached=LocalWork.directory(c,"$base:module:$name",DirectoryQuery(name,uri))
        val data=requireNotNull(QuotationWorkspaces.select(cached.getJSONObject("options").getJSONObject("props"),uri))
        require(data.getLong("revisionVersion")==version && data.getString("organizationId")==owner.substringAfter(':'))
        return data
    }
    private fun references(c:Context,owner:String,menu:String,command:QuotationCommands.Command,values:JSONObject):Boolean =
        command.kind=="conditions" || runCatching {
            QuotationCommands.references(command,values,detail(c,owner,menu,command.input.getString("id"),command.input.getLong("version")))
        }.getOrDefault(false)
    fun discountAllowed(section:String,values:JSONObject,grant:Grant,current:()->JSONObject):Boolean =
        section!="terms" || grant.capabilities.opt("discount")==true ||
            EditorRecovery.fingerprint(values.getJSONObject("conditions").getJSONObject("discount"))==EditorRecovery.fingerprint(current())

    fun save(storage:String,section:String,version:Long,data:JSONObject,grant:Grant,expected:String,values:JSONObject):JSONObject {
        val prior=view(storage,section,version,data,grant)
        require(expected==prior.getString("token") && !prior.getBoolean("conflict") && prior.getString("status")=="draft") {
            "This section changed, is held, or awaits confirmation. Reopen it before saving; earlier inputs are retained."
        }
        validateValues(section,values)
        val next=copy(data)
        next.getJSONObject("sections").put(section,JSONObject().put("version",version).put("values",copy(values))
            .put("capabilities",copy(grant.capabilities)).put("epoch",UUID.randomUUID().toString()))
        require(next.toString().toByteArray().size<=3*1024*1024)
        return next
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    private fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(owner:String,menu:String,id:String,section:String,fingerprint:String,value:JSONObject):JSONObject {
        require(value.getInt("format")==1 && value.getString("owner")==owner && value.getString("menu")==menu &&
            value.getString("revisionId")==id && value.getString("section")==section && value.getString("fingerprint")==fingerprint)
        val parser=JSONTokener(value.getString("raw"))
        val original=parser.nextValue()
        require(original is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(original)==fingerprint) {
            "An earlier section copy is incomplete. The current copy remains saved."
        }
        return original
    }
    fun restart(storage:String,section:String,version:Long,data:JSONObject,grant:Grant,expected:String,request:String,values:JSONObject):Restart {
        require(NativeCallUiPolicy.validConnection(request) && grant.version==version)
        validateValues(section,values)
        val original=requireNotNull(slot(data,section))
        val receipt=original.optJSONObject("restart")
        if(receipt?.optString("request")==request) {
            require(receipt.getString("sourceToken")==expected && receipt.getString("epoch")==original.getString("epoch") &&
                !original.has("submission") && original.getLong("version")==version &&
                EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(values))
            return Restart(data,receipt.getString("archive"),null,true)
        }
        require(expected==token(storage,section,version,data,grant) && original.optJSONObject("submission")?.optString("phase")=="done" &&
            original.getJSONObject("submission").optLong("acknowledgedVersion")>original.getLong("version") &&
            grant.version>=original.getJSONObject("submission").getLong("acknowledgedVersion")) {
            "Only an acknowledged section can start a new draft after the current quotation is refreshed. Other inputs remain held."
        }
        val fp=EditorRecovery.fingerprint(original)
        val archiveId=LocalWork.digest(storage+"\u0000"+section+"\u0000"+fp)
        val archive=JSONObject().put("format",1).put("owner",data.getString("owner")).put("menu",data.getString("menu"))
            .put("revisionId",data.getString("revisionId")).put("section",section).put("fingerprint",fp).put("raw",original.toString())
        val next=copy(data)
        val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(archiveId)) { "Earlier section storage is full. All copies remain saved; no history was removed." }
        history.put(archiveId,JSONObject().put("section",section).put("version",original.getLong("version"))
            .put("status","done").put("fingerprint",fp))
        val epoch=UUID.randomUUID().toString()
        next.getJSONObject("sections").put(section,JSONObject().put("version",version).put("values",copy(values))
            .put("capabilities",copy(grant.capabilities)).put("epoch",epoch)
            .put("restart",JSONObject().put("request",request).put("sourceToken",expected).put("epoch",epoch).put("archive",archiveId)))
        require(next.toString().toByteArray().size<=3*1024*1024)
        return Restart(next,archiveId,archive)
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,section:String,version:Long,data:JSONObject,grant:Grant,expected:String,operation:String,queue:JSONObject,
        references:(QuotationCommands.Command,JSONObject)->Boolean={command,_->command.kind=="conditions"}):Submission {
        require(section in sections && NativeCallUiPolicy.validConnection(operation))
        val value=requireNotNull(slot(data,section))
        val previous=value.optJSONObject("submission")
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected &&
                previous.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values"))) {
                "This section already has a submission. Review the saved copy before trying again."
            }
            val row=list(queue.optJSONArray("rows")).singleOrNull {it.optString("key")==operation}
            require(row!=null || previous.getString("phase")=="done")
            if(row!=null) {
                require(row.optString("kind") in QuotationCommands.kinds && row.optString("state")==previous.getString("phase"))
                original(data,row)
            }
            return Submission(data,queue,row?:JSONObject(),true)
        }
        val checked=view(storage,section,version,data,grant)
        require(expected==checked.getString("token") && !checked.getBoolean("conflict") && checked.getString("status")=="draft") {
            "The reviewed section changed. Reopen it before submitting."
        }
        val values=value.getJSONObject("values")
        validateValues(section,values)
        val command=QuotationCommands.derive(section,data.getString("revisionId"),version,values)
        require(QuotationCommands.allowed(command.kind,grant.actions) && references(command,values)) {
            "The selected quotation action or company references are unavailable. Original inputs remain saved."
        }
        val rows=list(queue.optJSONArray("rows"))
        require(rows.size<250 && rows.none {it.optString("key")==operation})
        val fp=EditorRecovery.fingerprint(values)
        val label=when(command.kind) {
            "custom-brand" -> "Custom construction quotation"
            "interior-line" -> "Interior quotation item"
            "interior-package" -> "Interior company package"
            else -> if(section=="terms")"Quotation terms" else "Quotation payments"
        }
        val row=JSONObject().put("key",operation).put("kind",command.kind).put("state","pending")
            .put("created",System.currentTimeMillis()).put("label",label).put("input",command.input)
            .put("quotationDraft",JSONObject().put("section",section).put("fingerprint",fp))
        val next=copy(data)
        next.getJSONObject("sections").getJSONObject(section).put("epoch",UUID.randomUUID().toString())
            .put("submission",JSONObject().put("key",operation).put("kind",command.kind).put("phase","pending").put("sourceToken",expected).put("fingerprint",fp))
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(rows+row))
        require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    fun ready(row:JSONObject):Boolean=row.optString("state")=="pending" &&
        NativeCallUiPolicy.validConnection(row.optString("key")) && QuotationCommands.row(row)!=null
    private fun original(data:JSONObject,row:JSONObject):JSONObject {
        val input=row.getJSONObject("input")
        val section=row.getJSONObject("quotationDraft").getString("section")
        val value=requireNotNull(slot(data,section))
        val command=requireNotNull(QuotationCommands.row(row))
        val derived=QuotationCommands.derive(section,data.getString("revisionId"),value.getLong("version"),value.getJSONObject("values"))
        val submission=value.getJSONObject("submission")
        require(input.getString("id")==data.getString("revisionId") && value.getLong("version")==input.getLong("version") &&
            submission.getString("key")==row.getString("key") && (!submission.has("kind") || submission.getString("kind")==command.kind) &&
            row.getJSONObject("quotationDraft").getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            derived.kind==command.kind && EditorRecovery.fingerprint(derived.input)==EditorRecovery.fingerprint(input))
        return value
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:Grant,
        references:(QuotationCommands.Command,JSONObject)->Boolean={command,_->command.kind=="conditions"}):Transition {
        require(NativeCallUiPolicy.validConnection(claim))
        val next=copy(data);val saved=copy(queue)
        val rows=list(saved.optJSONArray("rows"))
        val row=rows.single {it.optString("key")==operation}
        require(ready(row))
        require(rows.none {other->other.optString("key")!=operation && other.optString("kind") in QuotationCommands.revisionKinds &&
            other.optString("state") in setOf("sending","review") &&
            other.optJSONObject("input")?.optString("id")==row.getJSONObject("input").getString("id")}) {
            "Another quotation submission needs confirmation. These section inputs remain saved."
        }
        val value=original(next,row)
        require(value.getJSONObject("submission").getString("phase")=="pending")
        val version=row.getJSONObject("input").getLong("version")
        val sectionCopies=next.getJSONObject("sections")
        val known=next.optLong("acknowledgedVersion")>version || sectionCopies.keys().asSequence().any {
            sectionCopies.optJSONObject(it)?.optJSONObject("submission")?.optLong("acknowledgedVersion",0)?.let {ack->ack>version}==true
        }
        val newer=known || rows.any { other ->
            other.optString("state")=="done" && other.optJSONObject("input")?.optString("id")==data.getString("revisionId") &&
                (other.optString("kind") in QuotationCommands.kinds && other.optLong("acknowledgedVersion")>version ||
                    other.optString("kind")=="sft" && other.getJSONObject("input").optLong("version")>version)
        }
        val command=requireNotNull(QuotationCommands.row(row))
        val held=grant.version!=version || lost(value,grant) || newer || !QuotationCommands.allowed(command.kind,grant.actions) ||
            !references(command,value.getJSONObject("values"))
        val phase=if(held)"review" else "sending"
        row.put("state",phase)
        if(held)row.put("error","The quotation or editing permission changed. Original section inputs are retained for review.")
        else row.put("claim",claim)
        value.getJSONObject("submission").put("phase",phase)
        value.put("epoch",UUID.randomUUID().toString())
        saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,!held)
    }
    fun resolve(data:JSONObject,queue:JSONObject,operation:String,claim:String,result:JSONObject):Transition {
        val next=copy(data);val saved=copy(queue)
        val row=list(saved.optJSONArray("rows")).single {it.optString("key")==operation}
        require(row.optString("kind") in QuotationCommands.kinds && row.optString("state")=="sending" && row.optString("claim")==claim)
        val value=original(next,row)
        require(value.getJSONObject("submission").getString("phase")=="sending")
        val input=row.getJSONObject("input")
        val confirmed=result.opt("ok")==true && result.optString("id")==input.getString("id") &&
            result.opt("version").let {it is Int || it is Long} && input.getLong("version")<Long.MAX_VALUE &&
            result.optLong("version")==input.getLong("version")+1
        val phase=if(confirmed)"done" else "review"
        row.remove("claim");row.put("state",phase)
        if(confirmed)row.put("remote",input.getString("id")).put("acknowledgedVersion",result.getLong("version"))
        else row.put("error",result.optString("message").take(240).ifBlank {"Delivery unconfirmed. Check the online quotation before making another submission."})
        value.getJSONObject("submission").put("phase",phase)
        if(confirmed)value.getJSONObject("submission").put("acknowledgedVersion",result.getLong("version"))
        if(confirmed)next.put("acknowledgedVersion",maxOf(next.optLong("acknowledgedVersion"),result.getLong("version")))
        value.put("epoch",UUID.randomUUID().toString())
        saved.put("version",saved.optLong("version")+1)
        return Transition(next,saved,row,acknowledged=confirmed)
    }

    /** Dedicated lifecycle owns saved quotation commands. Generic row editors may retain
     * or remove an acknowledged summary, but cannot rewrite pending evidence. */
    fun merge(prior:JSONArray,rows:JSONArray,allows:(JSONObject)->Boolean):JSONArray {
        val old=list(prior).associateBy {it.getString("key")}
        for(row in list(rows)) {
            val before=old[row.getString("key")]
            if(row.optString("kind") in QuotationCommands.kinds || before?.optString("kind") in QuotationCommands.kinds)
                require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {
                    "Quotation sections use their dedicated save and confirmation controls."
                }
        }
        val merged=EditorRecovery.merge(prior,rows,allows)
        val ids=list(merged).map {it.getString("key")}.toSet()
        for(row in old.values)if(row.optString("kind") in QuotationCommands.kinds && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250)
        return merged
    }

    fun route(page:Uri,id:String,action:String):Boolean {
        if(!NativeCallUiPolicy.validConnection(id) || action !in setOf("read","save","submit","start","history"))return false
        // Activity cleanup may flush after same-document navigation. A pinned
        // raw SAVE can finish on the next authorized dashboard page; reading,
        // submitting and restarting still require the exact studio route.
        if(action=="save")return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return QuotationWorkspaces.module(page)==QuotationWorkspaces.PREFIX+id
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        val id=request.getString("id");val section=request.getString("section")
        require(request.opt("version").let {it is Int || it is Long})
        val version=request.getLong("version")
        val action=request.getString("action")
        require(route(page,id,action) && section in sections && version>0)
        val storage=key(owner,menu,id)
        val before=LocalWork.editorSnapshot(c,storage)
        val data=document(owner,menu,id,before.value)
        val access=currentGrant(c,owner,menu,id,version,section)
        if(action=="read")return view(storage,section,version,data,access).also {require(same(access,currentGrant(c,owner,menu,id,version,section)))}
        if(action=="history") {
            val entries=data.optJSONObject("archives")?:JSONObject()
            val ids=entries.keys().asSequence().filter {entries.getJSONObject(it).optString("section")==section}.sorted().toList()
            val cursor=request.optString("cursor").ifEmpty {"0"}.toInt()
            require(cursor in 0..ids.size)
            val found=JSONArray()
            var last=cursor;var bytes=0
            while(last<ids.size && found.length()<4) {
                val archiveId=ids[last];require(hash.matches(archiveId))
                val meta=entries.getJSONObject(archiveId)
                val original=archived(owner,menu,id,section,meta.getString("fingerprint"),LocalWork.editorSnapshot(c,archiveKey(storage,archiveId)).value)
                require(original.getLong("version")==meta.getLong("version") && original.getJSONObject("submission").getString("phase")=="done")
                val size=original.getJSONObject("values").toString().toByteArray().size
                if(found.length()>0 && bytes+size>2*1024*1024)break
                found.put(JSONObject().put("id",archiveId).put("version",original.getLong("version")).put("status","done")
                    .put("kind",original.getJSONObject("submission").optString("kind","conditions")).put("values",original.getJSONObject("values")))
                bytes+=size;last++
            }
            require(same(access,currentGrant(c,owner,menu,id,version,section)))
            return view(storage,section,version,data,access).put("values",JSONObject.NULL)
                .put("history",JSONObject().put("items",found).put("next",if(last<ids.size)last.toString() else JSONObject.NULL))
        }
        require(action in setOf("save","submit","start"))
        val expected=request.getString("token")
        fun permitted(values:JSONObject,command:QuotationCommands.Command?=null):Boolean {
            val current=currentGrant(c,owner,menu,id,version,section)
            return same(access,current) && discountAllowed(section,values,current) {discount(c,owner,menu,id,current.version)} &&
                (command==null || QuotationCommands.allowed(command.kind,current.actions) && references(c,owner,menu,command,values))
        }
        if(action=="start") {
            val values=request.getJSONObject("values")
            val next=restart(storage,section,version,data,access,expected,request.getString("restart"),values)
            require(permitted(values))
            if(next.already)return view(storage,section,version,next.data,access)
            val archiveId=archiveKey(storage,next.archiveId)
            val prior=LocalWork.editorSnapshot(c,archiveId)
            val archive=requireNotNull(next.archive)
            val writes=linkedMapOf(storage to next.data)
            if(prior.value.length()==0)writes[archiveId]=archive
            else archived(owner,menu,id,section,archive.getString("fingerprint"),prior.value)
            require(c.noBackupFilesDir.usableSpace>32L*1024*1024+archive.toString().toByteArray().size+next.data.toString().toByteArray().size) {
                "More phone storage is needed for both copies. The acknowledged section remains saved."
            }
            require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,archiveId to prior.stamp),writes) {permitted(values)}) {
                "The acknowledged copy changed before the new draft committed. Both copies remain retained."
            }
            return view(storage,section,version,next.data,access)
        }
        if(action=="save") {
            val values=request.getJSONObject("values")
            val next=save(storage,section,version,data,access,expected,values)
            require(permitted(values))
            val index=indexKey(owner,menu);val known=LocalWork.editorSnapshot(c,index)
            val catalog=copy(known.value)
            if(catalog.length()==0)catalog.put("format",1).put("owner",owner).put("menu",menu).put("revisions",JSONObject())
            require(catalog.getInt("format")==1 && catalog.getString("owner")==owner && catalog.getString("menu")==menu)
            catalog.getJSONObject("revisions").put(id,true)
            require(catalog.getJSONObject("revisions").length()<=256 && c.noBackupFilesDir.usableSpace>32L*1024*1024+next.toString().toByteArray().size)
            require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,index to known.stamp),mapOf(storage to next,index to catalog)) {permitted(values)}) {
                "Another section save changed before commit. Earlier inputs are retained; reopen to review."
            }
            return view(storage,section,version,next,access)
        }
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val next=submit(storage,section,version,data,access,expected,request.getString("submission"),queue.value) {command,values->
            references(c,owner,menu,command,values)
        }
        if(next.already)return view(storage,section,version,data,access)
        val values=requireNotNull(slot(data,section)).getJSONObject("values")
        val command=requireNotNull(QuotationCommands.row(next.row))
        require(permitted(values,command))
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {permitted(values,command)}) {
            "The section changed before submission committed. Its original inputs remain saved."
        }
        runCatching {Edits.schedule(c)}
        return view(storage,section,version,next.data,access)
    }

    fun claim(c:Context,owner:String,menu:String,operation:String,conditionsOnly:Boolean=false):JSONObject {
        require(EditorRecovery.current(c,owner,menu))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=list(queue.value.optJSONArray("rows")).single {it.optString("key")==operation}
        require(ready(row) && (!conditionsOnly || row.getString("kind")=="conditions"))
        val input=row.getJSONObject("input");val id=input.getString("id");val version=input.getLong("version")
        val section=row.getJSONObject("quotationDraft").getString("section")
        val storage=key(owner,menu,id);val before=LocalWork.editorSnapshot(c,storage)
        val data=document(owner,menu,id,before.value)
        val access=currentGrant(c,owner,menu,id,version,section)
        val claim=UUID.randomUUID().toString()
        val next=claim(data,queue.value,operation,claim,access) {command,values->references(c,owner,menu,command,values)}
        val command=requireNotNull(QuotationCommands.row(next.row))
        val values=requireNotNull(slot(data,section)).getJSONObject("values")
        fun permitted():Boolean {
            val current=currentGrant(c,owner,menu,id,version,section)
            return same(access,current) && (!next.claimed || QuotationCommands.allowed(command.kind,current.actions) &&
                references(c,owner,menu,command,values) && discountAllowed(section,values,current) {
                discount(c,owner,menu,id,current.version)
            })
        }
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue),::permitted))
        return if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject,conditionsOnly:Boolean=false):JSONObject {
        require(EditorRecovery.current(c,owner,menu) && NativeCallUiPolicy.validConnection(claim))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=list(queue.value.optJSONArray("rows")).single {it.optString("key")==operation}
        require(!conditionsOnly || row.getString("kind")=="conditions")
        val id=row.getJSONObject("input").getString("id")
        val storage=key(owner,menu,id);val before=LocalWork.editorSnapshot(c,storage)
        val data=document(owner,menu,id,before.value)
        val next=resolve(data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {
            EditorRecovery.current(c,owner,menu)
        })
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("revisionId",id)
    }
}
