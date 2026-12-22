package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Locators for retained editor generations, never permissions. This index
 * does not read, merge, resend or remove an older operation or attachment. */
internal object EditorLineage {
    private val hash=Regex("[0-9a-f]{64}")
    private val uuid="[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}"
    private val ownerPattern=Regex("$uuid:$uuid")
    private const val FORMAT=1
    fun preference(owner:String)="editor-menu-history:$owner"

    fun collect(owner:String,previous:String?,next:String,keys:Set<String>,remembered:Set<String>):Set<String> {
        require(ownerPattern.matches(owner) && hash.matches(next))
        val result=linkedSetOf<String>()
        for(value in remembered+listOfNotNull(previous,next))if(hash.matches(value))result.add(value)
        for(prefix in listOf("editors22:","library-count:","offline-release:")) {
            val start=prefix+owner+":"
            for(key in keys) {
                if(!key.startsWith(start))continue
                val value=key.removePrefix(start)
                val menu=value.removeSuffix(":pages")
                if(hash.matches(menu) && (value==menu || prefix=="editors22:"))result.add(menu)
            }
        }
        return result
    }

    fun extend(owner:String,prior:JSONObject,menus:Set<String>):JSONObject {
        require(ownerPattern.matches(owner) && menus.all(hash::matches))
        val retained=linkedSetOf<String>()
        if(prior.length()>0) {
            require(prior.getInt("format")==FORMAT && prior.getString("owner")==owner)
            val list=prior.getJSONArray("menus")
            for(i in 0 until list.length()) {
                val value=list.getString(i)
                require(hash.matches(value))
                retained.add(value)
            }
        }
        retained.addAll(menus)
        return JSONObject().put("format",FORMAT).put("owner",owner).put("menus",JSONArray(retained.toList()))
    }

    // Called only with the owner of an authenticated workspace response. The
    // scoped AAD keeps this metadata private even if another account becomes
    // active before the serialized disk write finishes.
    fun capture(c:Context,owner:String,menus:Set<String>) {
        val key="editor:$owner:menu-history"
        val old=LocalWork.read(c,key)
        val next=extend(owner,old,menus)
        if(next.toString()==old.toString())return
        LocalWork.save(c,key,next)
        val saved=LocalWork.read(c,key)
        check(saved.getString("owner")==owner && saved.getInt("format")==FORMAT &&
            saved.getJSONArray("menus").toString()==next.getJSONArray("menus").toString())
    }
}
