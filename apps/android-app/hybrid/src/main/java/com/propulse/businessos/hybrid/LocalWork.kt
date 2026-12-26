package com.propulse.businessos.hybrid

import android.app.job.*
import android.content.ComponentName
import android.content.Context
import android.util.AtomicFile
import android.webkit.CookieManager
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.Executors
import javax.crypto.Cipher
import javax.crypto.spec.GCMParameterSpec

internal object LocalWork {
    val queueIO = Executors.newSingleThreadExecutor()
    val io = Executors.newSingleThreadExecutor()
    fun digest(value: String) = digest(value.toByteArray())
    fun digest(value: ByteArray) = MessageDigest.getInstance("SHA-256")
        .digest(value).joinToString("") { "%02x".format(it) }
    fun session(c: Context): String {
        val raw = CookieManager.getInstance().getCookie(c.getString(R.string.business_os_origin)+"/api/mobile/workspace")
        return if (raw.isNullOrBlank()) "" else digest(raw)
    }
    private fun folder(c: Context) = File(c.noBackupFilesDir,"workspace")
    private fun media(c:Context)=File(folder(c),"media")
    private fun file(c: Context,id: String):AtomicFile {
        val parent=when {
            id=="queue" -> c.noBackupFilesDir
            id.startsWith("media:") -> media(c)
            else -> folder(c)
        }
        return AtomicFile(File(parent,digest(id)))
    }
    fun trimMedia(c:Context){
        var bytes=0L
        media(c).listFiles()?.sortedByDescending { it.lastModified() }?.forEach {
            bytes+=it.length()
            if(bytes>64L*1024*1024)it.delete()
        }
    }
    // AtomicFile can leave only its authenticated old copy after a killed
    // writer. A .new file may be incomplete and is never a committed value.
    private fun savedFile(f:AtomicFile)=File(f.baseFile.path+".bak").takeIf { it.isFile } ?: f.baseFile
    internal fun hasFile(f:AtomicFile)=savedFile(f).isFile
    internal fun readFile(f:AtomicFile,open:(ByteArray)->ByteArray):ByteArray? =
        if(hasFile(f))open(f.readFully()) else null
    fun exists(c:Context,id:String)=hasFile(file(c,id))
    fun olderThan(c:Context,id:String,age:Long):Boolean {
        val elapsed=System.currentTimeMillis()-savedFile(file(c,id)).lastModified()
        return elapsed !in 0L..age
    }
    fun forget(c:Context,id:String) {
        if (WorkspaceDb.handles(id)) WorkspaceDb.open(c).forget(id,file(c,id))
        else file(c,id).delete()
    }
    fun clear(c: Context) {
        c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).edit().clear().apply()
        java.io.File(c.cacheDir,"chat-view").deleteRecursively()
        AlertRegistrationJob.cancel(c)
        c.getSystemService(JobScheduler::class.java).cancel(7284)
        c.getSystemService(JobScheduler::class.java).cancel(7285)
        c.getSystemService(JobScheduler::class.java).cancel(HybridSync.JOB)
        // A login redirect can be a session expiry. Drop the unscoped snapshot,
        // never the encrypted outbox, pending edits or scope-bound draft parts.
        // Native entry points require a new authenticated owner/menu binding.
        io.execute { forget(c,"snapshot") }
    }
    fun read(c:Context,id:String): JSONObject =
        if (WorkspaceDb.handles(id)) page(c,id,0,Int.MAX_VALUE)
        else bytes(c,id)?.let { JSONObject(String(it,Charsets.UTF_8)) } ?: JSONObject()

    fun page(c:Context,id:String,offset:Int,limit:Int):JSONObject {
        require(WorkspaceDb.handles(id))
        return WorkspaceDb.open(c).readJson(id,file(c,id),offset,limit,::decrypt)
    }
    fun directory(c:Context,id:String,query:DirectoryQuery)=
        WorkspaceDb.open(c).directory(id,file(c,id),query,::decrypt)
    fun header(c:Context,id:String,inventory:Boolean=false) =
        WorkspaceDb.open(c).header(id,file(c,id),inventory,::decrypt)

    fun workspaceGrant(c:Context)=WorkspaceDb.open(c).workspaceGrant(file(c,"snapshot"),::decrypt)

    fun editorSnapshot(c:Context,id:String)=WorkspaceDb.open(c).editorSnapshot(id,file(c,id),::decrypt)
    fun moduleSnapshot(c:Context,id:String)=WorkspaceDb.open(c).moduleSnapshot(id,file(c,id),::decrypt)
    fun projectSchedule(c:Context,id:String,sourceId:String,body:Boolean=false)=
        WorkspaceDb.open(c).projectSchedule(id,file(c,id),sourceId,body,::decrypt)
    fun companySettings(c:Context,id:String,sourceId:String,body:Boolean=false)=
        WorkspaceDb.open(c).companySettings(id,file(c,id),sourceId,body,::decrypt)
    fun operationRequest(c:Context,id:String,sourceId:String?,body:Boolean=false)=
        WorkspaceDb.open(c).operationRequest(id,file(c,id),sourceId,body,::decrypt)
    fun operationWorkOrder(c:Context,id:String,sourceId:String?,body:Boolean=false)=
        WorkspaceDb.open(c).operationWorkOrder(id,file(c,id),sourceId,body,::decrypt)
    fun operationPlan(c:Context,id:String,sourceId:String?,body:Boolean=false)=
        WorkspaceDb.open(c).operationPlan(id,file(c,id),sourceId,body,::decrypt)
    fun operationInspection(c:Context,id:String,sourceId:String,values:JSONObject?=null)=
        WorkspaceDb.open(c).operationInspection(id,file(c,id),sourceId,values,::decrypt)
    fun operationSnag(c:Context,id:String,sourceId:String,values:JSONObject?=null)=
        WorkspaceDb.open(c).operationSnag(id,file(c,id),sourceId,values,::decrypt)
    fun operationStock(c:Context,id:String,sourceId:String,values:JSONObject?=null)=
        WorkspaceDb.open(c).operationStock(id,file(c,id),sourceId,values,::decrypt)
    fun operationStructure(c:Context,id:String,sourceId:String?,body:Boolean=false)=
        WorkspaceDb.open(c).operationStructure(id,file(c,id),sourceId,body,::decrypt)
    fun operationHandover(c:Context,id:String,sourceId:String?,body:Boolean=false)=
        WorkspaceDb.open(c).operationHandover(id,file(c,id),sourceId,body,::decrypt)
    fun editorTransaction(c:Context,expected:Map<String,String>,values:Map<String,JSONObject>,current:()->Boolean)=
        WorkspaceDb.open(c).editorTransaction(expected,values,{file(c,it)},current,::encrypt)

    fun applyModule(c:Context,id:String,expected:JSONObject,next:JSONObject,issued:Long,duration:Long,current:()->Boolean) =
        WorkspaceDb.open(c).applyModule(id,file(c,id),expected,next,issued,duration,current,::decrypt,::encrypt)

    fun renew(c:Context,id:String,expected:JSONObject,issued:Long,duration:Long,response:JSONObject?=null,current:()->Boolean={true}) =
        WorkspaceDb.open(c).renew(id,file(c,id),expected,issued,duration,::decrypt,::encrypt,response,current)

    fun saveModule(c:Context,id:String,expected:JSONObject,value:JSONObject,issued:Long,duration:Long,current:()->Boolean) =
        WorkspaceDb.open(c).saveModule(id,file(c,id),expected,value,issued,duration,current,::decrypt,::encrypt)
    fun retireModule(c:Context,id:String,expected:JSONObject,current:()->Boolean) =
        WorkspaceDb.open(c).retireModule(id,file(c,id),expected,current,::decrypt)

    fun history(c:Context,id:String,before:String?,number:String?) =
        WorkspaceDb.open(c).history(id,file(c,id),before,number,::decrypt)

    fun bytes(c: Context,id: String): ByteArray? {
        val f = file(c,id)
        if (WorkspaceDb.handles(id)) return WorkspaceDb.open(c).read(id,f) { decrypt(id,it) }
        return readFile(f) { decrypt(id,it) }
    }
    private fun decrypt(id:String,bytes:ByteArray):ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,InboxPreview.key(),GCMParameterSpec(128,bytes,0,12))
        cipher.updateAAD(id.toByteArray())
        return cipher.doFinal(bytes,12,bytes.size-12)
    }
    fun save(c: Context,id: String,value: JSONObject) {
        if (WorkspaceDb.handles(id)) WorkspaceDb.open(c).saveJson(id,file(c,id),value,::encrypt)
        else saveBytes(c,id,JsonUtf8.bytes(value))
    }
    private fun encrypt(id:String,value:ByteArray):ByteArray {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,InboxPreview.key())
        cipher.updateAAD(id.toByteArray())
        return cipher.iv + cipher.doFinal(value)
    }
    fun saveBytes(c:Context,id:String,value:ByteArray) {
        val bytes = encrypt(id,value)
        val f = file(c,id)
        if (WorkspaceDb.handles(id)) return WorkspaceDb.open(c).write(id,f,bytes)
        val out = f.startWrite()
        try {
            out.write(bytes)
            f.finishWrite(out)
        } catch(e:Exception) { f.failWrite(out); throw e }
    }
    fun schedule(c: Context) {
        val scheduler = c.getSystemService(JobScheduler::class.java)
        if (scheduler.getPendingJob(7284)==null)
            scheduler.schedule(JobInfo.Builder(7284,ComponentName(c,ReplyJob::class.java))
                .setBackoffCriteria(10000L,JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build())
    }
    fun queue(c: Context) = read(c,"queue").optJSONArray("rows") ?: JSONArray()
    fun store(c: Context,rows: JSONArray) = save(c,"queue",JSONObject().put("rows",rows))
    fun acknowledgeReply(c:Context,rows:JSONArray,index:Int,sent:JSONObject) =
        WorkspaceDb.open(c).acknowledgeReply(rows,index,sent,::encrypt)

    fun add(c: Context,scope: String,line: String,to: String,body: String,localId:String=java.util.UUID.randomUUID().toString(),replyToId:String=""): String {
        val rows=queue(c)
        require(scope.length==73 && localId.matches(Regex("[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}")))
        require(PhoneOutbox.validParent(replyToId))
        val existing=(0 until rows.length()).map{rows.getJSONObject(it)}.find{it.optString("id").equals(localId,ignoreCase=true)}
        if(existing!=null) {
            require(existing.optString("scope")==scope && existing.optString("line")==line &&
                existing.optString("to")==to && existing.optString("body")==body && existing.optString("replyToId")==replyToId)
            return existing.getString("id")
        }
        val id=localId
        val reply=JSONObject().put("scope",scope).put("line",line).put("to",to)
            .put("body",body).put("replyToId",replyToId).put("created",System.currentTimeMillis()).put("id",id)
        if(WorkspaceDb.open(c).acceptedReply(reply,::decrypt))return localId
        require(rows.length()<100)
        rows.put(reply)
        store(c,rows)
        schedule(c)
        ReplyPump.kick(c)
        return id
    }
}

class ReplyJob : JobService() {
    @Volatile private var current: JobParameters? = null
    override fun onStopJob(params: JobParameters): Boolean { current=null;return true }
    override fun onStartJob(params: JobParameters): Boolean {
        current=params
        ReplyPump.worker.execute {
            val retry=runCatching { ReplyPump.drain(this){current===params} }.getOrDefault(true)
            if(current===params)jobFinished(params,retry)
        }
        return true
    }
}
