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
    @Synchronized fun page(c:Context, scope:String, line:String, number:String, offset:Int, limit:Int):JSONObject {
        require(limit in 1..200 && offset >= 0 && number.matches(Regex("[1-9][0-9]{7,14}")))
        require(ChatAccess.allowed(c,scope,line))
        val data=LocalWork.page(c,key(scope,line,number),offset,limit)
        check(ChatAccess.allowed(c,scope,line))
        return data
    }
    fun contact(c:Context,scope:String,line:String,number:String):JSONObject? {
        require(NativeCallUiPolicy.validNumber(number) && ChatAccess.allowed(c,scope,line))
        val contact=LocalWork.history(c,key(scope,line,""),null,number).optJSONObject("contact")
        check(ChatAccess.allowed(c,scope,line))
        return contact
    }
    @Synchronized fun window(c:Context,scope:String,line:String,number:String,before:String?):JSONObject {
        require(number.matches(Regex("[1-9][0-9]{7,14}")) && ChatAccess.allowed(c,scope,line))
        val contact=LocalWork.history(c,key(scope,line,""),null,number).getJSONObject("contact")
        val history=LocalWork.history(c,key(scope,line,number),before,null)
        check(ChatAccess.allowed(c,scope,line))
        return history.put("contact",contact)
    }
    @Synchronized fun forget(c:Context,scope:String,line:String,number:String) {
        LocalWork.forget(c,key(scope,line,number))
    }
    // A history response contains only a name and number. It must never
    // replace a full inbox row or change its pagination state.
    @Synchronized fun remember(c:Context,scope:String,line:String,contact:JSONObject) {
        val number=contact.getString("wa_id")
        if(this.contact(c,scope,line,number)!=null)return
        val prior=read(c,scope,line,"")
        val out=withContact(prior,scope,contact)
        check(PhoneSync.enabled(c,scope) && ChatAccess.allowed(c,scope,line))
        LocalWork.save(c,key(scope,line,""),out)
        ReplyPump.notifyChat?.invoke()
    }

    internal fun withContact(prior:JSONObject,scope:String,contact:JSONObject):JSONObject {
        val rows=prior.optJSONArray("rows")?:JSONArray()
        if((0 until rows.length()).none { rows.getJSONObject(it).getString("wa_id")==contact.getString("wa_id") })
            rows.put(contact)
        return prior.put("mobileScope",scope).put("rows",rows)
    }

    @Synchronized fun merge(c:Context,scope:String,line:String,number:String,page:JSONObject,cursor:String=""):JSONObject{
        require(scope==page.getString("mobileScope") && ChatAccess.allowed(c,scope,line))
        val prior=read(c,scope,line,number)
        val out=combine(prior,scope,number,page,cursor)
        check(PhoneSync.enabled(c,scope) && ChatAccess.allowed(c,scope,line))
        if(out!==prior && out.toString()!=prior.toString()) {
            LocalWork.save(c,key(scope,line,number),out)
            ReplyPump.notifyChat?.invoke()
        }
        return out
    }

    internal fun combine(prior:JSONObject,scope:String,number:String,page:JSONObject,cursor:String=""):JSONObject {
        val older=cursor.isNotEmpty()
        // A focus refresh may have discovered a new gap during backfill.
        if(older && prior.optString("older")!=cursor)return prior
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
            // Replace stale metadata on every page, retaining untouched rows
            // until their own page arrives. A moving inbox can repeat a row.
            val offset=(page.getInt("page")-1)*25
            require(offset>=0)
            val fresh=linkedMapOf<String,JSONObject>()
            for(i in 0 until incoming.length()){
                val row=incoming.getJSONObject(i)
                fresh[row.getString("wa_id")]=row
            }
            for(i in 0 until saved.length()){
                if(i==offset)index.putAll(fresh)
                val row=saved.getJSONObject(i)
                val id=row.getString("wa_id")
                if(id !in fresh)index[id]=row
            }
            if(offset>=saved.length())index.putAll(fresh)
        }
        // A phone can miss more than a page while disconnected. Keep old rows
        // visible and backfill the gap from the new page's cursor.
        val ordered:Collection<JSONObject> = if(chat) index.values.sortedWith(compareBy<JSONObject> {
            it.optString("occurred_at").substringBefore('+').removeSuffix("Z").let { t -> if(t.contains('.'))t.padEnd(26,'0') else t+".000000" }
        }.thenBy { it.getString("id") }) else index.values
        val out=JSONObject().put("mobileScope",scope).put("rows",JSONArray(ordered))
            .put("contact",page.optJSONObject("contact"))
        if(chat){
            out.put("stamp",page.optString("stamp",prior.optString("stamp")))
            val anchor=if(older||saved.length()==0||index.size==saved.length()+incoming.length())page.optString("older") else prior.optString("older")
            out.put("older",anchor)
        }else{
            out.put("page",page.getInt("page")).put("more",incoming.length()==25)
        }
        return out
    }
}

