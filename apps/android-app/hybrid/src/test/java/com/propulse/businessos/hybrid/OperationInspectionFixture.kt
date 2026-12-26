package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals

/** Exported shared fixtures provide serializer-independent TS/Kotlin evidence. */
internal object InspectionFixture {
    private val raw=checkNotNull(InspectionFixture::class.java.getResourceAsStream("/operation-inspection-shared-fixtures.json")).bufferedReader().use {it.readText()}
    private val fixture get()=JSONObject(raw)
    val ids get()=fixture.getJSONObject("ids")
    val actor get()=ids.getString("actor");val org get()=ids.getString("organization");val project get()=ids.getString("project");val owner get()="$actor:$org"
    val submission get()=ids.getString("submission");val claim="cccccccc-cccc-4ccc-8ccc-cccccccccccc";val request="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
    val menu="a".repeat(64);val activeMenu="b".repeat(64);val now=1_800_000_000_000L
    fun copy(v:JSONObject)=JSONObject(v.toString())
    fun same(a:Any?,b:Any?)=assertEquals(EditorRecovery.fingerprint(a),EditorRecovery.fingerprint(b))
    fun context()=fixture.getJSONObject("context")
    fun preparation(operation:String=OperationInspectionSources.CREATE)=fixture.getJSONArray("preparations").let {a->(0 until a.length()).map {a.getJSONObject(it)}.single {it.getJSONObject("identity").getString("operation")==operation}}
    fun identity(operation:String=OperationInspectionSources.CREATE)=OperationInspectionSources.identity(preparation(operation).getJSONObject("identity"))
    fun values(operation:String=OperationInspectionSources.CREATE)=preparation(operation).getJSONObject("values")
    fun receipt(operation:String=OperationInspectionSources.CREATE)=preparation(operation).getJSONObject("receipt")
    fun module(context:JSONObject=context())=JSONObject().put("module",OperationInspectionSources.module(project)).put("mobileScope",owner).put("version","c".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY).put("options",JSONObject().put("module",OperationInspectionSources.module(project)).put("props",context))
    fun moduleKey()=OperationInspectionSources.authorityKeys(owner,menu,project).single()
    data class Indexed(val envelope:JSONObject,val bodies:Map<String,ByteArray>)
    fun indexed(context:JSONObject=context())=RecordStore.split(moduleKey(),module(context)).let {Indexed(it.first,it.second)}
    fun header(context:JSONObject=context())=indexed(context).let {RecordStore.moduleHeader(it.envelope,false){key->error("Header opened $key")}}
    fun grant(id:OperationInspectionSources.Identity=identity(),values:JSONObject=values(id.operation),context:JSONObject=context(),reads:MutableList<String> = mutableListOf()):OperationInspectionSources.Grant {
        val index=indexed(context);val opened=RecordStore.operationInspection(index.envelope,id.sourceId,values){key->reads.add(key);checkNotNull(index.bodies[key])};return OperationInspectionIndex.grant(opened,owner,id,now)
    }
    fun empty(id:OperationInspectionSources.Identity=identity())=OperationInspectionDrafts.document(owner,menu,id,JSONObject())
    fun storage(id:OperationInspectionSources.Identity=identity())=OperationInspectionDrafts.key(owner,menu,id)
    fun raw(id:OperationInspectionSources.Identity=identity(),values:JSONObject=values(id.operation),review:Boolean=true):JSONObject {
        val empty=empty(id);val grant=grant(id,values);val saved=OperationInspectionDrafts.save(storage(id),empty,grant,OperationInspectionCommands.Evidence(),OperationInspectionDrafts.token(storage(id),empty,grant,OperationInspectionCommands.Evidence()),values)
        if(!review)return saved
        return OperationInspectionDrafts.review(storage(id),saved,grant,OperationInspectionCommands.Evidence(),OperationInspectionDrafts.token(storage(id),saved,grant,OperationInspectionCommands.Evidence()),checkNotNull(grant.review())).data
    }
    fun selected(data:JSONObject)=OperationInspectionSources.selection(data.getJSONObject("slot").getJSONObject("target"))
    fun pending(data:JSONObject=raw(),key:String=submission,queue:JSONObject=JSONObject(),observed:OperationInspectionCommands.Evidence=OperationInspectionCommands.Evidence()):OperationInspectionDrafts.Submission {
        val id=OperationInspectionDrafts.identity(data);val grant=grant(id,data.getJSONObject("slot").getJSONObject("values"));val saved=OperationInspectionDrafts.retain(queue,id.projectId,id.sourceId);return OperationInspectionDrafts.submit(storage(id),selected(data),data,grant,OperationInspectionDrafts.token(storage(id),data,grant,observed),key,saved,observed=observed)
    }
    fun sent(data:JSONObject=raw()):OperationInspectionDrafts.Transition {val pending=pending(data);val id=OperationInspectionDrafts.identity(data);return OperationInspectionDrafts.claim(pending.data,pending.queue,submission,claim,grant(id,data.getJSONObject("slot").getJSONObject("values")))}
    fun stamps(data:JSONObject,cancel:Boolean=false,active:String=menu):Map<String,String> {
        val storage=OperationInspectionDrafts.key(owner,menu,OperationInspectionDrafts.identity(data));val result=linkedMapOf(storage to "d".repeat(64),EditorRecovery.store(owner,menu) to "e".repeat(64));for(key in OperationInspectionSources.authorityKeys(owner,active,project))result[key]="f".repeat(64)
        if(active!=menu)result["editor:$owner:menu-history"]="0".repeat(64)
        if(cancel)result[storage+":archive:"+LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))]=""
        return result
    }
    fun observe(v:JSONObject)=ProtectedOriginals.Observation(v,EditorRecovery.fingerprint(v))
}
