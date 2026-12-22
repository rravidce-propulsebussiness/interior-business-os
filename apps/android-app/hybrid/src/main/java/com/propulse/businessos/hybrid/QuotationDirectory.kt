package com.propulse.businessos.hybrid

import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.Locale

/** The server supplies one authorized row per quotation root. Page only those
 * rows; the shared React projector owns the website cards and money display. */
internal object QuotationDirectory {
    private const val PATH="/dashboard/quotations"
    private val parameters=setOf("q","page","status")

    fun accepts(uri:Uri):Boolean {
        if(uri.encodedPath!=PATH)return false
        return uri.queryParameterNames.all { key ->
            val value=uri.getQueryParameter(key).orEmpty()
            uri.getQueryParameters(key).size==1 && key in parameters && when(key) {
                "q" -> value.trim().length<=100 && value.none { it.isISOControl() }
                "page" -> value.matches(Regex("[0-9]+")) && (value.toIntOrNull()?:0) in 1..200
                "status" -> value in setOf("","shared")
                else -> false
            }
        }
    }

    fun positions(index:JSONArray,uri:Uri,sharingAvailable:Boolean):List<Int> {
        require(accepts(uri) && index.length()<=5000)
        val query=uri.getQueryParameter("q").orEmpty().trim().lowercase(Locale.ROOT)
        val shared=uri.getQueryParameter("status")=="shared"
        return (0 until index.length()).filter { i ->
            val row=index.getJSONObject(i)
            row.getString("quotationNumber").lowercase(Locale.ROOT).startsWith(query) &&
                (!shared || row.optBoolean("hasIssued") && (!sharingAvailable || row.optBoolean("issuedShared")))
        }
    }

    fun select(props:JSONObject,uri:Uri,projected:Int?=null):JSONObject? {
        if(!accepts(uri) || !props.optBoolean("directoryComplete"))return null
        val rows=props.optJSONArray("records")?:return null
        if(rows.length()>5000)return null
        val ids=(0 until rows.length()).map { rows.getJSONObject(it).optString("id") }
        if(ids.distinct().size!=ids.size || ids.any { !NativeCallUiPolicy.validConnection(it) })return null
        val page=uri.getQueryParameter("page")?.toIntOrNull()?:1
        val positions=if(projected==null)positions(rows,uri,props.optBoolean("sharingAvailable")) else null
        val count=projected?:requireNotNull(positions).size
        if(count !in 0..5000)return null
        val selected=if(positions==null)rows else JSONArray(positions.drop((page-1)*25).take(25).map { rows.getJSONObject(it) })
        if(selected.length()!=minOf(25,(count-(page-1)*25).coerceAtLeast(0)))return null
        return props.put("records",selected).put("selection",JSONObject()
            .put("query",uri.getQueryParameter("q").orEmpty().trim()).put("page",page)
            .put("viewStatus",if(uri.getQueryParameter("status")=="shared")"shared" else "").put("total",count))
    }
}
