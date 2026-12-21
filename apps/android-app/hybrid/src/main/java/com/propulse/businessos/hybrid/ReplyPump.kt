package com.propulse.businessos.hybrid

import android.content.Context
import java.util.concurrent.Executors

/** Serialized sends. A record marked before the POST is never blindly replayed. */
internal object ReplyPump {
    val worker=Executors.newSingleThreadExecutor()
    @Volatile var notifyChat:(()->Unit)?=null
    @Volatile var inFlight=""
    fun kick(c:Context){
        val app=c.applicationContext
        worker.execute { runCatching { if(drain(app){true})LocalWork.schedule(app) } }
    }
    private fun <T> queue(block:()->T)=LocalWork.queueIO.submit(java.util.concurrent.Callable { block() }).get()
    fun drain(c:Context,active:()->Boolean):Boolean {
        if(!PhoneSync.enabled(c))return false
        val snapshot=queue{LocalWork.queue(c)}
        if(snapshot.length()==0)return false
        val scope=NativeCallApi(c,"").editScope()
        val blocked=mutableSetOf<String>()
        for(i in 0 until snapshot.length()){
            if(!active() || !PhoneSync.enabled(c))return true
            val msg=snapshot.getJSONObject(i)
            val line=msg.getString("line")
            val to=msg.getString("to")
            val id=msg.getString("id")
            val key="$line:$to"
            if(msg.getString("scope")!=scope || key in blocked)continue
            if(msg.optBoolean("check")){blocked.add(key);continue}
            val expired=System.currentTimeMillis()-msg.getLong("created") !in 0L..86400000L
            val ready=queue {
                val rows=LocalWork.queue(c)
                val item=(0 until rows.length()).map{rows.getJSONObject(it)}.find{it.optString("id")==id}
                if(item==null||item.optBoolean("check"))false else {
                    item.put("check",true)
                    LocalWork.store(c,rows)
                    !expired
                }
            }
            if(!ready){blocked.add(key);notifyChat?.invoke();continue}
            inFlight=id
            notifyChat?.invoke()
            val sent=runCatching { NativeCallApi(c,line).reply(to,msg.getString("body"),scope,msg.optString("replyToId")) }
            val safeRetry=sent.exceptionOrNull() is java.net.UnknownHostException || sent.exceptionOrNull() is java.net.ConnectException
            try{
                queue {
                    val rows=LocalWork.queue(c)
                    val idx=(0 until rows.length()).find{rows.getJSONObject(it).optString("id")==id}
                    if(idx!=null){
                        if(sent.getOrNull()==true)rows.remove(idx)
                        else if(safeRetry)rows.getJSONObject(idx).remove("check")
                        LocalWork.store(c,rows)
                    }
                }
            }finally{inFlight="";notifyChat?.invoke()}
            if(sent.getOrNull()==true)ChatSync.focus(c,scope,line,to,true)
            if(safeRetry)return true
            if(sent.getOrNull()!=true)blocked.add(key)
        }
        return false
    }
}