/** Fill the device from the signed-in inbox without holding up first paint. */
internal object ChatSync {
    private val worker=java.util.concurrent.Executors.newSingleThreadExecutor()
    private val running=java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    private val last=java.util.concurrent.ConcurrentHashMap<String,Long>()
    private val focused=java.util.concurrent.Executors.newSingleThreadExecutor()
    fun focus(c:Context,scope:String,line:String,to:String,force:Boolean=false){
        val key="focus:$scope:$line:$to"
        if(scope.length!=73 || !line.matches(Regex("[0-9a-fA-F-]{36}")) ||
            !to.matches(Regex("[1-9][0-9]{7,14}")) || !SavedWebsite.connected(c) || !running.add(key))return
        focused.execute {
            try {
                val now=android.os.SystemClock.elapsedRealtime()
                if(!force && now-(last[key]?:-30000L)<30000L)return@execute
                if(!PhoneSync.enabled(c,scope)||!ChatAccess.allowed(c,scope,line))return@execute
                val page=NativeCallApi(c,line).inbox(to)
                require(page.optString("mobileScope")==scope && page.getJSONObject("contact").getString("wa_id")==to)
                ChatHistory.remember(c,scope,line,page.getJSONObject("contact"))
                ChatHistory.merge(c,scope,line,to,page)
                val rows=page.getJSONArray("rows")
                var images=0
                for(i in rows.length()-1 downTo 0) {
                    val message=rows.getJSONObject(i)
                    val image=message.optString("type") in setOf("image","sticker","video","audio") && images<12
                    if((message.optString("type")=="document" || image) && message.has("attachment")) {
                        if(image)images++
                        ChatFiles.fetch(c,scope,line,message.getString("id"),message.getString("attachment"),false){
                            if(ChatFiles.scope(c)==scope)ReplyPump.notifyChat?.invoke()
                        }
                    }
                }
                last[key]=now
            }catch(_:Exception){
                // Keep the existing encrypted copy; the next visible read retries.
            }finally{running.remove(key)}
        }
    }
    fun start(c:Context,scope:String,line:String){
        val key="$scope:$line"
        if(scope.length!=73 || line.isBlank() || !running.add(key))return
        worker.execute {
            try {
                val now=android.os.SystemClock.elapsedRealtime()
                if(now-(last[key]?:-120000L)<90000L)return@execute
                val api=NativeCallApi(c,line)
                val backlog=java.util.ArrayDeque<String>()
                fun documents(messages:JSONArray){
                    for(j in 0 until messages.length()){
                        val msg=messages.getJSONObject(j)
                        if(msg.optString("type") in setOf("document","image","sticker","audio","video") && msg.has("attachment"))
                            ChatFiles.fetch(c,scope,line,msg.getString("id"),msg.getString("attachment"),false){}
                    }
                }
                fun savePage(from:String,cursor:String,stamp:String):JSONObject {
                    val history=api.inbox(from,cursor)
                    require(history.optString("mobileScope")==scope && history.getJSONObject("contact").getString("wa_id")==from)
                    if(stamp.isNotBlank())history.put("stamp",stamp)
                    val merged=ChatHistory.merge(c,scope,line,from,history,cursor)
                    if(cursor.isNotEmpty())documents(history.getJSONArray("rows"))
                    return merged
                }
                var page=1
                while(page<=10000){
                    if(!PhoneSync.enabled(c,scope)||!ChatAccess.allowed(c,scope,line))return@execute
                    val inbox=api.inbox("",page=page)
                    if(inbox.optString("mobileScope")!=scope||ChatFiles.scope(c)!=scope)return@execute
                    ChatHistory.merge(c,scope,line,"",inbox.put("page",page))
                    val rows=inbox.getJSONArray("rows")
                    for(i in 0 until rows.length()){
                        if(!PhoneSync.enabled(c,scope)||!ChatAccess.allowed(c,scope,line))return@execute
                        val contact=rows.getJSONObject(i)
                        val from=contact.optString("wa_id")
                        if(!from.matches(Regex("[1-9][0-9]{7,14}")))continue
                        val previous=ChatHistory.page(c,scope,line,from,0,40)
                        val stamp=contact.optString("conversation_updated_at").ifBlank { contact.optString("last_message_at") }
                        val current=try {
                            if(stamp.isNotBlank() && previous.optString("stamp")==stamp)previous
                            else savePage(from,"",stamp)
                        }catch(e:NativeCallApi.Failure){
                            if(e.status==404)continue else throw e
                        }
                        // Only examine the latest window on ordinary refreshes. Older pages are
                        // handled by the backlog or on demand when opened.
                        val messages=current.getJSONArray("rows")
                        documents(JSONArray((maxOf(0,messages.length()-40) until messages.length()).map { messages.getJSONObject(it) }))
                        if(current.optString("older").isNotEmpty())backlog.add(from)
                    }
                    if(rows.length()<25)break
                    page++
                }
                // One older page per chat per round so a large thread cannot starve others.
                while(backlog.isNotEmpty()){
                    if(!PhoneSync.enabled(c,scope)||!ChatAccess.allowed(c,scope,line))return@execute
                    val from=backlog.removeFirst()
                    val cursor=ChatHistory.page(c,scope,line,from,0,1).optString("older")
                    if(cursor.isEmpty())continue
                    val current=try { savePage(from,cursor,"") }catch(e:NativeCallApi.Failure){
                        if(e.status==404)continue else throw e
                    }
                    val next=current.optString("older")
                    if(next.isNotEmpty() && next!=cursor)backlog.add(from)
                }
                last[key]=now
            }catch(_:Exception){
                // A later sync resumes from each conversation already stored.
            }finally{running.remove(key)}
        }
    }
}
