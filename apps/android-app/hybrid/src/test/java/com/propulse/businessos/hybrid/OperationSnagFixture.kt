package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals

internal object SnagFixture {
    private val fixture=JSONObject(checkNotNull(SnagFixture::class.java.getResourceAsStream("/operation-snag-shared-fixtures.json")).bufferedReader().use {it.readText()})
    val ids get()=copy(fixture.getJSONObject("ids"));val entries get()=OperationSnagSources.rows(JSONArray(fixture.getJSONArray("cases").toString()))
    val menu="a".repeat(64);val otherMenu="b".repeat(64);val now=1_800_000_000_000L
    val claim="cccccccc-cccc-4ccc-8ccc-cccccccccccc";val request="eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee"
    fun preparation(tag:String=OperationSnagSources.CREATE)=entries.first {it.getString("tag")==tag}
    /** Letter-bearing IDs make UUID-case preservation assertions meaningful. */
    fun lettered(entry:JSONObject):JSONObject {
        var raw=JsonUtf8.text(entry)
        for((name,id) in mapOf("actor" to "acacacac-acac-4cac-8cac-acacacacacac","project" to "bdbdbdbd-bdbd-4dbd-8dbd-bdbdbdbdbdbd","record" to "cececece-cece-4ece-8ece-cececececece","vendor" to "dfdfdfdf-dfdf-4fdf-8fdf-dfdfdfdfdfdf"))raw=raw.replace(ids.getString(name),id)
        return JSONObject(raw)
    }
    fun identity(entry:JSONObject=preparation())=OperationSnagSources.identity(entry.getJSONObject("identity"))
    fun values(entry:JSONObject=preparation())=copy(entry.getJSONObject("values"))
    fun owner(entry:JSONObject=preparation())=entry.getJSONObject("context").let {it.getString("actorId")+":"+it.getString("organizationId")}
    fun copy(v:JSONObject)=OperationSnagSources.copy(v)
    fun same(a:Any?,b:Any?)=assertEquals(EditorRecovery.fingerprint(a),EditorRecovery.fingerprint(b))
    fun module(entry:JSONObject=preparation(),context:JSONObject=entry.getJSONObject("context"))=JSONObject().put("module",OperationSnagSources.module(identity(entry).projectId)).put("mobileScope",owner(entry)).put("version","c".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY).put("options",JSONObject().put("module",OperationSnagSources.module(identity(entry).projectId)).put("props",context))
    fun moduleKey(entry:JSONObject=preparation())=OperationSnagSources.authorityKeys(owner(entry),menu,identity(entry).projectId).single()
    data class Indexed(val envelope:JSONObject,val bodies:Map<String,ByteArray>)
    fun indexed(entry:JSONObject=preparation(),context:JSONObject=entry.getJSONObject("context"))=RecordStore.split(moduleKey(entry),module(entry,context)).let {Indexed(it.first,it.second)}
    fun header(entry:JSONObject=preparation(),context:JSONObject=entry.getJSONObject("context"))=indexed(entry,context).let {RecordStore.moduleHeader(it.envelope,false){error("Header opened $it")}}
    fun grant(entry:JSONObject=preparation(),values:JSONObject=values(entry),context:JSONObject=entry.getJSONObject("context"),opened:MutableList<String> = mutableListOf()):OperationSnagSources.Grant {
        val index=indexed(entry,context);val header=RecordStore.operationSnag(index.envelope,identity(entry).sourceId,values){opened.add(it);index.bodies.getValue(it)}
        return OperationSnagIndex.grant(header,owner(entry),identity(entry),now)
    }
    fun storage(entry:JSONObject=preparation())=OperationSnagDrafts.key(owner(entry),menu,identity(entry))
    fun empty(entry:JSONObject=preparation())=OperationSnagDrafts.document(owner(entry),menu,identity(entry),JSONObject())
    fun raw(entry:JSONObject=preparation(),values:JSONObject=values(entry),review:Boolean=true):JSONObject {
        val initial=empty(entry);val saved=OperationSnagDrafts.replaceRaw(initial,OperationSnagDrafts.rawToken(initial),values,claim)
        if(!review)return saved
        val grant=grant(entry,values);return OperationSnagDrafts.review(storage(entry),saved,grant,OperationSnagCommands.Evidence(),OperationSnagDrafts.token(storage(entry),saved,grant,OperationSnagCommands.Evidence()),checkNotNull(grant.review())).data
    }
    fun pending(entry:JSONObject=preparation(),data:JSONObject=raw(entry),queue:JSONObject=JSONObject()):OperationSnagDrafts.Submission {
        val values=data.getJSONObject("slot").getJSONObject("values");val grant=grant(entry,values);val target=OperationSnagSources.selection(data.getJSONObject("slot").getJSONObject("target"))
        return OperationSnagDrafts.submit(storage(entry),target,data,grant,OperationSnagDrafts.token(storage(entry),data,grant,OperationSnagCommands.Evidence()),entry.getJSONObject("receipt").getString("submissionId"),OperationSnagDrafts.retain(queue,identity(entry).projectId,identity(entry).sourceId),observed=OperationSnagCommands.Evidence())
    }
    fun done(entry:JSONObject=preparation()):OperationSnagDrafts.Transition {
        val pending=pending(entry);val key=pending.row.getString("key");val sent=OperationSnagDrafts.claim(pending.data,pending.queue,key,claim,grant(entry),observed=OperationSnagCommands.Evidence())
        return OperationSnagDrafts.resolve(sent.data,sent.queue,key,claim,entry.getJSONObject("receipt"))
    }
    fun after(entry:JSONObject):JSONObject {
        val context=copy(entry.getJSONObject("context"));val record=copy(entry.getJSONObject("receipt").getJSONObject("result").getJSONObject("record"));val original=OperationSnagSources.rows(context.getJSONArray("records")).single {it.getJSONObject("record").getString("id")==identity(entry).recordId}
        original.put("record",record);val actions=JSONArray()
        for(a in OperationSnagSources.rows(original.getJSONArray("actions")))if(OperationSnagRecords.allowed(record.getString("status"),a.getString("operation"))) {a.getJSONObject("target").put("version",record.getLong("version")).put("context",claim+":"+"d".repeat(32));if(a.getString("operation")==OperationSnagSources.ASSIGN)a.put("keptReferences",JSONObject().put("member",JSONObject.NULL).put("vendor",JSONObject.NULL));actions.put(a)}
        original.put("actions",actions);context.put("records",JSONArray().put(original));context.getJSONObject("access").put("submit",context.optJSONObject("creation")?.opt("canCreate")==true || actions.length()>0);return context
    }
    fun stamps(entry:JSONObject,data:JSONObject,archive:Boolean=false,authorityMenu:String=menu):Map<String,String> {
        val id=identity(entry);val storage=storage(entry);val result=linkedMapOf(storage to "b".repeat(64),EditorRecovery.store(owner(entry),menu) to "c".repeat(64),OperationSnagSources.authorityKeys(owner(entry),authorityMenu,id.projectId).single() to "d".repeat(64))
        if(authorityMenu!=menu)result["editor:${owner(entry)}:menu-history"]="f".repeat(64)
        if(archive)result[OperationSnagDrafts.archiveKey(storage,LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot"))))]=""
        return result
    }
}
