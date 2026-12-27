package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONObject
import org.json.JSONTokener

/** Global edits have real owner/key/token provenance and no source menu. Keep
 * them in that store, with read-only inspection under current entity authority. */
internal object OperationSnagLegacyEdits {
    data class Original(val key:String,val owner:String,val kind:String,val id:String,val token:String,val payload:String,val input:JSONObject,val raw:JSONObject) {
        val projectId get()=input.optString("project_id").takeIf(OperationSnagSources::rawUuid)?.lowercase()
        val stamp get()=EditorRecovery.fingerprint(raw)
    }
    fun original(owner:String,key:String,value:JSONObject):Original {
        require(OperationSnagSources.owner(owner));val body=value.getJSONObject("body");val kind=body.getString("kind");val id=body.getString("id")
        require(body.getString("scope")==owner && OperationSnagCommands.legacyEdit(kind) && OperationSnagSources.uuid(id) && key=="$owner:$kind:$id" && OperationSnagSources.uuid(value.optString("token")))
        val fields=body.getJSONObject("fields");require(OperationSnagSources.fields(fields)==setOf("payload"));val raw=fields.getString("payload");require(raw.toByteArray(Charsets.UTF_8).size<=640000)
        val parser=JSONTokener(raw);val payload=parser.nextValue();require(payload is JSONObject && parser.nextClean()==0.toChar())
        val input:JSONObject
        if(kind=="cmd_snag") {
            require(OperationSnagSources.fields(payload)==setOf("kind","project_id","title","description","priority") && payload.optString("kind")=="snag" && OperationSnagSources.rawUuid(payload.optString("project_id")))
            for(field in listOf("title","description","priority"))require(payload.opt(field) is String && payload.getString(field).length<=60000)
            input=payload
        } else {require(OperationSnagSources.fields(payload)==setOf("action","input") && payload.getString("action")==kind.removePrefix("cmd_op_"));input=payload.getJSONObject("input");require(OperationSnagLegacyOriginals.recordInput(payload.getString("action"),input))}
        return Original(key,owner,kind,id,value.getString("token"),raw,JSONObject(input.toString()),JSONObject(value.toString()))
    }
    fun matches(original:Original,header:JSONObject,project:String):Boolean=runCatching {
        require(header.optString("operationSnagProjectId")==project)
        val index=OperationSnagIndex.validate(header.getJSONObject("operationSnagIndex"))
        require(index.getString("projectId")==project)
        val hint=original.input.optString("project_id").takeIf(OperationSnagSources::rawUuid)?.lowercase()
        require(hint==null || hint==project)
        if(original.kind=="cmd_snag")return hint==project
        val id=original.input.optString("id").takeIf(OperationSnagSources::rawUuid)?.lowercase()?:return false
        require(index.getJSONObject("access").getBoolean("complete"))
        val sources=index.getJSONArray("records")
        (0 until sources.length()).count {sources.getJSONObject(it).getString("id")==id}==1
    }.getOrDefault(false)
    private fun proof(c:Context,owner:String,menu:String,original:Original,header:JSONObject,project:String):Map<String,String>? {
        require(OperationSnagSources.readable(header,owner,project,System.currentTimeMillis()))
        if(original.kind=="cmd_snag")return emptyMap<String,String>().takeIf {matches(original,header,project)}
        if(original.projectId!=null && original.projectId!=project)return null
        val current=matches(original,header,project)
        val retained=OperationSnagLegacyOriginals.retainedScope(owner,menu,original.input.getString("id").lowercase()) {key->LocalWork.editorSnapshot(c,key).let {ProtectedOriginals.Observation(it.value,it.stamp)}}
        require(retained.projects.isEmpty() || retained.projects==setOf(project)) {"Contradictory retained snag project evidence"}
        return retained.expected.takeIf {current || retained.projects==setOf(project)}
    }
    data class Snag(val owner:String,val menu:String,val session:String,val original:Original,val project:String,val expected:Map<String,String>,val expires:Long)
    fun inspect(c:Context,owner:String,key:String):Snag {
        require(ModuleRuntime.enabled(c) && owner==ChatFiles.scope(c));val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null)?:error("Workspace unavailable")
        require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val original=original(owner,key,LocalWork.read(c,"edits").getJSONObject(key))
        val header=LocalWork.header(c,"editor:$owner:$menu:quotation-options:module:${OperationSnagWorkspaces.DIRECTORY}")
        val directory=OperationSnagWorkspaces.directoryMembers(header,owner,System.currentTimeMillis())
        val retainedProjects=OperationSnagWorkspaces.retainedProjects(owner,menu,LocalWork.read(c,"editor:$owner:menu-history")) {LocalWork.editorSnapshot(c,it).value}
        val hinted=original.input.optString("project_id").takeIf(OperationSnagSources::rawUuid)?.lowercase()
        val candidates=(directory+retainedProjects+listOfNotNull(hinted)).distinct();require(candidates.size<=1000)
        val authorized=candidates.mapNotNull {project->runCatching {val access=OperationSnagSources.readProject(c,owner,menu,project);val retained=requireNotNull(proof(c,owner,menu,original,access.header,project));Triple(project,access,retained)}.getOrNull()}
        val (project,access,retained)=authorized.singleOrNull()?:error("The original is retained. Its project cannot currently be proved; refresh the snag workspace to inspect it.")
        return Snag(owner,menu,session,original,project,access.expected+retained,access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)).also {require(current(c,it))}
    }
    fun current(c:Context,proof:Snag):Boolean=runCatching {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,proof.owner,proof.menu) && LocalWork.session(c)==proof.session && System.currentTimeMillis()<proof.expires)
        require(EditorRecovery.fingerprint(LocalWork.read(c,"edits").getJSONObject(proof.original.key))==proof.original.stamp)
        val access=OperationSnagSources.readProject(c,proof.owner,proof.menu,proof.project)
        val retained=requireNotNull(proof(c,proof.owner,proof.menu,proof.original,access.header,proof.project))
        access.expected+retained==proof.expected && retained.all {(key,stamp)->LocalWork.editorSnapshot(c,key).stamp==stamp}
    }.getOrDefault(false)
}
