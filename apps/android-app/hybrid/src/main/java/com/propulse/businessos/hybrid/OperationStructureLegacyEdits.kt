package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONObject
import org.json.JSONTokener

/** Global edits have real owner/key/token provenance and no source menu. Keep
 * them in that store, with read-only inspection under current entity authority. */
internal object OperationStructureLegacyEdits {
    data class Original(val key:String,val owner:String,val kind:String,val id:String,val token:String,val payload:String,val input:JSONObject,val raw:JSONObject) {
        val entity get()=OperationStructureSources.entity(kind.removePrefix("cmd_op_"))
        val stamp get()=EditorRecovery.fingerprint(raw)
    }
    fun original(owner:String,key:String,value:JSONObject):Original {
        require(OperationStructureSources.owner(owner));val body=value.getJSONObject("body");val kind=body.getString("kind");val id=body.getString("id")
        require(body.getString("scope")==owner && OperationStructureCommands.legacyEdit(kind) && OperationStructureSources.uuid(id) && key=="$owner:$kind:$id" && OperationStructureSources.uuid(value.optString("token")))
        val fields=body.getJSONObject("fields");require(OperationStructureSources.fields(fields)==setOf("payload"));val raw=fields.getString("payload");require(raw.toByteArray(Charsets.UTF_8).size<=640000)
        val parser=JSONTokener(raw);val payload=parser.nextValue();require(payload is JSONObject && parser.nextClean()==0.toChar() && OperationStructureSources.fields(payload)==setOf("action","input") && payload.getString("action")==kind.removePrefix("cmd_op_"))
        val input=payload.getJSONObject("input");require(OperationStructureLegacyOriginals.recordInput(payload.getString("action"),input))
        return Original(key,owner,kind,id,value.getString("token"),raw,JSONObject(input.toString()),JSONObject(value.toString()))
    }
    fun matches(original:Original,header:JSONObject,project:String):Boolean=runCatching {
        val hint=original.input.optString("project_id").takeIf(OperationStructureSources::rawUuid)?.lowercase()
        if(hint!=null)return hint==project
        val id=original.input.optString("id").takeIf(OperationStructureSources::rawUuid)?.lowercase()?:return false
        val sources=OperationStructureSources.inventory(header.getJSONArray("operationStructureMembers"),false,true)
        (0 until sources.length()).count {sources.getJSONObject(it).getString("entity")==original.entity && sources.getJSONObject(it).getJSONObject("target").optString("recordId")==id}==1
    }.getOrDefault(false)
    data class Inspection(val owner:String,val menu:String,val session:String,val original:Original,val project:String,val expected:Map<String,String>,val expires:Long)
    fun inspect(c:Context,owner:String,key:String):Inspection {
        require(ModuleRuntime.enabled(c) && owner==ChatFiles.scope(c));val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null)?:error("Workspace unavailable")
        require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val original=original(owner,key,LocalWork.read(c,"edits").getJSONObject(key));val entity=original.entity
        val header=LocalWork.header(c,"editor:$owner:$menu:quotation-options:module:${OperationStructureWorkspaces.directory(entity)}")
        val directory=OperationStructureWorkspaces.directoryMembers(header,owner,entity,System.currentTimeMillis())
        val retained=OperationStructureWorkspaces.retainedProjects(owner,menu,entity,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}
        val hinted=original.input.optString("project_id").takeIf(OperationStructureSources::rawUuid)?.lowercase()
        val candidates=(directory+retained+listOfNotNull(hinted)).distinct();require(candidates.size<=1000)
        val authorized=candidates.mapNotNull {project->runCatching {val access=OperationStructureSources.readProject(c,owner,menu,entity,project);require(matches(original,access.header,project));project to access}.getOrNull()}
        val (project,access)=authorized.singleOrNull()?:error("The original is retained. Its project cannot currently be proved; refresh the structure workspace to inspect it.")
        return Inspection(owner,menu,session,original,project,access.expected,access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)).also {require(current(c,it))}
    }
    fun current(c:Context,proof:Inspection):Boolean=runCatching {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,proof.owner,proof.menu) && LocalWork.session(c)==proof.session && System.currentTimeMillis()<proof.expires)
        require(EditorRecovery.fingerprint(LocalWork.read(c,"edits").getJSONObject(proof.original.key))==proof.original.stamp)
        val access=OperationStructureSources.readProject(c,proof.owner,proof.menu,proof.original.entity,proof.project)
        access.expected==proof.expected && matches(proof.original,access.header,proof.project)
    }.getOrDefault(false)
}
