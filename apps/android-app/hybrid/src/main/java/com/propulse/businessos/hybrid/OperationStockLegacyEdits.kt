package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONObject
import org.json.JSONTokener

/** The original cmd_stock entry remains in its owner/key/token store. Its known
 * server idempotency key never becomes a retained typed stock receipt. */
internal object OperationStockLegacyEdits {
    data class Original(val key:String,val owner:String,val kind:String,val id:String,val token:String,val payload:String,val operation:String,val projectId:String?,val input:JSONObject,val raw:JSONObject) {
        val stamp get()=EditorRecovery.fingerprint(raw)
    }
    fun original(owner:String,key:String,value:JSONObject):Original {
        require(OperationStockSources.owner(owner));val body=value.getJSONObject("body");val kind=body.getString("kind");val id=body.getString("id")
        require(body.getString("scope")==owner && OperationStockCommands.legacyEdit(kind) && OperationStockSources.uuid(id) && key=="$owner:$kind:$id" && OperationStockSources.uuid(value.optString("token")))
        val fields=body.getJSONObject("fields");require(OperationStockSources.fields(fields)==setOf("payload"));val raw=fields.getString("payload");require(JsonUtf8.bytes(JSONObject().put("payload",raw)).size<=640000)
        val parser=JSONTokener(raw);val payload=parser.nextValue();require(payload is JSONObject && parser.nextClean()==0.toChar())
        val operation:String;val input:JSONObject
        if(kind=="cmd_stock") {
            require(OperationStockSources.fields(payload)==setOf("kind","operation","project_id","source_location_id","lot_id","quantity","reason","idempotency_key") && payload.optString("kind")=="stock")
            operation="stock_"+payload.getString("operation");require(operation in OperationStockSources.usageOperations && payload.getString("idempotency_key")==id)
            input=OperationStockSources.copy(payload).also {it.remove("kind");it.remove("operation")}
        } else {
            require(OperationStockSources.fields(payload)==setOf("action","input") && payload.getString("action")==kind.removePrefix("cmd_op_"));operation=payload.getString("action");input=payload.getJSONObject("input")
        }
        require(OperationStockLegacyOriginals.recordInput(operation,input))
        val project=if(input.has("project_id") && !input.isNull("project_id"))input.getString("project_id").lowercase() else null
        return Original(key,owner,kind,id,value.getString("token"),raw,operation,project,OperationStockSources.copy(input),OperationStockSources.copy(value))
    }
    data class Inspection(val owner:String,val menu:String,val session:String,val original:Original,val project:String?,val expected:Map<String,String>,val expires:Long)
    fun inspect(c:Context,owner:String,key:String):Inspection {
        require(ModuleRuntime.enabled(c) && owner==ChatFiles.scope(c));val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null)?:error("Workspace unavailable")
        require(EditorRecovery.current(c,owner,menu));val session=LocalWork.session(c);val original=original(owner,key,LocalWork.read(c,"edits").getJSONObject(key));val access=OperationStockSources.readScope(c,owner,menu,original.projectId)
        return Inspection(owner,menu,session,original,original.projectId,access.expected,access.header.getLong("verified")+access.header.optLong("leaseMs",OfflineGrant.DAY)).also {require(current(c,it))}
    }
    fun current(c:Context,proof:Inspection):Boolean=runCatching {
        require(ModuleRuntime.enabled(c) && EditorRecovery.current(c,proof.owner,proof.menu) && LocalWork.session(c)==proof.session && System.currentTimeMillis()<proof.expires)
        require(EditorRecovery.fingerprint(LocalWork.read(c,"edits").getJSONObject(proof.original.key))==proof.original.stamp)
        OperationStockSources.readScope(c,proof.owner,proof.menu,proof.project).expected==proof.expected
    }.getOrDefault(false)
}
