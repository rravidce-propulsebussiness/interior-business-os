package com.propulse.businessos.hybrid

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.webkit.CookieManager
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** Cache only acknowledged documents. Unsynced originals belong to EditorFiles. */
internal class BillingFiles(private val activity:ComponentActivity,private val scope:CoroutineScope,
    private val current:()->CutlistExport.Page?) {
    private val app=activity.applicationContext
    private data class Ticket(val page:CutlistExport.Page,val version:String,val identity:WorkspaceDownload){
        val key="media:${identity.owner}:${identity.menu}:billing:${page.uri.lastPathSegment}:$version"
    }
    private data class FileBody(val mime:String,val bytes:ByteArray)
    private var pending:Ticket?=null
    private var busy=false
    private val picker=activity.registerForActivityResult(ActivityResultContracts.StartActivityForResult()){ result ->
        val ticket=pending
        pending=null
        val destination=result.data?.data
        if(result.resultCode==Activity.RESULT_OK && ticket!=null && destination?.scheme=="content")process(ticket,destination)
    }

    fun request(version:String){
        val page=current()?:return
        if(!version.matches(Regex("[0-9a-f]{64}")) || BillingWorkspaces.module(page.uri)==null)return
        process(Ticket(page,version,WorkspaceDownload.capture(app,page.uri.toString())),null)
    }

    private fun authorized(ticket:Ticket):JSONObject {
        require(ticket.identity==WorkspaceDownload.capture(app,ticket.identity.url))
        val value=requireNotNull(ModuleRuntime.read(app,ticket.page.uri,ticket.page.lease))
        require(value.getString("version")==ticket.version)
        val doc=value.getJSONObject("props").getJSONObject("doc")
        require(suffix(doc)!=null)
        return doc
    }

    private fun process(ticket:Ticket,destination:Uri?) {
        if(busy || pending!=null || ticket.page!=current())return
        busy=true
        scope.launch {
            try {
                val body=withContext(Dispatchers.IO){
                    val doc=authorized(ticket)
                    val cached=runCatching { LocalWork.bytes(app,ticket.key)?.let { unpack(it,doc) } }.getOrNull()
                    cached?:run {
                        require(destination==null && PhoneSync.enabled(app))
                        val file=fetch(ticket,doc)
                        authorized(ticket)
                        LocalWork.saveBytes(app,ticket.key,(file.mime+"\n").toByteArray()+file.bytes)
                        LocalWork.trimMedia(app)
                        file
                    }
                }
                require(ticket.page==current())
                if(destination==null){
                    val ext=extensions.getValue(body.mime)
                    val intent=Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
                        addCategory(Intent.CATEGORY_OPENABLE)
                        type=body.mime
                        putExtra(Intent.EXTRA_TITLE,"Business-OS-${ticket.page.uri.lastPathSegment}.$ext")
                    }
                    pending=ticket
                    picker.launch(intent)
                }else{
                    withContext(Dispatchers.IO){
                        authorized(ticket)
                        requireNotNull(activity.contentResolver.openOutputStream(destination,"wt")).use { output ->
                            WorkspaceDownload.transfer(body.bytes.inputStream(),output,body.bytes.size.toLong(),body.mime=="application/pdf",false){
                                ticket.identity==WorkspaceDownload.capture(app,ticket.identity.url)
                            }
                        }
                    }
                    Toast.makeText(activity,"File saved.",Toast.LENGTH_SHORT).show()
                }
            }catch(_:Exception){
                pending=null
                if(!activity.isDestroyed)Toast.makeText(activity,"File unavailable. Check access, storage and Sync, then retry.",Toast.LENGTH_LONG).show()
            }finally{busy=false}
        }
    }
    private fun fetch(ticket:Ticket,doc:JSONObject):FileBody {
        val address=ticket.identity.url+"/"+requireNotNull(suffix(doc))
        val connection=URL(address).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects=false
            connection.useCaches=false
            connection.connectTimeout=15000
            connection.readTimeout=30000
            connection.setRequestProperty("Cookie",requireNotNull(CookieManager.getInstance().getCookie(address)))
            connection.setRequestProperty("Accept-Encoding","identity")
            connection.setRequestProperty("X-Workspace-Scope",ticket.identity.owner)
            connection.setRequestProperty("X-Billing-Version",doc.optString("version"))
            require(connection.responseCode==200)
            val mime=connection.contentType.orEmpty().substringBefore(';').trim().lowercase()
            require(accepts(doc,mime))
            val bytes=connection.inputStream.use { input ->
                requireNotNull(WorkspaceDownload.transfer(input,null,connection.contentLengthLong,mime=="application/pdf",true){
                    PhoneSync.enabled(app) && ticket.identity==WorkspaceDownload.capture(app,ticket.identity.url)
                })
            }
            require(LocalWork.digest(bytes)==connection.getHeaderField("X-Billing-SHA256"))
            return FileBody(mime,bytes)
        }finally{connection.disconnect()}
    }
    private fun unpack(packed:ByteArray,doc:JSONObject):FileBody {
        val offset=packed.indexOf(10.toByte())
        require(offset in 1..48 && packed.size-offset-1 in 1..WorkspaceDownload.CACHE_LIMIT)
        val mime=String(packed,0,offset,Charsets.UTF_8)
        require(accepts(doc,mime))
        if(mime=="application/pdf")require(WorkspaceDownload.pdfComplete(packed,offset+1))
        return FileBody(mime,packed.copyOfRange(offset+1,packed.size))
    }
    companion object {
        private val extensions=mapOf("application/pdf" to "pdf","image/jpeg" to "jpg","image/png" to "png","image/webp" to "webp")
        fun suffix(doc:JSONObject)=when(doc.optString("kind")+":"+doc.optString("status")){
            "sales_invoice:issued"->"pdf"
            "purchase_bill:recorded"->"attachment"
            else->null
        }
        fun accepts(doc:JSONObject,mime:String)=when(suffix(doc)){
            "pdf"->mime=="application/pdf"
            "attachment"->mime in extensions
            else->false
        }
    }
}
