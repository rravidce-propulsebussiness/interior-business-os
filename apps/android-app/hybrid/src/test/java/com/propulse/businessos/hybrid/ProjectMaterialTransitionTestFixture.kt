package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

internal object MaterialFixture {
    const val owner=MarketplaceFixture.owner
    const val project=MarketplaceFixture.project
    const val material=MarketplaceFixture.material
    const val operation=MarketplaceFixture.operation
    const val claim=MarketplaceFixture.claim
    const val request=MarketplaceFixture.request
    const val now=MarketplaceFixture.now
    val menu=MarketplaceFixture.menu
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:project-workspaces:$project"
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun state(status:String="requested")=ProjectMaterialTransitionSources.State(status,"undecided","",null,null,null,null,null,null,null)
    fun target(version:Long=3,material:String=this.material,status:String="requested")=ProjectMaterialTransitionSources.Target(project,material,"  Cement 保留  ","10.000","bags",material+":"+"a".repeat(32),version,state(status))
    fun policy(today:String="2026-12-23")=ProjectMaterialTransitionSources.Policy(today,today,java.time.LocalDate.parse(today).plusDays(365).toString())
    fun values(action:String="approve")=ProjectMaterialTransitionSources.seed().put("action",action).put("decision_note","  Reviewed 保留 😀  ")
    fun grant(target:ProjectMaterialTransitionSources.Target?=target())=ProjectMaterialTransitionSources.Grant(target,policy(),true,
        ProjectMaterialTransitionSources.actions.toSet(),ProjectMaterialTransitionSources.seed(target).toString())
    fun source(target:ProjectMaterialTransitionSources.Target=target())=target.publicJson().put("actions",JSONArray(if(target.version<=ProjectMaterialTransitionSources.MAX_WRITE_VERSION)ProjectMaterialTransitionSources.actions else emptyList<String>()))
        .put("blockers",JSONArray()).put("currentValues",ProjectMaterialTransitionSources.seed(target))
    fun module(sources:JSONArray=JSONArray().put(source()))=JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module","project-workspaces:$project").put("props",JSONObject()
            .put("access",JSONObject().put("projectId",project).put("organizationId",owner.substringAfter(':')).put("materialTransition",JSONObject().put("schemaVersion",1).put("complete",true).put("submit",true)))
            .put("materialTransitionSources",sources).put("materialTransitionPolicy",policy().json())
            .put("details",JSONArray().put(JSONObject().put("id",project).put("data",JSONObject().put("org",owner.substringAfter(':')).put("project",JSONObject().put("id",project)).put("commercial","Do not decode this business body"))))))
    fun header(data:JSONObject=module()):JSONObject {
        val (envelope,_)=RecordStore.split(moduleKey,data);return RecordStore.moduleHeader(envelope,false){error("Material grants use indexed metadata only")}
    }
    fun storage(target:ProjectMaterialTransitionSources.Target=target())=ProjectMaterialTransitionDrafts.key(owner,menu,target)
    fun empty(target:ProjectMaterialTransitionSources.Target=target())=ProjectMaterialTransitionDrafts.document(owner,menu,target,JSONObject())
    fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectMaterialTransitionSources.Grant=grant())=
        ProjectMaterialTransitionDrafts.evidence(data,queue,grant.target?:ProjectMaterialTransitionSources.target(data.getJSONObject("slot").getJSONObject("target")))
    fun token(data:JSONObject,queue:JSONObject=JSONObject(),grant:ProjectMaterialTransitionSources.Grant=grant())=
        ProjectMaterialTransitionDrafts.token(storage(grant.target?:ProjectMaterialTransitionSources.target(data.getJSONObject("slot").getJSONObject("target"))),data,grant,evidence(data,queue,grant))
    fun raw(values:JSONObject=values(),target:ProjectMaterialTransitionSources.Target=target()):JSONObject {
        val data=empty(target);val grant=grant(target)
        return ProjectMaterialTransitionDrafts.save(storage(target),target,data,grant,evidence(data,grant=grant),token(data,grant=grant),values)
    }
    fun pending(data:JSONObject=raw(),operation:String=this.operation):ProjectMaterialTransitionDrafts.Submission {
        val target=ProjectMaterialTransitionSources.target(data.getJSONObject("slot").getJSONObject("target"));val grant=grant(target)
        val queue=ProjectMaterialTransitionDrafts.retain(JSONObject(),project,target.id)
        return ProjectMaterialTransitionDrafts.submit(storage(target),target,data,grant,token(data,queue,grant),operation,queue)
    }
    fun receipt(data:JSONObject=raw(),operation:String=this.operation):JSONObject {
        val slot=data.getJSONObject("slot");val target=ProjectMaterialTransitionSources.target(slot.getJSONObject("target"));val values=slot.getJSONObject("values")
        return JSONObject().put("ok",true).put("operation","material_transition").put("projectId",project).put("materialId",target.id).put("submissionId",operation)
            .put("target",target.publicJson()).put("values",copy(values)).put("result",ProjectMaterialTransitionCommands.expected(target,values).json())
    }
    fun stamps(data:JSONObject,archive:Boolean=false):Map<String,String> {
        val target=ProjectMaterialTransitionSources.target(data.getJSONObject("slot").getJSONObject("target"));val storage=storage(target)
        val stamps=linkedMapOf(storage to "b".repeat(64),queueKey to "c".repeat(64),"$queueKey:quotation-options:module:projects" to "d".repeat(64),moduleKey to "e".repeat(64))
        if(archive)stamps["$storage:archive:${LocalWork.digest(storage+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return stamps
    }
    fun same(expected:JSONObject,actual:JSONObject)=org.junit.Assert.assertEquals(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
}
