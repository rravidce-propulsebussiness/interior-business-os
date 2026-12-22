package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** All requests are serialized on LocalWork.io. Compare-and-swap protects
 * pending documents against a stale WebView and simultaneous sync attempts. */
internal object EditorStore {
    fun handle(c:Context,scope:String,raw:String,page:Uri):String {
        val result=JSONObject()
        return runCatching {
            require(raw.length<=6*1024*1024)
            val request=JSONObject(raw)
            result.put("id",request.getString("id").take(64))
            require(scope.length==73 && request.getString("owner")==scope && ChatFiles.scope(c)==scope)
            val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
            val menu=prefs.getString("menu",null)
            require(!menu.isNullOrBlank())
            fun current()=ChatFiles.scope(c)==scope && prefs.getString("menu",null)==menu
            fun access():EditorAccess.Policy {
                require(current())
                return EditorAccess.policy(c,scope,menu).also { require(it.route(page)) }
            }
            val policy=access()
            val key="editor:$scope:$menu"
            val stored=LocalWork.read(c,key)
            val prior=stored.optJSONArray("rows")?:JSONArray()
            val version=stored.optLong("version",0)
            if(request.has("contactDraft")){
                require(policy.contact())
                val draft=request.getJSONObject("contactDraft")
                require(draft.toString().length<=65536 && draft.getString("key").length==36)
                require(draft.has("leadId") && draft.has("industryKey") && draft.has("data"))
                require((0 until prior.length()).none {
                    prior.getJSONObject(it).optString("key")==draft.getString("key")
                })
                require(access().contact())
                LocalWork.save(c,key,stored.put("contactDraft",draft))
            }else if(request.has("part")){
                val visible=EditorAccess.visible(prior,policy::allows)
                // Keep every attachment reference here so a visible editor
                // cannot append chunks to an expired row's existing file.
                EditorFiles.handle(c,key,stored,request,result) {
                    val active=access()
                    if(!request.has("data")) {
                        val id=request.getString("part")
                        require((0 until visible.length()).any { i->
                            val row=visible.getJSONObject(i)
                            val file=row.optJSONObject("file")
                            file!=null && file.optString("key",row.optString("key"))==id && active.allows(row)
                        })
                    }
                    current()
                }
            }else if(request.has("rows")){
                val rows=request.getJSONArray("rows")
                require(rows.length()<=250 && request.getLong("version")==version)
                EditorFiles.validate(c,key,rows)
                EditorAccess.merge(prior,rows,access()::allows)
                val draftKey=stored.optJSONObject("contactDraft")?.optString("key")
                if(draftKey!=null && (0 until rows.length()).any { rows.getJSONObject(it).optString("key")==draftKey })
                    stored.remove("contactDraft")
                // Recheck after attachment validation and immediately before
                // the transaction. A revoked or newly expired row stays saved.
                val next=EditorAccess.merge(prior,rows,access()::allows)
                require(next.toString().length<=6*1024*1024)
                LocalWork.save(c,key,stored.put("version",version+1).put("rows",next))
                runCatching { EditorFiles.collect(c,key,prior,next) }
                if(runCatching { DocumentSync.hasPending(next) }.getOrDefault(false))runCatching { Edits.schedule(c) }
                result.put("version",version+1)
            }else{
                result.put("version",version).put("rows",EditorAccess.visible(prior,access()::allows))
            }
            require(current())
            result.put("ok",true).toString()
        }.getOrElse { result.put("ok",false).toString() }
    }
}
