package com.propulse.businessos.hybrid

import android.net.Uri
import android.widget.Toast
import androidx.activity.ComponentActivity
import androidx.activity.result.contract.ActivityResultContracts
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

/** The picker owns the destination. Never accept paths, content URIs or
 * filenames from JavaScript, or persist a pending export across accounts. */
internal class CutlistExport(private val activity:ComponentActivity,private val scope:CoroutineScope,private val current:()->Page?) {
    data class Page(val uri:Uri,val lease:String,val epoch:Long)
    private data class Export(val page:Page,val csv:String)
    private var pending:Export?=null
    private val picker=activity.registerForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { uri ->
        val request=pending
        pending=null
        if(uri!=null && request!=null)save(request,uri)
    }

    fun request(csv:String) {
        val page=current() ?: return
        if(pending!=null)return
        if(!valid(csv)){
            notice("Could not export this cutlist. Check the board layout and file size.")
            return
        }
        pending=Export(page,csv)
        runCatching { picker.launch("Business-OS-cutlist.csv") }.onFailure {
            pending=null
            notice("No document picker available.")
        }
    }

    private fun save(request:Export,uri:Uri) {
        val app=activity.applicationContext
        scope.launch {
            val success=runCatching {
                require(uri.scheme=="content" && request.page==current())
                val access=withContext(Dispatchers.IO) {
                    ModuleRuntime.read(app,request.page.uri,request.page.lease)
                }
                require(access!=null && request.page==current())
                val expiry=access.getLong("expires")
                withContext(Dispatchers.IO) {
                    val bytes=request.csv.toByteArray(Charsets.UTF_8)
                    requireNotNull(app.contentResolver.openOutputStream(uri,"wt")).use { output ->
                        check(request.page.lease==QuotationRuntime.key(app) && System.currentTimeMillis()<expiry)
                        output.write(bytes)
                    }
                }
            }.isSuccess
            if(!activity.isDestroyed)notice(if(success)"Cutlist saved." else "Cutlist export failed. Reopen the project and try again.")
        }
    }

    private fun notice(message:String)=Toast.makeText(activity,message,Toast.LENGTH_LONG).show()

    companion object {
        fun valid(csv:String)=csv.length in 1..2_000_000 && '\u0000' !in csv &&
            csv.startsWith("\"Code\",\"Item\",\"Panel\",") && csv.contains("\"Rotated\"\r\n\"") && csv.endsWith('"')
    }
}
