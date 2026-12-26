package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Fixed creation commands; never reinterpret an approval or an existing
 * record replacement as a new record. Native admission binds the exact input. */
internal object OperationCreation {
    private const val marker="operationCreation"
    private const val prefix="/dashboard/operations/command/"
    private val definitions=mapOf(
        "save_work_packages" to "work_packages",
        "save_project_tasks" to "project_tasks",
        "save_project_milestones" to "project_milestones",
        "request_create" to "material_issue_requests",
        "inspection_create" to "project_inspections",
        "handover_create" to "handover_records"
    )
    val entities=definitions.values.toSet()
    private fun keys(o:JSONObject)=o.keys().asSequence().toSet()
    private fun rows(a:JSONArray)=(0 until a.length()).map {a.getJSONObject(it)}
    private fun strings(a:JSONArray)=(0 until a.length()).map {a.getString(it)}
    fun route(uri:Uri):Pair<String,String>? {
        if(uri.encodedFragment!=null)return null
        val path=uri.encodedPath?:return null
        if(!path.startsWith(prefix))return null
        val action=path.removePrefix(prefix)
        val query=uri.encodedQuery?:return null
        if(!query.startsWith("project="))return null
        val project=query.removePrefix("project=")
        if(action !in definitions || !NativeCallUiPolicy.validConnection(project))return null
        return action to project.lowercase()
    }
    fun select(props:JSONObject,uri:Uri):JSONObject?=runCatching {
        val (action,project)=route(uri)?:return null
        val grants=props.getJSONObject("creationAccess").getJSONArray(project)
        require(action in strings(grants))
        val selected=rows(props.getJSONArray("details")).single {it.getString("id")==project}
        require(selected.getJSONObject("selected").getString("id")==project)
        val creation=selected.getJSONObject("creation")
        require(action in strings(creation.getJSONArray("actions")))
        val choices=creation.getJSONObject("choices")
        require(rows(choices.getJSONArray("projects")).single().getString("id")==project)
        JSONObject().put("creation",JSONObject().put("action",action).put("projectId",project)
            .put("choices",choices).put("initial",JSONObject().put("project_id",project)
                .put("weight","1").put("source_type","manual").put("scope_state","in_execution").put("priority","normal")))
    }.getOrNull()
    fun marked(row:JSONObject)=row.has(marker)
    fun supported(row:JSONObject)=row.optString("kind")=="record" &&
        row.optJSONObject("input")?.optString("section")=="operation_create"
    private fun input(row:JSONObject)=row.getJSONObject("input")
    private fun command(row:JSONObject)=input(row).getJSONObject("values")
    fun project(row:JSONObject)=input(row).getString("projectId")
    private fun action(row:JSONObject)=command(row).getString("action")
    fun lane(row:JSONObject):Pair<String,String>? =
        if(valid(row))project(row) to action(row) else null
    fun entity(row:JSONObject)=definitions[action(row)]
    fun valid(row:JSONObject):Boolean=runCatching {
        require(supported(row) && !row.has("file") && !row.has("recovery") &&
            NativeCallUiPolicy.validConnection(row.getString("key")) &&
            NativeCallUiPolicy.validConnection(project(row)))
        require(keys(input(row))==setOf("section","projectId","values") &&
            keys(command(row))==setOf("action","input") && entity(row)!=null)
        val fields=command(row).getJSONObject("input")
        require(!fields.has("id") && !fields.has("version") &&
            input(row).toString().toByteArray(Charsets.UTF_8).size<=14000)
        if(action(row)=="handover_create")require(NativeCallUiPolicy.validConnection(fields.getString("plan_id")))
        else require(fields.getString("project_id")==project(row))
        true
    }.getOrDefault(false)
    fun allowed(header:JSONObject,row:JSONObject):Boolean=runCatching {
        valid(row) && action(row) in strings(header.getJSONObject("creationAccess").getJSONArray(project(row)))
    }.getOrDefault(false)
    private fun digest(row:JSONObject)=EditorRecovery.fingerprint(JSONObject()
        .put("key",row.getString("key")).put("input",input(row)))
    private fun approved(row:JSONObject)=valid(row) && row.optString(marker)==digest(row)
    fun original(row:JSONObject)=approved(row)
    fun ready(row:JSONObject)=valid(row) && action(row) !in setOf("request_create","handover_create")+OperationStructureSources.operations+OperationInspectionSources.operations && row.optString("state")=="pending" && approved(row)
    fun dispatchable(row:JSONObject,claim:String)=valid(row) && action(row) !in setOf("request_create","handover_create")+OperationStructureSources.operations+OperationInspectionSources.operations && row.optString("state")=="sending" &&
        NativeCallUiPolicy.validConnection(claim) && row.optString("claim")==claim && approved(row)
    fun acknowledged(row:JSONObject,result:JSONObject)=valid(row) && result.opt("ok")==true &&
        result.optString("action")==action(row) && result.optString("entity")==entity(row) &&
        result.optString("projectId")==project(row) && NativeCallUiPolicy.validConnection(result.optString("id"))
    fun resolve(row:JSONObject,result:JSONObject) {
        require(marked(row) && approved(row))
        row.remove("claim")
        if(acknowledged(row,result))row.put("remote",result.getString("id")).put("state","done")
        else row.put("state","review").put("error","Creation unconfirmed. Check the company register; the original will not replay.")
    }
    fun admit(prior:JSONArray,next:JSONArray,bundled:Boolean,allowed:(JSONObject)->Boolean) {
        val old=rows(prior).associateBy {it.getString("key")}
        val proposed=rows(next).associateBy {it.getString("key")}
        for(before in old.values.filter(::marked)){
            val after=proposed[before.getString("key")]
            if(after==null)require(before.optString("state")=="done") {"The original creation remains retained for confirmation."}
            else require(EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(after)) {"The submitted creation cannot be changed."}
        }
        for(row in proposed.values){
            val before=old[row.getString("key")]
            if(OperationInspectionCommands.legacy(row) || OperationStructureCommands.legacy(row) || OperationRequestCommands.legacy(row) || OperationHandoverCommands.legacy(row)) {
                require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {"Requests and handovers use their retained preparation. The legacy original remains read-only."}
                continue
            }
            if(marked(row)){
                require(before!=null && marked(before)) {"Use the original saved creation."}
                continue
            }
            if(!supported(row))continue
            require(bundled && valid(row) && row.optString("state")=="pending" && before==null && allowed(row)) {
                "Current project creation access is required."
            }
            // Distinct pending creations are normal on an offline jobsite.
            // An uncertain earlier write blocks the entire matching lane.
            require((old.values+proposed.values).none {
                it.getString("key")!=row.getString("key") && lane(it)==lane(row) &&
                    (it.optString("state") in setOf("sending","review") ||
                        it.optString("state")=="pending" &&
                        EditorRecovery.fingerprint(input(it))==EditorRecovery.fingerprint(input(row)))
            }) {"Review the earlier creation before starting another."}
            row.put(marker,digest(row))
        }
    }
}
