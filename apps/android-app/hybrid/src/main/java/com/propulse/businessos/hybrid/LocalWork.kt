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
    private fun digest(value: String) = MessageDigest.getInstance("SHA-256")
        .digest(value.toByteArray()).joinToString("") { "%02x".format(it) }
    fun session(c: Context): String {
        val raw = CookieManager.getInstance().getCookie(c.getString(R.string.business_os_origin)+"/api/mobile/workspace")
        return if (raw.isNullOrBlank()) "" else digest(raw)
    }
    private fun folder(c: Context) = File(c.noBackupFilesDir,"workspace")
    private fun file(c: Context,id: String) =
        AtomicFile(File(if (id=="queue") c.noBackupFilesDir else folder(c),digest(id)))
    fun clear(c: Context) {
        c.getSystemService(JobScheduler::class.java).cancel(7284)
        c.getSystemService(JobScheduler::class.java).cancel(7285)
        io.execute { folder(c).deleteRecursively() }
        queueIO.execute { file(c,"queue").delete() }
    }
    fun read(c: Context,id: String): JSONObject {
        val f = file(c,id)
        if (!f.baseFile.exists()) return JSONObject()
        val bytes = f.readFully()
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.DECRYPT_MODE,InboxPreview.key(),GCMParameterSpec(128,bytes,0,12))
        cipher.updateAAD(id.toByteArray())
        return JSONObject(String(cipher.doFinal(bytes,12,bytes.size-12),Charsets.UTF_8))
    }
    fun save(c: Context,id: String,value: JSONObject) {
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        cipher.init(Cipher.ENCRYPT_MODE,InboxPreview.key())
        cipher.updateAAD(id.toByteArray())
        val bytes = cipher.iv + cipher.doFinal(value.toString().toByteArray())
        val f = file(c,id)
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
                .setBackoffCriteria(10000L,JobInfo.BACKOFF_POLICY_LINEAR)
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPersisted(true).build())
    }
    fun queue(c: Context) = read(c,"queue").optJSONArray("rows") ?: JSONArray()
    fun store(c: Context,rows: JSONArray) = save(c,"queue",JSONObject().put("rows",rows))
    fun add(c: Context,scope: String,line: String,to: String,body: String) {
        val rows=queue(c)
        require(scope.length==73 && rows.length()<100)
        rows.put(JSONObject().put("scope",scope).put("line",line).put("to",to)
            .put("body",body).put("created",System.currentTimeMillis()).put("id",java.util.UUID.randomUUID().toString()))
        store(c,rows)
        schedule(c)
    }
}

class ReplyJob : JobService() {
    @Volatile private var current: JobParameters? = null
    override fun onStopJob(params: JobParameters): Boolean { current=null;return true }
    override fun onStartJob(params: JobParameters): Boolean {
        current=params
        LocalWork.queueIO.execute {
            val retry=runCatching { drain(params) }.getOrDefault(true)
            if(current===params) jobFinished(params,retry)
        }
        return true
    }
    private fun drain(params: JobParameters): Boolean {
        val rows=LocalWork.queue(this)
        if(rows.length()==0) return false
        val scope=NativeCallApi(this,"").editScope()
        val blocked=mutableSetOf<String>()
        var i=0
        while(i<rows.length() && current===params) {
            val row=rows.getJSONObject(i)
            val key=row.getString("line")+":"+row.getString("to")
            if(row.getString("scope")!=scope || key in blocked){ i++;continue }
            val expired=System.currentTimeMillis()-row.getLong("created") !in 0L..86400000L
            if(row.optBoolean("check") || expired) {
                row.put("check",true)
                LocalWork.store(this,rows)
                blocked.add(key);i++;continue
            }
            // Persist before the POST. A timeout or process death must never cause a duplicate.
            row.put("check",true)
            LocalWork.store(this,rows)
            val ok=try {
                NativeCallApi(this,row.getString("line")).reply(row.getString("to"),row.getString("body"),scope)
            } catch(e:RequestNotSubmitted) {
                // No request body was written. It is safe to try after reconnection.
                row.put("check",false)
                LocalWork.store(this,rows)
                return true
            } catch(e:Exception) {
                // Delivery might already have reached Meta. Never send again automatically.
                false
            }
            if(ok) {
                rows.remove(i)
                LocalWork.store(this,rows)
                // Release the queue between deliveries for cancellation and sign-out.
                return (0 until rows.length()).any { rows.getJSONObject(it).getString("scope")==scope }
            }
            else { blocked.add(key);i++ }
        }
        return false
    }
}
