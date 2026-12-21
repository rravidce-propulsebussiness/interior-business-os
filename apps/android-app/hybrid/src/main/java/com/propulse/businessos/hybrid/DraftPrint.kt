package com.propulse.businessos.hybrid

import android.app.Activity
import android.print.PrintManager
import android.text.TextUtils
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Toast
import org.json.JSONObject

/** A separate, script-free document keeps dashboard controls and unrelated
 * customer data out of the Android print preview. Never accept HTML or URLs. */
internal class DraftPrint(private val activity:Activity) {
    private var pending:WebView?=null
    fun close(){
        pending?.destroy()
        pending=null
    }
    fun show(raw:String,scope:String){
        if(pending!=null || scope.isEmpty())return
        runCatching {
            require(raw.length<=512000)
            val input=JSONObject(raw)
            val rows=input.getJSONArray("rows")
            require(rows.length() in 1..1500)
            val html=buildString {
                append("""<!doctype html><meta charset="utf-8"><style>
                    @page{margin:16mm}body{font:14px sans-serif;color:#281f1c}
                    h1{color:#88352b}table{border-collapse:collapse;width:100%;table-layout:fixed}
                    th,td{padding:10px;text-align:left;vertical-align:top;overflow-wrap:anywhere;white-space:pre-wrap;border-bottom:1px solid #eeded9}
                    tr{break-inside:avoid}th{color:#88352b;width:35%}thead td{font-weight:bold;color:#88352b}
                    </style><h1>""")
                append(TextUtils.htmlEncode(input.getString("title")))
                append("</h1><table><thead><tr><td colspan='2'>DRAFT · Prepared on phone · For review only</td></tr></thead><tbody>")
                for(i in 0 until rows.length()){
                    val row=rows.getJSONArray(i)
                    append("<tr><th>").append(TextUtils.htmlEncode(row.getString(0)))
                    append("</th><td>").append(TextUtils.htmlEncode(row.getString(1))).append("</td></tr>")
                }
                append("</tbody></table>")
            }
            val preview=WebView(activity)
            pending=preview
            preview.settings.apply {
                blockNetworkLoads=true
                allowFileAccess=false
                allowContentAccess=false
            }
            preview.webViewClient=object:WebViewClient(){
                override fun onPageFinished(view:WebView,url:String){
                    if(view!==pending || activity.isDestroyed)return
                    view.webViewClient=WebViewClient()
                    if(ChatFiles.scope(activity)!=scope){close();return}
                    runCatching {
                        val name="Business OS draft"
                        val job=activity.getSystemService(PrintManager::class.java)
                            .print(name,view.createPrintDocumentAdapter(name),null)
                        val handler=android.os.Handler(activity.mainLooper)
                        handler.postDelayed(object:Runnable {
                            override fun run(){
                                if(view!==pending)return
                                if(job.isCancelled || job.isCompleted || job.isFailed)close()
                                else handler.postDelayed(this,1000L)
                            }
                        },1000L)
                    }.onFailure { failed() }
                }
            }
            preview.loadDataWithBaseURL(null,html,"text/html","UTF-8",null)
        }.onFailure { failed() }
    }
    private fun failed(){
        close()
        Toast.makeText(activity,"Unable to open the draft for printing.",Toast.LENGTH_LONG).show()
    }
}
