package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** One authenticated base per action and one body per reference. Sparse balance
 * inventories prove a selected absent pair without expanding lot × location. */
internal object OperationStockIndex {
    private const val KEY="stockIndex"
    private val common=listOf("organizationId","actorId","projectId","scope","access","fieldPolicy","reason","authorityContext")
    private fun copy(v:JSONObject)=OperationStockSources.copy(v)
    private fun fields(v:JSONObject)=OperationStockSources.fields(v)
    private fun rows(v:JSONArray)=OperationStockFragments.rows(v)
    private fun exact(a:Any?,b:Any?)=OperationStockSources.exact(a,b)
    fun applies(id:String)=id.startsWith("editor:") && OperationStockSources.moduleIdentity(id.substringAfterLast(":module:"))!=null
    fun present(envelope:JSONObject)=envelope.has(KEY)
    private fun ref(value:JSONObject):JSONObject {
        require(fields(value)==setOf("revision","hash","bytes") && OperationStockSources.generation(value.optString("revision")) && OperationStockSources.generation(value.optString("hash")) && OperationStockSources.version(value.opt("bytes")) && value.getLong("bytes") in 1..OperationStockSources.MAX_CONTEXT_BYTES);return value
    }
    fun split(id:String,value:JSONObject):Pair<JSONObject,Map<String,ByteArray>> {
        require(applies(id));val doc=copy(value);val context=OperationStockSources.context(doc.getJSONObject("options").getJSONObject("props"));val bodies=linkedMapOf<String,ByteArray>()
        fun retain(body:JSONObject):JSONObject {val raw=JsonUtf8.text(body);val revision=LocalWork.digest(id+"\u0000"+raw);bodies[revision]=raw.toByteArray(Charsets.UTF_8);return JSONObject().put("revision",revision).put("hash",EditorRecovery.fingerprint(body)).put("bytes",OperationPlanSnapshots.compactBytes(body))}
        val index=JSONObject().put("format",1).put("contextBytes",OperationPlanSnapshots.compactBytes(context));for(key in common)index.put(key,context.get(key))
        index.put("bases",JSONArray(rows(context.getJSONArray("bases")).map {copy(it).put("body",retain(it))}))
        val choices=JSONObject();for((i,category) in OperationStockFragments.categories.withIndex())choices.put(category,context.getJSONObject("choices").optJSONArray(category)?.let {JSONArray(rows(it).map {fragment->OperationStockSources.metadata(OperationStockFragments.kinds[i],fragment).put("body",retain(fragment))})}?:JSONObject.NULL)
        index.put("choices",choices);validate(index);doc.getJSONObject("options").put("props",JSONObject())
        return JSONObject().put("format","business-records-v2").put("data",doc).put("groups",JSONArray()).put(KEY,index) to bodies
    }
    fun validate(index:JSONObject):JSONObject {
        require(fields(index)==common.toSet()+setOf("format","contextBytes","bases","choices") && index.opt("format")==1)
        for(key in listOf("organizationId","actorId"))OperationStockRecords.uuid(index.opt(key));require(index.has("projectId"));if(!index.isNull("projectId"))OperationStockRecords.uuid(index.opt("projectId"))
        val scope=OperationStockSources.scope(index.getJSONObject("scope"));require(exact(index.get("projectId"),scope.projectId?:JSONObject.NULL))
        OperationStockSources.fieldPolicy(index.getJSONObject("fieldPolicy"));require(OperationStockSources.reason(index.opt("reason")) && OperationStockSources.access(index.getJSONObject("access")) && OperationStockSources.version(index.opt("contextBytes")) && index.getLong("contextBytes") in 1..OperationStockSources.MAX_CONTEXT_BYTES)
        require(index.has("authorityContext"));if(!index.isNull("authorityContext"))OperationStockSources.token(index.get("authorityContext"))
        val bases=rows(index.getJSONArray("bases"));require(bases.size<=OperationStockSources.operations.size && bases.map {it.getString("operation")}.distinct().size==bases.size)
        for(entry in bases) {val base=copy(entry);base.remove("body");OperationStockSources.base(base);ref(entry.getJSONObject("body"))}
        val choices=index.getJSONObject("choices");require(fields(choices)==OperationStockFragments.categories.toSet());var count=bases.size
        for((i,category) in OperationStockFragments.categories.withIndex())if(!choices.isNull(category)) {
            val members=rows(choices.getJSONArray(category));require(members.size<=OperationStockSources.MAX_CHOICES && members.map {it.getJSONObject("proof").getString("id")}.distinct().size==members.size)
            for(member in members) {val meta=copy(member);meta.remove("body");OperationStockSources.metadata(OperationStockFragments.kinds[i],meta,true);val body=ref(member.getJSONObject("body"));require(body.getString("hash")==member.getString("fragmentHash") && body.getLong("bytes")==member.getLong("fragmentBytes"))};count+=members.size
        }
        val access=index.getJSONObject("access")
        if(!access.getBoolean("complete"))require(!access.getBoolean("submit") && index.isNull("authorityContext") && bases.isEmpty() && OperationStockFragments.categories.all(choices::isNull) && !index.isNull("reason"))
        else {
            val expected=if(scope.projectId==null)OperationStockSources.companyOperations else OperationStockSources.operations
            require(access.getBoolean("view") && !index.isNull("authorityContext") && bases.size==expected.size && bases.map {it.getString("operation")}.toSet()==expected && bases.all {it.getString("fragmentContext")==index.getString("authorityContext")} && access.getBoolean("submit")==bases.any {it.getBoolean("canCreate")})
            for(category in OperationStockFragments.categories)choices.optJSONArray(category)?.let {members->require(rows(members).all {it.getString("baseContext")==index.getString("authorityContext")})}
            val balances=choices.optJSONArray("balances")?.let(::rows)?:emptyList();require(balances.map {it.getJSONObject("proof").let {p->p.getString("lotId")+":"+p.getString("locationId")}}.distinct().size==balances.size)
        }
        require(count<OperationStockSources.MAX_INDEX_ENTRIES && OperationPlanSnapshots.compactBytes(index)<=OperationStockSources.MAX_INDEX_BYTES);return index
    }
    private fun checked(envelope:JSONObject):JSONObject {
        if(present(envelope))return validate(envelope.getJSONObject(KEY))
        val data=RecordStore.data(envelope);return validate(split("editor:inline:module:"+(data.optJSONObject("options")?.optString("module")?.takeIf(String::isNotEmpty)?:data.getString("module")),data).first.getJSONObject(KEY))
    }
    fun header(envelope:JSONObject,header:JSONObject):JSONObject {
        val index=checked(envelope)
        return header.put("operationStockAccess",index.getJSONObject("access")).put("operationStockOrganizationId",index.getString("organizationId")).put("operationStockActorId",index.getString("actorId")).put("operationStockProjectId",index.get("projectId")).put("operationStockReason",index.get("reason")).put("operationStockIndex",copy(index))
    }
    private fun body(reference:JSONObject,load:(String)->ByteArray):JSONObject {
        ref(reference);val bytes=load(reference.getString("revision"));require(bytes.size<=2*OperationStockSources.MAX_CONTEXT_BYTES);val parser=org.json.JSONTokener(String(bytes,Charsets.UTF_8));val parsed=parser.nextValue()
        require(parsed is JSONObject && parser.nextClean()==0.toChar() && EditorRecovery.fingerprint(parsed)==reference.getString("hash") && OperationPlanSnapshots.compactBytes(parsed)==reference.getLong("bytes"));return parsed
    }
    private fun publicChoices(index:JSONObject):JSONObject {
        val result=JSONObject();for(category in OperationStockFragments.categories)result.put(category,index.getJSONObject("choices").optJSONArray(category)?.let {JSONArray(rows(it).map {entry->copy(entry).also {it.remove("body")}})}?:JSONObject.NULL)
        return OperationStockSources.choices(result,true)
    }
    fun open(envelope:JSONObject,header:JSONObject,sourceId:String,values:JSONObject?,load:(String)->ByteArray):JSONObject {
        if(!present(envelope)) {val data=RecordStore.data(envelope);val converted=split("editor:inline:module:"+(data.optJSONObject("options")?.optString("module")?.takeIf(String::isNotEmpty)?:data.getString("module")),data);return open(converted.first,header,sourceId,values){requireNotNull(converted.second[it])}}
        val index=validate(envelope.getJSONObject(KEY));val scope=OperationStockSources.scope(index.getJSONObject("scope"));val id=OperationStockSources.locator(scope,sourceId);val raw=values?:OperationStockSources.seed(id);OperationStockCommands.validateValues(id.operation,raw)
        val cache=mutableMapOf<String,JSONObject>();fun read(ref:JSONObject)=cache.getOrPut(ref.getString("revision")){body(ref,load)}
        val choices=index.getJSONObject("choices")
        fun selected(category:String,selectedId:String):JSONObject? {
            val entry=choices.optJSONArray(category)?.let(::rows)?.singleOrNull {it.getJSONObject("proof").getString("id")==selectedId.lowercase()}?:return null
            val kind=OperationStockFragments.kinds[OperationStockFragments.categories.indexOf(category)];val fragment=OperationStockFragments.fragment(kind,read(entry.getJSONObject("body")));val meta=copy(entry);meta.remove("body");require(exact(OperationStockSources.metadata(kind,fragment),meta));return fragment
        }
        var review:JSONObject?=null
        rows(index.getJSONArray("bases")).singleOrNull {it.getString("operation")==id.operation}?.let {entry->
            val base=OperationStockSources.base(read(entry.getJSONObject("body")));val expected=copy(entry);expected.remove("body");require(exact(base,expected));val fragments=OperationStockFragments.empty()
            for(role in OperationStockFragments.selectedRoles(id.operation)-"sourceBalance") {
                val kind=OperationStockFragments.roleKinds.getValue(role);val category=OperationStockFragments.categories[OperationStockFragments.kinds.indexOf(kind)]
                fragments.put(role,selected(category,raw.getString(OperationStockFragments.rawReferences.getValue(role)))?:JSONObject.NULL)
            }
            if(!fragments.isNull("lot") && !fragments.isNull("source")) {
                val lot=fragments.getJSONObject("lot").getJSONObject("proof").getString("id");val location=fragments.getJSONObject("source").getJSONObject("proof").getString("id")
                val balance=choices.optJSONArray("balances")?.let(::rows)?.singleOrNull {it.getJSONObject("proof").let {p->p.getString("lotId")==lot && p.getString("locationId")==location}}
                if(balance!=null)fragments.put("sourceBalance",JSONObject().put("kind","known").put("fragment",selected("balances",balance.getJSONObject("proof").getString("id"))))
                else selected("balanceInventories",lot)?.let {inventory->
                    val known=inventory.getJSONObject("body").getJSONArray("knownLocationIds");val ids=(0 until known.length()).map(known::getString)
                    val indexed=choices.optJSONArray("balances")?.let(::rows)?.filter {it.getJSONObject("proof").getString("lotId")==lot}?.map {it.getJSONObject("proof").getString("locationId")}?.sorted()?:emptyList();require(ids==indexed)
                    if(location !in ids)fragments.put("sourceBalance",JSONObject().put("kind","absent").put("lotId",lot).put("locationId",location).put("inventory",inventory))
                }
            }
            val composed=JSONObject();for(key in listOf("organizationId","actorId","projectId","fieldPolicy"))composed.put(key,index.get(key));composed.put("operation",id.operation).put("base",base).put("fragments",fragments)
            review=runCatching {OperationStockSources.review(composed)}.getOrNull()
        }
        return header(envelope,header).put("operationStockReview",review?:JSONObject.NULL).put("operationStockSeed",OperationStockSources.seed(id)).put("operationStockChoices",publicChoices(index))
    }
    fun grant(header:JSONObject,owner:String,id:OperationStockSources.Identity,now:Long):OperationStockSources.Grant {
        require(OperationStockSources.readable(header,owner,id.scope,now));val index=validate(header.getJSONObject("operationStockIndex"));val choices=OperationStockSources.choices(header.getJSONObject("operationStockChoices"),true);require(exact(choices,publicChoices(index)))
        val review=header.optJSONObject("operationStockReview")?.let(OperationStockSources::review)
        if(review!=null)require(review.getString("operation")==id.operation && review.getString("organizationId")==owner.substringAfter(':') && review.getString("actorId")==owner.substringBefore(':') && exact(review.get("projectId"),id.projectId?:JSONObject.NULL))
        val seed=header.getJSONObject("operationStockSeed");OperationStockCommands.validateValues(id.operation,seed);require(exact(seed,OperationStockSources.seed(id)))
        return OperationStockSources.Grant(id,index.getJSONObject("access").getBoolean("complete"),review?.getJSONObject("base")?.getBoolean("canCreate")==true,review?.toString(),choices.toString(),seed.toString())
    }
    fun join(envelope:JSONObject,load:(String)->ByteArray):JSONObject {
        val index=validate(envelope.getJSONObject(KEY));val doc=copy(envelope.getJSONObject("data"));val context=JSONObject();for(key in common)context.put(key,index.get(key))
        context.put("bases",JSONArray(rows(index.getJSONArray("bases")).map {body(it.getJSONObject("body"),load)}))
        val choices=JSONObject();for(category in OperationStockFragments.categories)choices.put(category,index.getJSONObject("choices").optJSONArray(category)?.let {JSONArray(rows(it).map {entry->body(entry.getJSONObject("body"),load)})}?:JSONObject.NULL)
        context.put("choices",choices);require(OperationPlanSnapshots.compactBytes(context)==index.getLong("contextBytes"));doc.getJSONObject("options").put("props",OperationStockSources.context(context));return doc
    }
}
