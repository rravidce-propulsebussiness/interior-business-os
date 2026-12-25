package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject

/** The old global edit store has no menu provenance. Its real owner/key/token
 * stay intact; only an independently current source can prove project access. */
internal object OperationHandoverLegacyEdits {
    data class Original(val key:String,val owner:String,val kind:String,val id:String,val token:String,val payload:String,val input:JSONObject,val raw:JSONObject) {
        val stamp get()=EditorRecovery.fingerprint(raw)
    }
    fun original(owner:String,key:String,value:JSONObject):Original {
        require(owner.length==73 && OperationHandoverSources.uuid(owner.substringBefore(':')) && OperationHandoverSources.uuid(owner.substringAfter(':')))
        val body=value.getJSONObject("body");val kind=body.getString("kind");val id=body.getString("id")
        require(body.getString("scope")==owner && OperationHandoverCommands.legacyEdit(kind) && OperationHandoverSources.uuid(id) && key=="$owner:$kind:$id" && OperationHandoverSources.uuid(value.optString("token")))
        val fields=body.getJSONObject("fields");require(OperationHandoverSources.fields(fields)==setOf("payload"))
        val raw=fields.getString("payload");require(raw.toByteArray(Charsets.UTF_8).size<=640000)
        val payload=JSONObject(raw);require(OperationHandoverSources.fields(payload)==setOf("action","input") && payload.getString("action")==kind.removePrefix("cmd_op_"))
        val input=payload.getJSONObject("input")
        if(kind=="cmd_op_handover_create")require(OperationHandoverSources.fields(input)==setOf("plan_id","template_id") && OperationHandoverSources.rawUuid(input.optString("plan_id")) && input.opt("template_id") is String && input.getString("template_id").length<=128)
        else require(OperationHandoverLegacyOriginals.recordInput(input))
        return Original(key,owner,kind,id,value.getString("token"),raw,JSONObject(input.toString()),JSONObject(value.toString()))
    }
    fun matches(original:Original,header:JSONObject,project:String):Boolean=runCatching {
        require(header.optString("operationHandoverProjectId")==project && header.getJSONObject("operationHandoverAccess").opt("complete")==true)
        val creations=OperationHandoverSources.inventory(header.getJSONArray("operationHandoverCreations"),true,true)
        val sources=OperationHandoverSources.inventory(header.getJSONArray("operationHandoverMembers"),false,true)
        val all=(0 until creations.length()).map {creations.getJSONObject(it)}+(0 until sources.length()).map {sources.getJSONObject(it)}
        val field=if(original.kind=="cmd_op_handover_create")"planId" else "handoverId"
        val id=original.input.getString(if(field=="planId")"plan_id" else "id").lowercase()
        all.count {it.getJSONObject("target").optString(field)==id}==1
    }.getOrDefault(false)
    data class Inspection(val owner:String,val menu:String,val session:String,val original:Original,val project:String,val expected:Map<String,String>,val expires:Long)
    fun inspect(c:Context,owner:String,key:String):Inspection {
        require(ModuleRuntime.enabled(c) && owner==ChatFiles.scope(c));val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null)?:error("Workspace unavailable")
        require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c)
        val original=original(owner,key,LocalWork.read(c,"edits").getJSONObject(key))
        val base="editor:$owner:$menu:quotation-options"
        val directory=LocalWork.header(c,"$base:module:${OperationHandoverWorkspaces.DIRECTORY}")
        val directoryIds=OperationHandoverWorkspaces.directoryMembers(directory,owner,System.currentTimeMillis())
        val retained=OperationHandoverWorkspaces.retainedProjects(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}
        val hinted=original.input.optString("project_id").takeIf(OperationHandoverSources::uuid)
        // A current register detail contributes a locator only. The dedicated
        // module below still proves its independent project/read authority.
        val registerHint=if(original.kind=="cmd_op_handover_create")null else runCatching {
            val uri=Uri.parse("/dashboard/operations/handover_records/${original.input.getString("id").lowercase()}")
            ModuleRuntime.read(c,uri,base)?.optJSONObject("props")?.optJSONObject("row")?.optString("project_id")?.takeIf(OperationHandoverSources::uuid)
        }.getOrNull()
        val candidates=(directoryIds+retained+listOfNotNull(hinted,registerHint)).distinct();require(candidates.size<=1000)
        val authorized=candidates.mapNotNull {project->runCatching {
            val access=OperationHandoverSources.readProject(c,owner,menu,project);require(matches(original,access.header,project));project to access
        }.getOrNull()}
        val (project,access)=authorized.singleOrNull()?:error("The original is retained. Its project cannot currently be proved; refresh the handover workspace to inspect it.")
        val proof=Inspection(owner,menu,session,original,project,access.expected,access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY))
        require(current(c,proof));return proof
    }
    fun current(c:Context,proof:Inspection):Boolean=runCatching {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,proof.owner,proof.menu) && LocalWork.session(c)==proof.session && System.currentTimeMillis()<proof.expires)
        require(EditorRecovery.fingerprint(LocalWork.read(c,"edits").getJSONObject(proof.original.key))==proof.original.stamp)
        val access=OperationHandoverSources.readProject(c,proof.owner,proof.menu,proof.project)
        access.expected==proof.expected && matches(proof.original,access.header,proof.project)
    }.getOrDefault(false)
}
