package com.propulse.businessos.hybrid

import android.content.Context

/** Consent is local to this installation, user and company. Never infer it
 * from connectivity, a new token, a menu grant or another user's choice. */
internal object PhoneSync {
    private fun prefs(c:Context)=c.getSharedPreferences("phone_sync",Context.MODE_PRIVATE)
    private fun key(owner:String)=LocalWork.digest("sync:$owner")
    fun enabled(c:Context,owner:String=ChatFiles.scope(c))=
        owner.length==73 && prefs(c).getBoolean(key(owner),false)
    fun paused(c:Context):Boolean {
        val owner=ChatFiles.scope(c)
        return owner.isNotEmpty() && !enabled(c,owner)
    }
    fun chosen(c:Context,owner:String)=prefs(c).contains(key(owner))
    fun set(c:Context,owner:String,value:Boolean):Boolean {
        if(owner.length!=73 || owner!=ChatFiles.scope(c))return false
        return prefs(c).edit().putBoolean(key(owner),value).commit()
    }
    fun requireEnabled(c:Context){
        if(!enabled(c))throw java.net.ConnectException("Sync is off on this phone.")
    }
}
