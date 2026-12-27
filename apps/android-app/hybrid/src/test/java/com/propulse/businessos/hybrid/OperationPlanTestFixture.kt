package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

internal object PlanFixture {
    const val owner=RequestFixture.owner
    const val project=RequestFixture.project
    const val key=RequestFixture.key
    const val claim=RequestFixture.claim
    const val restart=RequestFixture.restart
    const val now=RequestFixture.now
    const val contract=RequestFixture.local
    const val contract2=RequestFixture.local2
    const val plan=RequestFixture.request
    const val plan2=RequestFixture.request2
    const val revision=RequestFixture.store
    const val estimate=RequestFixture.site
    const val manager=RequestFixture.variant
    const val prior="99999999-9999-4999-8999-999999999999"
    val menu=RequestFixture.menu
    val activeMenu=RequestFixture.activeMenu
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:${OperationPlanWorkspaces.PREFIX}$project"
    fun copy(v:JSONObject)=JSONObject(v.toString())
    fun target(operation:String=OperationPlanSources.CREATE,contractId:String=contract,planId:String=plan,revisionId:String=revision,planVersion:Long=if(operation==OperationPlanSources.CREATE)0 else 7,revisionVersion:Long=if(operation in setOf(OperationPlanSources.APPROVE,OperationPlanSources.REFRESH))3 else 0,context:String=project+":"+"a".repeat(32)):OperationPlanSources.Target {
        val record=when(operation) {OperationPlanSources.CREATE->contractId;OperationPlanSources.REVISE,OperationPlanSources.STATUS->planId;else->revisionId}
        return OperationPlanSources.selected(operation,project,record,JSONObject().put("contractId",contractId).put("planId",if(operation==OperationPlanSources.CREATE)JSONObject.NULL else planId).put("revisionId",if(operation in setOf(OperationPlanSources.APPROVE,OperationPlanSources.REFRESH))revisionId else JSONObject.NULL).put("planVersion",planVersion).put("revisionVersion",revisionVersion).put("context",context))
    }
    fun ready(value:Boolean=true)=HandoverFixture.ready(value)
    fun managers()=JSONArray().put(JSONObject().put("id",manager).put("label","Current manager 保留 😀"))
    fun row(id:String)=JSONObject().put("id",id).put("organization_id",owner.substringAfter(':')).put("project_id",project).put("version",1).put("created_by",owner.substringBefore(':')).put("created_at","2026-12-23T12:00:00Z").put("updated_at","2026-12-23T12:00:00Z")
    fun plan(t:OperationPlanSources.Target=target(OperationPlanSources.STATUS))=row(t.planId?:plan).put("version",t.planVersion).put("contract_id",t.contractId).put("plan_number","PLAN-007").put("status","planning").put("manager_id",manager).put("notes","Original physical plan 保留 😀").put("planned_start",JSONObject.NULL).put("planned_end",JSONObject.NULL).put("actual_start",JSONObject.NULL).put("actual_end",JSONObject.NULL)
    fun revision(id:String=this.revision,version:Long=3,status:String="draft")=JSONObject().put("id",id).put("number",2).put("version",version).put("status",status).put("estimateRevisionId",estimate).put("scopeFingerprint","b".repeat(32)).put("notes","Original revision snapshot")
        .put("approvedAt",if(status in setOf("approved","superseded"))"2026-12-22T10:00:00Z" else JSONObject.NULL).put("approvedBy",if(status in setOf("approved","superseded"))owner.substringBefore(':') else JSONObject.NULL)
    fun snapshot(t:OperationPlanSources.Target=target(OperationPlanSources.APPROVE)):JSONObject {
        val task=row(prior).put("plan_id",t.planId).put("area_id",JSONObject.NULL).put("work_package_id",JSONObject.NULL).put("milestone_id",JSONObject.NULL).put("title","Inspect original scope").put("description","").put("assigned_to",JSONObject.NULL).put("priority","normal").put("status","todo").put("completion_percentage","0").put("weight","1").put("block_reason","").put("blocked_at",JSONObject.NULL).put("blocked_by",JSONObject.NULL).put("notes","")
        for(k in listOf("planned_start","planned_end","actual_start","actual_end"))task.put(k,JSONObject.NULL)
        return JSONObject().put("plan",plan(t)).put("work_packages",JSONArray()).put("milestones",JSONArray()).put("tasks",JSONArray().put(task)).put("dependencies",JSONArray())
    }
    fun source(t:OperationPlanSources.Target=target(),allowed:Boolean=true):JSONObject {
        val create=t.operation==OperationPlanSources.CREATE;val rev=t.revisionId!=null
        val source=JSONObject().put("kind",if(create)"creation" else if(rev)"revision" else "plan").put("target",t.publicJson())
            .put("contract",JSONObject().put("id",t.contractId).put("number","CTR-001").put("status","active").put("version",3).put("acceptedAt","2026-12-20T12:00:00Z"))
            .put("plan",if(create)JSONObject.NULL else plan(t)).put("revision",if(rev)revision(t.revisionId!!,t.revisionVersion) else JSONObject.NULL)
            .put("estimate",JSONObject().put("id",estimate).put("rootId",estimate).put("number","EST-003").put("revisionNumber",3).put("version",5).put("status","approved").put("scopeFingerprint","b".repeat(32)).put("currentScopeFingerprint","b".repeat(32)).put("matchesCurrentScope",true).put("approvedAt","2026-12-22T12:00:00Z").put("approvedBy",owner.substringBefore(':')))
            .put("review",if(create)JSONObject.NULL else snapshot(t)).put("savedSnapshot",JSONObject.NULL)
            .put("draftRevision",if(rev)revision(t.revisionId!!,t.revisionVersion) else JSONObject.NULL).put("approvedRevision",JSONObject.NULL).put("nextRevisionNumber",if(create)1 else if(rev)3 else 1)
            .put("readiness",ready()).put("agreementAuthorized",true).put("hasApprovedHandover",false).put("datePolicy",JSONObject().put("blankCreateDateBehavior","leave_unset").put("minimum","0001-01-01").put("maximum","9999-12-31"))
            .put("allowedStatuses",if(allowed && t.operation==OperationPlanSources.STATUS)JSONArray().put("cancelled") else JSONArray()).put("actions",if(allowed)JSONArray().put(t.operation) else JSONArray()).put("blockers",JSONArray())
        return OperationPlanSources.source(source)
    }
    fun parent(source:JSONObject):JSONObject {
        val parent=copy(source).put("kind","plan").put("revision",JSONObject.NULL).put("savedSnapshot",JSONObject.NULL).put("actions",JSONArray()).put("allowedStatuses",JSONArray())
        parent.getJSONObject("target").put("revisionId",JSONObject.NULL).put("revisionVersion",0)
        return OperationPlanSources.source(parent)
    }
    fun values(t:OperationPlanSources.Target=target())=OperationPlanSources.seed(t.operation,source(t)).also {when(t.operation) {OperationPlanSources.CREATE->it.put("manager_id",manager).put("notes"," Original 保留 😀 ");OperationPlanSources.REVISE->it.put("notes"," Original revision reason ");OperationPlanSources.STATUS->it.put("status","cancelled").put("reason"," Original physical reason ")}}
    fun grant(t:OperationPlanSources.Target=target(),source:JSONObject=source(t),managers:JSONArray=if(t.operation==OperationPlanSources.CREATE)managers() else JSONArray(),submit:Boolean=true)=OperationPlanSources.Grant(t.operation,t,submit,source.toString(),managers.toString())
    fun module(creations:JSONArray=JSONArray().put(source()),sources:JSONArray=JSONArray().put(source(target(OperationPlanSources.STATUS,contractId=contract2))),managers:JSONArray=managers(),complete:Boolean=true,view:Boolean=true,submit:Boolean=true)=JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
        .put("options",JSONObject().put("module",OperationPlanWorkspaces.PREFIX+project).put("props",JSONObject().put("organizationId",owner.substringAfter(':')).put("projectId",project).put("access",JSONObject().put("schemaVersion",1).put("complete",complete).put("view",view).put("submit",submit))
            .put("creations",creations).put("sources",sources).put("managers",managers).put("readiness",if(complete)ready() else JSONObject.NULL).put("reason",if(complete)JSONObject.NULL else "Review the complete current plan sources")))
    fun storage(t:OperationPlanSources.Target=target(),menu:String=this.menu)=OperationPlanDrafts.key(owner,menu,t)
    fun empty(t:OperationPlanSources.Target=target())=OperationPlanDrafts.document(owner,menu,t,JSONObject())
    fun selected(data:JSONObject)=OperationPlanSources.target(data.getJSONObject("slot").getJSONObject("target"))
    fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),target:OperationPlanSources.Target=selected(data))=OperationPlanDrafts.evidence(data,queue,target)
    fun raw(t:OperationPlanSources.Target=target(),values:JSONObject=values(t),grant:OperationPlanSources.Grant=grant(t)):JSONObject {val data=empty(t);val evidence=OperationPlanCommands.Evidence();return OperationPlanDrafts.save(storage(t),t,data,grant,evidence,OperationPlanDrafts.token(storage(t),data,grant,evidence),values)}
    fun pending(data:JSONObject=raw(),key:String=this.key,queue:JSONObject=JSONObject(),observed:OperationPlanCommands.Evidence?=null):OperationPlanDrafts.Submission {
        val t=selected(data);val slot=data.getJSONObject("slot");val grant=grant(t,slot.getJSONObject("source"),slot.getJSONArray("managers"));val saved=OperationPlanDrafts.retain(queue,project,t.id);val evidence=observed?:evidence(data,saved)
        return OperationPlanDrafts.submit(storage(t),t,data,grant,OperationPlanDrafts.token(storage(t),data,grant,evidence),key,saved,observed=evidence)
    }
    fun sent(data:JSONObject=raw()):OperationPlanDrafts.Transition {val pending=pending(data);val slot=data.getJSONObject("slot");return OperationPlanDrafts.claim(pending.data,pending.queue,key,claim,grant(selected(data),slot.getJSONObject("source"),slot.getJSONArray("managers")))}
    fun receipt(data:JSONObject=raw(),key:String=this.key):JSONObject {
        val t=selected(data);val source=data.getJSONObject("slot").getJSONObject("source");val creation=t.operation==OperationPlanSources.CREATE;val status=t.operation==OperationPlanSources.STATUS
        val revise=t.operation==OperationPlanSources.REVISE;val approve=t.operation==OperationPlanSources.APPROVE;val plan=t.planId?:plan;val revision=if(status)null else t.revisionId?:revision
        val planVersion=t.planVersion+if(creation || status || revise)1 else 0;val revisionVersion=if(status)null else if(creation || revise)1L else t.revisionVersion+1
        val planStatus=if(status)data.getJSONObject("slot").getJSONObject("values").getString("status") else if(creation)"planning" else source.getJSONObject("plan").getString("status")
        val result=JSONObject().put("id",if(creation || status)plan else revision).put("entity",if(creation || status)"execution_plans" else "execution_plan_revisions").put("version",if(creation || status)planVersion else revisionVersion).put("status",if(creation || status)planStatus else if(approve)"approved" else "draft")
            .put("planId",plan).put("planVersion",planVersion).put("planStatus",planStatus).put("revisionId",revision?:JSONObject.NULL).put("revisionVersion",revisionVersion?:JSONObject.NULL).put("revisionStatus",if(status)JSONObject.NULL else if(approve)"approved" else "draft")
            .put("estimateRevisionId",if(status)JSONObject.NULL else source.getJSONObject("estimate").getString("id")).put("scopeFingerprint",if(status)JSONObject.NULL else source.getJSONObject("estimate").getString("scopeFingerprint"))
            .put("supersededRevision",if(approve && !source.isNull("approvedRevision"))JSONObject().put("id",source.getJSONObject("approvedRevision").getString("id")).put("version",source.getJSONObject("approvedRevision").getLong("version")).put("status","superseded") else JSONObject.NULL)
        return OperationPlanCommands.derive(t,data.getJSONObject("slot").getJSONObject("values")).put("ok",true).put("submissionId",key).put("result",result)
    }
    fun stamps(data:JSONObject,archive:Boolean=false,active:String=menu):Map<String,String> {
        val source=storage(selected(data),data.getString("menu"));val oldQueue=EditorRecovery.store(owner,data.getString("menu"));val activeQueue=EditorRecovery.store(owner,active)
        val result=linkedMapOf(source to "b".repeat(64),oldQueue to "c".repeat(64),"$activeQueue:quotation-options:module:${OperationPlanWorkspaces.PREFIX}$project" to "e".repeat(64))
        if(active!=data.getString("menu"))result["editor:$owner:menu-history"]="f".repeat(64)
        if(archive)result["$source:archive:${LocalWork.digest(source+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return result
    }
    fun legacy(operation:String=OperationPlanSources.CREATE,state:String="review",key:String=this.key):JSONObject {
        val t=target(operation);val fields=values(t);if(operation!=OperationPlanSources.CREATE)fields.put("id",t.recordId).put("version",t.version)
        return JSONObject().put("key",key).put("kind","record").put("state",state).put("input",JSONObject().put("section","operations").put("values",JSONObject().put("action",operation).put("input",fields)))
    }
    fun global(operation:String=OperationPlanSources.STATUS):Pair<String,JSONObject> {
        val row=legacy(operation);val body=JSONObject().put("scope",owner).put("section","Operations").put("kind","cmd_op_$operation").put("id",key).put("version",0).put("fields",JSONObject().put("payload",row.getJSONObject("input").getJSONObject("values").toString()))
        return "$owner:cmd_op_$operation:$key" to JSONObject().put("created",now).put("body",body).put("token",restart).put("error","Earlier attempt unconfirmed")
    }
    fun observed(value:JSONObject)=ProtectedOriginals.Observation(copy(value),EditorRecovery.fingerprint(value))
    fun same(expected:Any?,actual:Any?)=org.junit.Assert.assertEquals(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
}
