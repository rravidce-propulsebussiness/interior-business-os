package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Unsubmitted composers are encrypted local work, never entries in a send queue. */
internal object ChatDrafts {
    private const val MAX_DRAFTS = 80

    fun access(c:Context, owner:String, request:JSONObject):JSONObject = exchange(
        owner, request,
        allowed = { line -> ChatAccess.allowed(c,owner,line) },
        read = { key -> LocalWork.read(c,key) },
        write = { key, value -> LocalWork.save(c,key,value) }
    )

    // Keep validation independent of Android storage so failed writes, lost replies,
    // stale WebViews and revocation during I/O can be exercised without a provider.
    internal fun exchange(
        owner:String,
        request:JSONObject,
        allowed:(String)->Boolean,
        read:(String)->JSONObject,
        write:(String,JSONObject)->Unit
    ):JSONObject {
        val scope=request.getString("scope")
        val line=scope.takeLast(36)
        require(ChatAccess.matches(owner,scope) && allowed(line))
        val key="editor:whatsapp:$owner:$line"
        val saved=read(key)
        require(allowed(line))
        require(!saved.has("format") || saved.getInt("format")==1)
        val version=saved.optLong("version",0)
        val rows=saved.optJSONArray("rows") ?: JSONArray()
        require(rows.length()<=MAX_DRAFTS && version in 0..9007199254740990L)
        val action=request.getString("action")
        if(action=="composer_read") return JSONObject().put("ok",true).put("state",JSONObject()
            .put("version",version).put("selected",saved.optString("selected"))
            .put("rows",rows))
        require(action=="composer_save")
        val operation=request.getString("operation")
        require(NativeCallUiPolicy.validConnection(operation))
        val expected=request.getLong("version")
        val content=JSONObject(request.toString()).apply { remove("id") }
        val fingerprint=LocalWork.digest(content.toString())
        // Replaying a write whose acknowledgement was lost must be harmless.
        if(saved.optString("operation")==operation) {
            require(saved.optString("request")==fingerprint)
            return JSONObject().put("ok",true).put("version",version)
        }
        require(expected==version)
        val next=JSONObject(saved.toString())
        if(request.has("selected")) {
            val selected=request.getString("selected")
            require(selected.isEmpty() || NativeCallUiPolicy.validNumber(selected))
            next.put("selected",selected)
        }
        if(request.has("number")) {
            val number=request.getString("number")
            require(NativeCallUiPolicy.validNumber(number))
            val draft=validate(request.getJSONObject("draft"))
            val changed=JSONArray()
            for(i in 0 until rows.length()) {
                val row=rows.getJSONObject(i)
                if(row.getString("number")!=number)changed.put(row)
            }
            if(draft.getString("text").isNotEmpty() || !draft.isNull("quote") || !draft.isNull("attachment") || !draft.isNull("submission"))
                changed.put(draft.put("number",number))
            require(changed.length()<=MAX_DRAFTS)
            next.put("rows",changed)
        }
        require(request.has("selected") || request.has("number"))
        next.put("format",1).put("version",version+1).put("operation",operation)
            .put("request",fingerprint)
        require(allowed(line))
        write(key,next)
        // Access loss never deletes the encrypted draft. A later authorized read
        // can recover it, but this WebView must not receive the saved contents.
        require(allowed(line))
        return JSONObject().put("ok",true).put("version",version+1)
    }

    private fun validate(value:JSONObject):JSONObject {
        val text=value.getString("text")
        require(text.length<=4096)
        val quote=if(value.isNull("quote"))null else value.getJSONObject("quote").let {
            val id=it.getString("id")
            val direction=it.getString("direction")
            val type=it.getString("type")
            val body=it.getString("body")
            require(id.isNotBlank() && PhoneOutbox.validParent(id))
            require(direction in setOf("inbound","outbound") && type.length in 1..40 && body.length<=4096)
            JSONObject().put("id",id).put("direction",direction).put("type",type).put("body",body)
        }
        // This is a reminder to reattach a file, not a claim that its bytes were saved.
        val attachment=if(value.isNull("attachment"))null else value.getJSONObject("attachment").let {
            val name=it.getString("name")
            val type=it.getString("type")
            val size=it.getLong("size")
            require(name.length in 1..255 && type.length<=128 && size in 0..536870912L)
            JSONObject().put("name",name).put("type",type).put("size",size)
        }
        val submission=if(value.isNull("submission"))null else value.getString("submission").also {
            require(it.matches(Regex("[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}")))
        }
        return JSONObject().put("text",text).put("quote",quote ?: JSONObject.NULL)
            .put("attachment",attachment ?: JSONObject.NULL).put("submission",submission ?: JSONObject.NULL)
    }
}
