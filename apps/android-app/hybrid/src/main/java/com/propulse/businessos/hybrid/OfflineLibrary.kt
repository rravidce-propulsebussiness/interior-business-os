package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONObject
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors

/** Follow the signed-in register in order. A record is usable only once its
 * complete editor, scripts and styles have been committed by SavedWebsite. */
internal object OfflineLibrary {
    const val LEADS="/dashboard/crm/leads"
    const val QUOTES="/dashboard/quotations"
    const val CUT="/dashboard/execution/cutlist"
    const val BOQ="/dashboard/execution/boq"
    private val worker=Executors.newSingleThreadExecutor()
    private val running=ConcurrentHashMap.newKeySet<String>()
    private val records=Regex("""data-phone-records="([a-fA-F0-9,:_-]{0,30000})"""")
    private val more=Regex("""data-phone-more="yes"""")
    fun entries(root:String,html:String):Map<String,String> {
        val rows=linkedMapOf<String,String>()
        val value=records.find(html)?.groupValues?.get(1)?:return rows
        for(item in value.split(',')){
            val id=item.substringBefore(':')
            val version=item.substringAfter(':',"")
            if(!NativeCallUiPolicy.validConnection(id) || !version.matches(Regex("[0-9]{1,12}")))continue
            val tools=when(root){
                LEADS -> listOf("")
                QUOTES -> if(version=="0")listOf("/preview") else listOf("/preview","/studio","/studio?step=quote")
                CUT -> listOf("/cabinets","/cutlist","/boards","/hardware","/labels")
                else -> emptyList()
            }
            for(tool in tools)rows["$root/$id$tool"]=version
        }
        return rows
    }
    fun next(root:String,page:Int,html:String):String? =
        if(root in setOf(LEADS,QUOTES) && page in 1..9999 && more.containsMatchIn(html))
            "$root?page=${page+1}" else null

    fun start(c:Context,scope:String,menu:String,paths:Set<String>,agent:String,force:Boolean){
        val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
        val key="offline33:$scope:$menu"
        if(!running.add(key))return
        worker.execute {
            fun valid()=SavedWebsite.connected(c) && scope==ChatFiles.scope(c) &&
                prefs.getString("menu",null)==menu && c.noBackupFilesDir.usableSpace>128L*1024*1024
            val base=c.getString(R.string.business_os_origin)
            val state=runCatching { LocalWork.read(c,key) }.getOrDefault(JSONObject())
            try{
                // Finish the registers first so one long quotation never blocks navigation.
                val targets=linkedMapOf<String,String>()
                val roots=listOf(LEADS,QUOTES,CUT,BOQ).filter { it in paths }
                val queue=java.util.ArrayDeque(roots)
                var complete=true
                while(queue.isNotEmpty() && valid()){
                    val path=queue.removeFirst()
                    val page=path.substringAfter("?page=","1").toInt()
                    val root=path.substringBefore('?')
                    val uri=Uri.parse(base+path)
                    val html=SavedWebsite.libraryPage(c,scope,uri,agent,force,true)
                    if(html==null || (root!=BOQ && records.find(html)==null)){
                        complete=false
                        continue
                    }
                    val deployment=OfflineRoutes.deployment(html).orEmpty()
                    for((target,version) in entries(root,html))targets[target]="$deployment:$version"
                    next(root,page,html)?.let { queue.addLast(it) }
                }
                if(!valid())return@execute
                val progress="library-count:$scope:$menu"
                val pending=targets.filter { (path,version)->
                    state.optString(path)!=version || SavedWebsite.expired(c,scope,Uri.parse(base+path))
                }
                var saved=targets.size-pending.size
                fun report(){
                    prefs.edit().putString(progress,"$saved of ${targets.size} record views saved"+
                        (if(complete) "." else ". Some lists still need a connection.")).apply()
                }
                report()
                // Save successes individually. A stopped process resumes at missing versions.
                for((path,version) in pending.entries.sortedBy { state.has(it.key) }){
                    if(!valid())return@execute
                    if(SavedWebsite.libraryPage(c,scope,Uri.parse(base+path),agent,true,false)==null)continue
                    if(!valid())return@execute
                    state.put(path,version)
                    saved++
                    if(saved%10==0){LocalWork.save(c,key,state);report()}
                }
                if(valid()){
                    if(complete && roots.isNotEmpty())for(path in state.keys().asSequence().toList()){
                        if(path !in targets){
                            SavedWebsite.forgetPage(c,scope,menu,path)
                            state.remove(path)
                        }
                    }
                    LocalWork.save(c,key,state)
                    report()
                }
            }catch(_:Exception){ /* Retry incomplete downloads on next sync. */ }
            finally{running.remove(key)}
        }
    }
}
