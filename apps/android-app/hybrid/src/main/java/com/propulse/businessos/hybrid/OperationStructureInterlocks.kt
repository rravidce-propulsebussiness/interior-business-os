package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Shared physical-record/plan evidence. The scanner only reads proven original
 * sources in known owner menus; no original queue or raw preparation is changed. */
internal object OperationStructureInterlocks {
    sealed interface Focus {val project:String;val version:Long}
    data class Structure(val target:OperationStructureSources.Selection,val source:JSONObject?):Focus {override val project get()=target.projectId;override val version get()=target.version}
    data class Plan(val target:OperationPlanSources.Target,val source:JSONObject?):Focus {override val project get()=target.projectId;override val version get()=target.version}
    data class Operation(val entity:String,val id:String,override val project:String,override val version:Long):Focus
    private fun rows(value:JSONArray?)=(0 until (value?.length()?:0)).map {value!!.getJSONObject(it)}
    private fun matches(focus:Focus,source:OperationStructureSources.Selection,captured:JSONObject):Boolean=when(focus) {
        is Structure->false // Its own typed family has a separate exact lifecycle scan.
        is Plan->focus.project==source.projectId && if(focus.target.planId!=null)source.planId==focus.target.planId else captured.getJSONObject("plan").getString("contractId")==focus.target.contractId
        is Operation->focus.project==source.projectId && focus.entity==source.entity && (source.mode==OperationStructureSources.RECORD && source.recordId==focus.id || source.mode==OperationStructureSources.CREATION)
    }
    private fun planMatches(focus:Structure,target:OperationPlanSources.Target)=focus.project==target.projectId &&
        if(target.planId!=null)target.planId==focus.target.planId else focus.source?.getJSONObject("plan")?.getString("contractId")==target.contractId
    private fun structureAck(focus:Focus,receipt:JSONObject):Long {
        val result=receipt.getJSONObject("result")
        return when(focus) {
            is Structure->-1
            is Operation->if(result.getString("entity")==focus.entity && result.getString("id")==focus.id)result.getLong("version") else -1
            is Plan->{
                val snapshot=focus.source?.optJSONObject("review")
                val collection=when(result.getString("entity")) {"work_packages"->"work_packages";"project_milestones"->"milestones";else->"tasks"}
                val record=rows(snapshot?.optJSONArray(collection)).singleOrNull {it.getString("id")==result.getString("id")}
                if(record==null || record.getLong("version")<result.getLong("version"))focus.version else -1
            }
        }
    }
    private fun planAck(focus:Structure,receipt:JSONObject):Long {
        val result=receipt.getJSONObject("result");val target=focus.target.target
        return if(result.getString("planId")!=target.planId || result.getLong("planVersion")>target.planVersion ||
            !result.isNull("revisionId") && result.getString("revisionId")==target.revisionId && result.getLong("revisionVersion")>target.revisionVersion || result.optJSONObject("supersededRevision")?.optString("id")==target.revisionId)focus.version else -1
    }
    private fun legacyConflict(focus:Focus,row:JSONObject):Boolean {
        val top=row.optJSONObject("input")?:return true;val command=(if(row.optString("kind")=="operation")top else top.optJSONObject("values"))?:return true
        val input=command.optJSONObject("input")?:return true
        val project=top.optString("projectId").takeIf(OperationStructureSources::uuid)?:input.optString("project_id").takeIf(OperationStructureSources::rawUuid)?.lowercase()
        if(project!=null && project!=focus.project)return false
        return when(focus) {
            is Structure->{
                if(OperationPlanCommands.legacy(row)) {
                    val actions=listOf(command.optString("action"),command.optString("operation"))
                    if(actions.any {it in setOf(OperationPlanSources.REVISE,OperationPlanSources.STATUS)} && OperationPlanSources.rawUuid(input.optString("id")))input.getString("id").lowercase()==focus.target.planId
                    else if(OperationPlanSources.CREATE in actions && OperationPlanSources.rawUuid(input.optString("contract_id")))focus.source?.getJSONObject("plan")?.getString("contractId")==input.getString("contract_id").lowercase()
                    else true
                } else OperationCommands.target(row)?.let {it.entity==focus.target.entity && it.id.lowercase()==focus.target.target.recordId}?:true
            }
            is Plan->if(OperationStructureSources.rawUuid(input.optString("plan_id")) && focus.target.planId!=null)input.getString("plan_id").lowercase()==focus.target.planId else true
            is Operation->{
                val actions=listOf(command.optString("action"),command.optString("operation")).filter {it in OperationStructureSources.operations}
                actions.any {OperationStructureSources.entity(it)==focus.entity} && (!OperationStructureSources.rawUuid(input.optString("id")) || input.getString("id").lowercase()==focus.id)
            }
        }
    }
    fun legacy(owner:String,value:JSONObject):JSONObject {
        val selected=JSONObject();val fixed=setOf("cmd_task","cmd_op_site_note","cmd_op_task_progress","cmd_op_milestone_progress")
        for(key in value.keys().asSequence()) {
            val body=value.optJSONObject(key)?.optJSONObject("body");val kind=body?.optString("kind")
            if(body?.optString("scope")==owner && (kind in fixed || kind?.let(OperationPlanCommands::legacyEdit)==true || kind?.let(OperationStructureCommands::legacyEdit)==true) ||
                key.startsWith("$owner:cmd_op_plan_") || OperationStructureSources.operations.any {key.startsWith("$owner:cmd_op_$it:")})selected.put(key,value.get(key))
        }
        return selected
    }
    fun scan(owner:String,menu:String,focus:Focus,global:JSONObject,load:(String)->ProtectedOriginals.Observation):ProtectedOriginals.EvidenceScan {
        require(OperationStructureSources.owner(owner) && OperationStructureSources.generation(menu) && OperationStructureSources.uuid(focus.project))
        val expected=linkedMapOf<String,String>();var evidence=ProtectedOriginals.Evidence()
        fun observe(key:String):JSONObject {val result=load(key);require(expected[key]==null || expected[key]==result.stamp);expected[key]=result.stamp;return result.value}
        fun merge(pending:Boolean=false,version:Long=-1) {evidence=evidence.merge(ProtectedOriginals.Evidence(pending,version))}
        return try {
            val history=observe("editor:$owner:menu-history");val menus=ProtectedOriginals.menus(owner,history);require(menu in menus && menus.size<=64)
            for(originalMenu in menus) {
                val queue=observe(EditorRecovery.store(owner,originalMenu));val all=rows(queue.optJSONArray("rows"));require(all.size<=250 && all.map {it.getString("key")}.distinct().size==all.size)
                if(focus is Structure) {
                    val index=OperationPlanDrafts.sourceIndex(queue)
                    for(row in all)if(OperationPlanCommands.marked(row) && row.optJSONObject("input")?.optString("projectId")==focus.project)require(index.has(focus.project+":"+OperationPlanCommands.target(row).id))
                    for(key in index.keys().asSequence()) {
                        val locator=index.getJSONObject(key);if(locator.getString("projectId")!=focus.project)continue
                        val data=OperationPlanDrafts.document(owner,originalMenu,focus.project,locator.getString("sourceKey"),observe(OperationPlanDrafts.key(owner,originalMenu,focus.project,locator.getString("sourceKey"))))
                        OperationPlanDrafts.inspectOriginal(data,queue);val slot=OperationPlanDrafts.originalSlot(data)
                        if(slot!=null) {
                            val target=OperationPlanSources.target(slot.getJSONObject("target"));val submission=slot.optJSONObject("submission")
                            if(planMatches(focus,target) && submission!=null)if(submission.getString("phase")=="done")merge(version=planAck(focus,submission.getJSONObject("receipt"))) else merge(true)
                        }
                        data.optJSONObject("acknowledgement")?.let {proof->
                            val receipt=proof.getJSONObject("receipt");val input=JSONObject();for(field in listOf("operation","projectId","target","values"))input.put(field,receipt.get(field))
                            require(OperationPlanCommands.receipt(input,receipt.getString("submissionId"),receipt,proof.getJSONObject("source")))
                            val operation=receipt.getString("operation");val target=OperationPlanSources.selected(operation,focus.project,receipt.getJSONObject("target").getString(OperationPlanSources.identity(operation)),receipt.getJSONObject("target"))
                            if(planMatches(focus,target))merge(version=planAck(focus,receipt))
                        }
                    }
                    if(focus.target.mode==OperationStructureSources.RECORD && focus.target.entity in OperationWorkspaces.entities) {
                        for(action in OperationWorkspaces.actionsForEntity(focus.target.entity)) {
                            val key=OperationDrafts.key(owner,originalMenu,focus.target.recordId,action.action);val data=OperationDrafts.document(owner,originalMenu,focus.target.recordId,observe(key),action.action)
                            val other=OperationDrafts.originalEvidence(data,queue,focus.project)
                            merge(other.pending,if(other.acknowledgedVersion>focus.version)focus.version else -1)
                        }
                    }
                } else {
                    val index=OperationStructureDrafts.sourceIndex(queue)
                    for(row in all)if(OperationStructureCommands.marked(row) && row.optJSONObject("input")?.optString("projectId")==focus.project)require(index.has(focus.project+":"+OperationStructureCommands.target(row).id))
                    for(key in index.keys().asSequence()) {
                        val locator=index.getJSONObject(key);if(locator.getString("projectId")!=focus.project)continue
                        val data=OperationStructureDrafts.document(owner,originalMenu,focus.project,locator.getString("sourceKey"),observe(OperationStructureDrafts.key(owner,originalMenu,focus.project,locator.getString("sourceKey"))))
                        OperationStructureDrafts.inspectOriginal(data,queue);val slot=OperationStructureDrafts.originalSlot(data)
                        if(slot!=null) {
                            val target=OperationStructureSources.selection(slot.getJSONObject("target"));val captured=slot.getJSONObject("source");val submission=slot.optJSONObject("submission")
                            if(matches(focus,target,captured) && submission!=null) {
                                if(submission.getString("phase")=="done")merge(version=structureAck(focus,submission.getJSONObject("receipt")))
                                else {
                                    // A complete captured task inventory proves that this
                                    // existing task predates a separate new task preparation.
                                    val independent=focus is Operation && target.mode==OperationStructureSources.CREATION && rows(slot.getJSONObject("choices").optJSONArray(if(focus.entity=="project_tasks")"tasks" else "milestones")).any {it.getString("id")==focus.id && it.getString("planId")==target.planId}
                                    if(!independent)merge(true)
                                }
                            }
                        }
                        data.optJSONObject("acknowledgement")?.let {proof->
                            val receipt=proof.getJSONObject("receipt");val input=JSONObject();for(field in listOf("operation","projectId","target","values"))input.put(field,receipt.get(field))
                            require(OperationStructureCommands.receipt(owner,input,receipt.getString("submissionId"),receipt,proof.getJSONObject("source"),proof.getJSONObject("choices")))
                            val target=OperationStructureSources.selected(OperationStructureDrafts.identity(data),receipt.getJSONObject("target"))
                            if(matches(focus,target,proof.getJSONObject("source")))merge(version=structureAck(focus,receipt))
                        }
                    }
                }
                for(row in all) {
                    val isLegacy=if(focus is Structure)OperationPlanCommands.legacy(row) || row.optString("kind")=="record" && OperationCommands.target(row)!=null else OperationStructureCommands.legacy(row)
                    if(isLegacy && legacyConflict(focus,row))merge(true)
                }
            }
            val edits=legacy(owner,global);require(edits.length()<=250)
            for(key in edits.keys().asSequence()) {
                val value=edits.getJSONObject(key);val body=value.getJSONObject("body");val kind=body.getString("kind")
                val relevant=if(focus is Structure)!OperationStructureCommands.legacyEdit(kind) else OperationStructureCommands.legacyEdit(kind)
                if(!relevant)continue
                require(body.getString("scope")==owner && key=="$owner:$kind:${body.getString("id")}")
                val raw=body.getJSONObject("fields").getString("payload");require(raw.toByteArray().size<=640000);val command=JSONObject(raw)
                val payload=if(kind=="cmd_task")JSONObject().put("action",OperationWorkspaces.TASK_PROGRESS).put("input",command) else command
                if(legacyConflict(focus,JSONObject().put("kind","operation").put("input",payload)))merge(true)
            }
            ProtectedOriginals.EvidenceScan(evidence,expected)
        } catch(_:Exception) {ProtectedOriginals.EvidenceScan(evidence.merge(ProtectedOriginals.Evidence(pending=true)),expected)}
    }
    data class Guard(val owner:String,val menu:String,val session:String,val evidence:ProtectedOriginals.Evidence,val expected:Map<String,String>,val legacyStamp:String) {
        // The transaction verifies editor stamps before its own writes. Its
        // post-write guard must not reject the very queue it just committed.
        fun current(c:Context)=runCatching {EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session && legacyStamp==EditorRecovery.fingerprint(legacy(owner,LocalWork.read(c,"edits")))}.getOrDefault(false)
        fun unchanged(c:Context)=current(c) && expected.all {(key,stamp)->LocalWork.editorSnapshot(c,key).stamp==stamp}
    }
    fun read(c:Context,owner:String,menu:String,focus:Focus):Guard {
        require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val global=LocalWork.read(c,"edits")
        val scan=scan(owner,menu,focus,global) {key->LocalWork.editorSnapshot(c,key).let {ProtectedOriginals.Observation(it.value,it.stamp)}}
        return Guard(owner,menu,session,scan.evidence,scan.expected,EditorRecovery.fingerprint(legacy(owner,global))).also {require(it.unchanged(c))}
    }
}
