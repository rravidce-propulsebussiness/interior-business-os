package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** Foreground and background use the same encrypted, versioned queue. The
 * durable claim precedes I/O, so a lost response cannot replay a creation. */
internal object DocumentSync {
    @Volatile var visible=false
    private val supported=setOf("boq","cutlist","defaults","quote","sft","crm")
    fun ready(row:JSONObject)=row.optString("state")=="pending" &&
        row.optString("kind") in supported && !row.has("file") && row.has("input")
    fun hasPending(rows:JSONArray)=(0 until rows.length()).any { ready(rows.getJSONObject(it)) }

    fun resolve(row:JSONObject,result:JSONObject){
        val kind=row.getString("kind")
        val input=row.getJSONObject("input")
        val remote=when(kind){
            "quote" -> result.optString("revisionId")
            "sft" -> input.optString("id")
            "defaults","crm" -> row.optString("key")
            else -> result.optString("id")
        }
        row.remove("claim")
        if(!result.optBoolean("ok") || remote.isBlank() || remote=="null"){
            row.put("state","review").put("error",result.optString("message").ifBlank {
                "Sync unconfirmed. Check the online record before retrying."
            })
            return
        }
        row.put("remote",remote)
        if(kind=="quote" && row.optJSONObject("estimate")!=null){
            row.put("kind","sft").put("state","pending").put("input",
                JSONObject().put("id",remote).put("version",1).put("input",row.remove("estimate")))
        }else{
            row.put("state","done").put("input",JSONObject().put("id",remote)
                .put("version",result.optInt("version",input.optInt("version")+1)))
        }
    }

    fun drain(c:Context,active:()->Boolean):Boolean {
        if(visible || !SavedWebsite.connected(c))return false
        val owner=ChatFiles.scope(c)
        val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
        val menu=prefs.getString("menu",null)?:return false
        val key="editor:$owner:$menu"
        fun current()=owner.length==73 && owner==ChatFiles.scope(c) && menu==prefs.getString("menu",null)
        fun mutate(block:(JSONArray)->Boolean) = LocalWork.io.submit<Boolean> {
            if(!current())return@submit false
            val store=LocalWork.read(c,key)
            val rows=store.optJSONArray("rows")?:return@submit false
            if(!block(rows)||!current())return@submit false
            LocalWork.save(c,key,store.put("version",store.optLong("version")+1))
            true
        }.get()
        val api=NativeCallApi(c,"")
        var changed=false
        try{
            repeat(20){
                if(!active() || visible || !current() || !SavedWebsite.connected(c))return true
                val token=UUID.randomUUID().toString()
                var claim:JSONObject?=null
                if(!mutate { rows->
                    val row=(0 until rows.length()).map { rows.getJSONObject(it) }.firstOrNull(::ready)?:return@mutate false
                    if(visible || !active())return@mutate false
                    claim=row.put("state","sending").put("claim",token)
                    true
                })return false
                val row=checkNotNull(claim)
                val send=active() && current() && SavedWebsite.connected(c)
                val result=if(send)runCatching {
                    api.uploadDocument(owner,row.getString("kind"),row.getJSONObject("input"))
                }.getOrDefault(JSONObject()) else null
                if(!mutate { rows->
                    val entry=(0 until rows.length()).map { rows.getJSONObject(it) }
                        .find { it.optString("claim")==token && it.optString("state")=="sending" }?:return@mutate false
                    if(result==null){
                        entry.remove("claim")
                        entry.put("state","pending")
                    } else resolve(entry,result)
                    val done=(0 until rows.length()).filter{ rows.getJSONObject(it).optString("state")=="done" }
                    for(i in done.dropLast(10).asReversed())rows.remove(i)
                    true
                })return false
                if(result==null)return true
                if(result.optBoolean("ok"))changed=true else return true
            }
            return true
        }finally{
            if(changed && current() && SavedWebsite.connected(c)){
                val origin=c.getString(R.string.business_os_origin)
                SavedWebsite.visit(c,android.net.Uri.parse("$origin/dashboard"),
                    android.webkit.WebSettings.getDefaultUserAgent(c),true)
            }
        }
    }
}
