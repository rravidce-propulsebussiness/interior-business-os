package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** The authenticated index stores each row once. Review opens at most six
 * creation fragments or one physical row plus one action authority. */
internal object OperationInspectionIndex {
    private const val KEY="inspectionIndex"
    private const val MAX_INDEX=2097152L
    private fun fields(v:JSONObject)=OperationInspectionSources.fields(v)
    private fun copy(v:JSONObject)=JSONObject(v.toString())
    private fun rows(v:JSONArray)=OperationInspectionSources.rows(v)
    private fun exact(a:Any?,b:Any?)=OperationInspectionSources.exact(a,b)
    fun applies(id:String)=id.startsWith("editor:") && OperationInspectionWorkspaces.id(id.substringAfterLast(":module:"))!=null
    fun present(envelope:JSONObject)=envelope.has(KEY)
    private fun ref(v:JSONObject):JSONObject {require(fields(v)==setOf("revision","hash","bytes") && OperationInspectionSources.generation(v.optString("revision")) && OperationInspectionSources.generation(v.optString("hash")) && OperationInspectionSources.version(v.opt("bytes")) && v.getLong("bytes") in 1..OperationInspectionSources.MAX_CONTEXT_BYTES);return v}
    fun split(id:String,value:JSONObject):Pair<JSONObject,Map<String,ByteArray>> {
        require(applies(id));val doc=copy(value);val props=OperationInspectionSources.context(doc.getJSONObject("options").getJSONObject("props"));val bodies=linkedMapOf<String,ByteArray>()
        fun retain(body:JSONObject):JSONObject {val raw=JsonUtf8.text(body);val revision=LocalWork.digest(id+"\u0000"+raw);bodies[revision]=raw.toByteArray(Charsets.UTF_8);return JSONObject().put("revision",revision).put("hash",EditorRecovery.fingerprint(body)).put("bytes",OperationPlanSnapshots.compactBytes(body))}
        val index=JSONObject().put("format",1)
        for(k in listOf("organizationId","projectId","actorId","access","fieldPolicy","reason"))index.put(k,props.get(k))
        index.put("contextBytes",OperationPlanSnapshots.compactBytes(props))
        val creation=props.optJSONObject("creation")
        index.put("creation",creation?.let {copy(it).put("body",retain(it))}?:JSONObject.NULL)
        val records=JSONArray();for(e in rows(props.getJSONArray("records"))) {val record=e.getJSONObject("record");val entry=JSONObject().put("id",record.getString("id")).put("version",record.getLong("version")).put("status",record.getString("status")).put("record",retain(record)).put("blockers",e.getJSONArray("blockers"))
            for((field,operation) in listOf("save" to OperationInspectionSources.SAVE,"approve" to OperationInspectionSources.APPROVE)) {val authority=e.optJSONObject(field);entry.put(field,authority?.let {copy(it).put("body",retain(it))}?:JSONObject.NULL)}
            records.put(entry)
        };index.put("records",records)
        val choices=JSONObject();for((i,category) in OperationInspectionSources.categories.withIndex()) {val all=props.getJSONObject("choices").optJSONArray(category);choices.put(category,all?.let {JSONArray(rows(it).map {f->OperationInspectionSources.metadata(OperationInspectionSources.kinds[i],f).put("body",retain(f))})}?:JSONObject.NULL)};index.put("choices",choices)
        validate(index);doc.getJSONObject("options").put("props",JSONObject())
        return JSONObject().put("format","business-records-v2").put("data",doc).put("groups",JSONArray()).put(KEY,index) to bodies
    }
    fun validate(index:JSONObject):JSONObject {
        require(fields(index)==setOf("format","organizationId","projectId","actorId","access","fieldPolicy","reason","contextBytes","creation","records","choices") && index.opt("format")==1)
        OperationInspectionSources.scope(index);val a=index.getJSONObject("access");require(OperationInspectionSources.access(a) && OperationInspectionSources.reason(index.opt("reason")) && OperationInspectionSources.version(index.opt("contextBytes")) && index.getLong("contextBytes") in 1..OperationInspectionSources.MAX_CONTEXT_BYTES)
        val creation=index.optJSONObject("creation");require(index.has("creation"));var bodies=0
        if(creation!=null) {require(fields(creation)==setOf("context","canCreate","blockers","body"));val b=copy(creation);b.remove("body");OperationInspectionSources.base(b);ref(creation.getJSONObject("body"));bodies++}
        val entries=rows(index.getJSONArray("records"));require(entries.size<=500 && entries.map {it.getString("id")}.distinct().size==entries.size)
        for(e in entries) {require(fields(e)==setOf("id","version","status","record","save","approve","blockers") && OperationInspectionSources.uuid(e.optString("id")) && e.optString("status") in OperationInspectionRecords.statuses);OperationInspectionRecords.version(e.opt("version"));OperationInspectionSources.blockers(e.getJSONArray("blockers"));ref(e.getJSONObject("record"));bodies++
            for((field,op) in listOf("save" to OperationInspectionSources.SAVE,"approve" to OperationInspectionSources.APPROVE)) {require(e.has(field));e.optJSONObject(field)?.let {v->val original=copy(v);original.remove("body");OperationInspectionSources.authority(original,op);ref(v.getJSONObject("body"));val t=original.getJSONObject("target");require(t.getString("inspectionId")==e.getString("id") && t.getLong("version")==e.getLong("version") && e.getLong("version")<=OperationInspectionSources.MAX_VERSION && e.getString("status") in setOf("draft","in_progress"));bodies++}}
        }
        val choices=index.getJSONObject("choices");require(fields(choices)==OperationInspectionSources.categories.toSet())
        for((i,category) in OperationInspectionSources.categories.withIndex()) {if(choices.isNull(category))continue;val all=rows(choices.getJSONArray(category));require(all.size<=500 && all.map {it.getJSONObject("proof").getString("id")}.distinct().size==all.size)
            for(v in all) {val meta=copy(v);meta.remove("body");OperationInspectionSources.metadata(OperationInspectionSources.kinds[i],meta,true);val r=ref(v.getJSONObject("body"));require(r.getString("hash")==v.getString("fragmentHash") && r.getLong("bytes")==v.getLong("fragmentBytes") && creation!=null && v.getString("baseContext")==creation.getString("context"));bodies++}
        }
        if(!a.getBoolean("complete") || !a.getBoolean("view"))require(!a.getBoolean("submit") && creation==null && entries.isEmpty() && OperationInspectionSources.categories.all(choices::isNull) && !index.isNull("reason")) else {
            require(creation!=null);val canCreate=creation.getBoolean("canCreate") && (choices.optJSONArray("templates")?.length()?:0)>0 && (choices.optJSONArray("inspectors")?.length()?:0)>0
            require(a.getBoolean("submit")== (canCreate || entries.any {!it.isNull("save") || !it.isNull("approve")}))
        }
        require(bodies<=4001 && OperationPlanSnapshots.compactBytes(index)<=MAX_INDEX);return index
    }
    private fun checked(envelope:JSONObject):JSONObject {
        if(present(envelope))return validate(envelope.getJSONObject(KEY))
        val data=RecordStore.data(envelope);return validate(split("editor:inline:module:"+(data.optJSONObject("options")?.optString("module")?.takeIf {it.isNotEmpty()}?:data.getString("module")),data).first.getJSONObject(KEY))
    }
    fun header(envelope:JSONObject,header:JSONObject):JSONObject {
        val index=checked(envelope);header.put("operationInspectionAccess",index.getJSONObject("access")).put("operationInspectionOrganizationId",index.getString("organizationId")).put("operationInspectionProjectId",index.getString("projectId")).put("operationInspectionActorId",index.getString("actorId")).put("operationInspectionReason",index.get("reason")).put("operationInspectionIndex",copy(index));return header
    }
    private fun body(reference:JSONObject,load:(String)->ByteArray):JSONObject {ref(reference);val bytes=load(reference.getString("revision"));require(bytes.size<=2*OperationInspectionSources.MAX_CONTEXT_BYTES);val parser=org.json.JSONTokener(String(bytes,Charsets.UTF_8));val result=parser.nextValue();require(result is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(result)==reference.getString("hash") && OperationPlanSnapshots.compactBytes(result)==reference.getLong("bytes"));return result}
    private fun publicChoices(index:JSONObject):JSONObject {val result=JSONObject();for(category in OperationInspectionSources.categories)result.put(category,index.getJSONObject("choices").optJSONArray(category)?.let {JSONArray(rows(it).map {v->copy(v).also {it.remove("body")}})}?:JSONObject.NULL);return OperationInspectionSources.choices(result,true)}
    fun open(envelope:JSONObject,header:JSONObject,sourceId:String,values:JSONObject?,load:(String)->ByteArray):JSONObject {
        if(!present(envelope)) {val data=RecordStore.data(envelope);val converted=split("editor:inline:module:"+(data.optJSONObject("options")?.optString("module")?.takeIf {it.isNotEmpty()}?:data.getString("module")),data);return open(converted.first,header,sourceId,values){requireNotNull(converted.second[it])}}
        val index=validate(envelope.getJSONObject(KEY));val id=OperationInspectionSources.locator(index.getString("projectId"),sourceId);val common=JSONObject();for(k in listOf("organizationId","projectId","actorId","fieldPolicy"))common.put(k,index.get(k));common.put("operation",id.operation)
        var review:JSONObject?=null;var record:JSONObject?=null
        if(id.operation==OperationInspectionSources.CREATE) {
            index.optJSONObject("creation")?.let {meta->val base=OperationInspectionSources.base(body(meta.getJSONObject("body"),load));val expected=copy(meta);expected.remove("body");require(exact(base,expected));val raw=values?:requireNotNull(OperationInspectionSources.seed(id,null));OperationInspectionCommands.validateValues(id.operation,raw);val selected=JSONObject()
                for((i,kind) in OperationInspectionSources.kinds.withIndex()) {val rawId=raw.getString(OperationInspectionSources.rawReferences.getValue(kind));val fragments=index.getJSONObject("choices").optJSONArray(OperationInspectionSources.categories[i]);val chosen=fragments?.let(::rows)?.singleOrNull {it.getJSONObject("proof").getString("id")==rawId.lowercase()};val fragment=chosen?.let {val result=OperationInspectionSources.fragment(kind,body(it.getJSONObject("body"),load));val metaExpected=copy(it);metaExpected.remove("body");require(exact(OperationInspectionSources.metadata(kind,result),metaExpected));result};selected.put(kind,fragment?:JSONObject.NULL)}
                review=copy(common).put("base",base).put("fragments",selected)
            }
        } else {
            val entry=rows(index.getJSONArray("records")).singleOrNull {it.getString("id")==id.recordId}
            if(entry!=null) {record=OperationInspectionRecords.record(body(entry.getJSONObject("record"),load));require(record!!.getString("id")==entry.getString("id") && record!!.getLong("version")==entry.getLong("version") && record!!.getString("status")==entry.getString("status") && record!!.getString("organization_id")==index.getString("organizationId") && record!!.getString("project_id")==id.projectId)
                val field=if(id.operation==OperationInspectionSources.SAVE)"save" else "approve";entry.optJSONObject(field)?.let {meta->val authority=OperationInspectionSources.authority(body(meta.getJSONObject("body"),load),id.operation);val expected=copy(meta);expected.remove("body");require(exact(authority,expected));review=copy(common).put("target",authority.getJSONObject("target")).put("record",record).put("documentCommitment",authority.opt("documentCommitment")?:JSONObject.NULL)}
            }
        }
        review?.let(OperationInspectionSources::review)
        return header(envelope,header).put("operationInspectionReview",review?:JSONObject.NULL).put("operationInspectionSeed",(if(id.operation==OperationInspectionSources.CREATE || review!=null)OperationInspectionSources.seed(id,record) else null)?:JSONObject.NULL).put("operationInspectionChoices",publicChoices(index))
    }
    fun grant(header:JSONObject,owner:String,id:OperationInspectionSources.Identity,now:Long):OperationInspectionSources.Grant {
        require(OperationInspectionSources.readable(header,owner,id.projectId,now));val index=validate(header.getJSONObject("operationInspectionIndex"));val choices=OperationInspectionSources.choices(header.getJSONObject("operationInspectionChoices"),true);require(exact(choices,publicChoices(index)))
        val review=header.optJSONObject("operationInspectionReview")?.let(OperationInspectionSources::review);if(review!=null)require(review.getString("operation")==id.operation && review.getString("organizationId")==owner.substringAfter(':') && review.getString("actorId")==owner.substringBefore(':') && review.getString("projectId")==id.projectId)
        val seed=header.optJSONObject("operationInspectionSeed");seed?.let {OperationInspectionCommands.validateValues(id.operation,it)}
        return OperationInspectionSources.Grant(id,index.getJSONObject("access").getBoolean("complete"),index.getJSONObject("access").getBoolean("submit"),review?.toString(),choices.toString(),seed?.toString())
    }
    fun join(envelope:JSONObject,load:(String)->ByteArray):JSONObject {
        val index=validate(envelope.getJSONObject(KEY));val doc=copy(envelope.getJSONObject("data"));val props=JSONObject();for(k in listOf("organizationId","projectId","actorId","access","fieldPolicy","reason"))props.put(k,index.get(k))
        props.put("creation",index.optJSONObject("creation")?.let {body(it.getJSONObject("body"),load)}?:JSONObject.NULL)
        props.put("records",JSONArray(rows(index.getJSONArray("records")).map {meta->JSONObject().put("record",body(meta.getJSONObject("record"),load)).put("save",meta.optJSONObject("save")?.let {body(it.getJSONObject("body"),load)}?:JSONObject.NULL).put("approve",meta.optJSONObject("approve")?.let {body(it.getJSONObject("body"),load)}?:JSONObject.NULL).put("blockers",meta.getJSONArray("blockers"))}))
        val choices=JSONObject();for(category in OperationInspectionSources.categories)choices.put(category,index.getJSONObject("choices").optJSONArray(category)?.let {JSONArray(rows(it).map {f->body(f.getJSONObject("body"),load)})}?:JSONObject.NULL);props.put("choices",choices)
        require(OperationPlanSnapshots.compactBytes(props)==index.getLong("contextBytes"));doc.getJSONObject("options").put("props",OperationInspectionSources.context(props));return doc
    }
}
