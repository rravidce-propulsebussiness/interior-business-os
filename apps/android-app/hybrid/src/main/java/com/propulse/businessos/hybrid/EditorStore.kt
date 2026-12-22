package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONObject

/** All requests are serialized on LocalWork.io. Compare-and-swap protects
 * pending documents against a stale WebView and simultaneous sync attempts. */
internal object EditorStore {
    fun handle(c:Context,scope:String,raw:String):String {
        val result=JSONObject()
        return runCatching {
            require(raw.length<=6*1024*1024)
            val request=JSONObject(raw)
            result.put("id",request.getString("id").take(64))
            require(scope.length==73 && request.getString("owner")==scope && ChatFiles.scope(c)==scope)
            val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
            val menu=prefs.getString("menu",null)
            require(!menu.isNullOrBlank())
            val key="editor:$scope:$menu"
            val stored=LocalWork.read(c,key)
            val version=stored.optLong("version",0)
            if(request.has("contactDraft")){
                val draft=request.getJSONObject("contactDraft")
                require(draft.toString().length<=65536 && draft.getString("key").length==36)
                require(draft.has("leadId") && draft.has("industryKey") && draft.has("data"))
                require(ChatFiles.scope(c)==scope && prefs.getString("menu",null)==menu)
                val prior=stored.optJSONArray("rows")
                require(prior==null || (0 until prior.length()).none {
                    prior.getJSONObject(it).optString("key")==draft.getString("key")
                })
                LocalWork.save(c,key,stored.put("contactDraft",draft))
            }else if(request.has("part")){
                EditorFiles.handle(c,key,stored,request,result)
            }else if(request.has("rows")){
                val rows=request.getJSONArray("rows")
                require(rows.length()<=250 && request.getLong("version")==version)
                require(ChatFiles.scope(c)==scope && prefs.getString("menu",null)==menu)
                EditorFiles.validate(c,key,rows)
                val draftKey=stored.optJSONObject("contactDraft")?.optString("key")
                if(draftKey!=null && (0 until rows.length()).any { rows.getJSONObject(it).optString("key")==draftKey })
                    stored.remove("contactDraft")
                LocalWork.save(c,key,stored.put("version",version+1).put("rows",rows))
                runCatching { EditorFiles.collect(c,key,stored.optJSONArray("rows"),rows) }
                if(runCatching { DocumentSync.hasPending(rows) }.getOrDefault(false))runCatching { Edits.schedule(c) }
                result.put("version",version+1)
            }else{
                result.put("version",version).put("rows",stored.optJSONArray("rows")?:org.json.JSONArray())
            }
            result.put("ok",true).toString()
        }.getOrElse { result.put("ok",false).toString() }
    }
}
