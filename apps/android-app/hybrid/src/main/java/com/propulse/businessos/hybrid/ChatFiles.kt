package com.propulse.businessos.hybrid

import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.webkit.MimeTypeMap
import androidx.core.content.FileProvider
import org.json.JSONObject
import java.io.File
import java.util.concurrent.Executors

internal object ChatFiles {
    data class Download(val bytes:ByteArray,val type:String,val backed:Boolean,val hash:String,val identity:WorkspaceDownload)
    val worker=Executors.newSingleThreadExecutor()
    private val main=Handler(Looper.getMainLooper())
    private val previews=ChatPreviews()
    fun sweepPreviews(c:Context,revoke:Boolean=false) {
        val app=c.applicationContext
        if(revoke)previews.revoke()
        LocalWork.io.execute { previews.sweep(app.cacheDir) }
    }
    private val pending=java.util.concurrent.ConcurrentHashMap.newKeySet<String>()
    fun scope(c:Context):String {
        val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
        val session=LocalWork.session(c)
        if(session.isEmpty()||session!=prefs.getString("session",null))return ""
        return prefs.getString("scope","").orEmpty()
    }
    fun bind(c:Context,owner:String,session:String=LocalWork.session(c)) {
        if(owner.length!=73 || session.isEmpty() || session!=LocalWork.session(c))return
        val prefs=c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)
        val previous=prefs.getString("scope",null)
        val next=prefs.edit().putString("scope",owner).putString("session",session)
        val switched=previous!=null && previous!=owner
        if(switched)next.remove("menu").remove("chat_grants").remove("chat_verified")
        next.apply()
        if(switched){
            sweepPreviews(c,true)
            OfflineGrant.invalidated?.invoke(null)
        }
    }
    fun key(scope:String,line:String,id:String)="attachment:$scope:$line:$id"
    fun label(c:Context,key:String):String {
        val meta=LocalWork.read(c,key)
        return when{
            meta.optBoolean("removed")->"Restore from cloud"
            meta.optBoolean("backed")->"Open · phone and cloud"
            meta.has("mime")->"Open · on phone"
            else->"Download"
        }
    }
    fun remove(c:Context,key:String){
        val meta=LocalWork.read(c,key)
        require(meta.optBoolean("backed"))
        LocalWork.forget(c,"data:$key")
        LocalWork.save(c,key,meta.put("removed",true))
    }
    fun image(c:Context,owner:String,line:String,id:String,range:String?=null):android.webkit.WebResourceResponse? = runCatching {
        if(!ChatAccess.allowed(c,owner,line) || !listOf(line,id).all{it.matches(Regex("[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}"))})return null
        val key=key(owner,line,id)
        val meta=LocalWork.read(c,key)
        if(meta.optBoolean("removed"))return null
        val bytes=LocalWork.bytes(c,"data:$key")?:return null
        PhoneImages.playback(meta.optString("mime"),bytes,range)?.takeIf{ChatAccess.allowed(c,owner,line)}
    }.getOrNull()

    fun fetch(c:Context,owner:String,line:String,id:String,name:String,open:Boolean,done:(Result<Intent?>)->Unit){
        val key=key(owner,line,id)
        if(!open && !pending.add(key))return
        worker.execute {
            var preview:File?=null
            val result=runCatching {
                require(ChatAccess.allowed(c,owner,line))
                var meta=LocalWork.read(c,key)
                if(!open && (meta.optBoolean("removed")||meta.optBoolean("backed")))return@runCatching null
                var bytes=if(open && meta.has("mime") && !meta.optBoolean("removed")) {
                    try { LocalWork.bytes(c,"data:$key") }
                    catch(error:javax.crypto.AEADBadTagException) {
                        if(!meta.optBoolean("backed"))throw error
                        null
                    }
                } else null
                if(bytes==null){
                    if(!open && meta.has("mime"))return@runCatching null
                    if(!open && c.noBackupFilesDir.usableSpace<256L*1024*1024)return@runCatching null
                    val file=NativeCallApi(c,line).download(owner,id)
                    require(file.identity.current(c) && PhoneSync.enabled(c,owner) && ChatAccess.allowed(c,owner,line))
                    require(!meta.has("sha256") || meta.getString("sha256")==file.hash)
                    LocalWork.saveBytes(c,"data:$key",file.bytes)
                    require(file.identity.current(c) && PhoneSync.enabled(c,owner) && ChatAccess.allowed(c,owner,line))
                    meta=JSONObject().put("mime",file.type).put("backed",file.backed).put("sha256",file.hash)
                    LocalWork.save(c,key,meta)
                    LocalWork.forget(c,"partial:$key")
                    bytes=file.bytes
                }
                if(!open)return@runCatching null
                require(ChatAccess.allowed(c,owner,line))
                val type=meta.getString("mime")
                val ext=MimeTypeMap.getSingleton().getExtensionFromMimeType(type)?.takeIf{it.matches(Regex("[a-zA-Z0-9]{1,10}"))} ?: "bin"
                val base=name.substringBeforeLast('.').replace(Regex("[^a-zA-Z0-9 _-]"),"_").take(55).ifBlank{"Document"}
                val temp=previews.reserve(c.cacheDir,base,ext)
                preview=temp
                previews.prepare(temp,bytes,{ChatAccess.allowed(c,owner,line)}) {
                    val uri=FileProvider.getUriForFile(c,c.packageName+".chatfiles",it)
                    check(main.postDelayed({previews.release(temp)},300000))
                    Intent(Intent.ACTION_VIEW).setDataAndType(uri,type).addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                }
            }
            if(!open)pending.remove(key)
            main.post{
                if(open && !ChatAccess.allowed(c,owner,line)){
                    preview?.let { previews.release(it) }
                    done(Result.failure(SecurityException("Conversation access changed")))
                }
                else done(result)
            }
        }
    }
}
