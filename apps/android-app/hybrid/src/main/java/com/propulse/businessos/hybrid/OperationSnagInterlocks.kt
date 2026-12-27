package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Readiness-dependent transitions wait for proven snag outcomes across
 * every retained menu. Snag preparation itself never consumes a plan grant. */
internal object OperationSnagInterlocks {
    sealed interface Focus {val project:String;val version:Long}
    data class Snag(val target:OperationSnagSources.Selection,val source:JSONObject?):Focus {override val project get()=target.projectId;override val version get()=target.version}
    data class Plan(val target:OperationPlanSources.Target):Focus {override val project get()=target.projectId;override val version get()=target.version}
    data class Handover(val target:OperationHandoverSources.Target):Focus {override val project get()=target.projectId;override val version get()=target.version}
    private fun rows(v:JSONArray?)=(0 until (v?.length()?:0)).map {v!!.getJSONObject(it)}
    fun legacy(owner:String,global:JSONObject):JSONObject {val result=JSONObject();for(k in global.keys().asSequence()) {val body=global.optJSONObject(k)?.optJSONObject("body");val kind=body?.optString("kind");if(body?.optString("scope")==owner && kind!=null && (OperationSnagCommands.legacyEdit(kind)||OperationPlanCommands.legacyEdit(kind)||OperationHandoverCommands.legacyEdit(kind)) || k.startsWith("$owner:cmd_snag:") || (OperationSnagSources.operations+OperationPlanSources.operations+OperationHandoverSources.operations).any {k.startsWith("$owner:cmd_op_$it:")})result.put(k,global.get(k))};return result}
    private fun relevant(focus:Focus,op:String,values:JSONObject?):Boolean {
        if(focus !is Snag)return op in OperationSnagSources.operations
        if(op==OperationHandoverSources.APPROVE || op==OperationPlanSources.STATUS && (values==null || values.optString("status") in setOf("ready_for_handover","completed")))return true
        if(op !in OperationSnagSources.operations || op==OperationSnagSources.CREATE || focus.target.mode!=OperationSnagSources.RECORD)return false
        val record=values?.optString("id")?.takeIf(OperationSnagSources::rawUuid)?.lowercase()
        return record==null || record==focus.target.recordId
    }
    fun scan(owner:String,menu:String,focus:Focus,global:JSONObject,load:(String)->ProtectedOriginals.Observation):ProtectedOriginals.EvidenceScan {
        require(OperationSnagSources.owner(owner) && OperationSnagSources.generation(menu) && OperationSnagSources.uuid(focus.project));val expected=linkedMapOf<String,String>();var evidence=ProtectedOriginals.Evidence()
        fun observe(k:String):JSONObject {val found=load(k);require(expected[k]==null || expected[k]==found.stamp);expected[k]=found.stamp;return found.value}
        fun hold() {evidence=evidence.merge(ProtectedOriginals.Evidence(pending=true))}
        return try {
            val menus=ProtectedOriginals.menus(owner,observe("editor:$owner:menu-history"));require(menu in menus && menus.size<=64)
            for(originalMenu in menus) {val queue=observe(EditorRecovery.store(owner,originalMenu));val all=rows(queue.optJSONArray("rows"));require(all.size<=250 && all.map {it.getString("key")}.distinct().size==all.size)
                val refs=ProtectedOriginals.references(originalMenu,queue)
                for(row in all) {
                    val input=row.optJSONObject("input");val project=input?.optString("projectId");if(OperationSnagSources.uuid(project?:"") && project!=focus.project)continue
                    if(focus is Snag && (OperationPlanCommands.marked(row)||OperationHandoverCommands.marked(row)) || focus !is Snag && OperationSnagCommands.marked(row)) {
                        val found=when {OperationSnagCommands.marked(row)->ProtectedOriginals.Snag(originalMenu,OperationSnagCommands.target(row).identity);OperationPlanCommands.marked(row)->OperationPlanCommands.target(row).let {ProtectedOriginals.Plan(originalMenu,it.operation,it.projectId,it.recordId)};else->OperationHandoverCommands.target(row).let {ProtectedOriginals.Handover(originalMenu,it.operation,it.projectId,it.recordId)}};require(found in refs)
                    }
                    if(focus !is Snag && OperationSnagCommands.snag(row) && !OperationSnagCommands.marked(row) ||
                        focus is Snag && (OperationPlanCommands.plan(row) && !OperationPlanCommands.marked(row) || OperationHandoverCommands.handover(row) && !OperationHandoverCommands.marked(row)))hold()
                    val legacy=OperationSnagCommands.legacy(row) || focus is Snag && (OperationPlanCommands.legacy(row)||OperationHandoverCommands.legacy(row))
                    if(legacy) {val command=if(row.optString("kind")=="operation")input else input?.optJSONObject("values");val values=command?.optJSONObject("input");val nested=values?.optString("project_id")?.takeIf(OperationSnagSources::rawUuid)?.lowercase();if(nested==null || nested==focus.project) {val op=command?.optString("action")?.takeIf {it.isNotEmpty()}?:command?.optString("operation");if(op==null || relevant(focus,op,values))hold()}}
                }
                for(ref in refs) {
                    val applicable=when(ref) {is ProtectedOriginals.Snag->focus !is Snag && ref.projectId==focus.project;is ProtectedOriginals.Plan->focus is Snag && ref.projectId==focus.project && ref.operation==OperationPlanSources.STATUS;is ProtectedOriginals.Handover->focus is Snag && ref.projectId==focus.project && ref.operation==OperationHandoverSources.APPROVE;else->false};if(!applicable)continue
                    val data=ProtectedOriginals.document(owner,ref,observe(ProtectedOriginals.storage(owner,ref)));val shown=ProtectedOriginals.inspect(ref,data,queue);val values=shown.optJSONObject("values");val op=when(ref) {is ProtectedOriginals.Snag->ref.identity.operation;is ProtectedOriginals.Plan->ref.operation;is ProtectedOriginals.Handover->ref.operation;else->error("Not a readiness original")}
                    if(relevant(focus,op,values) && shown.getString("status") in setOf("pending","sending","review"))hold()
                }
            }
            val edits=legacy(owner,global);require(edits.length()<=250)
            for(k in edits.keys().asSequence()) {
                val value=edits.getJSONObject(k);val kind=value.getJSONObject("body").getString("kind")
                val operation=if(kind=="cmd_snag")OperationSnagSources.CREATE else kind.removePrefix("cmd_op_")
                val values=when {
                    OperationSnagCommands.legacyEdit(kind)->OperationSnagLegacyEdits.original(owner,k,value).input
                    OperationPlanCommands.legacyEdit(kind)->OperationPlanLegacyEdits.original(owner,k,value).input
                    OperationHandoverCommands.legacyEdit(kind)->OperationHandoverLegacyEdits.original(owner,k,value).input
                    else->error("Unknown legacy readiness provenance")
                }
                if(!relevant(focus,operation,values))continue
                val project=values.optString("project_id").takeIf(OperationSnagSources::rawUuid)?.lowercase()
                if(project==null || project==focus.project)hold()
            }
            ProtectedOriginals.EvidenceScan(evidence,expected)
        } catch(_:Exception) {ProtectedOriginals.EvidenceScan(evidence.merge(ProtectedOriginals.Evidence(pending=true)),expected)}
    }
    data class Guard(val owner:String,val menu:String,val session:String,val evidence:ProtectedOriginals.Evidence,val expected:Map<String,String>,val legacyStamp:String,val refreshStamp:String) {
        fun current(c:Context)=runCatching {EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session && legacyStamp==EditorRecovery.fingerprint(legacy(owner,LocalWork.read(c,"edits"))) && refreshStamp==EditorRecovery.fingerprint(OperationRefresh.snapshot(c,owner,"editor:$owner:$menu:quotation-options"))}.getOrDefault(false)
        fun unchanged(c:Context)=current(c) && expected.all {(k,s)->LocalWork.editorSnapshot(c,k).stamp==s}
    }
    fun read(c:Context,owner:String,menu:String,focus:Focus):Guard {require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val global=LocalWork.read(c,"edits");val scan=scan(owner,menu,focus,global) {k->LocalWork.editorSnapshot(c,k).let {ProtectedOriginals.Observation(it.value,it.stamp)}};val refresh=OperationRefresh.snapshot(c,owner,"editor:$owner:$menu:quotation-options");val module=when(focus) {is Snag->null;is Plan->OperationPlanWorkspaces.PREFIX+focus.project;is Handover->OperationHandoverWorkspaces.PREFIX+focus.project};val evidence=if(module!=null && OperationRefresh.token(refresh,module)!=null)scan.evidence.merge(ProtectedOriginals.Evidence(pending=true)) else scan.evidence;return Guard(owner,menu,session,evidence,scan.expected,EditorRecovery.fingerprint(legacy(owner,global)),EditorRecovery.fingerprint(refresh)).also {require(it.unchanged(c))}}
}
