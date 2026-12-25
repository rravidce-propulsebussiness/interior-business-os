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
        val owner = ChatFiles.scope(c)
        val session = LocalWork.session(c)
        fun current() = active() && owner == ChatFiles.scope(c) &&
            session == LocalWork.session(c) && PhoneSync.enabled(c, owner)
        if(!current())return false
        val snapshot=queue{LocalWork.queue(c)}
        if(snapshot.length()==0)return false
        val scope=NativeCallApi(c,"").editScope()
        if(scope != owner || !current())return false
        val blocked=mutableSetOf<String>()
        for(i in 0 until snapshot.length()){
            if(!current())return false
            val msg=snapshot.getJSONObject(i)
            val line=msg.getString("line")
            val to=msg.getString("to")
            val id=msg.getString("id")
            val key="$line:$to"
            if(msg.getString("scope")!=scope || key in blocked)continue
            if(!ChatAccess.allowed(c,owner,line) || msg.optBoolean("check")){blocked.add(key);continue}
            val expired=System.currentTimeMillis()-msg.getLong("created") !in 0L..86400000L
            val ready=queue {
                val rows=LocalWork.queue(c)
                val item=(0 until rows.length()).map{rows.getJSONObject(it)}.find{it.optString("id")==id}
                if(item==null || item.optBoolean("check") || !current() ||
                    item.optString("scope") != owner || item.optString("line") != line ||
                    item.optString("to") != to || item.optString("body") != msg.getString("body") ||
                    item.optString("replyToId") != msg.optString("replyToId"))false else {
                    item.put("check",true)
                    LocalWork.store(c,rows)
                    if(!expired)inFlight=id
                    !expired
                }
            }
            if(!ready){blocked.add(key);notifyChat?.invoke();continue}
            runCatching { notifyChat?.invoke() }
            val sent=runCatching { check(current() && ChatAccess.allowed(c,owner,line)); NativeCallApi(c,line).reply(to,msg.getString("body"),scope,msg.optString("replyToId")) }
            val safeRetry=sent.exceptionOrNull() is java.net.UnknownHostException || sent.exceptionOrNull() is java.net.ConnectException
            try{
                queue {
                    val rows=LocalWork.queue(c)
                    val idx=(0 until rows.length()).find{rows.getJSONObject(it).optString("id")==id}
                    if(idx!=null){
                        if(sent.getOrNull()==true)LocalWork.acknowledgeReply(c,rows,idx,msg)
                        else if(safeRetry){
                            rows.getJSONObject(idx).remove("check")
                            LocalWork.store(c,rows)
                        }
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
