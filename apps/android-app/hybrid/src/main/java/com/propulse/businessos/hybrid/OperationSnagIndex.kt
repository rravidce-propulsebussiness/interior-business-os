package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Full rows are stored once. A current review opens one row, one action and
 * at most two explicitly selected directory bodies from this same index. */
internal object OperationSnagIndex {
    private const val KEY="snagIndex"
    private fun fields(v:JSONObject)=OperationSnagSources.fields(v)
    private fun copy(v:JSONObject)=OperationSnagSources.copy(v)
    private fun rows(v:JSONArray)=OperationSnagSources.rows(v)
    private fun exact(a:Any?,b:Any?)=OperationSnagSources.exact(a,b)
    fun applies(id:String)=id.startsWith("editor:") && OperationSnagWorkspaces.id(id.substringAfterLast(":module:"))!=null
    fun present(envelope:JSONObject)=envelope.has(KEY)
    private fun ref(v:JSONObject):JSONObject {require(fields(v)==setOf("revision","hash","bytes") && OperationSnagSources.generation(v.optString("revision")) && OperationSnagSources.generation(v.optString("hash")) && OperationSnagSources.version(v.opt("bytes")) && v.getLong("bytes") in 1..OperationSnagSources.MAX_CONTEXT_BYTES);return v}
    private fun withoutBody(v:JSONObject)=copy(v).also {it.remove("body")}
    fun split(id:String,value:JSONObject):Pair<JSONObject,Map<String,ByteArray>> {
        require(applies(id));val doc=copy(value);val props=OperationSnagSources.context(doc.getJSONObject("options").getJSONObject("props"));val bodies=linkedMapOf<String,ByteArray>()
        fun retain(body:JSONObject):JSONObject {val raw=JsonUtf8.text(body);val revision=LocalWork.digest(id+"\u0000"+raw);bodies[revision]=raw.toByteArray(Charsets.UTF_8);return JSONObject().put("revision",revision).put("hash",EditorRecovery.fingerprint(body)).put("bytes",OperationPlanSnapshots.compactBytes(body))}
        val index=JSONObject().put("format",1);for(k in listOf("organizationId","projectId","actorId","access","fieldPolicy","reason","assignmentContext"))index.put(k,props.get(k));index.put("contextBytes",OperationPlanSnapshots.compactBytes(props))
        index.put("creation",props.optJSONObject("creation")?.let {copy(it).put("body",retain(it))}?:JSONObject.NULL)
        index.put("records",JSONArray(rows(props.getJSONArray("records")).map {e->val record=e.getJSONObject("record");JSONObject().put("id",record.getString("id")).put("version",record.getLong("version")).put("status",record.getString("status")).put("record",retain(record)).put("blockers",e.getJSONArray("blockers")).put("actions",JSONArray(rows(e.getJSONArray("actions")).map {copy(it).put("body",retain(it))}))}))
        val choices=JSONObject();for((i,category)in OperationSnagSources.categories.withIndex())choices.put(category,props.getJSONObject("choices").optJSONArray(category)?.let {JSONArray(rows(it).map {f->OperationSnagSources.metadata(OperationSnagSources.kinds[i],f).put("body",retain(f))})}?:JSONObject.NULL);index.put("choices",choices)
        validate(index);doc.getJSONObject("options").put("props",JSONObject())
        return JSONObject().put("format","business-records-v2").put("data",doc).put("groups",JSONArray()).put(KEY,index) to bodies
    }
    fun validate(index:JSONObject):JSONObject {
        require(fields(index)==setOf("format","organizationId","projectId","actorId","access","fieldPolicy","reason","contextBytes","creation","assignmentContext","records","choices") && index.opt("format")==1)
        OperationSnagSources.scope(index);val access=index.getJSONObject("access");require(OperationSnagSources.access(access) && OperationSnagSources.reason(index.opt("reason")) && OperationSnagSources.version(index.opt("contextBytes")) && index.getLong("contextBytes") in 1..OperationSnagSources.MAX_CONTEXT_BYTES)
        if(!index.isNull("assignmentContext"))OperationSnagSources.token(index.get("assignmentContext"))
        val creation=index.optJSONObject("creation");var bodies=0
        if(creation!=null) {OperationSnagSources.base(withoutBody(creation));ref(creation.getJSONObject("body"));bodies++}
        val entries=rows(index.getJSONArray("records"));require(entries.size<=500 && entries.map {it.getString("id")}.distinct().size==entries.size)
        for(e in entries) {
            require(fields(e)==setOf("id","version","status","record","actions","blockers") && OperationSnagSources.uuid(e.optString("id")) && e.optString("status") in OperationSnagRecords.statuses);OperationSnagRecords.version(e.opt("version"));OperationSnagSources.blockers(e.getJSONArray("blockers"));ref(e.getJSONObject("record"));bodies++
            val actions=rows(e.getJSONArray("actions"));require(actions.size<=6 && actions.map {it.getString("operation")}.distinct().size==actions.size)
            for(a in actions) {val original=OperationSnagSources.authority(withoutBody(a));val t=original.getJSONObject("target");ref(a.getJSONObject("body"));require(t.getString("snagId")==e.getString("id") && t.getLong("version")==e.getLong("version") && e.getLong("version")<=OperationSnagSources.MAX_VERSION && OperationSnagRecords.allowed(e.getString("status"),a.getString("operation")));if(a.getString("operation")==OperationSnagSources.ASSIGN)require(a.getString("baseContext")==index.getString("assignmentContext"));bodies++}
        }
        val choices=index.getJSONObject("choices");require(fields(choices)==OperationSnagSources.categories.toSet())
        for((i,category)in OperationSnagSources.categories.withIndex())if(!choices.isNull(category)) {
            require(!index.isNull("assignmentContext"));val all=rows(choices.getJSONArray(category));require(all.size<=500 && all.map {it.getJSONObject("proof").getString("id")}.distinct().size==all.size)
            for(v in all) {OperationSnagSources.metadata(OperationSnagSources.kinds[i],withoutBody(v),true);val p=v.getJSONObject("proof");require(p.getString("origin")=="directory" && v.getString("baseContext")==index.getString("assignmentContext") && (OperationSnagSources.kinds[i]!="member" || p.getString("id")==index.getString("actorId")));val r=ref(v.getJSONObject("body"));require(r.getString("hash")==v.getString("fragmentHash") && r.getLong("bytes")==v.getLong("fragmentBytes"));bodies++}
        }
        if(!access.getBoolean("complete") || !access.getBoolean("view"))require(!access.getBoolean("submit") && creation==null && index.isNull("assignmentContext") && entries.isEmpty() && OperationSnagSources.categories.all(choices::isNull))
        else require(access.getBoolean("submit")== (creation?.getBoolean("canCreate")==true || entries.any {it.getJSONArray("actions").length()>0}))
        require(bodies<=4501 && OperationPlanSnapshots.compactBytes(index)<=2097152);return index
    }
    private fun checked(envelope:JSONObject):JSONObject {if(present(envelope))return validate(envelope.getJSONObject(KEY));val data=RecordStore.data(envelope);return validate(split("editor:inline:module:"+(data.optJSONObject("options")?.optString("module")?.takeIf {it.isNotEmpty()}?:data.getString("module")),data).first.getJSONObject(KEY))}
    fun header(envelope:JSONObject,header:JSONObject):JSONObject {val i=checked(envelope);return header.put("operationSnagAccess",i.getJSONObject("access")).put("operationSnagOrganizationId",i.getString("organizationId")).put("operationSnagProjectId",i.getString("projectId")).put("operationSnagActorId",i.getString("actorId")).put("operationSnagReason",i.get("reason")).put("operationSnagIndex",copy(i))}
    private fun body(reference:JSONObject,load:(String)->ByteArray):JSONObject {ref(reference);val bytes=load(reference.getString("revision"));require(bytes.size<=2*OperationSnagSources.MAX_CONTEXT_BYTES);val parser=org.json.JSONTokener(String(bytes,Charsets.UTF_8));val value=parser.nextValue();require(value is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(value)==reference.getString("hash") && OperationPlanSnapshots.compactBytes(value)==reference.getLong("bytes"));return value}
    private fun publicChoices(index:JSONObject):JSONObject {val result=JSONObject();for(category in OperationSnagSources.categories)result.put(category,index.getJSONObject("choices").optJSONArray(category)?.let {JSONArray(rows(it).map(::withoutBody))}?:JSONObject.NULL);return OperationSnagSources.choices(result,true)}
    fun open(envelope:JSONObject,header:JSONObject,sourceId:String,values:JSONObject?,load:(String)->ByteArray):JSONObject {
        if(!present(envelope)) {val data=RecordStore.data(envelope);val converted=split("editor:inline:module:"+(data.optJSONObject("options")?.optString("module")?.takeIf {it.isNotEmpty()}?:data.getString("module")),data);return open(converted.first,header,sourceId,values){requireNotNull(converted.second[it])}}
        val index=validate(envelope.getJSONObject(KEY));val id=OperationSnagSources.locator(index.getString("projectId"),sourceId);val common=JSONObject();for(k in listOf("organizationId","projectId","actorId","fieldPolicy"))common.put(k,index.get(k));common.put("operation",id.operation)
        var review:JSONObject?=null;var record:JSONObject?=null
        if(id.operation==OperationSnagSources.CREATE)index.optJSONObject("creation")?.let {meta->val base=OperationSnagSources.base(body(meta.getJSONObject("body"),load));require(exact(base,withoutBody(meta)));review=copy(common).put("base",base).put("target",JSONObject().put("snagId",JSONObject.NULL).put("version",0).put("context",base.getString("context")).put("selection",JSONObject.NULL))}
        else rows(index.getJSONArray("records")).singleOrNull {it.getString("id")==id.recordId}?.let {entry->
            record=OperationSnagRecords.record(body(entry.getJSONObject("record"),load));val row=record!!;require(row.getString("id")==entry.getString("id") && row.getLong("version")==entry.getLong("version") && row.getString("status")==entry.getString("status") && row.getString("organization_id")==index.getString("organizationId") && row.getString("project_id")==id.projectId)
            rows(entry.getJSONArray("actions")).singleOrNull {it.getString("operation")==id.operation}?.let {meta->
                val authority=OperationSnagSources.authority(body(meta.getJSONObject("body"),load),id.operation);require(exact(authority,withoutBody(meta)))
                if(id.operation==OperationSnagSources.ASSIGN) {
                    val raw=values?:requireNotNull(OperationSnagSources.seed(id,row));OperationSnagCommands.validateValues(id.operation,raw);val selected=JSONObject()
                    for((i,kind)in OperationSnagSources.kinds.withIndex()) {val rawId=raw.getString(OperationSnagSources.rawReferences.getValue(kind));val chosen=index.getJSONObject("choices").optJSONArray(OperationSnagSources.categories[i])?.let(::rows)?.singleOrNull {it.getJSONObject("proof").getString("id")==rawId.lowercase()};val fragment=chosen?.let {val f=OperationSnagSources.fragment(kind,body(it.getJSONObject("body"),load));require(exact(OperationSnagSources.metadata(kind,f),withoutBody(it)));f}?:authority.getJSONObject("keptReferences").optJSONObject(kind)?.takeIf {rawId.isNotEmpty() && it.getJSONObject("proof").getString("id")==rawId.lowercase()};selected.put(kind,fragment?:JSONObject.NULL)}
                    review=copy(common).put("record",row).put("base",authority).put("fragments",selected)
                } else review=copy(common).put("record",row).put("target",authority.getJSONObject("target"))
            }
        }
        review?.let(OperationSnagSources::review)
        return header(envelope,header).put("operationSnagReview",review?:JSONObject.NULL).put("operationSnagRecord",record?:JSONObject.NULL).put("operationSnagSeed",OperationSnagSources.seed(id,record)?:JSONObject.NULL).put("operationSnagChoices",publicChoices(index))
    }
    fun grant(header:JSONObject,owner:String,id:OperationSnagSources.Identity,now:Long):OperationSnagSources.Grant {
        require(OperationSnagSources.readable(header,owner,id.projectId,now));val index=validate(header.getJSONObject("operationSnagIndex"));val choices=OperationSnagSources.choices(header.getJSONObject("operationSnagChoices"),true);require(exact(choices,publicChoices(index)))
        val review=header.optJSONObject("operationSnagReview")?.let(OperationSnagSources::review);if(review!=null)require(review.getString("operation")==id.operation && review.getString("organizationId")==owner.substringAfter(':') && review.getString("actorId")==owner.substringBefore(':') && review.getString("projectId")==id.projectId)
        val record=header.optJSONObject("operationSnagRecord")?.let(OperationSnagRecords::record);if(record!=null)require(id.mode==OperationSnagSources.RECORD && record.getString("id")==id.recordId && record.getString("organization_id")==owner.substringAfter(':') && record.getString("project_id")==id.projectId)
        val seed=header.optJSONObject("operationSnagSeed");require(exact(seed,OperationSnagSources.seed(id,record)))
        return OperationSnagSources.Grant(id,index.getJSONObject("access").getBoolean("complete"),index.getJSONObject("access").getBoolean("submit"),review?.toString(),choices.toString(),seed?.toString(),record?.toString())
    }
    fun join(envelope:JSONObject,load:(String)->ByteArray):JSONObject {
        val index=validate(envelope.getJSONObject(KEY));val doc=copy(envelope.getJSONObject("data"));val props=JSONObject();for(k in listOf("organizationId","projectId","actorId","access","fieldPolicy","reason","assignmentContext"))props.put(k,index.get(k))
        props.put("creation",index.optJSONObject("creation")?.let {body(it.getJSONObject("body"),load)}?:JSONObject.NULL)
        props.put("records",JSONArray(rows(index.getJSONArray("records")).map {meta->JSONObject().put("record",body(meta.getJSONObject("record"),load)).put("actions",JSONArray(rows(meta.getJSONArray("actions")).map {body(it.getJSONObject("body"),load)})).put("blockers",meta.getJSONArray("blockers"))}))
        val choices=JSONObject();for(category in OperationSnagSources.categories)choices.put(category,index.getJSONObject("choices").optJSONArray(category)?.let {JSONArray(rows(it).map {f->body(f.getJSONObject("body"),load)})}?:JSONObject.NULL);props.put("choices",choices)
        require(OperationPlanSnapshots.compactBytes(props)==index.getLong("contextBytes"));doc.getJSONObject("options").put("props",OperationSnagSources.context(props));return doc
    }
}
