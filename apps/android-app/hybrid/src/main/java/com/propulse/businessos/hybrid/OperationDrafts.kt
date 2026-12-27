package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener
import java.util.UUID

/** The dedicated native paths for fixed operations. Raw text and immutable delivery
 * evidence share the existing owner-scoped editor transaction. */
internal object OperationDrafts {
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    data class Grant(val version:Long,val project:String,val status:String,val submit:Boolean,
        val action:String=OperationWorkspaces.ACTION,val entity:String=OperationWorkspaces.ENTITY,val complete:Boolean=false)
    data class Related(val acknowledgedVersion:Long=0,val pending:Boolean=false)
    data class Sources(val related:Related,val expected:Map<String,String>,val cross:OperationStructureInterlocks.Guard?=null)
    data class Seed(val values:JSONObject,val moduleVersion:String)
    fun key(owner:String,menu:String,id:String,action:String=OperationWorkspaces.ACTION)="editor:$owner:$menu:operation-draft:${OperationWorkspaces.definition(action).action}:$id"
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    private fun type(data:JSONObject):OperationWorkspaces.Definition {
        val type=OperationWorkspaces.definition(data.getString("operation"))
        require(data.optString("sourceEntity",if(type.action==OperationWorkspaces.ACTION)type.entity else "")==type.entity)
        return type
    }
    private fun target(data:JSONObject)=OperationCommands.Target(type(data).entity,data.getString("sourceId"))
    private fun sameGrant(data:JSONObject,grant:Grant)=type(data).let {grant.action==it.action && grant.entity==it.entity && grant.status in it.statuses}
    fun grant(header:JSONObject,owner:String,id:String,now:Long,member:Boolean,parentSubmit:Boolean,action:String=OperationWorkspaces.ACTION):Grant? {
        if(!member || !OperationWorkspaces.valid(header,owner,id,now,action))return null
        val type=OperationWorkspaces.definition(action)
        val access=header.getJSONObject("operationAccess")
        return Grant(access.getLong("sourceVersion"),access.getString("projectId"),access.getString("sourceStatus"),
            parentSubmit && access.getJSONObject("permissions").getBoolean("submit") && access.getString("sourceStatus") !in type.finalStatuses,type.action,type.entity,
            action==OperationWorkspaces.TASK_PROGRESS && access.getJSONObject("permissions").getBoolean("complete"))
    }
    private fun currentGrant(c:Context,owner:String,menu:String,id:String,action:String):Grant {
        require(EditorRecovery.current(c,owner,menu))
        val type=OperationWorkspaces.definition(action)
        val base="editor:$owner:$menu:quotation-options"
        val header=LocalWork.header(c,"$base:module:${type.name(id)}")
        val register=OperationWorkspaces.register(c,base,owner,action)
        val access=header.optJSONObject("operationAccess")
        val member=access!=null && rows(register.getJSONArray("rows")).any {OperationWorkspaces.matches(it,access)}
        return requireNotNull(grant(header,owner,id,System.currentTimeMillis(),member,register.getBoolean("submit"),action)) {
            "Current ${type.label.lowercase()} access is needed. Earlier inputs remain saved on this phone."
        }.also {require(EditorRecovery.current(c,owner,menu))}
    }
    fun document(owner:String,menu:String,id:String,stored:JSONObject,action:String=OperationWorkspaces.ACTION):JSONObject {
        val codec=OperationWorkspaces.definition(action)
        require(owner.length==73 && hash.matches(menu) && NativeCallUiPolicy.validConnection(id))
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu)
            .put("operation",action).put("sourceEntity",codec.entity).put("sourceId",id)
        require(stored.opt("format")==1 && stored.getString("owner")==owner && stored.getString("menu")==menu &&
            stored.getString("operation")==action && stored.getString("sourceId")==id && type(stored)==codec)
        return copy(stored)
    }
    private fun slot(data:JSONObject):JSONObject? {
        val value=data.optJSONObject("slot")?:return null
        require(OperationWorkspaces.version(value.opt("version")) && NativeCallUiPolicy.validConnection(value.optString("projectId")) &&
            value.optJSONObject("values")!=null && NativeCallUiPolicy.validConnection(value.optString("epoch")))
        OperationCommands.validateValues(value.getJSONObject("values"),type(data).action)
        if(value.has("submission"))value.getJSONObject("submission").let {
            require(it.optString("phase") in phases && NativeCallUiPolicy.validConnection(it.optString("key")))
        }
        return value
    }
    private fun acknowledged(value:JSONObject):Long {
        if(!value.has("acknowledgedVersion"))return 0
        val version=value.get("acknowledgedVersion")
        require((version is Int || version is Long) && (version as Number).toLong() in 2L..OperationWorkspaces.MAX_VERSION+1)
        return (version as Number).toLong()
    }
    /** Fresh starts use the independently authorized singleton module, never
     * a caller's old raw form or a guessed default. The module stamp is checked
     * in the same transaction that archives the source. */
    fun seed(module:JSONObject,owner:String,id:String,access:Grant,now:Long):Seed {
        val codec=OperationWorkspaces.definition(access.action)
        val options=module.getJSONObject("options");val props=options.getJSONObject("props")
        val header=JSONObject().put("module",options.getString("module")).put("operationAccess",props.getJSONObject("access"))
        for(key in listOf("mobileScope","version","verified","leaseMs"))header.put(key,module.opt(key))
        require(access.submit && grant(header,owner,id,now,true,true,access.action)==access)
        val selected=requireNotNull(OperationWorkspaces.select(props,Uri.parse("${codec.path}?id=$id")))
        val initial=selected.getJSONObject("initial")
        val form=if(access.action==OperationWorkspaces.NOTE)JSONObject().put("note",initial.getString("note")) else
            JSONObject().put("status",initial.getString("status")).put("completion_percentage",initial.getString("completion_percentage")).put("reason",initial.getString("reason"))
        val values=JSONObject().put("form",form);OperationCommands.validateValues(values,access.action)
        return Seed(values,header.getString("version"))
    }
    fun freshEvidence(data:JSONObject,queue:JSONObject,related:Related=Related()):Related {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        var version=maxOf(acknowledged(data),related.acknowledgedVersion);var pending=related.pending
        for(row in rows(queue.optJSONArray("rows"))) {
            if(row.optString("kind")=="operation")require(row.optJSONObject("input")?.let(OperationCommands::valid)==true)
            if(OperationCommands.target(row)!=target(data))continue
            if(row.optString("state")!="done")pending=true else {
                val receipt=acknowledged(row)
                if(row.optString("kind")=="operation")require(receipt==row.getJSONObject("input").getJSONObject("input").getLong("version")+1)
                version=maxOf(version,receipt)
            }
        }
        return Related(version,pending)
    }
    fun canStartFresh(storage:String,version:Long,data:JSONObject,access:Grant,queue:JSONObject,legacy:Boolean=false,related:Related=Related()):Boolean=runCatching {
        val codec=type(data)
        document(data.getString("owner"),data.getString("menu"),data.getString("sourceId"),data,codec.action)
        require(storage==key(data.getString("owner"),data.getString("menu"),data.getString("sourceId"),codec.action) &&
            sameGrant(data,access) && OperationWorkspaces.version(version) && access.version==version && access.submit && !legacy)
        val original=requireNotNull(slot(data));val evidence=freshEvidence(data,queue,related)
        require(!original.has("submission") && original.getLong("version")<version && original.getString("projectId")==access.project &&
            !evidence.pending && evidence.acknowledgedVersion<=version)
        true
    }.getOrDefault(false)
    private fun freshToken(storage:String,version:Long,data:JSONObject,access:Grant,seed:Seed,related:Related)=
        LocalWork.digest(token(storage,version,data,access,related)+"\u0000fresh:"+seed.moduleVersion+"\u0000"+EditorRecovery.fingerprint(seed.values))
    private fun freshContext(access:Grant,seed:Seed,related:Related)=
        LocalWork.digest(access.toString()+"\u0000"+seed.moduleVersion+"\u0000"+EditorRecovery.fingerprint(seed.values)+"\u0000"+related.toString())
    /** Only fixed sibling source keys are read. Their original text is never
     * exposed by this check; durable receipts outlive pruned queue summaries. */
    fun related(data:JSONObject,siblings:List<JSONObject>):Related {
        val allowed=OperationWorkspaces.actionsForEntity(type(data).entity).map {it.action}.toSet()-type(data).action
        require(siblings.size<=allowed.size)
        var acknowledged=0L;var pending=false;val seen=mutableSetOf<String>()
        for(sibling in siblings) {
            val action=sibling.getString("operation");require(action in allowed && seen.add(action))
            val checked=document(data.getString("owner"),data.getString("menu"),data.getString("sourceId"),sibling,action)
            if(checked.has("acknowledgedVersion")) {
                val version=checked.get("acknowledgedVersion")
                require((version is Int || version is Long) && (version as Number).toLong() in 2L..OperationWorkspaces.MAX_VERSION+1)
                acknowledged=maxOf(acknowledged,(version as Number).toLong())
            }
            val saved=slot(checked);val receipt=saved?.optJSONObject("submission")
            if(receipt!=null) {
                if(receipt.getString("phase")!="done")pending=true
                else {
                    val version=receipt.opt("acknowledgedVersion")
                    require((version is Int || version is Long) && (version as Number).toLong()==requireNotNull(saved).getLong("version")+1)
                    acknowledged=maxOf(acknowledged,(version as Number).toLong())
                }
            }
        }
        return Related(acknowledged,pending)
    }
    fun sources(data:JSONObject,load:(String)->WorkspaceDb.EditorSnapshot):Sources {
        val owner=data.getString("owner");val menu=data.getString("menu");val id=data.getString("sourceId")
        val expected=linkedMapOf<String,String>()
        val siblings=OperationWorkspaces.actionsForEntity(type(data).entity).filter {it.action!=type(data).action}.map {
            val storage=key(owner,menu,id,it.action);val snapshot=load(storage)
            expected[storage]=snapshot.stamp
            document(owner,menu,id,snapshot.value,it.action)
        }
        return Sources(related(data,siblings),expected)
    }
    private fun sources(c:Context,data:JSONObject,grant:Grant):Sources {
        val originals=sources(data) {LocalWork.editorSnapshot(c,it)}
        val cross=OperationStructureInterlocks.read(c,data.getString("owner"),data.getString("menu"),OperationStructureInterlocks.Operation(type(data).entity,data.getString("sourceId"),grant.project,grant.version))
        return Sources(Related(maxOf(originals.related.acknowledgedVersion,cross.evidence.acknowledgedVersion),originals.related.pending || cross.evidence.pending),OperationStructureDrafts.stamps(originals.expected,cross.expected),cross)
    }
    fun token(storage:String,version:Long,data:JSONObject,grant:Grant,related:Related=Related()):String {
        require(sameGrant(data,grant))
        return LocalWork.digest(storage+"\u0000"+version+"\u0000"+
            grant.version+"\u0000"+grant.project+"\u0000"+grant.status+"\u0000"+grant.submit+"\u0000"+EditorRecovery.fingerprint(slot(data))+
            (if(grant.action==OperationWorkspaces.ACTION)"" else "\u0000"+grant.action+"\u0000"+grant.entity)+
            (if(grant.action==OperationWorkspaces.TASK_PROGRESS)"\u0000complete:"+grant.complete else "")+
            (if(related.pending || related.acknowledgedVersion>0)"\u0000related:${related.pending}:${related.acknowledgedVersion}" else ""))
    }
    fun view(storage:String,version:Long,data:JSONObject,grant:Grant,legacy:Boolean=false,related:Related=Related(),seed:Seed?=null,queue:JSONObject?=null):JSONObject {
        require(version in 1..OperationWorkspaces.MAX_VERSION)
        val record=if(type(data).entity==OperationWorkspaces.TASKS)"task" else "milestone"
        val update=if(type(data).action==OperationWorkspaces.ACTION)"milestone update" else type(data).label.lowercase()
        val value=slot(data)
        val conflict=grant.version!=version || !grant.submit || legacy || related.pending || related.acknowledgedVersion>version ||
            value!=null && (value.getLong("version")!=version || value.getString("projectId")!=grant.project)
        val phase=value?.optJSONObject("submission")?.getString("phase")?:"draft"
        val receipt=value?.optJSONObject("submission")
        val acknowledged=receipt?.optLong("acknowledgedVersion")?:0
        val canStartCurrent=!legacy && !related.pending && related.acknowledgedVersion<=version && grant.submit && grant.version==version && phase=="done" && value!=null &&
            receipt?.opt("acknowledgedVersion").let {it is Int || it is Long} && acknowledged==value.getLong("version")+1 &&
            version>=acknowledged && value.getString("projectId")==grant.project
        val fresh=seed!=null && queue!=null && canStartFresh(storage,version,data,grant,queue,legacy,related)
        val message=when {
            legacy || related.pending -> "An earlier $record command needs confirmation. These inputs remain saved; review the earlier phone save before submitting."
            fresh -> "These unsent inputs belong to an earlier $record version. Review them before explicitly starting from the current record."
            conflict -> "The $record version, status or permission changed. Earlier inputs are retained for comparison and cannot be submitted."
            phase in setOf("sending","review") -> "Delivery needs review. Check the online $record before another submission; these original inputs remain saved."
            phase=="pending" -> "This $update is pending confirmation. Its original inputs remain saved."
            phase=="done" -> "This $update was acknowledged. Refresh the $record before starting a new edit."
            else -> ""
        }
        return JSONObject().put("supported",true).put("token",if(fresh)freshToken(storage,version,data,grant,requireNotNull(seed),related) else token(storage,version,data,grant,related)).put("currentVersion",grant.version)
            .put("values",value?.getJSONObject("values")?:JSONObject.NULL).put("version",value?.getLong("version")?:version)
            .put("conflict",conflict).put("status",phase).put("message",message).put("canStartCurrent",canStartCurrent).put("canStartFresh",fresh)
    }
    fun save(storage:String,version:Long,data:JSONObject,grant:Grant,expected:String,values:JSONObject,legacy:Boolean=false,related:Related=Related()):JSONObject {
        val prior=view(storage,version,data,grant,legacy,related)
        require(expected==prior.getString("token") && !prior.getBoolean("conflict") && prior.getString("status")=="draft") {
            "This operation form changed or is held. Reopen it before saving; earlier inputs are retained."
        }
        OperationCommands.validateValues(values,type(data).action)
        return copy(data).put("slot",JSONObject().put("version",version).put("projectId",grant.project).put("values",copy(values))
            .put("epoch",UUID.randomUUID().toString()))
    }
    data class Restart(val data:JSONObject,val archiveId:String,val archive:JSONObject?,val already:Boolean=false)
    private fun archiveKey(storage:String,id:String)="$storage:archive:$id"
    fun archived(owner:String,menu:String,id:String,fingerprint:String,value:JSONObject,action:String=OperationWorkspaces.ACTION):JSONObject {
        val codec=OperationWorkspaces.definition(action)
        require(value.opt("format")==1 && value.getString("owner")==owner && value.getString("menu")==menu &&
            value.getString("sourceId")==id && value.getString("operation")==action && type(value)==codec && value.getString("fingerprint")==fingerprint)
        val parser=JSONTokener(value.getString("raw"));val original=parser.nextValue()
        require(original is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(original)==fingerprint)
        return original
    }
    fun historyItem(data:JSONObject,archiveId:String,meta:JSONObject,archive:JSONObject,access:Grant):JSONObject {
        require(hash.matches(archiveId) && sameGrant(data,access))
        require(archiveId==LocalWork.digest(key(data.getString("owner"),data.getString("menu"),data.getString("sourceId"),type(data).action)+"\u0000"+meta.getString("fingerprint")))
        val original=archived(data.getString("owner"),data.getString("menu"),data.getString("sourceId"),meta.getString("fingerprint"),archive,type(data).action)
        slot(copy(data).put("slot",original))
        require(OperationWorkspaces.version(meta.opt("version")) && original.getLong("version")==meta.getLong("version") && original.getString("projectId")==access.project)
        val status=if(meta.has("status"))meta.getString("status") else "done"
        when(status) {
            "draft" -> require(!original.has("submission"))
            "done" -> {
                val receipt=original.getJSONObject("submission")
                require(receipt.getString("phase")=="done" && acknowledged(receipt)==original.getLong("version")+1)
            }
            else -> error("Unknown saved operation history")
        }
        return JSONObject().put("id",archiveId).put("version",original.getLong("version")).put("status",status).put("values",original.getJSONObject("values"))
    }
    fun confirmFreshArchive(storage:String,version:Long,data:JSONObject,access:Grant,expected:String,seed:Seed,archiveId:String,archive:JSONObject,related:Related=Related()) {
        val meta=data.getJSONObject("archives").getJSONObject(archiveId)
        val item=historyItem(data,archiveId,meta,archive,access)
        require(item.getString("status")=="draft" && item.getLong("version")<version)
        val original=archived(data.getString("owner"),data.getString("menu"),data.getString("sourceId"),meta.getString("fingerprint"),archive,type(data).action)
        require(expected==freshToken(storage,version,copy(data).put("slot",original),access,seed,related))
    }
    fun restart(storage:String,version:Long,data:JSONObject,grant:Grant,expected:String,request:String,values:JSONObject,legacy:Boolean=false,related:Related=Related()):Restart {
        require(NativeCallUiPolicy.validConnection(request) && sameGrant(data,grant) && grant.version==version && grant.submit && !legacy && !related.pending && related.acknowledgedVersion<=version)
        OperationCommands.validateValues(values,type(data).action)
        val original=requireNotNull(slot(data))
        val receipt=original.optJSONObject("restart")
        if(receipt?.optString("request")==request) {
            require(receipt.optString("mode","acknowledged")=="acknowledged" && receipt.getString("sourceToken")==expected && receipt.getString("epoch")==original.getString("epoch") &&
                !original.has("submission") && original.getLong("version")==version && original.getString("projectId")==grant.project &&
                EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(values))
            return Restart(data,receipt.getString("archive"),null,true)
        }
        require(expected==token(storage,version,data,grant,related) && original.optJSONObject("submission")?.optString("phase")=="done" &&
            original.getJSONObject("submission").opt("acknowledgedVersion").let {it is Int || it is Long} &&
            original.getJSONObject("submission").optLong("acknowledgedVersion")==original.getLong("version")+1 &&
            version>=original.getJSONObject("submission").getLong("acknowledgedVersion") && original.getString("projectId")==grant.project) {
            "Only an acknowledged update can start a new draft after the current record is refreshed. Other inputs remain held."
        }
        val fp=EditorRecovery.fingerprint(original)
        val archiveId=LocalWork.digest(storage+"\u0000"+fp)
        val archive=JSONObject().put("format",1).put("owner",data.getString("owner")).put("menu",data.getString("menu"))
            .put("sourceId",data.getString("sourceId")).put("operation",type(data).action).put("sourceEntity",type(data).entity).put("fingerprint",fp).put("raw",original.toString())
        val next=copy(data)
        val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(archiveId)) {"Earlier operation storage is full. No saved copy was removed."}
        history.put(archiveId,JSONObject().put("version",original.getLong("version")).put("fingerprint",fp).put("status","done"))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("version",version).put("projectId",grant.project).put("values",copy(values)).put("epoch",epoch)
            .put("restart",JSONObject().put("mode","acknowledged").put("request",request).put("sourceToken",expected).put("epoch",epoch).put("archive",archiveId)))
        return Restart(next,archiveId,archive)
    }
    fun startFresh(storage:String,version:Long,data:JSONObject,access:Grant,expected:String,request:String,values:JSONObject,seed:Seed,queue:JSONObject,legacy:Boolean=false,related:Related=Related()):Restart {
        require(NativeCallUiPolicy.validConnection(request) && hash.matches(seed.moduleVersion) &&
            storage==key(data.getString("owner"),data.getString("menu"),data.getString("sourceId"),type(data).action) &&
            sameGrant(data,access) && OperationWorkspaces.version(version) && access.version==version && access.submit && !legacy)
        OperationCommands.validateValues(seed.values,type(data).action)
        OperationCommands.validateValues(values,type(data).action)
        require(EditorRecovery.fingerprint(values)==EditorRecovery.fingerprint(seed.values)) {"The current server form changed. Reopen it; the unsent copy remains saved."}
        val original=requireNotNull(slot(data));val evidence=freshEvidence(data,queue,related)
        require(!evidence.pending && evidence.acknowledgedVersion<=version)
        val receipt=original.optJSONObject("restart");val context=freshContext(access,seed,related)
        if(receipt?.optString("request")==request) {
            require(receipt.optString("mode")=="fresh" && receipt.getString("sourceToken")==expected && receipt.getString("context")==context &&
                receipt.getString("epoch")==original.getString("epoch") && !original.has("submission") && original.getLong("version")==version &&
                original.getString("projectId")==access.project && receipt.getString("seed")==EditorRecovery.fingerprint(seed.values) &&
                EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(seed.values))
            return Restart(data,receipt.getString("archive"),null,true)
        }
        require(canStartFresh(storage,version,data,access,queue,legacy,related) && expected==freshToken(storage,version,data,access,seed,related)) {
            "Only an unsent earlier-version copy can be archived before a fresh draft. Other inputs remain held."
        }
        val fp=EditorRecovery.fingerprint(original);val archiveId=LocalWork.digest(storage+"\u0000"+fp)
        val archive=JSONObject().put("format",1).put("owner",data.getString("owner")).put("menu",data.getString("menu"))
            .put("sourceId",data.getString("sourceId")).put("operation",type(data).action).put("sourceEntity",type(data).entity).put("fingerprint",fp).put("raw",original.toString())
        val next=copy(data);val history=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)}
        require(history.length()<128 || history.has(archiveId)) {"Earlier operation storage is full. No saved copy was removed."}
        history.put(archiveId,JSONObject().put("version",original.getLong("version")).put("fingerprint",fp).put("status","draft"))
        val epoch=UUID.randomUUID().toString()
        next.put("slot",JSONObject().put("version",version).put("projectId",access.project).put("values",copy(seed.values)).put("epoch",epoch)
            .put("restart",JSONObject().put("mode","fresh").put("request",request).put("sourceToken",expected).put("epoch",epoch).put("archive",archiveId)
                .put("seed",EditorRecovery.fingerprint(seed.values)).put("context",context)))
        return Restart(next,archiveId,archive)
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(storage:String,version:Long,data:JSONObject,grant:Grant,expected:String,operation:String,queue:JSONObject,legacy:Boolean=false,related:Related=Related()):Submission {
        require(NativeCallUiPolicy.validConnection(operation) && sameGrant(data,grant))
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
        val checked=view(storage,version,data,grant,legacy,related)
        require(expected==checked.getString("token") && !checked.getBoolean("conflict") && checked.getString("status")=="draft")
        require(all.size<250 && all.none {it.optString("key")==operation ||
            OperationCommands.target(it)==target(data) && it.optString("state")!="done"}) {
            "Another saved update to this record needs confirmation. This draft remains saved."
        }
        val values=value.getJSONObject("values")
        val input=OperationCommands.derive(data.getString("sourceId"),version,values,type(data).action)
        require(OperationCommands.permitted(input,grant.complete)) {"Current task completion eligibility is required. Original inputs remain saved."}
        val fp=EditorRecovery.fingerprint(values)
        val row=JSONObject().put("key",operation).put("kind","operation").put("state","pending").put("created",System.currentTimeMillis())
            .put("label",type(data).label).put("input",input)
            .put("operationDraft",JSONObject().put("fingerprint",fp).put("projectId",grant.project).put("action",type(data).action).put("sourceEntity",type(data).entity))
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
        val type=type(data)
        require(row.getJSONObject("input").getString("action")==type.action &&
            marker.optString("action",if(type.action==OperationWorkspaces.ACTION)type.action else "")==type.action &&
            marker.optString("sourceEntity",if(type.action==OperationWorkspaces.ACTION)type.entity else "")==type.entity &&
            input.getString("id")==data.getString("sourceId") && input.getLong("version")==value.getLong("version") &&
            submission.getString("key")==row.getString("key") && marker.getString("projectId")==value.getString("projectId") &&
            marker.getString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            submission.getString("fingerprint")==marker.getString("fingerprint") &&
            EditorRecovery.fingerprint(OperationCommands.derive(data.getString("sourceId"),value.getLong("version"),value.getJSONObject("values"),type.action))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        return value
    }
    /** Read-only interlock proof for another retained family. It does not expose
     * raw fields or adopt an older operation into a new workspace. */
    fun originalEvidence(data:JSONObject,queue:JSONObject,project:String):Related {
        document(data.getString("owner"),data.getString("menu"),data.getString("sourceId"),data,type(data).action)
        val value=slot(data);val submission=value?.optJSONObject("submission");var version=acknowledged(data)
        if(value!=null)require(value.getString("projectId")==project)
        val matching=rows(queue.optJSONArray("rows")).filter {OperationCommands.target(it)==target(data) && it.optJSONObject("input")?.optString("action")==type(data).action}
        require(matching.map {it.getString("key")}.distinct().size==matching.size)
        val prior=matching.filter {it.optString("key")!=submission?.optString("key")}
        for(row in prior) {
            val command=row.getJSONObject("input");val marker=row.getJSONObject("operationDraft")
            require(row.optString("state")=="done" && !row.has("recovery") && OperationCommands.valid(command) && marker.optString("projectId")==project &&
                marker.optString("action",if(type(data).action==OperationWorkspaces.ACTION)type(data).action else "")==type(data).action &&
                marker.optString("sourceEntity",if(type(data).action==OperationWorkspaces.ACTION)type(data).entity else "")==type(data).entity && hash.matches(marker.optString("fingerprint")))
            val accepted=acknowledged(row);require(accepted==command.getJSONObject("input").getLong("version")+1)
            version=maxOf(version,accepted)
        }
        if(submission==null)require(matching.size==prior.size)
        else {
            val row=matching.singleOrNull {it.optString("key")==submission.getString("key")};if(row==null)require(submission.getString("phase")=="done")
            else {original(data,row);require(row.getString("state")==submission.getString("phase"))}
            if(submission.getString("phase")=="done") {
                val accepted=acknowledged(submission);require(accepted==value!!.getLong("version")+1)
                if(row!=null)require(acknowledged(row)==accepted)
                version=maxOf(version,accepted)
            }
        }
        return Related(version,submission!=null && submission.getString("phase")!="done")
    }
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:Grant,legacy:Boolean=false,related:Related=Related()):Transition {
        require(NativeCallUiPolicy.validConnection(claim) && sameGrant(data,grant))
        val next=copy(data);val saved=copy(queue);val all=rows(saved.optJSONArray("rows"))
        val row=all.single {it.optString("key")==operation};require(ready(row))
        val value=original(next,row);val input=row.getJSONObject("input").getJSONObject("input")
        require(value.getJSONObject("submission").getString("phase")=="pending")
        val blocked=all.any {it.optString("key")!=operation && OperationCommands.target(it)==target(data) && it.optString("state")!="done"}
        val newer=related.acknowledgedVersion>input.getLong("version") || next.optLong("acknowledgedVersion")>input.getLong("version") || all.any {
            OperationCommands.target(it)==target(data) && it.optString("state")=="done" && it.optLong("acknowledgedVersion")>input.getLong("version")
        }
        val held=legacy || related.pending || blocked || newer || !grant.submit || !OperationCommands.permitted(row.getJSONObject("input"),grant.complete) ||
            grant.version!=input.getLong("version") || grant.project!=value.getString("projectId")
        val phase=if(held)"review" else "sending"
        row.put("state",phase)
        if(held)row.put("error","The record or an earlier submission needs review. Original inputs remain saved.") else row.put("claim",claim)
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
        val confirmed=result.opt("ok")==true && result.optString("id")==input.getString("id") && result.optString("entity")==type(data).entity &&
            result.opt("version").let {it is Int || it is Long} && result.optLong("version")==input.getLong("version")+1
        val phase=if(confirmed)"done" else "review"
        row.remove("claim");row.put("state",phase)
        if(confirmed)row.put("remote",input.getString("id")).put("acknowledgedVersion",result.getLong("version"))
        else row.put("error",result.optString("message").take(240).ifBlank {"Delivery unconfirmed. Check the online record before another submission."})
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
                EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {"These operations use their dedicated save and confirmation controls."}
        }
        val merged=QuotationDrafts.merge(prior,incoming,allows)
        val ids=rows(merged).map {it.getString("key")}.toSet()
        for(row in old.values)if(row.optString("kind")=="operation" && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250)
        return merged
    }

    private fun legacy(c:Context,owner:String,id:String,action:String)=OperationCommands.legacy(Edits.read(c),owner,id,action)
    private fun space(c:Context,vararg values:JSONObject)=require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {
        "More phone storage is needed to retain both copies. Earlier operation inputs remain saved."
    }
    fun route(page:Uri,id:String,action:String,operation:String=OperationWorkspaces.ACTION):Boolean {
        val type=OperationWorkspaces.definitions.singleOrNull {it.action==operation}?:return false
        if(!NativeCallUiPolicy.validConnection(id) || action !in setOf("read","save","submit","start","startFresh","history"))return false
        // A hidden Activity may flush after pushState changed web.url. Only
        // raw SAVE may finish on another authorized dashboard page; its source
        // token/version/epoch and current exact grant are still checked below.
        if(action=="save")return page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true
        return OperationWorkspaces.module(page)==type.name(id)
    }
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        val id=request.getString("id");val operation=request.getString("operation")
        OperationWorkspaces.definition(operation);require(OperationWorkspaces.version(request.opt("version")))
        val version=request.getLong("version")
        val action=request.getString("action")
        require(route(page,id,action,operation))
        val storage=key(owner,menu,id,operation);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,id,before.value,operation)
        val access=currentGrant(c,owner,menu,id,operation)
        val siblings=sources(c,data,access)
        val sourceStamps=mapOf(storage to before.stamp)+siblings.expected
        if(action!="save")require(page.getQueryParameter("project")==null || page.getQueryParameter("project")?.lowercase()==access.project)
        val held=legacy(c,owner,id,operation)
        val moduleKey="editor:$owner:$menu:quotation-options:module:${OperationWorkspaces.definition(operation).name(id)}"
        if(action=="read") {
            val fresh=if(data.optJSONObject("slot")?.let {!it.has("submission") && it.optLong("version")<version}==true && access.submit && access.version==version)
                runCatching {seed(LocalWork.editorSnapshot(c,moduleKey).value,owner,id,access,System.currentTimeMillis())}.getOrNull() else null
            val queue=if(fresh!=null)runCatching {LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value}.getOrNull() else null
            return view(storage,version,data,access,held,siblings.related,fresh,queue).also {require(access==currentGrant(c,owner,menu,id,operation))}
        }
        if(action=="history") {
            val entries=data.optJSONObject("archives")?:JSONObject();val ids=entries.keys().asSequence().sorted().toList()
            val cursor=request.optString("cursor").ifEmpty {"0"}.toInt();require(cursor in 0..ids.size)
            val found=JSONArray();var last=cursor
            while(last<ids.size && found.length()<4) {
                val archiveId=ids[last];require(hash.matches(archiveId))
                val meta=entries.getJSONObject(archiveId)
                found.put(historyItem(data,archiveId,meta,LocalWork.editorSnapshot(c,archiveKey(storage,archiveId)).value,access))
                last++
            }
            require(access==currentGrant(c,owner,menu,id,operation))
            return view(storage,version,data,access,held,siblings.related).put("values",JSONObject.NULL)
                .put("history",JSONObject().put("items",found).put("next",if(last<ids.size)last.toString() else JSONObject.NULL))
        }
        require(action in setOf("save","submit","start","startFresh"))
        val expected=request.getString("token")
        // Edits uses this lock before WorkspaceDb. Keep the same order while
        // rechecking the legacy queue inside the owner-scoped transaction.
        return synchronized(Edits) {
            fun permitted()=access==currentGrant(c,owner,menu,id,operation) && !legacy(c,owner,id,operation) && siblings.cross?.current(c)!=false
            require(permitted()) {"An earlier command on this record needs review. This draft remains saved."}
            if(action=="save") {
                val next=save(storage,version,data,access,expected,request.getJSONObject("values"),held,siblings.related);space(c,next)
                require(LocalWork.editorTransaction(c,sourceStamps,mapOf(storage to next),::permitted)) {"The operation draft changed before save. Reopen to review."}
                return@synchronized view(storage,version,next,access,related=siblings.related)
            }
            if(action=="start") {
                val next=restart(storage,version,data,access,expected,request.getString("restart"),request.getJSONObject("values"),held,siblings.related)
                if(next.already)return@synchronized view(storage,version,next.data,access,related=siblings.related)
                val archiveId=archiveKey(storage,next.archiveId);val prior=LocalWork.editorSnapshot(c,archiveId);val archive=requireNotNull(next.archive)
                val writes=linkedMapOf(storage to next.data)
                if(prior.value.length()==0)writes[archiveId]=archive else archived(owner,menu,id,archive.getString("fingerprint"),prior.value,operation)
                space(c,next.data,archive)
                require(LocalWork.editorTransaction(c,sourceStamps+mapOf(archiveId to prior.stamp),writes,::permitted)) {"The acknowledged update changed before restart. Earlier copies remain saved."}
                return@synchronized view(storage,version,next.data,access,related=siblings.related)
            }
            if(action=="startFresh") {
                val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
                val module=LocalWork.editorSnapshot(c,moduleKey);val fresh=seed(module.value,owner,id,access,System.currentTimeMillis())
                val next=startFresh(storage,version,data,access,expected,request.getString("restart"),request.getJSONObject("values"),fresh,queue.value,held,siblings.related)
                val archiveId=archiveKey(storage,next.archiveId);val prior=LocalWork.editorSnapshot(c,archiveId)
                val archive=if(prior.value.length()==0)requireNotNull(next.archive) else prior.value
                confirmFreshArchive(storage,version,next.data,access,expected,fresh,next.archiveId,archive,siblings.related)
                val writes=linkedMapOf(storage to next.data)
                if(prior.value.length()==0)writes[archiveId]=archive
                space(c,next.data,archive)
                require(LocalWork.editorTransaction(c,sourceStamps+mapOf(queueKey to queue.stamp,moduleKey to module.stamp,archiveId to prior.stamp),writes,::permitted)) {
                    "The record or another saved command changed before the unsent copy could be archived. Earlier inputs remain saved."
                }
                return@synchronized view(storage,version,next.data,access,related=siblings.related)
            }
            val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
            val next=submit(storage,version,data,access,expected,request.getString("submission"),queue.value,held,siblings.related)
            if(!next.already) {
                space(c,next.data,next.queue)
                require(LocalWork.editorTransaction(c,sourceStamps+mapOf(queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue),::permitted)) {"The record changed before submission committed. Original inputs remain saved."}
                runCatching {Edits.schedule(c)}
            }
            view(storage,version,next.data,access,related=siblings.related)
        }
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject=synchronized(Edits) {
        require(EditorRecovery.current(c,owner,menu))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(ready(row))
        val action=row.getJSONObject("input").getString("action")
        val id=row.getJSONObject("input").getJSONObject("input").getString("id")
        val storage=key(owner,menu,id,action);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,id,before.value,action)
        val access=currentGrant(c,owner,menu,id,action);val siblings=sources(c,data,access)
        val legacyHeld=legacy(c,owner,id,action);val claim=UUID.randomUUID().toString()
        val next=claim(data,queue.value,operation,claim,access,legacyHeld,siblings.related)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp)+siblings.expected,mapOf(storage to next.data,queueKey to next.queue)) {
            access==currentGrant(c,owner,menu,id,action) && legacyHeld==legacy(c,owner,id,action) && siblings.cross?.current(c)!=false
        })
        if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun dispatchable(c:Context,owner:String,menu:String,operation:String,claim:String):Boolean=runCatching {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val session=LocalWork.session(c)
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation};require(row.optString("state")=="sending" && row.optString("claim")==claim)
        val action=row.getJSONObject("input").getString("action");val input=row.getJSONObject("input").getJSONObject("input");val id=input.getString("id")
        val storage=key(owner,menu,id,action);val saved=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,id,saved.value,action)
        val value=original(data,row);require(value.getJSONObject("submission").getString("phase")=="sending")
        val access=currentGrant(c,owner,menu,id,action);val related=sources(c,data,access)
        require(access.submit && access.version==input.getLong("version") && access.project==value.getString("projectId") && OperationCommands.permitted(row.getJSONObject("input"),access.complete) && !legacy(c,owner,id,action) && !related.related.pending && related.related.acknowledgedVersion<=input.getLong("version"))
        val stamps=OperationStructureDrafts.stamps(mapOf(storage to saved.stamp,queueKey to queue.stamp),related.expected)
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner) && LocalWork.session(c)==session && access==currentGrant(c,owner,menu,id,action) && related.cross?.current(c)!=false)
        stamps.all {(key,stamp)->LocalWork.editorSnapshot(c,key).stamp==stamp} && !legacy(c,owner,id,action)
    }.getOrDefault(false)
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value.optJSONArray("rows")).single {it.optString("key")==operation}
        require(row.optString("kind")=="operation")
        val action=row.getJSONObject("input").getString("action")
        val id=row.getJSONObject("input").getJSONObject("input").getString("id")
        val storage=key(owner,menu,id,action);val before=LocalWork.editorSnapshot(c,storage);val data=document(owner,menu,id,before.value,action)
        val next=resolve(data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,mapOf(storage to before.stamp,queueKey to queue.stamp),mapOf(storage to next.data,queueKey to next.queue)) {EditorRecovery.current(c,owner,menu)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("sourceId",id).put("operation",action)
            .put("sourceEntity",type(data).entity).put("projectId",next.row.getJSONObject("operationDraft").getString("projectId"))
    }
}
