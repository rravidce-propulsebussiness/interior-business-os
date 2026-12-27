package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONObject
import java.util.UUID

/** Acknowledgements request a fresh server snapshot without extending or
 * deleting an offline grant. A newer acknowledgement survives an older read. */
internal object QuotationRefresh {
    private const val DIRECTORY="directory"
    private fun checked(value:JSONObject):JSONObject {
        require(value.length()<=5001)
        for(name in value.keys()) {
            require(name==DIRECTORY || NativeCallUiPolicy.validConnection(name))
            require(NativeCallUiPolicy.validConnection(value.getString(name)))
        }
        return value
    }
    fun record(value:JSONObject,id:String,token:String):JSONObject {
        require(NativeCallUiPolicy.validConnection(id) && NativeCallUiPolicy.validConnection(token))
        val next=JSONObject(checked(value).toString()).put(id,token).put(DIRECTORY,token)
        return checked(next)
    }
    fun token(value:JSONObject,module:String):String? {
        val name=if(module=="quotations")DIRECTORY else QuotationWorkspaces.id(module)?:return null
        return checked(value).optString(name).takeIf { it.isNotEmpty() }
    }
    fun revisions(value:JSONObject)=checked(value).keys().asSequence().filter {it!=DIRECTORY}.toList()
    fun complete(value:JSONObject,module:String,expected:String):JSONObject {
        val next=JSONObject(checked(value).toString())
        val name=if(module=="quotations")DIRECTORY else QuotationWorkspaces.id(module)?:return next
        if(next.optString(name)==expected)next.remove(name)
        return next
    }
    private fun current(c:Context,owner:String,base:String)=owner.length==73 &&
        owner==ChatFiles.scope(c) && base==QuotationRuntime.key(c)
    private fun key(base:String)="$base:quotation-refresh"
    @Synchronized fun changed(c:Context,owner:String,base:String,id:String) {
        if(!current(c,owner,base))return
        val next=record(LocalWork.read(c,key(base)),id,UUID.randomUUID().toString())
        if(current(c,owner,base))LocalWork.save(c,key(base),next)
    }
    @Synchronized fun snapshot(c:Context,owner:String,base:String):JSONObject =
        if(current(c,owner,base))checked(LocalWork.read(c,key(base))) else JSONObject()
    @Synchronized fun acknowledge(c:Context,owner:String,base:String,module:String,expected:String?) {
        if(expected==null || !current(c,owner,base))return
        val prior=LocalWork.read(c,key(base))
        val next=complete(prior,module,expected)
        if(next.length()!=prior.length() && current(c,owner,base))LocalWork.save(c,key(base),next)
    }
}
