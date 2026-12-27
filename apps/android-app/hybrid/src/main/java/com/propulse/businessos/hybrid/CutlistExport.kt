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
    private data class Export(val page:Page,val csv:String,val version:String?=null)
    private var pending:Export?=null
    private val picker=activity.registerForActivityResult(ActivityResultContracts.CreateDocument("text/csv")) { uri ->
        val request=pending
        pending=null
        if(uri!=null && request!=null)save(request,uri)
    }

    fun request(csv:String) {
        val page=current() ?: return
        if(pending!=null)return
        if(ModuleRuntime.module(page.uri,true)!="cutlist")return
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

    fun gst(raw:String) {
        val page=current() ?: return
        if(pending!=null || ModuleRuntime.module(page.uri,true)!="gst")return
        runCatching {
            require(raw.length<=4_100_000)
            val message=org.json.JSONObject(raw)
            val csv=message.getString("csv")
            val version=message.getString("version")
            val format=message.getString("format")
            val kind=when(message.getString("kind")){
                "sales_invoice" -> "sales"
                "purchase_bill" -> "purchases"
                else -> error("Unsupported register")
            }
            require(validGst(csv,format,version))
            pending=Export(page,csv,version)
            picker.launch("GST-$kind-$format-draft.csv")
        }.onFailure {
            pending=null
            notice("Could not export GST. Check the document picker or choose a shorter date range.")
        }
    }

    fun report(raw:String) {
        val page=current() ?: return
        if(pending!=null || ModuleRuntime.module(page.uri,true)!="reports")return
        runCatching {
            require(raw.length<=4_100_000)
            val message=org.json.JSONObject(raw)
            val id=message.getString("id")
            val csv=message.getString("csv")
            val version=message.getString("version")
            require(page.uri.encodedPath=="/dashboard/reports/snapshots/$id" && NativeCallUiPolicy.validConnection(id))
            require(validReport(csv,version))
            pending=Export(page,csv,version)
            picker.launch("Business-OS-report-$id.csv")
        }.onFailure {
            pending=null
            notice("Could not export this report. Check the document picker and report size.")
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
                if(request.version!=null)require(access.getString("version")==request.version)
                if(access.optString("module")=="reports"){
                    val id=requireNotNull(request.page.uri.lastPathSegment)
                    val registered=ModuleRuntime.reportEntry(access.getJSONObject("props"),id)
                    require(registered?.optJSONObject("snapshot")!=null)
                }
                val expiry=access.getLong("expires")
                withContext(Dispatchers.IO) {
                    val bytes=request.csv.toByteArray(Charsets.UTF_8)
                    requireNotNull(app.contentResolver.openOutputStream(uri,"wt")).use { output ->
                        check(request.page.lease==QuotationRuntime.key(app) && System.currentTimeMillis()<expiry)
                        output.write(bytes)
                    }
                }
            }.isSuccess
            if(!activity.isDestroyed)notice(if(success)"CSV saved." else "CSV export failed. Reopen the current record and try again.")
        }
    }

    private fun notice(message:String)=Toast.makeText(activity,message,Toast.LENGTH_LONG).show()

    companion object {
        fun validReport(csv:String,version:String)=version.matches(Regex("[0-9a-f]{64}")) &&
            csv.length in 1..2_000_000 && '\u0000' !in csv &&
            (csv=="\uFEFF" || csv.startsWith("\uFEFF\"") && csv.endsWith('"') && "\r\n" in csv)
        fun validGst(csv:String,format:String,version:String):Boolean {
            val field=when(format){
                "summary" -> "Our Business"
                "items" -> "Counterparty"
                else -> return false
            }
            return version.matches(Regex("[0-9a-f]{64}")) && csv.length in 1..2_000_000 &&
                '\u0000' !in csv && csv.startsWith("\uFEFF\"Document No.\",\"Date\",\"Document Type\",\"$field\",") &&
                csv.endsWith("\r\n")
        }
        fun valid(csv:String)=csv.length in 1..2_000_000 && '\u0000' !in csv &&
            csv.startsWith("\"Code\",\"Item\",\"Panel\",") && csv.contains("\"Rotated\"\r\n\"") && csv.endsWith('"')
    }
}
