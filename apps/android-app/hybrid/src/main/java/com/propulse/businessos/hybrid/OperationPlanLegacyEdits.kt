package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject

/** The old global edit store has no menu provenance. Its real owner/key/token
 * stay intact; only an independently current source can prove project access. */
internal object OperationPlanLegacyEdits {
    data class Original(val key:String,val owner:String,val kind:String,val id:String,val token:String,val payload:String,val input:JSONObject,val raw:JSONObject) {
        val stamp get()=EditorRecovery.fingerprint(raw)
    }
    fun original(owner:String,key:String,value:JSONObject):Original {
        require(owner.length==73 && OperationPlanSources.uuid(owner.substringBefore(':')) && OperationPlanSources.uuid(owner.substringAfter(':')))
        val body=value.getJSONObject("body");val kind=body.getString("kind");val id=body.getString("id")
        require(body.getString("scope")==owner && OperationPlanCommands.legacyEdit(kind) && OperationPlanSources.uuid(id) && key=="$owner:$kind:$id" && OperationPlanSources.uuid(value.optString("token")))
        val fields=body.getJSONObject("fields");require(OperationPlanSources.fields(fields)==setOf("payload"))
        val raw=fields.getString("payload");require(raw.toByteArray(Charsets.UTF_8).size<=640000)
        val payload=JSONObject(raw);require(OperationPlanSources.fields(payload)==setOf("action","input") && payload.getString("action")==kind.removePrefix("cmd_op_"))
        val input=payload.getJSONObject("input")
        require(OperationPlanLegacyOriginals.recordInput(kind.removePrefix("cmd_op_"),input))
        return Original(key,owner,kind,id,value.getString("token"),raw,JSONObject(input.toString()),JSONObject(value.toString()))
    }
    fun matches(original:Original,header:JSONObject,project:String)=OperationPlanLegacyOriginals.matches(original.kind.removePrefix("cmd_op_"),original.input,header,project)
    data class Inspection(val owner:String,val menu:String,val session:String,val original:Original,val project:String,val expected:Map<String,String>,val expires:Long)
    fun inspect(c:Context,owner:String,key:String):Inspection {
        require(ModuleRuntime.enabled(c) && owner==ChatFiles.scope(c));val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null)?:error("Workspace unavailable")
        require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c)
        val original=original(owner,key,LocalWork.read(c,"edits").getJSONObject(key))
        val base="editor:$owner:$menu:quotation-options"
        val directory=LocalWork.header(c,"$base:module:${OperationPlanWorkspaces.DIRECTORY}")
        val directoryIds=OperationPlanWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())
        val retained=OperationPlanWorkspaces.retainedProjects(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}
        val hinted=original.input.optString("project_id").takeIf(OperationPlanSources::uuid)
        // A current register detail contributes a locator only. The dedicated
        // module below still proves its independent project/read authority.
        val registerHint=if(original.kind=="cmd_op_plan_create")null else runCatching {
            val uri=Uri.parse("/dashboard/operations/${if(original.kind in setOf("cmd_op_plan_revise","cmd_op_plan_status"))"execution_plans" else "execution_plan_revisions"}/${original.input.getString("id").lowercase()}")
            ModuleRuntime.read(c,uri,base)?.optJSONObject("props")?.optJSONObject("row")?.optString("project_id")?.takeIf(OperationPlanSources::uuid)
        }.getOrNull()
        val candidates=(directoryIds+retained+listOfNotNull(hinted,registerHint)).distinct();require(candidates.size<=1000)
        val authorized=candidates.mapNotNull {project->runCatching {
            val access=OperationPlanSources.readProject(c,owner,menu,project);require(matches(original,access.header,project));project to access
        }.getOrNull()}
        val (project,access)=authorized.singleOrNull()?:error("The original is retained. Its project cannot currently be proved; refresh the plan workspace to inspect it.")
        val proof=Inspection(owner,menu,session,original,project,access.expected,access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY))
        require(current(c,proof));return proof
    }
    fun current(c:Context,proof:Inspection):Boolean=runCatching {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,proof.owner,proof.menu) && LocalWork.session(c)==proof.session && System.currentTimeMillis()<proof.expires)
        require(EditorRecovery.fingerprint(LocalWork.read(c,"edits").getJSONObject(proof.original.key))==proof.original.stamp)
        val access=OperationPlanSources.readProject(c,proof.owner,proof.menu,proof.project)
        access.expected==proof.expected && matches(proof.original,access.header,proof.project)
    }.getOrDefault(false)
}
