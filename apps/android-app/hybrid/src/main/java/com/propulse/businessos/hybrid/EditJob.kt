package com.propulse.businessos.hybrid

import android.app.job.*
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import org.json.JSONObject
import java.util.UUID
import java.util.concurrent.Executors

/** Each item retains its original version until the server confirms the write.
 * Delivery runs outside the file lock. A later edit cannot be removed by an older response. */
internal object Edits {
    private const val FILE="edits"
    val network=Executors.newSingleThreadExecutor()
    private val main=Handler(Looper.getMainLooper())
    @Volatile var listener: ((Boolean)->Unit)?=null
    private fun notifyScreen(refresh:Boolean){main.post { listener?.invoke(refresh) }}
    fun key(edit:JSONObject)=edit.getString("kind")+":"+edit.getString("id")
    @Synchronized fun read(c:Context)=LocalWork.read(c,FILE)
    fun schedule(c:Context){
        val jobs=c.getSystemService(JobScheduler::class.java)
        if(jobs.getPendingJob(7285)==null) {
            jobs.schedule(JobInfo.Builder(7285,ComponentName(c,EditJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setBackoffCriteria(15000L,JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setPersisted(true).build())
        }
    }
    @Synchronized fun change(c:Context,scope:String,edit:JSONObject,remove:Boolean=false){
        val all=read(c)
        val id=scope+":"+key(edit)
        require(!OperationAdminSources.legacyEdit(edit.optString("kind")) && !OperationAdminSources.legacyEdit(all.optJSONObject(id)?.optJSONObject("body")?.optString("kind").orEmpty()) && !OperationSnagCommands.legacyEdit(edit.optString("kind")) && !OperationSnagCommands.legacyEdit(all.optJSONObject(id)?.optJSONObject("body")?.optString("kind").orEmpty()) && !OperationStockCommands.legacyEdit(edit.optString("kind")) && !OperationStockCommands.legacyEdit(all.optJSONObject(id)?.optJSONObject("body")?.optString("kind").orEmpty()) && !OperationInspectionCommands.legacyEdit(edit.optString("kind")) && !OperationInspectionCommands.legacyEdit(all.optJSONObject(id)?.optJSONObject("body")?.optString("kind").orEmpty()) && !OperationStructureCommands.legacyEdit(edit.optString("kind")) && !OperationStructureCommands.legacyEdit(all.optJSONObject(id)?.optJSONObject("body")?.optString("kind").orEmpty()) && !OperationPlanCommands.legacyEdit(edit.optString("kind")) && !OperationPlanCommands.legacyEdit(all.optJSONObject(id)?.optJSONObject("body")?.optString("kind").orEmpty()) && !OperationHandoverCommands.legacyEdit(edit.optString("kind")) && !OperationHandoverCommands.legacyEdit(all.optJSONObject(id)?.optJSONObject("body")?.optString("kind").orEmpty())) {"The original command remains held and read-only. It cannot be replaced or discarded."}
        if(remove)all.remove(id) else {
            require(all.length()<250 || all.has(id))
            val body=JSONObject(edit.toString()).put("scope",scope)
            all.put(id,JSONObject().put("created",System.currentTimeMillis()).put("body",body).put("token",UUID.randomUUID().toString()))
        }
        LocalWork.save(c,FILE,all)
        notifyScreen(false)
        if(!remove) {
            runCatching { schedule(c) }
            if(SavedWebsite.connected(c))network.execute { runCatching { drain(c) {true} } }
        }
    }
    @Synchronized private fun finish(c:Context,id:String,token:String,error:String?) {
        val all=read(c)
        val item=all.optJSONObject(id) ?: return
        if(item.optString("token")!=token || OperationAdminSources.legacyEdit(item.optJSONObject("body")?.optString("kind").orEmpty()) || OperationSnagCommands.legacyEdit(item.optJSONObject("body")?.optString("kind").orEmpty()) || OperationStockCommands.legacyEdit(item.optJSONObject("body")?.optString("kind").orEmpty()) || OperationInspectionCommands.legacyEdit(item.optJSONObject("body")?.optString("kind").orEmpty()) || OperationStructureCommands.legacyEdit(item.optJSONObject("body")?.optString("kind").orEmpty()) || OperationPlanCommands.legacyEdit(item.optJSONObject("body")?.optString("kind").orEmpty()) || OperationHandoverCommands.legacyEdit(item.optJSONObject("body")?.optString("kind").orEmpty()))return
        if(error==null)all.remove(id) else item.put("error",error)
        LocalWork.save(c,FILE,all)
    }
    fun drain(c:Context,active:()->Boolean):Boolean {
        val all=read(c)
        if(all.length()==0)return false
        if(!SavedWebsite.connected(c))return true
        val startSession=LocalWork.session(c)
        if(startSession.isBlank())return false
        val api=NativeCallApi(c,"")
        var changed=false
        try {
            val scope=api.editScope()
            val ordered=all.keys().asSequence().toList().sortedBy { all.getJSONObject(it).optLong("created") }
            var retry=false
            for(id in ordered){
                if(!active() || startSession!=LocalWork.session(c))return true
                val item=all.getJSONObject(id)
                val body=item.getJSONObject("body")
                if(item.has("error") || body.getString("scope")!=scope)continue
                val token=item.getString("token")
                if(read(c).optJSONObject(id)?.optString("token")!=token)continue
                // A create/log action has no server idempotency key. Persist the
                // review state BEFORE delivery, even across process death.
                val kind=body.getString("kind")
                // This store has no menu or retained-source proof. Keep its exact
                // token and payload; neither a current worker nor late reply adopts it.
                if(OperationAdminSources.legacyEdit(kind) || OperationSnagCommands.legacyEdit(kind) || OperationStockCommands.legacyEdit(kind) || OperationInspectionCommands.legacyEdit(kind) || OperationStructureCommands.legacyEdit(kind) || OperationPlanCommands.legacyEdit(kind) || OperationHandoverCommands.legacyEdit(kind))continue
                if(ModuleRuntime.enabled(c) && kind=="organization_quotation_settings") {
                    finish(c,id,token,"Earlier settings edit held · review its original values in the retained settings controls")
                    changed=true;continue
                }
                val once=kind.startsWith("cmd_") && kind!="cmd_stock"
                val uncertain="Delivery unconfirmed · check the website before resubmitting"
                if(!SavedWebsite.connected(c))return true
                if(once){
                    finish(c,id,token,uncertain)
                    changed=true
                    if(!active() || startSession!=LocalWork.session(c))return true
                    if(read(c).optJSONObject(id)?.optString("token")!=token)continue
                }
                val problem=try {
                    if(api.uploadEdit(body))null
                    else if(once)uncertain else { retry=true;continue }
                }catch(e:NativeCallApi.Failure){
                    when(e.status){
                        409 -> "Cloud record changed · compare versions"
                        403 -> "Access changed · review permissions"
                        400,413,422 -> "Check fields and record status"
                        else -> if(once)uncertain else { retry=true;continue }
                    }
                }catch(_:Exception){
                    if(once)uncertain else { retry=true;continue }
                }
                if(problem==null && kind in setOf("cmd_quote","cmd_clone_quote")) {
                    val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null)
                    if(!menu.isNullOrBlank())ModuleRuntime.quotationChanged(c,scope,menu,body.getString("id"))
                }
                if(problem==null && kind=="projects") {
                    val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null)
                    if(!menu.isNullOrBlank())ModuleRuntime.projectScheduleChanged(c,scope,menu,body.getString("id"))
                }
                if(problem==null && kind in setOf("leads",LeadCategoryCommand.KIND)) {
                    val menu=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null)
                    if(!menu.isNullOrBlank())ModuleRuntime.leadChanged(c,scope,menu,body.getString("id"))
                }
                finish(c,id,token,problem)
                changed=true
            }
            if(changed && listener==null && active() && startSession==LocalWork.session(c)){
                // A background upload should be visible even if the next launch is offline.
                val fresh=api.workspace()
                val session=LocalWork.session(c)
                if(session==startSession && fresh.optString("scope")==scope && fresh.has("menu")){
                    LocalWork.io.execute {
                        if(listener==null && session==LocalWork.session(c))runCatching {
                            LocalWork.save(c,"snapshot",fresh.put("session",session).put("time",System.currentTimeMillis()))
                        }
                    }
                }
            }
            return retry
        }finally{if(changed)notifyScreen(true)}
    }
}

class EditJob:JobService(){
    @Volatile private var current: JobParameters?=null
    override fun onStopJob(params:JobParameters):Boolean {current=null;return true}
    override fun onStartJob(params:JobParameters):Boolean {
        current=params
        Edits.network.execute {
            val retry=runCatching { Edits.drain(this){current===params} }.getOrDefault(true)
            val documents=runCatching { DocumentSync.drain(this){current===params} }.getOrDefault(true)
            if(current===params)jobFinished(params,retry || documents)
        }
        return true
    }
}
