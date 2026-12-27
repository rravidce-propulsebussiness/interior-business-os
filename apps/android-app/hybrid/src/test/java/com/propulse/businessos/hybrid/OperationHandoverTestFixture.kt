package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

internal object HandoverFixture {
    const val owner=RequestFixture.owner
    const val project=RequestFixture.project
    const val key=RequestFixture.key
    const val claim=RequestFixture.claim
    const val restart=RequestFixture.restart
    const val now=RequestFixture.now
    const val plan=RequestFixture.local
    const val plan2=RequestFixture.local2
    const val handover=RequestFixture.request
    const val handover2=RequestFixture.request2
    const val template=RequestFixture.store
    val menu=RequestFixture.menu
    val activeMenu=RequestFixture.activeMenu
    val queueKey=EditorRecovery.store(owner,menu)
    val moduleKey="$queueKey:quotation-options:module:${OperationHandoverWorkspaces.PREFIX}$project"
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun target(operation:String=OperationHandoverSources.CREATE,record:String=if(operation==OperationHandoverSources.CREATE)plan else handover,planId:String=if(operation==OperationHandoverSources.CREATE)record else plan,version:Long=if(operation==OperationHandoverSources.CREATE)0 else 3,planVersion:Long=7,context:String=project+":"+"a".repeat(32))=
        OperationHandoverSources.selected(operation,project,record,JSONObject().put("handoverId",if(operation==OperationHandoverSources.CREATE)JSONObject.NULL else record).put("planId",planId).put("planVersion",planVersion).put("version",version).put("context",context))
    fun ready(value:Boolean=true)=JSONObject().put("tasks_complete",value).put("snags_resolved",true).put("final_passed",true).put("inspections_passed",true).put("critical_resolved",true).put("ready",value)
    fun templates()=JSONArray().put(JSONObject().put("id",template).put("label","Original frozen checklist 保留 😀").put("version",2)
        .put("checklist",JSONArray().put(JSONObject().put("key","required-first").put("label","Original safety label").put("required",true))
            .put(JSONObject().put("key","optional-last").put("label","Original finish label").put("required",false))))
    fun form()=JSONObject().put("results",JSONArray().put(JSONObject().put("key","required-first").put("result","pass").put("note","  Original 保留 😀  "))
        .put(JSONObject().put("key","optional-last").put("result","na").put("note","")))
        .put("customer_notes","customer unchanged").put("internal_notes","").put("acknowledgement","").put("commercial_review","  😀😀😀  ").put("materials_review"," ready ")
        .put("handover_date","2026-12-23").put("warranty_start","2026-12-23").put("warranty_end","2027-12-23")
    fun values(target:OperationHandoverSources.Target=target()):JSONObject=if(target.operation==OperationHandoverSources.CREATE)JSONObject().put("plan_id",target.planId).put("template_id",template) else form()
    fun source(target:OperationHandoverSources.Target=target(),allowed:Boolean=true,readiness:JSONObject=ready()):JSONObject {
        val creation=target.operation==OperationHandoverSources.CREATE
        val checklist=JSONArray();val values=if(creation)OperationHandoverSources.seed(OperationHandoverSources.SAVE,null) else form()
        if(!creation)for(i in 0 until templates().getJSONObject(0).getJSONArray("checklist").length()) {
            val item=copy(templates().getJSONObject(0).getJSONArray("checklist").getJSONObject(i));val result=values.getJSONArray("results").getJSONObject(i)
            checklist.put(item.put("result",result.getString("result")).put("note",result.getString("note")))
        }
        return OperationHandoverSources.source(JSONObject().put("target",target.publicJson()).put("number",if(creation)JSONObject.NULL else "HND-001")
            .put("planNumber","PLAN-007").put("planStatus","ready_for_handover").put("templateId",if(creation)JSONObject.NULL else template).put("status",if(creation)"new" else "draft")
            .put("checklist",checklist).put("values",values).put("readiness",readiness).put("datePolicy",JSONObject().put("blankDateBehavior","keep_existing").put("canClearDates",false))
            .put("actions",if(allowed)JSONArray().put(target.operation) else JSONArray()).put("blockers",JSONArray()))
    }
    fun grant(target:OperationHandoverSources.Target=target(),source:JSONObject=source(target),templates:JSONArray=if(target.operation==OperationHandoverSources.CREATE)templates() else JSONArray(),submit:Boolean=true)=
        OperationHandoverSources.Grant(target.operation,target,submit,source.toString(),templates.toString())
    fun module(creations:JSONArray=JSONArray().put(source()),sources:JSONArray=JSONArray().put(source(target(OperationHandoverSources.SAVE,planId=plan2))),templates:JSONArray=templates(),complete:Boolean=true,view:Boolean=true,submit:Boolean=true):JSONObject=
        JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
            .put("options",JSONObject().put("module",OperationHandoverWorkspaces.PREFIX+project).put("props",JSONObject().put("organizationId",owner.substringAfter(':')).put("projectId",project)
                .put("access",JSONObject().put("schemaVersion",1).put("complete",complete).put("view",view).put("submit",submit)).put("creations",creations).put("sources",sources).put("templates",templates)
                .put("readiness",if(complete)ready() else JSONObject.NULL).put("reason",if(complete)JSONObject.NULL else "Review current handover sources")))
    fun storage(target:OperationHandoverSources.Target=target(),menu:String=this.menu)=OperationHandoverDrafts.key(owner,menu,target)
    fun empty(target:OperationHandoverSources.Target=target())=OperationHandoverDrafts.document(owner,menu,target,JSONObject())
    fun selected(data:JSONObject)=OperationHandoverSources.target(data.getJSONObject("slot").getJSONObject("target"))
    fun evidence(data:JSONObject,queue:JSONObject=JSONObject(),target:OperationHandoverSources.Target=selected(data))=OperationHandoverDrafts.evidence(data,queue,target)
    fun raw(target:OperationHandoverSources.Target=target(),values:JSONObject=values(target),grant:OperationHandoverSources.Grant=grant(target)):JSONObject {
        val data=empty(target);val evidence=OperationHandoverCommands.Evidence()
        return OperationHandoverDrafts.save(storage(target),target,data,grant,evidence,OperationHandoverDrafts.token(storage(target),data,grant,evidence),values)
    }
    fun pending(data:JSONObject=raw(),key:String=this.key,queue:JSONObject=JSONObject(),observed:OperationHandoverCommands.Evidence?=null):OperationHandoverDrafts.Submission {
        val target=selected(data);val grant=grant(target);val saved=OperationHandoverDrafts.retain(queue,project,target.id);val evidence=observed?:evidence(data,saved)
        return OperationHandoverDrafts.submit(storage(target),target,data,grant,OperationHandoverDrafts.token(storage(target),data,grant,evidence),key,saved,observed=evidence)
    }
    fun sent(data:JSONObject=raw()):OperationHandoverDrafts.Transition {
        val pending=pending(data);return OperationHandoverDrafts.claim(pending.data,pending.queue,key,claim,grant(selected(data)))
    }
    fun receipt(data:JSONObject=raw(),key:String=this.key):JSONObject {
        val target=selected(data);val approved=target.operation==OperationHandoverSources.APPROVE
        val result=JSONObject().put("id",target.handoverId?:handover).put("entity","handover_records").put("version",target.version+1).put("status",if(approved)"approved" else "draft")
            .put("planId",target.planId).put("planVersion",target.planVersion+if(approved)1 else 0).put("planStatus",if(approved)"handed_over" else "ready_for_handover")
        return OperationHandoverCommands.derive(target,data.getJSONObject("slot").getJSONObject("values")).put("ok",true).put("submissionId",key).put("result",result)
    }
    fun stamps(data:JSONObject,archive:Boolean=false,active:String=menu):Map<String,String> {
        val source=storage(selected(data),data.getString("menu"));val oldQueue=EditorRecovery.store(owner,data.getString("menu"));val activeQueue=EditorRecovery.store(owner,active)
        val result=linkedMapOf(source to "b".repeat(64),oldQueue to "c".repeat(64),"$activeQueue:quotation-options:module:${OperationHandoverWorkspaces.PREFIX}$project" to "e".repeat(64))
        if(active!=data.getString("menu"))result["editor:$owner:menu-history"]="f".repeat(64)
        if(archive)result["$source:archive:${LocalWork.digest(source+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return result
    }
    fun legacy(creation:Boolean,state:String="review",key:String=this.key):JSONObject {
        val action=if(creation)OperationHandoverSources.CREATE else OperationHandoverSources.SAVE
        val fields=if(creation)values() else form().put("id",handover).put("version",3)
        val input=JSONObject().put("section",if(creation)"operation_create" else "operation_handover").put("projectId",project).put("values",JSONObject().put("action",action).put("input",fields))
        val row=JSONObject().put("key",key).put("kind","record").put("state",state).put("input",input)
        if(creation)row.put("operationCreation",EditorRecovery.fingerprint(JSONObject().put("key",key).put("input",input)))
        if(state=="done")row.put("remote",handover);return row
    }
    fun global(id:String=handover):Pair<String,JSONObject> {
        val payload=JSONObject().put("action",OperationHandoverSources.SAVE).put("input",form().put("id",id).put("version",3)).toString()
        val body=JSONObject().put("scope",owner).put("section","Operations").put("kind","cmd_op_handover_save").put("id",key).put("version",0).put("fields",JSONObject().put("payload",payload))
        return "$owner:cmd_op_handover_save:$key" to JSONObject().put("created",now).put("body",body).put("token",restart).put("error","Earlier attempt unconfirmed")
    }
    fun observed(value:JSONObject)=ProtectedOriginals.Observation(copy(value),EditorRecovery.fingerprint(value))
    fun same(expected:Any?,actual:Any?)=org.junit.Assert.assertEquals(EditorRecovery.fingerprint(expected),EditorRecovery.fingerprint(actual))
}
