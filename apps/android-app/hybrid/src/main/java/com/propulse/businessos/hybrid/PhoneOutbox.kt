package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** The same durable queue is rendered in the website online and offline. */
internal object PhoneOutbox {
    private val parentPattern=Regex("[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}")
    fun validParent(id:String)=id.isEmpty() || parentPattern.matches(id)
    fun attachParent(data:JSONObject,id:String) {
        require(validParent(id))
        if(id.isNotEmpty())data.put("replyToId",id)
    }

    fun rows(queue:JSONArray,scope:String,line:String,to:String,inFlight:String):JSONArray {
        val result=JSONArray()
        for(i in 0 until queue.length()) {
            val item=queue.getJSONObject(i)
            if(item.optString("scope")!=scope || item.optString("line")!=line || item.optString("to")!=to)continue
            val id=item.getString("id")
            val state=when {
                id==inFlight -> "sending"
                item.optBoolean("check") -> "uncertain"
                else -> "queued"
            }
            result.put(JSONObject().put("id",id).put("type","text").put("direction","outbound")
                .put("body",item.getString("body")).put("status",state)
                .apply { attachParent(this,item.optString("replyToId")) }
                .put("provider_id","").put("error_code",if(state=="uncertain")"DELIVERY_UNCONFIRMED" else "")
                .put("occurred_at",java.time.Instant.ofEpochMilli(item.getLong("created")).toString()))
        }
        return result
    }
}
