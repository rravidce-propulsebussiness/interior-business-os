package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray
import org.json.JSONObject

/** Store complete message bodies, keyed by verified identity and business line. */
internal object ChatHistory {
    private fun key(scope:String,line:String,number:String)="history:$scope:$line:$number"
    @Synchronized fun read(c:Context,scope:String,line:String,number:String):JSONObject {
        require(scope.length==73 && scope==ChatFiles.scope(c))
        return LocalWork.read(c,key(scope,line,number))
    }
    @Synchronized fun forget(c:Context,scope:String,line:String,number:String) {
        LocalWork.forget(c,key(scope,line,number))
    }
    @Synchronized fun merge(c:Context,scope:String,line:String,number:String,page:JSONObject,older:Boolean):JSONObject{
        require(scope==page.getString("mobileScope") && scope==ChatFiles.scope(c))
        val prior=read(c,scope,line,number)
        val saved=prior.optJSONArray("rows")?:JSONArray()
        val incoming=page.getJSONArray("rows")
        val index=linkedMapOf<String,JSONObject>()
        val chat=number.isNotEmpty()
        fun add(rows:JSONArray){
            for(i in 0 until rows.length()){
                val row=rows.getJSONObject(i)
                index[row.getString(if(chat)"id" else "wa_id")]=row
            }
        }
        if(chat){
            if(older){add(incoming);add(saved)}else{add(saved);add(incoming)}
        }else{
            if(older){add(saved);add(incoming)}else{add(incoming);add(saved)}
        }
        val out=JSONObject().put("mobileScope",scope).put("rows",JSONArray(index.values))
            .put("contact",page.optJSONObject("contact"))
        if(chat){
            out.put("stamp",page.optString("stamp",prior.optString("stamp")))
            val anchor=if(older||saved.length()==0)page.optString("older") else prior.optString("older")
            out.put("older",anchor)
        }else{
            out.put("page",maxOf(prior.optInt("page",1),page.optInt("page",1)))
            out.put("more",if(!older && prior.optInt("page")>1)prior.optBoolean("more") else incoming.length()==25)
        }
        if(out.toString()!=prior.toString())LocalWork.save(c,key(scope,line,number),out)
        return out
    }
}

/** Fill the device from the signed-in inbox without holding up first paint. */
internal object ChatSync {
    private val worker=java.util.concurrent.Executors.newSingleThreadExecutor()
    private val running=java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private val last=java.util.concurrent.ConcurrentHashMap<String,Long>()
    fun start(c:Context,scope:String,line:String){
        val key="$scope:$line"
        if(scope.length!=73 || line.isBlank() || !running.add(key))return
        worker.execute {
            try {
                val now=android.os.SystemClock.elapsedRealtime()
                if(now-(last[key]?:-120000L)<90000L)return@execute
                val api=NativeCallApi(c,line)
                val inbox=api.inbox("")
                if(inbox.optString("mobileScope")!=scope||ChatFiles.scope(c)!=scope)return@execute
                ChatHistory.merge(c,scope,line,"",inbox,false)
                val rows=inbox.getJSONArray("rows")
                for(i in 0 until rows.length()){
                    if(ChatFiles.scope(c)!=scope)return@execute
                    val from=rows.getJSONObject(i).optString("wa_id")
                    if(!from.matches(Regex("[1-9][0-9]{7,14}")))continue
                    val previous=ChatHistory.read(c,scope,line,from)
                    val contact=rows.getJSONObject(i)
                    val stamp=contact.optString("last_message_at")
                    if(stamp.isNotBlank()&&previous.optString("stamp")==stamp)continue
                    val history=api.inbox(from)
                    if(history.optString("mobileScope")!=scope)return@execute
                    ChatHistory.merge(c,scope,line,from,history.put("stamp",stamp),false)
                    val messages=history.getJSONArray("rows")
                    for(j in 0 until messages.length()){
                        val msg=messages.getJSONObject(j)
                        if(msg.optString("type")=="document" && msg.has("attachment"))
                            ChatFiles.fetch(c,scope,line,msg.getString("id"),msg.getString("attachment"),false){}
                    }
                }
                last[key]=now
            }catch(_:Exception){
                // A later sync resumes from each conversation already stored.
            }finally{running.remove(key)}
        }
    }
}
