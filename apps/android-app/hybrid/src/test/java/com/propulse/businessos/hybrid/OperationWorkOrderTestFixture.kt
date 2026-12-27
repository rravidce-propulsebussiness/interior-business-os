package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals

/** Shared React fixture bytes are also decoded by the native bridge contract. */
internal object WorkOrderFixture {
    const val org="11111111-1111-4111-8111-000000000001"
    const val actor="11111111-1111-4111-8111-000000000002"
    const val owner="$actor:$org"
    const val project="11111111-1111-4111-8111-000000000003"
    const val local="11111111-1111-4111-8111-000000000008"
    const val key="11111111-1111-4111-8111-000000000009"
    const val claim="11111111-1111-4111-8111-000000000040"
    const val restart="11111111-1111-4111-8111-000000000041"
    val menu="a".repeat(64)
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:${OperationWorkOrderWorkspaces.PREFIX}$project"
    fun copy(value:JSONObject)=JSONObject(value.toString())
    private fun fixture(operation:String):JSONObject {val input=javaClass.classLoader!!.getResourceAsStream("operation-work-orders.json")!!.bufferedReader().use {it.readText()};val rows=JSONArray(input);return (0 until rows.length()).map {rows.getJSONObject(it)}.single {it.getString("operation")==operation}}
    fun source(operation:String=OperationWorkOrderSources.CREATE)=fixture(operation).getJSONObject("source")
    fun choices()=fixture(OperationWorkOrderSources.CREATE).getJSONObject("choices")
    fun values(operation:String=OperationWorkOrderSources.CREATE)=fixture(operation).getJSONObject("command").getJSONObject("values")
    fun target(operation:String=OperationWorkOrderSources.CREATE,record:String?=null):OperationWorkOrderSources.Target {val t=source(operation).getJSONObject("target");return OperationWorkOrderSources.selected(operation,project,record?:if(t.isNull("targetId"))local else t.getString("targetId"),t)}
    fun grant(target:OperationWorkOrderSources.Target=target(),source:JSONObject=source(target.operation),choices:JSONObject=choices(),submit:Boolean=true)=OperationWorkOrderSources.Grant(target.operation,target,submit,source.toString(),choices.toString())
    fun storage(target:OperationWorkOrderSources.Target=target())=OperationWorkOrderDrafts.key(owner,menu,target)
    fun empty(target:OperationWorkOrderSources.Target=target())=OperationWorkOrderDrafts.document(owner,menu,target,JSONObject())
    fun selected(data:JSONObject)=OperationWorkOrderSources.target(data.getJSONObject("slot").getJSONObject("target"))
    fun raw(target:OperationWorkOrderSources.Target=target(),values:JSONObject=values(target.operation)):JSONObject {val data=empty(target);val g=grant(target);val e=OperationWorkOrderCommands.Evidence();return OperationWorkOrderDrafts.save(storage(target),target,data,g,e,OperationWorkOrderDrafts.token(storage(target),data,g,e),values)}
    fun pending(data:JSONObject=raw()):OperationWorkOrderDrafts.Submission {val target=selected(data);val queue=OperationWorkOrderDrafts.retain(JSONObject(),project,target.id);val g=grant(target);val e=OperationWorkOrderDrafts.evidence(data,queue,target);return OperationWorkOrderDrafts.submit(storage(target),target,data,g,OperationWorkOrderDrafts.token(storage(target),data,g,e),key,queue)}
    fun sent(data:JSONObject=raw()):OperationWorkOrderDrafts.Transition {val p=pending(data);return OperationWorkOrderDrafts.claim(p.data,p.queue,key,claim,grant(selected(data)))}
    fun receipt(operation:String=OperationWorkOrderSources.CREATE)=fixture(operation).getJSONObject("receipt")
    fun stamps(data:JSONObject,archive:Boolean=false):Map<String,String> {val source=storage(selected(data));val result=linkedMapOf(source to "b".repeat(64),queueKey to "c".repeat(64),moduleKey to "e".repeat(64));if(archive)result["$source:archive:${LocalWork.digest(source+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]="";return result}
    fun module(now:Long=System.currentTimeMillis())=JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY).put("options",JSONObject().put("module",OperationWorkOrderWorkspaces.PREFIX+project).put("props",JSONObject().put("organizationId",org).put("projectId",project).put("actorId",actor).put("access",JSONObject().put("schemaVersion",1).put("complete",true).put("view",true).put("submit",true)).put("creation",source()).put("sources",JSONArray().put(source("work_order_issue"))).put("choices",choices()).put("reason",JSONObject.NULL)))
    fun same(expected:JSONObject,actual:JSONObject)=assertEquals(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
}
