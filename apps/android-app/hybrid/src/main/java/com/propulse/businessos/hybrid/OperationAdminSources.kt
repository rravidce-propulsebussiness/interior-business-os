package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Administration reads are independent of broad directory/menu permission. */
internal object OperationAdminSources {
    const val PREFIX="operation-admin:"
    const val RECOVERY="operation-admin-saved"
    const val RECOVERY_PATH="/dashboard/operations/administration-saved"
    fun legacyEdit(kind:String)=actions.any {kind=="cmd_op_$it"}
    fun legacy(row:JSONObject):Boolean {
        if(row.optString("kind") !in setOf("record","operation"))return false;val input=row.optJSONObject("input")?:return false;val command=if(row.optString("kind")=="operation")input else input.optJSONObject("values")
        return (row.optString("kind")=="operation" || input.optString("section") in setOf("operations","operation_admin")) && (command?.optString("action") in actions || command?.optString("operation") in actions)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.filter(::legacy).associateBy {it.getString("key")}
        for(i in 0 until incoming.length()){val row=incoming.getJSONObject(i);if(legacy(row)||old.containsKey(row.optString("key")))require(old[row.optString("key")]?.let {exact(it,row)}==true){"Earlier administration originals remain read-only."}}
        val next=OperationWorkOrderCommands.merge(prior,incoming,allows,bundled);val present=(0 until next.length()).map {next.getJSONObject(it).optString("key")}.toSet();for((id,row) in old)if(id !in present)next.put(copy(row));require(next.length()<=250);return next
    }
    fun integer(value:Any?,minimum:Long=0,maximum:Long=2147483646):Long {require(value is Number);val n=value.toLong();require(value.toDouble().isFinite() && value.toDouble()==n.toDouble() && n in minimum..maximum);return n}
    private val hash=Regex("[a-f0-9]{64}")
    private val uuid=Regex("[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}")
    val actions=setOf("save_project_execution_members","save_inventory_locations","save_vendor_execution_profiles","save_inspection_templates","save_handover_templates")
    fun keys(o:JSONObject)=o.keys().asSequence().toSet()
    fun copy(o:JSONObject)=JSONObject(o.toString())
    fun validId(s:String)=uuid.matches(s)
    fun envelope(owner:String,command:JSONObject,submissionId:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && validId(owner.substringBefore(':')) && validId(owner.substringAfter(':')) && validId(submissionId))
        require(keys(command)==setOf("operation","projectId","target","values"))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"operation-admin-receipt" else "operation-admin").put("input",copy(command)).put("submissionId",submissionId)
    }
    fun exact(a:Any?,b:Any?):Boolean=OperationSnagSources.exact(a,b)
    data class Scope(val operation:String,val recordId:String?,val projectId:String?) {
        val module get()=PREFIX+operation+":"+(recordId?:"new")+":"+(projectId?:"company")
        fun json()=JSONObject().put("operation",operation).put("recordId",recordId?:JSONObject.NULL).put("projectId",projectId?:JSONObject.NULL)
    }
    fun scope(value:JSONObject):Scope {
        require(keys(value)==setOf("operation","recordId","projectId"));val op=value.getString("operation");require(op in actions)
        val record=if(value.isNull("recordId"))null else value.getString("recordId").also {require(validId(it))}
        val project=if(value.isNull("projectId"))null else value.getString("projectId").also {require(validId(it))}
        require(op=="save_project_execution_members" || project==null);require(op!="save_project_execution_members" || record==null || project!=null)
        return Scope(op,record,project)
    }
    fun module(name:String):Scope?=runCatching {
        if(!name.startsWith(PREFIX))return null;val p=name.removePrefix(PREFIX).split(':');require(p.size==3)
        scope(JSONObject().put("operation",p[0]).put("recordId",if(p[1]=="new")JSONObject.NULL else p[1]).put("projectId",if(p[2]=="company")JSONObject.NULL else p[2]))
    }.getOrNull()
    fun routeFamily(uri:Uri)=actions.any {uri.path=="/dashboard/operations/command/$it" || uri.path?.startsWith("/dashboard/operations/command/$it/")==true}
    fun route(uri:Uri):Scope?=runCatching {
        require(uri.encodedFragment==null);val op=actions.singleOrNull {uri.encodedPath=="/dashboard/operations/command/$it"}?:return null
        val q=linkedMapOf<String,String>();if(uri.encodedQuery!=null)for(part in uri.encodedQuery!!.split('&')){val p=part.split('=');require(p.size==2 && p[0] in setOf("id","project","draft") && p[0] !in q && validId(p[1]));q[p[0]]=p[1]}
        scope(JSONObject().put("operation",op).put("recordId",q["id"]?:JSONObject.NULL).put("projectId",q["project"]?:JSONObject.NULL))
    }.getOrNull()
    private fun booleanFields(op:String)=if(op=="save_inspection_templates")setOf("active","is_final","mandatory") else setOf("active")
    fun fields(op:String):Set<String> = when(op){
        "save_project_execution_members"->setOf("project_id","user_id","active")
        "save_inventory_locations"->setOf("name","kind","site_project_id","active","notes")
        "save_vendor_execution_profiles"->setOf("vendor_id","specialization","service_areas","active","notes")
        "save_inspection_templates"->setOf("name","kind","is_final","mandatory","active","checklist")
        "save_handover_templates"->setOf("name","active","checklist")
        else->error("Unknown administration action")
    }
    private fun rawText(v:Any?):Boolean=v is String && v.length<=60000
    fun raw(op:String,v:JSONObject):JSONObject {
        require(keys(v)==fields(op) && JsonUtf8.bytes(v).size<=128*1024)
        for(k in fields(op))when {
            k in booleanFields(op)->require(v.opt(k) is Boolean)
            k=="checklist"->{val a=v.getJSONArray(k);require(a.length()<=100);for(i in 0 until a.length()){val r=a.getJSONObject(i);require(keys(r)==setOf("key","label","required") && rawText(r.opt("key")) && rawText(r.opt("label")) && r.opt("required") is Boolean)}}
            else->require(rawText(v.opt(k)))
        };return copy(v)
    }
    fun target(v:JSONObject):JSONObject {require(keys(v)==setOf("recordId","version","source") && hash.matches(v.getString("source")));val id=if(v.isNull("recordId"))null else v.getString("recordId").also {require(validId(it))};val n=integer(v.opt("version"));require(n in 0..2147483646L && (id==null)==(n==0L));return copy(v)}
    fun context(v:JSONObject,owner:String,scope:Scope):JSONObject {
        require(keys(v)==setOf("organizationId","actorId","operation","projectId","target","record","choices","access"))
        require(owner==v.getString("actorId")+":"+v.getString("organizationId") && scope.operation==v.getString("operation") && exact(v.get("projectId"),scope.projectId?:JSONObject.NULL))
        val t=target(v.getJSONObject("target"));require(exact(t.get("recordId"),scope.recordId?:JSONObject.NULL));val r=v.optJSONObject("record");require((r==null)==(scope.recordId==null))
        if(r!=null)require(r.getString("id")==scope.recordId && integer(r.opt("version"))==integer(t.opt("version")) && r.getString("organization_id")==owner.substringAfter(':') && (scope.projectId==null||r.getString("project_id")==scope.projectId))
        val access=v.getJSONObject("access");require(keys(access)-"locationIdentityEditable"==setOf("schemaVersion","view","complete","submit") && (!access.has("locationIdentityEditable")||access.opt("locationIdentityEditable") is Boolean) && access.opt("schemaVersion")==1 && access.opt("view")==true && access.opt("complete")==true && access.opt("submit") is Boolean)
        val choices=v.getJSONObject("choices");require(keys(choices)==setOf("projects","members","vendors"));for(k in keys(choices)){val a=choices.getJSONArray(k);require(a.length()<=250);val seen=mutableSetOf<String>();for(i in 0 until a.length()){val q=a.getJSONObject(i);require(keys(q)==setOf("id","label") && validId(q.getString("id")) && seen.add(q.getString("id")) && rawText(q.opt("label")) && ProjectStageQcSources.unicode(q.getString("label")))}}
        require(JsonUtf8.bytes(v).size<=1024*1024);return copy(v)
    }
    fun seed(v:JSONObject):JSONObject {val op=v.getString("operation");val r=v.optJSONObject("record");val out=JSONObject();for(f in fields(op))out.put(f,when {
        r!=null && !r.isNull(f)->r.get(f)
        f=="project_id"->v.opt("projectId")?.takeUnless {it==JSONObject.NULL}?:""
        f in booleanFields(op)->f=="active"||f=="mandatory"
        f=="checklist"->JSONArray().put(JSONObject().put("key","").put("label","").put("required",false))
        else->""
    });return raw(op,out)}
    fun command(scope:Scope,context:JSONObject,values:JSONObject)=JSONObject().put("operation",scope.operation).put("projectId",scope.projectId?:JSONObject.NULL).put("target",target(context.getJSONObject("target"))).put("values",raw(scope.operation,values))
    fun receipt(owner:String,command:JSONObject,id:String,value:JSONObject):Boolean=runCatching {
        require(keys(value)==setOf("ok","organizationId","actorId","submissionId","operation","projectId","target","values","result"));require(value.opt("ok")==true && value.getString("actorId")+":"+value.getString("organizationId")==owner && value.getString("submissionId")==id && validId(id))
        for(k in setOf("operation","projectId","target","values"))require(exact(value.get(k),command.get(k)))
        val r=value.getJSONObject("result");require(keys(r)==setOf("entity","id","version","record") && r.getString("entity")==command.getString("operation").removePrefix("save_") && validId(r.getString("id")))
        val t=target(command.getJSONObject("target"));require(integer(r.opt("version"),1,2147483647)==integer(t.opt("version"))+1 && (t.isNull("recordId")||r.getString("id")==t.getString("recordId")))
        val record=r.getJSONObject("record");require(record.getString("id")==r.getString("id") && integer(record.opt("version"),1,2147483647)==integer(r.opt("version"),1,2147483647) && record.getString("organization_id")==owner.substringAfter(':'));val expected=input(command);for(key in keys(expected)-setOf("id","version"))require(exact(record.opt(key),expected.get(key)));require(JsonUtf8.bytes(value).size<=256*1024);true
    }.getOrDefault(false)
    fun jsonbBytes(value:Any?):Int=when(value){
        is JSONObject -> 2+keys(value).sumOf {JsonUtf8.quote(it).toByteArray(Charsets.UTF_8).size+2+jsonbBytes(value.get(it))}+maxOf(0,value.length()-1)*2
        is JSONArray -> 2+(0 until value.length()).sumOf {jsonbBytes(value.get(it))}+maxOf(0,value.length()-1)*2
        is String -> JsonUtf8.quote(value).toByteArray(Charsets.UTF_8).size
        null,JSONObject.NULL -> 4
        else -> value.toString().toByteArray(Charsets.UTF_8).size
    }
    fun input(command:JSONObject):JSONObject {
        require(keys(command)==setOf("operation","projectId","target","values"));val op=command.getString("operation");val values=raw(op,command.getJSONObject("values"));val t=target(command.getJSONObject("target"));val out=JSONObject()
        for(k in fields(op)){
            val v=values.get(k)
            if(v is String){require(ProjectStageQcSources.unicode(v) && v.codePointCount(0,v.length)<=10000 && !v.contains('\u0000'));if(k in setOf("project_id","user_id","vendor_id") || k=="site_project_id" && v.isNotEmpty())require(validId(v));if(k in setOf("name","kind"))require(v.trim().isNotEmpty());if(k=="name")require(v.trim().codePointCount(0,v.trim().length)<=200);out.put(k,if(k=="site_project_id"&&v.isEmpty())JSONObject.NULL else v)}
            else out.put(k,v)
        }
        if(op=="save_inventory_locations"){require(values.getString("kind") in setOf("central_store","warehouse","workshop","project_site","other"));require((values.getString("kind")=="project_site")==values.getString("site_project_id").isNotEmpty())}
        if(values.has("checklist")){val rows=values.getJSONArray("checklist");require(rows.length() in 1..100);val seen=mutableSetOf<String>();for(i in 0 until rows.length()){val row=rows.getJSONObject(i);val k=row.getString("key");val label=row.getString("label");require(ProjectStageQcSources.unicode(k) && ProjectStageQcSources.unicode(label) && Regex("[a-z][a-z0-9_]{0,63}").matches(k) && seen.add(k) && label.trim().isNotEmpty() && label.trim().codePointCount(0,label.trim().length)<=300 && !label.contains('\u0000'))}}
        if(!t.isNull("recordId"))out.put("id",t.getString("recordId")).put("version",integer(t.get("version")))
        require(op=="save_project_execution_members" || command.isNull("projectId"));if(op=="save_project_execution_members" && !command.isNull("projectId"))require(values.getString("project_id")==command.getString("projectId"))
        require(jsonbBytes(out)<=60000);return out
    }
    fun references(source:JSONObject,values:JSONObject) {
        if(source.getString("operation")=="save_inventory_locations" && source.optJSONObject("record")!=null && source.getJSONObject("access").opt("locationIdentityEditable")!=true){val r=source.getJSONObject("record");require(values.getString("kind")==r.getString("kind") && values.getString("site_project_id")==r.optString("site_project_id").takeUnless {it=="null"}.orEmpty()){ "The identity of a used inventory location cannot change." }}
        val fields=when(source.getString("operation")){"save_project_execution_members"->mapOf("project_id" to "projects","user_id" to "members");"save_inventory_locations"->mapOf("site_project_id" to "projects");"save_vendor_execution_profiles"->mapOf("vendor_id" to "vendors");else->emptyMap()}
        for((key,list) in fields)if(values.getString(key).isNotEmpty()){val choices=source.getJSONObject("choices").getJSONArray(list);require((0 until choices.length()).any {choices.getJSONObject(it).getString("id")==values.getString(key)})}
    }
    fun recovery(value:JSONObject,owner:String):JSONObject {
        require(keys(value)==setOf("organizationId","actorId","actions","projectIds","inventoryAll") && value.getString("actorId")+":"+value.getString("organizationId")==owner && value.opt("inventoryAll") is Boolean)
        val allowed=value.getJSONArray("actions");require(allowed.length()<=actions.size);val seen=mutableSetOf<String>();for(i in 0 until allowed.length())require(allowed.getString(i) in actions && seen.add(allowed.getString(i)))
        val projects=value.getJSONArray("projectIds");require(projects.length()<=5000);val ids=mutableSetOf<String>();for(i in 0 until projects.length())require(validId(projects.getString(i))&&ids.add(projects.getString(i)));return copy(value)
    }
    fun canRecover(access:JSONObject,original:JSONObject):Boolean=runCatching {
        val scope=scope(original.getJSONObject("scope"));val actions=access.getJSONArray("actions");require((0 until actions.length()).any {actions.getString(it)==scope.operation})
        val projects=access.getJSONArray("projectIds");fun project(id:String?)=id!=null && (0 until projects.length()).any {projects.getString(it)==id}
        if(scope.operation=="save_project_execution_members")require(project(scope.projectId?:original.getJSONObject("values").optString("project_id").takeIf {validId(it)}) || scope.recordId==null && original.getJSONObject("values").optString("project_id").isEmpty())
        if(scope.operation=="save_inventory_locations" && !access.getBoolean("inventoryAll")) {
            val record=original.getJSONObject("source").optJSONObject("record");val selected=original.getJSONObject("values").optString("site_project_id");require(project(record?.optString("site_project_id").takeUnless {it=="null"||it.isNullOrEmpty()}) || record==null && project(selected))
        };true
    }.getOrDefault(false)
    data class Read(val context:JSONObject,val key:String,val stamp:String,val session:String)
    fun readRecovery(c:Context,owner:String,menu:String):Read {
        require(EditorRecovery.current(c,owner,menu) && ModuleRuntime.enabled(c));val session=LocalWork.session(c);require(session.isNotEmpty());val key="editor:$owner:$menu:quotation-options:module:$RECOVERY";val snapshot=LocalWork.editorSnapshot(c,key);val d=snapshot.value
        require(d.optString("mobileScope")==owner && d.optString("module")==RECOVERY && hash.matches(d.optString("version")) && OfflineGrant.valid(d.optLong("verified"),d.optLong("leaseMs",OfflineGrant.DAY),System.currentTimeMillis()) && d.optLong("leaseMs",OfflineGrant.DAY)<=OfflineGrant.DAY)
        val access=recovery(d.getJSONObject("options").getJSONObject("props"),owner);require(EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session);return Read(access,key,snapshot.stamp,session)
    }
    fun read(c:Context,owner:String,menu:String,scope:Scope):Read {
        require(EditorRecovery.current(c,owner,menu) && ModuleRuntime.enabled(c));val session=LocalWork.session(c);require(session.isNotEmpty())
        val key="editor:$owner:$menu:quotation-options:module:${scope.module}";val snapshot=LocalWork.editorSnapshot(c,key);val d=snapshot.value
        require(d.optString("mobileScope")==owner && d.optString("module")==scope.module && hash.matches(d.optString("version")) && OfflineGrant.valid(d.optLong("verified"),d.optLong("leaseMs",OfflineGrant.DAY),System.currentTimeMillis()) && d.optLong("leaseMs",OfflineGrant.DAY)<=OfflineGrant.DAY)
        val source=context(d.getJSONObject("options").getJSONObject("props"),owner,scope)
        require(EditorRecovery.current(c,owner,menu) && LocalWork.session(c)==session)
        return Read(source,key,snapshot.stamp,session)
    }
}
