package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import java.util.UUID
import org.json.JSONArray
import org.json.JSONObject
import org.json.JSONTokener

/** One current raw report, with each previously submitted report independently
 * addressed by its immutable submission UUID. Delivery never rewrites a form. */
internal object ProjectDailyReportDrafts {
    const val LIMIT=128
    const val UNSENT_REVIEW_MESSAGE="The current report window, project phase or permission changed. This report was not dispatched; its exact original remains saved."
    private val hash=Regex("[a-f0-9]{64}")
    private val phases=setOf("pending","sending","review","done")
    private fun copy(value:JSONObject)=JSONObject(value.toString())
    fun rows(queue:JSONObject):List<JSONObject> {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val values=queue.optJSONArray("rows")?:JSONArray();require(values.length()<=250)
        return (0 until values.length()).map {values.getJSONObject(it)}.also {require(it.map {row->row.getString("key")}.distinct().size==it.size)}
    }
    fun key(owner:String,menu:String,project:String):String {
        require(owner.length==73 && ProjectDailyReportSources.uuid(owner.substringBefore(':')) && ProjectDailyReportSources.uuid(owner.substringAfter(':')) && hash.matches(menu) && ProjectDailyReportSources.uuid(project))
        return "editor:$owner:$menu:project-daily-report:$project"
    }
    fun indexKey(base:String)="$base:submitted-index"
    fun childKey(base:String,operation:String):String {require(ProjectDailyReportSources.uuid(operation));return "$base:submitted:$operation"}
    fun archiveKey(storage:String,id:String):String {require(hash.matches(id));return "$storage:archive:$id"}
    fun sourceId(project:String)="$project:daily-report"
    fun document(owner:String,menu:String,project:String,stored:JSONObject):JSONObject {
        key(owner,menu,project)
        if(stored.length()==0)return JSONObject().put("format",1).put("owner",owner).put("menu",menu).put("projectId",project).put("sourceId",sourceId(project))
        require(stored.opt("format") in setOf(1,2) && stored.getString("owner")==owner && stored.getString("menu")==menu && stored.getString("projectId")==project && stored.getString("sourceId")==sourceId(project))
        if(stored.has("projectTitle"))require(ProjectDailyReportSources.title(stored.opt("projectTitle"),"")==stored.getString("projectTitle"))
        return copy(stored)
    }
    fun slot(data:JSONObject):JSONObject? {
        if(!data.has("slot"))return null
        val value=data.getJSONObject("slot");val target=ProjectDailyReportSources.target(value.getJSONObject("target"))
        require(target.projectId==data.getString("projectId") && ProjectDailyReportSources.uuid(value.optString("epoch")))
        ProjectDailyReportCommands.validateValues(value.getJSONObject("values"))
        if(value.has("submission")) {
            val submitted=value.getJSONObject("submission");require(ProjectDailyReportSources.uuid(submitted.optString("key")) && submitted.optString("phase") in phases && hash.matches(submitted.optString("sourceToken")) &&
                submitted.optString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")))
            ProjectDailyReportCommands.derive(target,value.getJSONObject("values"))
            if(submitted.getString("phase")=="done")require(confirmed(value))
        }
        return value
    }
    fun immutable(value:JSONObject):JSONObject=JSONObject().put("target",copy(value.getJSONObject("target"))).put("values",copy(value.getJSONObject("values"))).put("epoch",value.getString("epoch")).also {out->
        value.optJSONObject("submission")?.let {out.put("submission",JSONObject().put("key",it.getString("key")).put("sourceToken",it.getString("sourceToken")).put("fingerprint",it.getString("fingerprint")))}
    }
    fun confirmed(value:JSONObject):Boolean=runCatching {
        val submitted=value.getJSONObject("submission")
        submitted.optString("phase")=="done" && submitted.optString("fingerprint")==EditorRecovery.fingerprint(value.getJSONObject("values")) &&
            ProjectDailyReportCommands.receipt(ProjectDailyReportCommands.derive(ProjectDailyReportSources.target(value.getJSONObject("target")),value.getJSONObject("values")),submitted.getString("key"),submitted.getJSONObject("receipt"))
    }.getOrDefault(false)
    fun index(owner:String,menu:String,project:String,stored:JSONObject):JSONObject {
        val data=document(owner,menu,project,stored);require(data.opt("format")==1 && !data.has("slot") && !data.has("archives") && !data.has("retained"))
        if(!data.has("entries"))data.put("entries",JSONObject());val entries=data.getJSONObject("entries");require(entries.length()<=LIMIT);val base=key(owner,menu,project)
        for(operation in entries.keys().asSequence()) {
            val ref=entries.getJSONObject(operation);val fields=setOf("key","epoch","fingerprint","inputFingerprint")+if(ref.has("cancelled"))setOf("cancelled") else emptySet()
            require(ProjectDailyReportSources.uuid(operation) && ref.keys().asSequence().toSet()==fields && ref.getString("key")==childKey(base,operation) && ProjectDailyReportSources.uuid(ref.optString("epoch")) &&
                hash.matches(ref.optString("fingerprint")) && hash.matches(ref.optString("inputFingerprint")) && (!ref.has("cancelled") || hash.matches(ref.optString("cancelled"))))
        }
        return data
    }
    fun reference(base:String,data:JSONObject):JSONObject {
        require(base==key(data.getString("owner"),data.getString("menu"),data.getString("projectId")));val value=requireNotNull(slot(data));val submitted=value.getJSONObject("submission")
        return JSONObject().put("key",childKey(base,submitted.getString("key"))).put("epoch",value.getString("epoch")).put("fingerprint",EditorRecovery.fingerprint(immutable(value)))
            .put("inputFingerprint",EditorRecovery.fingerprint(ProjectDailyReportCommands.derive(ProjectDailyReportSources.target(value.getJSONObject("target")),value.getJSONObject("values"))))
    }
    fun child(data:JSONObject,index:JSONObject,operation:String,stored:JSONObject):JSONObject {
        val value=document(data.getString("owner"),data.getString("menu"),data.getString("projectId"),stored);require(stored.length()>0)
        val ref=index.getJSONObject("entries").getJSONObject(operation);require(!ref.has("cancelled") && slot(value)?.getJSONObject("submission")?.getString("key")==operation)
        require(EditorRecovery.fingerprint(ref)==EditorRecovery.fingerprint(value.getJSONObject("retained")) && EditorRecovery.fingerprint(ref)==EditorRecovery.fingerprint(reference(key(data.getString("owner"),data.getString("menu"),data.getString("projectId")),value)))
        return value
    }
    private fun protectedRow(row:JSONObject):Boolean=runCatching {
        ProjectDailyReportCommands.marked(row) && ProjectDailyReportCommands.report(row) && !row.has("file") && !row.has("recovery") && ProjectDailyReportSources.uuid(row.optString("key")) &&
            ProjectDailyReportCommands.valid(row.getJSONObject("input")) && row.getJSONObject("projectDailyReport").let {it.opt("format")==1 && ProjectDailyReportSources.uuid(it.optString("epoch")) && it.optString("sourceId")==sourceId(row.getJSONObject("input").getString("projectId"))}
    }.getOrDefault(false)
    fun ready(row:JSONObject)=protectedRow(row) && row.optString("state")=="pending" && !row.has("claim") && !row.has("receipt") && !row.has("remote") && !row.getJSONObject("projectDailyReport").has("receiptVersion")
    fun receiptReady(row:JSONObject)=protectedRow(row) && row.optString("state") in setOf("sending","review") && row.getJSONObject("projectDailyReport").opt("receiptVersion")==1
    fun original(data:JSONObject,row:JSONObject):JSONObject {
        require(protectedRow(row));val value=requireNotNull(slot(data));val target=ProjectDailyReportSources.target(value.getJSONObject("target"));val submitted=value.getJSONObject("submission");val marker=row.getJSONObject("projectDailyReport")
        require(marker.optString("sourceId")==data.getString("sourceId") && marker.optString("epoch")==value.getString("epoch") && submitted.getString("key")==row.getString("key") &&
            submitted.getString("phase")==row.optString("state") && EditorRecovery.fingerprint(ProjectDailyReportCommands.derive(target,value.getJSONObject("values")))==EditorRecovery.fingerprint(row.getJSONObject("input")))
        if(marker.has("receiptVersion") || submitted.has("receiptVersion"))require(marker.opt("receiptVersion")==1 && submitted.opt("receiptVersion")==1)
        if(submitted.getString("phase")=="done")require(EditorRecovery.fingerprint(row.getJSONObject("receipt"))==EditorRecovery.fingerprint(submitted.getJSONObject("receipt")))
        if(data.has("retained"))require(EditorRecovery.fingerprint(data.getJSONObject("retained"))==EditorRecovery.fingerprint(reference(key(data.getString("owner"),data.getString("menu"),target.projectId),data)))
        return value
    }
    fun own(data:JSONObject,queue:JSONObject):Boolean=runCatching {
        val value=slot(data);val submitted=value?.optJSONObject("submission")
        if(submitted!=null) {
            val matches=rows(queue).filter {it.getString("key")==submitted.getString("key")};require(matches.size<=1)
            if(matches.isEmpty())require(confirmed(value)) else original(data,matches.single())
        }
        true
    }.getOrDefault(false)
    fun token(base:String,data:JSONObject,grant:ProjectDailyReportSources.Grant):String {
        require(base==key(data.getString("owner"),data.getString("menu"),data.getString("projectId")))
        val permission=JSONObject().put("target",grant.target?.json()?:JSONObject.NULL).put("submit",grant.writable)
        return LocalWork.digest("daily-report-raw-v1\u0000"+base+"\u0000"+EditorRecovery.fingerprint(slot(data)?.let(::immutable))+"\u0000"+EditorRecovery.fingerprint(permission))
    }
    private fun selectedTarget(data:JSONObject,grant:ProjectDailyReportSources.Grant)=slot(data)?.let {ProjectDailyReportSources.target(it.getJSONObject("target"))}
        ?:requireNotNull(grant.target) {"A daily report source is unavailable. No earlier report form was found."}
    fun view(base:String,data:JSONObject,index:JSONObject,queue:JSONObject,grant:ProjectDailyReportSources.Grant,independent:(JSONObject)->Boolean={false}):JSONObject {
        val value=slot(data);val target=selectedTarget(data,grant);val submitted=value?.optJSONObject("submission");val phase=submitted?.getString("phase")?:"draft"
        val same=grant.writable && grant.target==target;val own=own(data,queue);val held=ProjectDailyReportCommands.held(queue,target.projectId,submitted?.getString("key"),independent)
        val room=index.getJSONObject("entries").length()+(data.optJSONObject("archives")?.length()?:0)<LIMIT
        val canSave=phase=="draft" && same && !data.has("retained")
        val canSubmit=canSave && value!=null && own && !held && runCatching {ProjectDailyReportCommands.validateSubmission(value.getJSONObject("values"));requireNotNull(grant.policy).accepts(value.getJSONObject("values").getString("report_date"))}.getOrDefault(false)
        val conflict=!same;val message=when {
            phase=="done" -> "The exact original report was acknowledged. Another independent report can be started explicitly."
            phase=="pending" -> "This report is queued with its original date and text. You can start another independent report."
            phase in setOf("sending","review") -> "Delivery needs confirmation. Check this original receipt; another report will use a separate submission."
            conflict -> "The project phase or reporting permission changed. Original daily observations remain saved."
            held -> "An earlier dependent project save needs confirmation. Raw daily observations can still be saved on this phone."
            value!=null && !canSubmit -> "Review the date, worker counts and daily text before queueing. The original strings remain saved."
            else -> ""
        }
        return JSONObject().put("supported",true).put("projectId",target.projectId).put("target",target.publicJson()).put("currentTarget",grant.target?.publicJson()?:JSONObject.NULL)
            .put("policy",grant.policy?.json()?:JSONObject.NULL).put("token",token(base,data,grant)).put("values",value?.getJSONObject("values")?:JSONObject.NULL).put("currentValues",ProjectDailyReportCommands.seed(grant.policy))
            .put("status",phase).put("conflict",conflict).put("message",message).put("canSave",canSave).put("canSubmit",canSubmit)
            .put("canStartCurrent",grant.writable && !data.has("retained") && submitted!=null && own && room)
            .put("canStartFresh",grant.writable && !data.has("retained") && value!=null && submitted==null && target!=grant.target && room)
            .put("submissionId",submitted?.getString("key")?:JSONObject.NULL).put("receipt",if(phase=="done")submitted!!.getJSONObject("receipt") else JSONObject.NULL)
    }
    fun save(base:String,data:JSONObject,grant:ProjectDailyReportSources.Grant,expected:String,target:ProjectDailyReportSources.Target,values:JSONObject):JSONObject {
        require(expected==token(base,data,grant) && grant.writable && grant.target==target && selectedTarget(data,grant)==target && slot(data)?.has("submission")!=true && !data.has("retained"))
        ProjectDailyReportCommands.validateValues(values)
        return copy(data).put("format",2).put("projectTitle",data.opt("projectTitle")?:grant.title)
            .put("slot",JSONObject().put("target",target.json()).put("values",copy(values)).put("epoch",UUID.randomUUID().toString()))
    }
    data class Submission(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val already:Boolean=false)
    fun submit(base:String,data:JSONObject,index:JSONObject,queue:JSONObject,grant:ProjectDailyReportSources.Grant,expected:String,target:ProjectDailyReportSources.Target,operation:String,independent:(JSONObject)->Boolean={false}):Submission {
        require(ProjectDailyReportSources.uuid(operation) && !ProjectDailyReportCancellation.retired(queue,operation) && !index.getJSONObject("entries").has(operation) && !data.has("retained"))
        val value=requireNotNull(slot(data));require(ProjectDailyReportSources.target(value.getJSONObject("target"))==target);val previous=value.optJSONObject("submission");val all=rows(queue)
        if(previous!=null) {
            require(previous.getString("key")==operation && previous.getString("sourceToken")==expected && own(data,queue))
            return Submission(data,queue,all.singleOrNull {it.getString("key")==operation}?:JSONObject(),true)
        }
        val shown=view(base,data,index,queue,grant,independent);require(expected==shown.getString("token") && shown.getBoolean("canSubmit") && all.size<250 && all.none {it.getString("key")==operation})
        val values=value.getJSONObject("values");val row=JSONObject().put("key",operation).put("kind","site").put("state","pending").put("created",System.currentTimeMillis())
            .put("label","Daily report · ${values.getString("report_date")}").put("input",ProjectDailyReportCommands.derive(target,values))
            .put("projectDailyReport",JSONObject().put("format",1).put("sourceId",data.getString("sourceId")).put("epoch",value.getString("epoch")))
        val next=copy(data);next.getJSONObject("slot").put("submission",JSONObject().put("key",operation).put("phase","pending").put("sourceToken",expected).put("fingerprint",EditorRecovery.fingerprint(values)))
        val saved=copy(queue).put("version",queue.optLong("version")+1).put("rows",JSONArray(all+row));require(saved.toString().toByteArray().size<=6*1024*1024)
        return Submission(next,saved,row)
    }
    data class Next(val data:JSONObject,val index:JSONObject,val operation:String?,val child:JSONObject?,val archiveId:String?,val archive:JSONObject?,val already:Boolean=false)
    fun start(base:String,data:JSONObject,index:JSONObject,queue:JSONObject,grant:ProjectDailyReportSources.Grant,expected:String,target:ProjectDailyReportSources.Target,request:String,values:JSONObject,fresh:Boolean):Next {
        require(ProjectDailyReportSources.uuid(request) && grant.writable && target==grant.target && !data.has("retained"));ProjectDailyReportCommands.validateValues(values)
        val original=requireNotNull(slot(data));val prior=original.optJSONObject("restart");val mode=if(fresh)"fresh" else "next"
        if(prior?.optString("request")==request) {
            require(prior.getString("mode")==mode && prior.getString("sourceToken")==expected && prior.getString("epoch")==original.getString("epoch") && !original.has("submission") &&
                ProjectDailyReportSources.target(original.getJSONObject("target"))==target && prior.getString("seed")==EditorRecovery.fingerprint(values) && EditorRecovery.fingerprint(original.getJSONObject("values"))==EditorRecovery.fingerprint(values))
            return Next(data,index,prior.optString("submission").takeIf {it.isNotEmpty()},null,prior.optString("archive").takeIf {it.isNotEmpty()},null,true)
        }
        val shown=view(base,data,index,queue,grant);require(expected==shown.getString("token") && shown.getBoolean(if(fresh)"canStartFresh" else "canStartCurrent") &&
            EditorRecovery.fingerprint(values)==EditorRecovery.fingerprint(ProjectDailyReportCommands.seed(grant.policy)))
        val next=copy(data).put("format",2);val inventory=copy(index);val epoch=UUID.randomUUID().toString()
        val restart=JSONObject().put("request",request).put("mode",mode).put("sourceToken",expected).put("epoch",epoch).put("seed",EditorRecovery.fingerprint(values))
        val operation:String?;val child:JSONObject?;val archiveId:String?;val archive:JSONObject?
        if(fresh) {
            operation=null;child=null;val fingerprint=EditorRecovery.fingerprint(original);archiveId=LocalWork.digest(base+"\u0000"+fingerprint)
            archive=JSONObject().put("format",1).put("fingerprint",fingerprint).put("raw",original.toString());for(field in listOf("owner","menu","projectId","sourceId"))archive.put(field,data.getString(field))
            val archives=next.optJSONObject("archives")?:JSONObject().also {next.put("archives",it)};require(!archives.has(archiveId))
            archives.put(archiveId,JSONObject().put("fingerprint",fingerprint).put("status","draft"));restart.put("archive",archiveId)
        } else {
            archiveId=null;archive=null;operation=original.getJSONObject("submission").getString("key");require(!inventory.getJSONObject("entries").has(operation) && own(data,queue))
            val ref=reference(base,data);child=document(data.getString("owner"),data.getString("menu"),data.getString("projectId"),JSONObject()).put("format",2).put("slot",copy(original)).put("retained",copy(ref))
            if(data.has("projectTitle"))child.put("projectTitle",data.getString("projectTitle"));inventory.getJSONObject("entries").put(operation,ref)
            restart.put("submission",operation).put("sourceFingerprint",ref.getString("fingerprint"))
        }
        next.put("slot",JSONObject().put("target",target.json()).put("values",copy(values)).put("epoch",epoch).put("restart",restart))
        return Next(next,inventory,operation,child,archiveId,archive)
    }
    fun archived(data:JSONObject,storage:String,id:String,metadata:JSONObject,archive:JSONObject):JSONObject {
        require(hash.matches(id) && archive.opt("format")==1);for(field in listOf("owner","menu","projectId","sourceId"))require(archive.getString(field)==data.getString(field))
        val fingerprint=metadata.getString("fingerprint");require(hash.matches(fingerprint) && archive.optString("fingerprint")==fingerprint)
        val parser=JSONTokener(archive.getString("raw"));val value=parser.nextValue();require(value is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(value)==fingerprint && id==LocalWork.digest(storage+"\u0000"+fingerprint))
        slot(copy(data).put("slot",value))
        when(metadata.getString("status")) {"draft"->require(!value.has("submission"));"cancelled"->ProjectDailyReportCancellation.verifyArchive(data,value,archive);else->error("Unknown report archive")}
        return value
    }
    fun historyItem(value:JSONObject,id:String,status:String)=JSONObject().put("id",id).put("status",status).put("target",ProjectDailyReportSources.target(value.getJSONObject("target")).publicJson()).put("values",copy(value.getJSONObject("values")))
        .put("submissionId",value.optJSONObject("submission")?.getString("key")?:JSONObject.NULL).put("receipt",if(status=="done")value.getJSONObject("submission").getJSONObject("receipt") else JSONObject.NULL)
    data class Transition(val data:JSONObject,val queue:JSONObject,val row:JSONObject,val claimed:Boolean=false,val acknowledged:Boolean=false)
    fun claim(data:JSONObject,queue:JSONObject,operation:String,claim:String,grant:ProjectDailyReportSources.Grant,independent:(JSONObject)->Boolean={false}):Transition {
        require(ProjectDailyReportSources.uuid(claim) && !ProjectDailyReportCancellation.retired(queue,operation));val next=copy(data);val saved=copy(queue);val row=rows(saved).single {it.getString("key")==operation}
        require(ready(row) && ProjectDailyReportCancellation.neverDispatched(data,row));val value=original(next,row);val submitted=value.getJSONObject("submission");val target=ProjectDailyReportCommands.target(row.getJSONObject("input"))
        val held=!grant.writable || grant.target!=target || grant.policy?.accepts(value.getJSONObject("values").getString("report_date"))!=true || ProjectDailyReportCommands.held(queue,target.projectId,operation,independent)
        val phase=if(held)"review" else "sending";row.put("state",phase);submitted.put("phase",phase)
        if(held)row.put("error",UNSENT_REVIEW_MESSAGE) else {row.put("claim",claim);row.getJSONObject("projectDailyReport").put("receiptVersion",1);submitted.put("receiptVersion",1)}
        saved.put("version",saved.optLong("version")+1);return Transition(next,saved,row,!held)
    }
    private fun finish(data:JSONObject,queue:JSONObject,row:JSONObject,value:JSONObject,result:JSONObject):Transition {
        val acknowledged=ProjectDailyReportCommands.receipt(row.getJSONObject("input"),row.getString("key"),result);val phase=if(acknowledged)"done" else "review"
        row.remove("claim");row.put("state",phase);value.getJSONObject("submission").put("phase",phase)
        if(acknowledged) {row.remove("error");row.put("receipt",copy(result)).put("remote",result.getString("reportId"));value.getJSONObject("submission").put("receipt",copy(result))}
        else row.put("error",result.optString("message").take(240).ifBlank {"The original report's delivery is unconfirmed. Check its receipt; it will not be submitted again."})
        queue.put("version",queue.optLong("version")+1);return Transition(data,queue,row,acknowledged=acknowledged)
    }
    fun resolve(data:JSONObject,queue:JSONObject,operation:String,claim:String,result:JSONObject):Transition {
        require(ProjectDailyReportSources.uuid(claim));val next=copy(data);val saved=copy(queue);val row=rows(saved).single {it.getString("key")==operation}
        require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim);return finish(next,saved,row,original(next,row),result)
    }
    fun prepareReceipt(data:JSONObject,queue:JSONObject,operation:String,stamps:Map<String,String>):JSONObject {
        val row=rows(queue).single {it.getString("key")==operation};require(receiptReady(row));val value=original(data,row)
        val base=key(data.getString("owner"),data.getString("menu"),data.getString("projectId"));val storage=if(data.has("retained"))childKey(base,operation) else base
        require(stamps.keys==proofKeys(data,operation) && stamps.all {(key,stamp)->hash.matches(stamp) || key==childKey(base,operation) && stamp.isEmpty()})
        val proof=JSONObject();stamps.forEach {(key,stamp)->proof.put(key,stamp)}
        return JSONObject().put("row",copy(row)).put("receiptProof",LocalWork.digest("daily-report-receipt-v1\u0000"+storage+"\u0000"+EditorRecovery.fingerprint(value)+"\u0000"+EditorRecovery.fingerprint(row)+"\u0000"+EditorRecovery.fingerprint(proof)))
    }
    fun reconcile(data:JSONObject,queue:JSONObject,operation:String,proof:String,result:JSONObject,stamps:Map<String,String>):Transition {
        val prepared=prepareReceipt(data,queue,operation,stamps);require(proof==prepared.getString("receiptProof"));val row=prepared.getJSONObject("row")
        if(!ProjectDailyReportCommands.receipt(row.getJSONObject("input"),operation,result))return Transition(data,queue,row)
        val next=copy(data);val saved=copy(queue);val retained=rows(saved).single {it.getString("key")==operation};return finish(next,saved,retained,original(next,retained),result)
    }
    data class Located(val data:JSONObject,val index:JSONObject,val base:String,val storage:String,val stamps:Map<String,String>)
    fun locate(owner:String,menu:String,project:String,operation:String?,read:(String)->WorkspaceDb.EditorSnapshot):Located {
        val base=key(owner,menu,project);val savedIndex=read(indexKey(base));val inventory=index(owner,menu,project,savedIndex.value);val expected=linkedMapOf(indexKey(base) to savedIndex.stamp)
        val ref=operation?.let {inventory.getJSONObject("entries").optJSONObject(it)};val storage:String;val data:JSONObject
        if(ref!=null) {
            require(!ref.has("cancelled"));storage=childKey(base,requireNotNull(operation));val snapshot=read(storage);expected[storage]=snapshot.stamp
            data=child(inventory,inventory,operation,snapshot.value)
        } else {
            storage=base;val snapshot=read(base);expected[base]=snapshot.stamp;data=document(owner,menu,project,snapshot.value)
            require(!data.has("retained") && (data.opt("format")!=2 || savedIndex.stamp.isNotEmpty())) {"The submitted-report index is unavailable. All original copies remain held."}
            slot(data)?.optJSONObject("submission")?.let {require(!inventory.getJSONObject("entries").has(it.getString("key")))}
            if(operation!=null) {val absent=read(childKey(base,operation));require(absent.value.length()==0 && absent.stamp.isEmpty());expected[childKey(base,operation)]=absent.stamp}
        }
        return Located(data,inventory,base,storage,expected)
    }
    fun proofKeys(data:JSONObject,operation:String):Set<String> {
        val owner=data.getString("owner");val menu=data.getString("menu");val project=data.getString("projectId");val base=key(owner,menu,project);val queue=EditorRecovery.store(owner,menu)
        val keys=linkedSetOf(if(data.has("retained"))childKey(base,operation) else base,indexKey(base),queue,
            "$queue:quotation-options:module:projects","$queue:quotation-options:module:${ProjectWorkspaces.PREFIX}$project")
        if(!data.has("retained"))keys.add(childKey(base,operation));return keys
    }
    fun independentOriginal(data:JSONObject,row:JSONObject):Boolean=runCatching {
        val value=original(data,row)
        if(ProjectDailyReportCancellation.neverDispatched(data,row))true else {
            require(receiptReady(row));val phase=row.getString("state")
            require(row.keys().asSequence().toSet()==setOf("key","kind","state","created","label","input","projectDailyReport")+if(phase=="sending")setOf("claim") else setOf("error"))
            require(value.keys().asSequence().toSet()==setOf("target","values","epoch","submission") &&
                value.getJSONObject("submission").keys().asSequence().toSet()==setOf("key","phase","sourceToken","fingerprint","receiptVersion") &&
                row.getJSONObject("projectDailyReport").keys().asSequence().toSet()==setOf("format","sourceId","epoch","receiptVersion") &&
                (row.opt("created") is Int || row.opt("created") is Long) && row.getLong("created")>0 &&
                row.optString("label")=="Daily report · ${value.getJSONObject("values").getString("report_date")}" &&
                (if(phase=="sending")ProjectDailyReportSources.uuid(row.optString("claim")) else row.opt("error") is String))
            true
        }
    }.getOrDefault(false)
    data class Independent(val ids:Set<String>,val stamps:Map<String,String>) {fun contains(row:JSONObject)=row.optString("key") in ids}
    fun independent(owner:String,menu:String,project:String,queue:JSONObject,read:(String)->WorkspaceDb.EditorSnapshot):Independent {
        val known=mutableSetOf<String>();val expected=linkedMapOf<String,String>()
        for(row in rows(queue))if(ProjectDailyReportCommands.marked(row) && row.optJSONObject("input")?.optString("projectId")==project && row.optString("state") in setOf("pending","sending","review"))runCatching {
            val operation=row.getString("key");val source=locate(owner,menu,project,operation,read);require(independentOriginal(source.data,row));known.add(operation);expected.putAll(source.stamps)
        }
        return Independent(known,expected)
    }
    fun independent(c:Context,owner:String,menu:String,rows:JSONArray):Set<String> {
        require(EditorRecovery.current(c,owner,menu));val queue=JSONObject().put("rows",rows);val result=mutableSetOf<String>()
        val projects=(0 until rows.length()).mapNotNull {val row=rows.getJSONObject(it);if(ProjectDailyReportCommands.marked(row))row.optJSONObject("input")?.optString("projectId") else null}.filter(ProjectDailyReportSources::uuid).toSet()
        for(project in projects)result.addAll(independent(owner,menu,project,queue){LocalWork.editorSnapshot(c,it)}.ids)
        require(EditorRecovery.current(c,owner,menu));return result
    }
    data class Read(val located:Located,val queue:JSONObject,val queueKey:String,val queueStamp:String,val access:ProjectDailyReportSources.Snapshot) {
        val data get()=located.data
        val index get()=located.index
        val base get()=located.base
        val storage get()=located.storage
        val stamps get()=located.stamps+mapOf(queueKey to queueStamp)+access.expected
    }
    fun read(c:Context,owner:String,menu:String,project:String,operation:String?=null):Read {
        require(EditorRecovery.current(c,owner,menu));val access=ProjectDailyReportSources.read(c,owner,menu,project)
        val location=locate(owner,menu,project,operation){LocalWork.editorSnapshot(c,it)};val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        if(operation!=null)require(slot(location.data)?.getJSONObject("submission")?.getString("key")==operation && own(location.data,queue.value))
        return Read(location,queue.value,queueKey,queue.stamp,access)
    }
    fun permitted(c:Context,owner:String,menu:String,read:Read,write:Boolean=false,sync:Boolean=false):Boolean=runCatching {
        val current=ProjectDailyReportSources.read(c,owner,menu,read.data.getString("projectId"))
        EditorRecovery.current(c,owner,menu) && (!sync || PhoneSync.enabled(c,owner)) && current.expected==read.access.expected &&
            (!write || current.grant==read.access.grant && current.grant.writable)
    }.getOrDefault(false)
    fun stable(c:Context,owner:String,menu:String,read:Read,extra:Map<String,String> = emptyMap()):Boolean=permitted(c,owner,menu,read) &&
        (read.located.stamps+mapOf(read.queueKey to read.queueStamp)+extra).all {(key,stamp)->LocalWork.editorSnapshot(c,key).stamp==stamp}
    private fun independent(c:Context,owner:String,menu:String,read:Read)=independent(owner,menu,read.data.getString("projectId"),read.queue){LocalWork.editorSnapshot(c,it)}
    fun space(c:Context,vararg values:JSONObject)=require(c.noBackupFilesDir.usableSpace>32L*1024*1024+values.sumOf {it.toString().toByteArray().size.toLong()}) {"More phone storage is needed. Every earlier report remains saved."}
    private const val SOURCES="projectDailyReportSources"
    private fun sourceIndex(queue:JSONObject):JSONObject {
        if(!queue.has(SOURCES))return JSONObject()
        return queue.getJSONObject(SOURCES).also {entries->require(entries.length()<=1000 && entries.keys().asSequence().all {ProjectDailyReportSources.uuid(it) && entries.opt(it)==true})}
    }
    fun available(queue:JSONObject)=runCatching {sourceIndex(queue).length()>0}.getOrDefault(false)
    fun retain(queue:JSONObject,project:String):JSONObject {
        require(ProjectDailyReportSources.uuid(project));val entries=sourceIndex(queue);if(entries.has(project))return queue
        require(entries.length()<1000);return copy(queue).put("version",queue.optLong("version")+1).put(SOURCES,copy(entries).put(project,true))
    }
    private fun cursor(request:JSONObject,size:Int):Int {
        val raw=if(request.has("cursor"))request.getString("cursor") else "0";require(raw.matches(Regex("0|[1-9][0-9]{0,3}")));return raw.toInt().also {require(it in 0..size)}
    }
    fun entry(data:JSONObject,operation:String,stamps:Map<String,String>):JSONObject {
        val value=requireNotNull(slot(data));val submitted=value.getJSONObject("submission");require(submitted.getString("key")==operation)
        val proof=JSONObject();stamps.forEach {(key,value)->proof.put(key,value)}
        val token=LocalWork.digest("daily-report-inspection-v1\u0000"+data.getString("owner")+"\u0000"+data.getString("menu")+"\u0000"+EditorRecovery.fingerprint(value)+"\u0000"+EditorRecovery.fingerprint(proof))
        return JSONObject().put("key",operation).put("target",ProjectDailyReportSources.target(value.getJSONObject("target")).publicJson()).put("values",copy(value.getJSONObject("values")))
            .put("status",submitted.getString("phase")).put("receipt",if(submitted.getString("phase")=="done")submitted.getJSONObject("receipt") else JSONObject.NULL).put("token",token)
    }
    private fun wrapper(project:String,entry:JSONObject)=JSONObject().put("supported",true).put("projectId",project).put("entry",entry)
    fun handle(c:Context,owner:String,menu:String,page:Uri,request:JSONObject):JSONObject {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,owner,menu));val action=request.getString("action")
        if(action=="list") {require(page.encodedPath=="/dashboard" || page.encodedPath?.startsWith("/dashboard/")==true);return list(c,owner,menu,request)}
        val project=request.getString("projectId");require(ProjectDailyReportSources.route(page,project,action))
        val keyed=action=="inspectEntry" || action=="checkReceipt" && request.has("key")
        val extra=when(action) {
            "read"->emptySet()
            "history"->if(request.has("cursor"))setOf("cursor") else emptySet()
            "inspectEntry"->setOf("key")
            "checkReceipt"->setOf("token")+if(keyed)setOf("key") else emptySet()
            "save"->setOf("target","token","values")
            "submit"->setOf("target","token","submission")
            "start","startFresh"->setOf("target","token","restart","values")
            else->error("Unknown daily report action")
        }
        require(request.keys().asSequence().toSet()==setOf("action","projectId")+extra)
        if(action=="inspectEntry" && ProjectDailyReportCancellation.retired(LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value,request.getString("key"))) {
            val result=ProjectDailyReportCancellation.handle(c,owner,menu,page,JSONObject().put("action","inspect").put("projectId",project).put("key",request.getString("key")))
            return wrapper(project,JSONObject().put("key",result.getString("key")).put("target",result.getJSONObject("target")).put("values",result.getJSONObject("values"))
                .put("status","cancelled").put("receipt",JSONObject.NULL).put("token",result.getString("token")))
        }
        val operation=if(keyed)request.getString("key").also {require(ProjectDailyReportSources.uuid(it))} else null
        val read=read(c,owner,menu,project,operation);val proofs=if(keyed || action=="history")Independent(emptySet(),emptyMap()) else independent(c,owner,menu,read)
        fun answer(data:JSONObject=read.data,index:JSONObject=read.index,queue:JSONObject=read.queue)=view(read.base,data,index,queue,read.access.grant,proofs::contains)
        if(action=="history")return history(c,owner,menu,read,request)
        if(action=="read")return answer().also {require(stable(c,owner,menu,read,proofs.stamps))}
        if(action=="inspectEntry")return wrapper(project,entry(read.data,requireNotNull(operation),read.stamps)).also {require(stable(c,owner,menu,read))}
        if(action=="checkReceipt") {
            val selected=operation?:requireNotNull(slot(read.data)).getJSONObject("submission").getString("key")
            val shown=if(keyed)wrapper(project,entry(read.data,selected,read.stamps)) else answer()
            val shownToken=if(keyed)shown.getJSONObject("entry").getString("token") else shown.getString("token")
            require(request.getString("token")==shownToken && PhoneSync.enabled(c,owner));val receipt=prepareReceipt(c,owner,menu,selected)
            require(stable(c,owner,menu,read));DocumentSync.requestReceipt(read.queueKey,selected);runCatching {Edits.schedule(c)}
            DocumentSync.wakeReceipt(c,owner,menu,selected,receipt.getJSONObject("row"));return shown.put("receiptRequested",true)
        }
        val target=ProjectDailyReportSources.selected(project,request.getJSONObject("target"));val expected=request.getString("token");require(permitted(c,owner,menu,read,true))
        if(action=="save") {
            val next=save(read.base,read.data,read.access.grant,expected,target,request.getJSONObject("values"));val saved=retain(read.queue,project)
            val writes=linkedMapOf(read.base to next);val stamps=linkedMapOf(read.base to read.located.stamps.getValue(read.base));stamps.putAll(read.access.expected)
            if(read.located.stamps.getValue(indexKey(read.base)).isEmpty()) {writes[indexKey(read.base)]=read.index;stamps[indexKey(read.base)]=""}
            if(saved!==read.queue) {writes[read.queueKey]=saved;stamps[read.queueKey]=read.queueStamp}
            space(c,*writes.values.toTypedArray());require(LocalWork.editorTransaction(c,stamps,writes){permitted(c,owner,menu,read,true)}) {"The daily form changed before save. Its earlier copy remains retained."}
            return answer(next,queue=saved)
        }
        if(action=="start" || action=="startFresh") {
            val next=start(read.base,read.data,read.index,read.queue,read.access.grant,expected,target,request.getString("restart"),request.getJSONObject("values"),action=="startFresh")
            val writes=linkedMapOf(read.base to next.data);val stamps=linkedMapOf<String,String>();stamps.putAll(read.stamps)
            if(next.operation!=null) {
                val key=childKey(read.base,next.operation);val prior=LocalWork.editorSnapshot(c,key);stamps[key]=prior.stamp
                val retained=if(prior.value.length()==0)requireNotNull(next.child) else prior.value;val verified=child(next.data,next.index,next.operation,retained)
                require(own(verified,read.queue) && next.data.getJSONObject("slot").getJSONObject("restart").getString("sourceFingerprint")==next.index.getJSONObject("entries").getJSONObject(next.operation).getString("fingerprint") &&
                    expected==token(read.base,copy(next.data).put("slot",verified.getJSONObject("slot")),read.access.grant))
                if(prior.value.length()==0)writes[key]=retained;writes[indexKey(read.base)]=next.index
            } else {
                val id=requireNotNull(next.archiveId);val key=archiveKey(read.base,id);val prior=LocalWork.editorSnapshot(c,key);stamps[key]=prior.stamp
                val archive=if(prior.value.length()==0)requireNotNull(next.archive) else prior.value;val original=archived(next.data,read.base,id,next.data.getJSONObject("archives").getJSONObject(id),archive)
                require(expected==token(read.base,copy(next.data).put("slot",original),read.access.grant));if(prior.value.length()==0)writes[key]=archive
            }
            space(c,*writes.values.toTypedArray());require(LocalWork.editorTransaction(c,stamps,writes){permitted(c,owner,menu,read,true)}) {"The retained report changed before another form opened. Every original remains saved."}
            return answer(next.data,next.index)
        }
        require(action=="submit");val next=submit(read.base,read.data,read.index,read.queue,read.access.grant,expected,target,request.getString("submission"),proofs::contains)
        if(!next.already) {
            space(c,next.data,next.queue);require(LocalWork.editorTransaction(c,read.stamps+proofs.stamps,mapOf(read.base to next.data,read.queueKey to next.queue)){permitted(c,owner,menu,read,true)})
            runCatching {Edits.schedule(c)}
        } else require(stable(c,owner,menu,read))
        return answer(next.data,queue=next.queue)
    }
    private fun history(c:Context,owner:String,menu:String,read:Read,request:JSONObject):JSONObject {
        val archives=read.data.optJSONObject("archives")?:JSONObject();val entries=read.index.getJSONObject("entries");require(archives.length()+entries.length()<=LIMIT)
        val ids=(archives.keys().asSequence().map {"a:$it"}+entries.keys().asSequence().map {"e:$it"}).sorted().toList();var cursor=cursor(request,ids.size);val items=JSONArray();val expected=linkedMapOf<String,String>()
        while(cursor<ids.size && items.length()<4) {
            val entry=ids[cursor++];val id=entry.substring(2)
            if(entry.startsWith("a:")) {
                val key=archiveKey(read.base,id);val archive=LocalWork.editorSnapshot(c,key);expected[key]=archive.stamp;val meta=archives.getJSONObject(id)
                items.put(historyItem(archived(read.data,read.base,id,meta,archive.value),id,meta.getString("status")))
            } else {
                val ref=entries.getJSONObject(id);val key=childKey(read.base,id);val saved=LocalWork.editorSnapshot(c,key);expected[key]=saved.stamp
                if(ref.has("cancelled")) {
                    val result=ProjectDailyReportCancellation.terminalFor(c,owner,menu,read.data.getString("projectId"),id)
                    val value=JSONObject().put("target",ProjectDailyReportSources.selected(read.data.getString("projectId"),result.getJSONObject("target")).json()).put("values",result.getJSONObject("values"))
                        .put("submission",JSONObject().put("key",id))
                    items.put(historyItem(value,result.getString("archive"),"cancelled"))
                } else {
                    val retained=child(read.data,read.index,id,saved.value);require(own(retained,read.queue));val value=requireNotNull(slot(retained))
                    items.put(historyItem(value,LocalWork.digest(key+"\u0000"+ref.getString("fingerprint")),value.getJSONObject("submission").getString("phase")))
                }
            }
        }
        require(stable(c,owner,menu,read,expected));return JSONObject().put("supported",true).put("projectId",read.data.getString("projectId"))
            .put("history",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
    }
    private fun list(c:Context,owner:String,menu:String,request:JSONObject):JSONObject {
        require(request.keys().asSequence().toSet() in listOf(setOf("action"),setOf("action","cursor")))
        val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey);val ids=sourceIndex(queue.value).keys().asSequence().sorted().toList()
        var cursor=cursor(request,ids.size);var visited=0;val items=JSONArray()
        while(cursor<ids.size && items.length()<4 && visited++<16) {
            val project=ids[cursor++];runCatching {
                val read=read(c,owner,menu,project);require(slot(read.data)!=null || read.index.getJSONObject("entries").length()>0 || (read.data.optJSONObject("archives")?.length()?:0)>0)
                require(stable(c,owner,menu,read));items.put(JSONObject().put("projectId",project).put("projectTitle",ProjectDailyReportSources.title(read.data.opt("projectTitle"),read.access.grant.title)))
            }
        }
        require(EditorRecovery.current(c,owner,menu) && LocalWork.editorSnapshot(c,queueKey).stamp==queue.stamp)
        return JSONObject().put("supported",true).put("saved",JSONObject().put("items",items).put("next",if(cursor<ids.size)cursor.toString() else JSONObject.NULL))
    }
    private fun command(c:Context,owner:String,menu:String,operation:String):Read {
        require(EditorRecovery.current(c,owner,menu) && PhoneSync.enabled(c,owner));val queue=LocalWork.editorSnapshot(c,EditorRecovery.store(owner,menu)).value
        val row=rows(queue).single {it.getString("key")==operation};require(protectedRow(row));return read(c,owner,menu,row.getJSONObject("input").getString("projectId"),operation)
    }
    fun claim(c:Context,owner:String,menu:String,operation:String):JSONObject {
        val read=command(c,owner,menu,operation);val proofs=independent(c,owner,menu,read);val claim=UUID.randomUUID().toString()
        val next=claim(read.data,read.queue,operation,claim,read.access.grant,proofs::contains)
        require(LocalWork.editorTransaction(c,read.stamps+proofs.stamps,mapOf(read.storage to next.data,read.queueKey to next.queue)){permitted(c,owner,menu,read,write=next.claimed,sync=true)})
        return if(next.claimed)JSONObject().put("row",next.row).put("claim",claim) else JSONObject().put("held",true)
    }
    fun dispatchable(c:Context,owner:String,menu:String,operation:String,claim:String):Boolean=runCatching {
        val read=command(c,owner,menu,operation);val row=rows(read.queue).single {it.getString("key")==operation};require(receiptReady(row) && row.optString("state")=="sending" && row.optString("claim")==claim)
        val value=original(read.data,row);val grant=read.access.grant;val proofs=independent(c,owner,menu,read)
        grant.writable && grant.target==ProjectDailyReportSources.target(value.getJSONObject("target")) && grant.policy!!.accepts(value.getJSONObject("values").getString("report_date")) &&
            !ProjectDailyReportCommands.held(read.queue,read.data.getString("projectId"),operation,proofs::contains) && stable(c,owner,menu,read,proofs.stamps)
    }.getOrDefault(false)
    fun resolve(c:Context,owner:String,menu:String,operation:String,claim:String,result:JSONObject):JSONObject {
        require(EditorRecovery.current(c,owner,menu));val queueKey=EditorRecovery.store(owner,menu);val queue=LocalWork.editorSnapshot(c,queueKey)
        val row=rows(queue.value).single {it.getString("key")==operation};require(protectedRow(row));val project=row.getJSONObject("input").getString("projectId")
        val source=locate(owner,menu,project,operation){LocalWork.editorSnapshot(c,it)};val next=resolve(source.data,queue.value,operation,claim,result)
        require(LocalWork.editorTransaction(c,source.stamps+mapOf(queueKey to queue.stamp),mapOf(source.storage to next.data,queueKey to next.queue)){EditorRecovery.current(c,owner,menu)})
        return JSONObject().put("resolved",true).put("acknowledged",next.acknowledged).put("projectId",project)
    }
    fun prepareReceipt(c:Context,owner:String,menu:String,operation:String):JSONObject {
        val read=command(c,owner,menu,operation);val result=prepareReceipt(read.data,read.queue,operation,read.stamps);require(permitted(c,owner,menu,read,sync=true));return result
    }
    fun reconcile(c:Context,owner:String,menu:String,operation:String,proof:String,result:JSONObject):JSONObject {
        val read=command(c,owner,menu,operation);val next=reconcile(read.data,read.queue,operation,proof,result,read.stamps)
        require(permitted(c,owner,menu,read,sync=true))
        if(next.acknowledged)require(LocalWork.editorTransaction(c,read.stamps,mapOf(read.storage to next.data,read.queueKey to next.queue)){permitted(c,owner,menu,read,sync=true)})
        return JSONObject().put("reconciled",true).put("acknowledged",next.acknowledged).put("projectId",read.data.getString("projectId"))
    }
}
