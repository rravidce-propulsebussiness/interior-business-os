package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

internal object ProcurementFixture {
    const val owner=MaterialFixture.owner
    const val project=MaterialFixture.project
    const val material=MaterialFixture.material
    const val operation=MaterialFixture.operation
    const val claim=MaterialFixture.claim
    const val request=MaterialFixture.request
    const val now=MaterialFixture.now
    const val member="aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
    val menu=MaterialFixture.menu
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:project-workspaces:$project"
    val operations=listOf(ProjectProcurementSources.PERMISSION,ProjectProcurementSources.CASH)
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun target(version:Long=3,operation:String=ProjectProcurementSources.PERMISSION,record:String=if(operation==ProjectProcurementSources.PERMISSION)project else material):ProjectProcurementSources.Target {
        val raw=if(operation==ProjectProcurementSources.PERMISSION)JSONObject().put("context",project+":"+"a".repeat(32)).put("version",version) else
            MaterialFixture.target(version,record,"ordered").copy(state=MaterialFixture.state("ordered").copy(source="outside",reference="  Original supplier order  ",orderAmount="123.45")).publicJson()
        return ProjectProcurementSources.selected(operation,project,record,raw)
    }
    fun policy(today:String="2026-12-23")=ProjectProcurementSources.Policy(today,today)
    fun members()=listOf(ProjectProcurementSources.Member(member,"Site manager 保留 😀","manager",false),ProjectProcurementSources.Member(claim,"Site engineer","site_engineer",true))
    fun values(operation:String=ProjectProcurementSources.PERMISSION)=if(operation==ProjectProcurementSources.PERMISSION)
        JSONObject().put("user_id",member).put("allowed","true") else JSONObject().put("supplier","  Supplier 保留 😀  ").put("amount","00123.45")
            .put("paid_date","2026-12-22").put("reference","  Paper receipt  ").put("note","  Paid directly to supplier 保留 😀  ")
    fun grant(target:ProjectProcurementSources.Target=target())=ProjectProcurementSources.Grant(target.operation,target,true,
        if(target.operation==ProjectProcurementSources.PERMISSION)members() else emptyList(),if(target.operation==ProjectProcurementSources.CASH)policy() else null)
    fun source(target:ProjectProcurementSources.Target=target())=target.publicJson().put("submit",target.version<=ProjectProcurementSources.maxVersion(target.operation))
        .put("blockers",JSONArray()).put("currentValues",ProjectProcurementSources.seed(target.operation))
    fun module(cash:JSONArray=JSONArray().put(source(target(operation=ProjectProcurementSources.CASH))),permission:JSONObject?=source(),team:JSONArray=JSONArray(members().map {it.json()}),
               permissionSubmit:Boolean=true,cashSubmit:Boolean=true):JSONObject {
        val cap={submit:Boolean->JSONObject().put("schemaVersion",1).put("complete",true).put("submit",submit)}
        return JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
            .put("options",JSONObject().put("module","project-workspaces:$project").put("props",JSONObject()
                .put("access",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':')).put("materialOrderPermission",cap(permissionSubmit)).put("materialCash",cap(cashSubmit)))
                .put("materialOrderPermissionSource",permission?:JSONObject.NULL).put("materialOrderPermissionMembers",team).put("materialOrderPermissionReason",JSONObject.NULL)
                .put("materialCashSources",cash).put("materialCashPolicy",policy().json()).put("materialCashReason",JSONObject.NULL)
                .put("details",JSONArray().put(JSONObject().put("id",project).put("data",JSONObject().put("org",owner.substringAfter(':')).put("project",JSONObject().put("id",project))
                    .put("permissions",JSONObject().put("payments",false)).put("commercial","Do not decode this business body"))))))
    }
    fun header(data:JSONObject=module()):JSONObject {
        val (envelope,_)=RecordStore.split(moduleKey,data);return RecordStore.moduleHeader(envelope,false){error("Procurement authority uses indexed metadata only")}
    }
    fun storage(target:ProjectProcurementSources.Target=target())=ProjectProcurementDrafts.key(owner,menu,target)
    fun empty(target:ProjectProcurementSources.Target=target())=ProjectProcurementDrafts.document(owner,menu,target,JSONObject())
    fun selected(data:JSONObject)=data.optJSONObject("slot")?.let {ProjectProcurementSources.target(it.getJSONObject("target"))}
        ?:ProjectProcurementSources.locator(data.getString("sourceId")).let {(operation,record)->target(operation=operation,record=record)}
    fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectProcurementSources.Grant=grant(selected(data)))=
        ProjectProcurementDrafts.evidence(data,queue,grant.target?:selected(data))
    fun token(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectProcurementSources.Grant=grant(selected(data)))=
        ProjectProcurementDrafts.token(storage(grant.target?:selected(data)),data,grant,evidence(data,queue,grant))
    fun raw(values:JSONObject=values(),target:ProjectProcurementSources.Target=target()):JSONObject {
        val data=empty(target);val grant=grant(target)
        return ProjectProcurementDrafts.save(storage(target),target,data,grant,evidence(data,grant=grant),token(data,grant=grant),values)
    }
    fun pending(data:JSONObject=raw(),operation:String=this.operation):ProjectProcurementDrafts.Submission {
        val target=selected(data);val grant=grant(target);val queue=ProjectProcurementDrafts.retain(JSONObject(),project,target.id)
        return ProjectProcurementDrafts.submit(storage(target),target,data,grant,token(data,queue,grant),operation,queue)
    }
    fun receipt(data:JSONObject=raw(),operation:String=this.operation):JSONObject {
        val target=selected(data);val values=data.getJSONObject("slot").getJSONObject("values")
        val receipt=JSONObject().put("ok",true).put("operation",target.operation).put("projectId",project).put("submissionId",operation)
            .put("target",target.publicJson()).put("values",copy(values)).put("result",ProjectProcurementCommands.expected(target,values))
        if(target.operation==ProjectProcurementSources.CASH)receipt.put("materialId",target.recordId)
        return receipt
    }
    fun stamps(data:JSONObject,archive:Boolean=false):Map<String,String> {
        val storage=storage(selected(data));val stamps=linkedMapOf(storage to "b".repeat(64),queueKey to "c".repeat(64),"$queueKey:quotation-options:module:projects" to "d".repeat(64),moduleKey to "e".repeat(64))
        if(archive)stamps["$storage:archive:${LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return stamps
    }
    fun same(expected:JSONObject,actual:JSONObject)=org.junit.Assert.assertEquals(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
}
