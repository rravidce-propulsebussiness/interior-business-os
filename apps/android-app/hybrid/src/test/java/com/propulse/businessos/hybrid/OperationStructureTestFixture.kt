package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals

internal object StructureFixture {
    fun id(value:Int)="00000000-0000-4000-8000-"+value.toString().padStart(12,'0')
    val user=id(1);val org=id(2);val owner="$user:$org";val project=id(3);val plan=id(4);val revision=id(5)
    val local=id(6);val record=id(7);val submission=id(8);val epoch=id(9);val predecessor=id(10);val contract=id(12)
    val menu="a".repeat(64);val context=id(13)+":"+"b".repeat(32)
    val activeMenu="e".repeat(64);val claim=id(30);val restart=id(31);const val now=1800000000000L
    fun copy(value:JSONObject)=JSONObject(value.toString())
    fun identity(operation:String=OperationStructureSources.TASK,mode:String=if(operation in OperationStructureSources.saves)OperationStructureSources.CREATION else OperationStructureSources.RECORD,localId:String=if(mode==OperationStructureSources.CREATION)local else record)=
        OperationStructureSources.identity(JSONObject().put("operation",operation).put("projectId",project).put("planId",plan).put("mode",mode).put("recordId",localId))
    fun target(operation:String=OperationStructureSources.TASK,creation:Boolean=operation in OperationStructureSources.saves)=OperationStructureSources.target(operation,project,
        JSONObject().put("planId",plan).put("planVersion",7).put("revisionId",revision).put("revisionVersion",2).put("recordId",if(creation)JSONObject.NULL else record).put("recordVersion",if(creation)0 else 3).put("context",context))
    fun selected(identity:OperationStructureSources.Identity=identity())=OperationStructureSources.selected(identity,target(identity.operation,identity.mode==OperationStructureSources.CREATION).json())
    fun values(operation:String=OperationStructureSources.TASK):JSONObject=when(operation) {
        OperationStructureSources.WORK->JSONObject().put("project_id",project).put("plan_id",plan).put("area_id","").put("scope_id","").put("name","  Original work  ").put("source_type","manual").put("source_id","").put("scope_state","in_execution").put("weight","1.250000").put("notes","Original note 保留 😀\n")
        OperationStructureSources.MILESTONE->JSONObject().put("project_id",project).put("plan_id",plan).put("name","  Original milestone  ").put("description","Original description\n").put("sequence","00042").put("owner_id","").put("planned_start","").put("planned_end","").put("notes","")
        OperationStructureSources.TASK->JSONObject().put("project_id",project).put("plan_id",plan).put("area_id","").put("work_package_id","").put("milestone_id","").put("title","  Original task  ").put("description","").put("assigned_to","").put("priority","normal").put("weight","0.000001").put("planned_start","").put("planned_end","").put("notes","")
        else->JSONObject().put("predecessor_id",predecessor)
    }
    fun command(operation:String=OperationStructureSources.TASK,creation:Boolean=operation in OperationStructureSources.saves)=OperationStructureCommands.original(target(operation,creation),values(operation))
    fun document(identity:OperationStructureSources.Identity=identity())=OperationStructureDrafts.document(owner,menu,identity,JSONObject())
    fun raw(identity:OperationStructureSources.Identity=identity(),values:JSONObject=values(identity.operation)):JSONObject {
        val data=document(identity);val selected=selected(identity)
        return OperationStructureDrafts.replaceRaw(data,selected,OperationStructureDrafts.rawToken(data,selected),values,epoch)
    }
    fun plan()=JSONObject().put("id",plan).put("version",7).put("contractId",contract).put("status","planning")
    fun revision()=JSONObject().put("id",revision).put("number",2).put("version",2).put("status","draft")
    fun policy()=JSONObject().put("blankOptionalBehavior","keep_existing").put("blankCreationOptionalBehavior","use_default").put("canClearReferences",false).put("canClearDates",false)
    private fun base(id:String,version:Long)=JSONObject().put("id",id).put("organization_id",org).put("project_id",project).put("version",version).put("created_by",user).put("created_at","2026-12-23T10:00:00Z").put("updated_at","2026-12-23T10:01:00Z")
    fun row(entity:String,id:String=record,version:Long=4):JSONObject {
        val row=base(id,version).put("plan_id",plan).put("notes","")
        if(entity=="work_packages")return row.put("area_id",JSONObject.NULL).put("scope_id",JSONObject.NULL).put("name","Original work").put("source_type","manual").put("source_id",JSONObject.NULL).put("scope_state","in_execution").put("weight","1.250000")
        for(key in listOf("planned_start","planned_end","actual_start","actual_end"))row.put(key,JSONObject.NULL)
        row.put("description","").put("completion_percentage","0")
        if(entity=="project_milestones")return row.put("name","Original milestone").put("sequence",42).put("owner_id",JSONObject.NULL).put("status","not_started")
        for(key in listOf("area_id","work_package_id","milestone_id","assigned_to","blocked_by","blocked_at"))row.put(key,JSONObject.NULL)
        return row.put("title","Original task").put("priority","normal").put("status","todo").put("weight","0.000001").put("block_reason","")
    }
    fun edge(version:Long=1)=base(id(11),version).put("task_id",record).put("predecessor_id",predecessor)
    fun receipt(command:JSONObject=command()):JSONObject {
        val target=OperationStructureCommands.originalTarget(command);val id=target.recordId?:id(20)
        val dependency=if(target.operation in OperationStructureSources.saves)JSONObject.NULL else JSONObject().put("predecessorId",predecessor).put("present",target.operation==OperationStructureSources.ADD).put("record",if(target.operation==OperationStructureSources.ADD)edge() else JSONObject.NULL)
        return copy(command).put("ok",true).put("submissionId",submission).put("result",JSONObject().put("id",id).put("entity",target.entity).put("version",target.recordVersion+1).put("planId",plan).put("planVersion",7).put("revisionId",revision).put("revisionVersion",2).put("record",row(target.entity,id,target.recordVersion+1)).put("dependency",dependency))
    }
    fun same(a:Any?,b:Any?)=assertEquals(EditorRecovery.fingerprint(a),EditorRecovery.fingerprint(b))
    fun choices(selected:OperationStructureSources.Selection=selected()):JSONObject {
        val result=JSONObject();for(kind in OperationStructureSources.categories)result.put(kind,JSONArray())
        val tasks=JSONArray().put(JSONObject().put("id",predecessor).put("label","Predecessor").put("version",1).put("planId",plan).put("status","todo"))
        if(selected.target.recordId!=null && selected.entity=="project_tasks")tasks.put(JSONObject().put("id",selected.recordId).put("label","Original task").put("version",selected.version).put("planId",plan).put("status","todo"))
        return OperationStructureSources.choices(result.put("tasks",tasks))
    }
    fun source(selected:OperationStructureSources.Selection=selected(),record:JSONObject?=if(selected.mode==OperationStructureSources.CREATION)null else row(selected.entity,selected.recordId,selected.version),actions:JSONArray=JSONArray().put(selected.operation)):JSONObject {
        val target=selected.target
        return OperationStructureSources.source(JSONObject().put("entity",selected.entity).put("target",target.json()).put("plan",plan().put("version",target.planVersion))
            .put("draftRevision",if(target.revisionId==null)JSONObject.NULL else revision().put("id",target.revisionId).put("version",target.revisionVersion))
            .put("record",record?:JSONObject.NULL).put("fieldPolicy",policy()).put("keptReferences",JSONArray()).put("actions",actions).put("blockers",JSONArray()))
    }
    fun grant(selected:OperationStructureSources.Selection=selected(),source:JSONObject=source(selected),choices:JSONObject=choices(selected),submit:Boolean=true)=
        OperationStructureSources.Grant(selected.identity,selected,submit,OperationStructureSources.source(source).toString(),OperationStructureSources.choices(choices).toString())
    fun storage(selected:OperationStructureSources.Selection=selected(),generation:String=menu)=OperationStructureDrafts.key(owner,generation,selected)
    fun queueKey(generation:String=menu)=EditorRecovery.store(owner,generation)
    fun moduleKey(entity:String="project_tasks",generation:String=menu)="${queueKey(generation)}:quotation-options:module:${OperationStructureSources.module(entity,project)}"
    fun module(selected:OperationStructureSources.Selection=selected(),source:JSONObject=source(selected),choices:JSONObject=choices(selected),execution:Boolean=true,view:Boolean=true,complete:Boolean=true,submit:Boolean=execution && complete):JSONObject {
        val access=JSONObject().put("schemaVersion",1).put("complete",complete).put("view",view).put("executionView",execution).put("submit",submit)
        val context=JSONObject().put("organizationId",org).put("projectId",project).put("entity",selected.entity).put("access",access)
            .put("creations",if(execution && complete && selected.mode==OperationStructureSources.CREATION)JSONArray().put(source) else JSONArray())
            .put("sources",if(execution && complete && selected.mode==OperationStructureSources.RECORD)JSONArray().put(source) else JSONArray())
            .put("choices",if(execution && complete)choices else OperationStructureSources.emptyChoices()).put("reason",if(complete)JSONObject.NULL else "Current choices incomplete")
        return JSONObject().put("mobileScope",owner).put("version","b".repeat(64)).put("verified",now).put("leaseMs",OfflineGrant.DAY)
            .put("options",JSONObject().put("module",OperationStructureSources.module(selected.entity,project)).put("props",context))
    }
    fun header(module:JSONObject=module(),selected:OperationStructureSources.Selection?=null):JSONObject {
        val key=moduleKey(module.getJSONObject("options").getJSONObject("props").getString("entity"));val (envelope,bodies)=RecordStore.split(key,module)
        return if(selected==null)RecordStore.moduleHeader(envelope,false){bodies.getValue(it)} else RecordStore.operationStructure(envelope,selected.id,true){bodies.getValue(it)}
    }
    fun prepared(selected:OperationStructureSources.Selection=selected(),values:JSONObject=values(selected.operation),grant:OperationStructureSources.Grant=grant(selected)):JSONObject {
        val data=document(selected.identity);val evidence=OperationStructureCommands.Evidence()
        return OperationStructureDrafts.save(storage(selected),selected,data,grant,evidence,OperationStructureDrafts.token(storage(selected),data,grant,evidence),values)
    }
    fun selection(data:JSONObject)=OperationStructureSources.selection(data.getJSONObject("slot").getJSONObject("target"))
    fun pending(data:JSONObject=prepared(),key:String=submission,queue:JSONObject=JSONObject(),observed:OperationStructureCommands.Evidence?=null):OperationStructureDrafts.Submission {
        val target=selection(data);val slot=data.getJSONObject("slot");val grant=grant(target,slot.getJSONObject("source"),slot.getJSONObject("choices"));val evidence=observed?:OperationStructureCommands.Evidence()
        val saved=OperationStructureDrafts.retain(queue,target.projectId,target.id)
        return OperationStructureDrafts.submit(storage(target),target,data,grant,OperationStructureDrafts.token(storage(target),data,grant,evidence),key,saved,observed=evidence)
    }
    fun sent(data:JSONObject=prepared()):OperationStructureDrafts.Transition {
        val p=pending(data);val target=selection(data);val slot=data.getJSONObject("slot")
        return OperationStructureDrafts.claim(p.data,p.queue,submission,claim,grant(target,slot.getJSONObject("source"),slot.getJSONObject("choices")))
    }
    fun exactReceipt(data:JSONObject=prepared(),key:String=submission):JSONObject {
        val target=selection(data);val slot=data.getJSONObject("slot");val command=OperationStructureCommands.derive(target,slot.getJSONObject("values"));val result=receipt(command)
        val row=OperationStructureCommands.effects(target.target,slot.getJSONObject("values"),slot.getJSONObject("source"),slot.getJSONObject("choices"))
            .put("id",target.target.recordId?:id(20)).put("organization_id",org).put("version",target.version+1)
        if(target.mode==OperationStructureSources.CREATION)row.put("created_by",user).put("created_at","2026-12-23T11:00:00Z")
        row.put("updated_at",if(target.mode==OperationStructureSources.CREATION)row.getString("created_at") else "2026-12-23T11:01:00Z")
        result.put("submissionId",key).getJSONObject("result").put("record",row).put("planVersion",target.target.planVersion).put("revisionVersion",target.target.revisionVersion)
        if(target.operation==OperationStructureSources.ADD)result.getJSONObject("result").getJSONObject("dependency").getJSONObject("record").put("updated_at","2026-12-23T10:00:00Z")
        return result
    }
    fun stamps(data:JSONObject,archive:Boolean=false,active:String=menu):Map<String,String> {
        val selected=selection(data);val source=storage(selected,data.getString("menu"));val result=linkedMapOf(source to "b".repeat(64),queueKey(data.getString("menu")) to "c".repeat(64),moduleKey(selected.entity,active) to "d".repeat(64))
        if(active!=data.getString("menu"))result["editor:$owner:menu-history"]="f".repeat(64)
        if(archive)result["$source:archive:${LocalWork.digest(source+"\u0000"+EditorRecovery.fingerprint(data.getJSONObject("slot")))}"]=""
        return result
    }
    fun history(vararg generations:String)=JSONObject().put("format",1).put("owner",owner).put("menus",JSONArray(generations.toList()))
    fun observe(value:JSONObject)=ProtectedOriginals.Observation(copy(value),EditorRecovery.fingerprint(value))
}
