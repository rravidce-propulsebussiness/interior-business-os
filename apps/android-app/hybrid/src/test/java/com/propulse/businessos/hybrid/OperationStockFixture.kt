package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals

internal object StockFixture {
    private val raw=checkNotNull(StockFixture::class.java.getResourceAsStream("/operation-stock-shared-fixtures.json")).bufferedReader().use {it.readText()}
    val entries get()=OperationStockFragments.rows(JSONArray(raw))
    val menu="a".repeat(64);val otherMenu="b".repeat(64);val now=1_800_000_000_000L
    val claim="cccccccc-cccc-4ccc-8ccc-cccccccccccc";val request="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
    fun preparation(operation:String=OperationStockSources.TRANSFER,company:Boolean=false)=entries.first {val id=it.getJSONObject("identity");id.getString("operation")==operation && id.isNull("projectId")==company}
    fun identity(entry:JSONObject=preparation())=OperationStockSources.identity(entry.getJSONObject("identity"))
    fun values(entry:JSONObject=preparation())=copy(entry.getJSONObject("values"))
    fun owner(entry:JSONObject=preparation())=entry.getJSONObject("context").let {it.getString("actorId")+":"+it.getString("organizationId")}
    fun copy(value:JSONObject)=OperationStockSources.copy(value)
    fun same(a:Any?,b:Any?)=assertEquals(EditorRecovery.fingerprint(a),EditorRecovery.fingerprint(b))
    fun module(entry:JSONObject=preparation(),context:JSONObject=entry.getJSONObject("context"))=JSONObject().put("module",OperationStockSources.module(identity(entry).scope)).put("mobileScope",owner(entry)).put("version","c".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY).put("options",JSONObject().put("module",OperationStockSources.module(identity(entry).scope)).put("props",context))
    fun moduleKey(entry:JSONObject=preparation())=OperationStockSources.authorityKeys(owner(entry),menu,identity(entry).scope).single()
    data class Indexed(val envelope:JSONObject,val bodies:Map<String,ByteArray>)
    fun indexed(entry:JSONObject=preparation(),context:JSONObject=entry.getJSONObject("context"))=RecordStore.split(moduleKey(entry),module(entry,context)).let {Indexed(it.first,it.second)}
    fun header(entry:JSONObject=preparation())=indexed(entry).let {RecordStore.moduleHeader(it.envelope,false){key->error("Header opened $key")}}
    fun grant(entry:JSONObject=preparation(),values:JSONObject=values(entry),context:JSONObject=entry.getJSONObject("context"),opened:MutableList<String> = mutableListOf()):OperationStockSources.Grant {
        val index=indexed(entry,context);val header=RecordStore.operationStock(index.envelope,identity(entry).sourceId,values){key->opened.add(key);checkNotNull(index.bodies[key])};return OperationStockIndex.grant(header,owner(entry),identity(entry),now)
    }
    fun storage(entry:JSONObject=preparation())=OperationStockDrafts.key(owner(entry),menu,identity(entry))
    fun raw(entry:JSONObject=preparation(),values:JSONObject=values(entry),review:Boolean=true):JSONObject {
        val initial=OperationStockDrafts.document(owner(entry),menu,identity(entry),JSONObject())
        val saved=OperationStockDrafts.replaceRaw(initial,OperationStockDrafts.rawToken(initial),values,claim)
        if(!review)return saved
        val current=grant(entry,values)
        return OperationStockDrafts.review(storage(entry),saved,current,OperationStockCommands.Evidence(),OperationStockDrafts.token(storage(entry),saved,current,OperationStockCommands.Evidence()),requireNotNull(current.review())).data
    }
    fun pending(entry:JSONObject=preparation(),data:JSONObject=raw(entry)):OperationStockDrafts.Submission {
        val values=data.getJSONObject("slot").getJSONObject("values");val grant=grant(entry,values)
        val target=OperationStockSources.selection(data.getJSONObject("slot").getJSONObject("target"))
        return OperationStockDrafts.submit(storage(entry),target,data,grant,OperationStockDrafts.token(storage(entry),data,grant,OperationStockCommands.Evidence()),entry.getString("submissionId"),OperationStockDrafts.retain(JSONObject(),identity(entry).projectId,identity(entry).sourceId),observed=OperationStockCommands.Evidence())
    }
    fun stamps(entry:JSONObject,data:JSONObject,archive:Boolean=false,authorityMenu:String=menu):Map<String,String> {
        val id=identity(entry);val storage=storage(entry)
        val result=linkedMapOf(storage to "b".repeat(64),EditorRecovery.store(owner(entry),menu) to "c".repeat(64),OperationStockSources.authorityKeys(owner(entry),authorityMenu,id.scope).single() to "d".repeat(64))
        if(authorityMenu!=menu)result["editor:${owner(entry)}:menu-history"]="f".repeat(64)
        if(archive)result[OperationStockDrafts.archiveKey(storage,LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot"))))]=""
        return result
    }

}
