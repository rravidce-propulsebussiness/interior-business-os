package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject

/** Saved revisions have independent grants; a quotation list is only a
 * membership boundary, never authority to edit a saved price or agreement. */
internal object QuotationWorkspaces {
    const val PREFIX="quotation-workspaces:"
    private val hash=Regex("[a-f0-9]{64}")
    private val permissionKeys=setOf("view","edit","price","share","create","discount")
    private val actionKeys=setOf("customBrand","interiorLine","interiorPackage")
    fun validActions(value:JSONObject):Boolean=value.keys().asSequence().toSet()==actionKeys && actionKeys.all {value.opt(it) is Boolean}
    private fun optionalActions(value:JSONObject):Boolean=!value.has("quotationActions") ||
        value.optJSONObject("quotationActions")?.let(::validActions)==true
    fun id(name:String):String?=name.removePrefix(PREFIX).takeIf {
        name.startsWith(PREFIX) && NativeCallUiPolicy.validConnection(it)
    }
    fun module(uri:Uri):String? {
        val path=uri.encodedPath?:return null
        if(!path.startsWith('/'))return null
        val parts=path.substring(1).split('/')
        if(parts.size!=4 || parts[0]!="dashboard" || parts[1]!="quotations" || parts[3]!="studio" ||
            !NativeCallUiPolicy.validConnection(parts[2]))return null
        if(uri.queryParameterNames.any { key ->
            val value=uri.getQueryParameter(key).orEmpty()
            uri.getQueryParameters(key).size!=1 || when(key) {
                "mode" -> value !in setOf("sft","custom","pdf")
                "step" -> value !in setOf("quote","files","payments")
                "package" -> !NativeCallUiPolicy.validConnection(value)
                "floors" -> !value.matches(Regex("[1-8]"))
                else -> true
            }
        })return null
        return PREFIX+parts[2].lowercase()
    }

    private fun permissions(value:JSONObject):Boolean =
        value.keys().asSequence().toSet()==permissionKeys && permissionKeys.all { value.opt(it) is Boolean } &&
            value.opt("view")==true

    fun permits(header:JSONObject,uri:Uri,owner:String):Boolean {
        val target=module(uri)?.let(::id)?:return false
        val access=header.optJSONObject("quotationAccess")?:return false
        return header.optString("module")==PREFIX+target && header.optString("mobileScope")==owner &&
            access.optString("revisionId")==target && access.optString("organizationId")==owner.substringAfter(':') &&
            NativeCallUiPolicy.validConnection(access.optString("quotationId")) && access.optInt("revisionVersion")>0 &&
            access.optString("revisionStatus") in setOf("draft","issued") &&
            access.optJSONObject("permissions")?.let(::permissions)==true && optionalActions(access)
    }

    fun select(props:JSONObject,uri:Uri):JSONObject?=runCatching {
        val target=module(uri)?.let(::id)?:return null
        val details=props.getJSONArray("details")
        require(details.length()==1)
        val row=details.getJSONObject(0)
        val data=row.getJSONObject("data")
        val access=props.getJSONObject("access")
        require(row.getString("id")==target && data.getString("revisionId")==target)
        for(key in listOf("revisionId","quotationId","organizationId","revisionVersion","revisionStatus"))
            require(data.get(key)==access.get(key))
        val dataPermissions=data.getJSONObject("permissions")
        val grant=access.getJSONObject("permissions")
        require(permissions(dataPermissions) && permissions(grant) && permissionKeys.all { dataPermissions.get(it)==grant.get(it) })
        require(optionalActions(data) && optionalActions(access) && data.has("quotationActions")==access.has("quotationActions"))
        if(data.has("quotationActions"))require(actionKeys.all {
            data.getJSONObject("quotationActions").get(it)==access.getJSONObject("quotationActions").get(it)
        })
        require(NativeCallUiPolicy.validConnection(access.getString("quotationId")) && access.getInt("revisionVersion")>0 &&
            access.getString("revisionStatus") in setOf("draft","issued"))
        JSONObject(data.toString())
    }.getOrNull()

    /** Revision IDs are kept in the encrypted index beside the root's ID. */
    fun index(row:JSONObject):JSONObject?=runCatching {
        val root=row.getString("id")
        require(NativeCallUiPolicy.validConnection(root))
        fun revision(item:JSONObject,issued:Boolean):String {
            val value=item.getJSONObject("row")
            val link=item.getJSONObject("revision")
            val id=value.getString("id")
            require(NativeCallUiPolicy.validConnection(id) && link.getString("id")==id && link.getString("quotation_id")==root &&
                value.getString("status") in (if(issued)setOf("issued") else setOf("draft","issued")))
            return id
        }
        val latest=row.getJSONObject("latest")
        val latestId=revision(latest,false)
        val result=JSONObject().put("latestRevisionId",latestId)
        if(row.getBoolean("hasIssued")) {
            val issued=row.optJSONObject("issued")?:latest
            result.put("issuedRevisionId",revision(issued,true))
        } else require(row.optJSONObject("issued")==null && latest.getJSONObject("row").getString("status")!="issued")
        result
    }.getOrNull()

    fun inventory(rows:JSONArray,indexed:Boolean):JSONArray {
        require(rows.length()<=5000)
        val found=linkedMapOf<String,String>()
        val roots=mutableSetOf<String>()
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i)
            val root=row.getString("id")
            require(NativeCallUiPolicy.validConnection(root) && roots.add(root))
            val ids=if(indexed)row else requireNotNull(index(row))
            val latest=ids.getString("latestRevisionId")
            val issued=ids.optString("issuedRevisionId")
            for(id in listOf(latest,issued).filter { it.isNotEmpty() }.distinct()) {
                require(NativeCallUiPolicy.validConnection(id) && id !in found)
                found[id]=root
            }
        }
        require(found.size<=5000)
        return JSONArray(found.map { (id,root)->JSONObject().put("id",id).put("quotationId",root) })
    }

    fun member(c:Context,base:String,owner:String,revision:String,quotation:String?=null):Boolean {
        if(!NativeCallUiPolicy.validConnection(revision))return false
        val key="$base:module:quotations"
        val saved=LocalWork.header(c,key)
        val duration=saved.optLong("leaseMs",OfflineGrant.DAY)
        if(saved.optString("mobileScope")!=owner || saved.optString("module")!="quotations" || !saved.optBoolean("directoryComplete") ||
            !hash.matches(saved.optString("version")) || duration>OfflineGrant.duration("quotations",Long.MAX_VALUE) ||
            !OfflineGrant.valid(saved.optLong("verified"),duration,System.currentTimeMillis()))return false
        val rows=saved.optJSONArray("directoryRevisionIds")?:run {
            val data=LocalWork.read(c,key)
            if(data.optString("version")!=saved.optString("version"))return false
            inventory(data.getJSONObject("options").getJSONObject("props").getJSONArray("records"),false)
        }
        return (0 until rows.length()).any {
            val row=rows.getJSONObject(it)
            row.optString("id")==revision && (quotation==null || row.optString("quotationId")==quotation)
        } && LocalWork.header(c,key).optString("version")==saved.getString("version") &&
            base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c)
    }

    fun pending(rows:JSONArray,after:String,limit:Int=12):List<String> {
        require(limit in 1..5000)
        val ids=(0 until rows.length()).map { rows.getJSONObject(it).getString("id").lowercase() }
        require(ids.size<=5000 && ids.distinct().size==ids.size && ids.all(NativeCallUiPolicy::validConnection))
        if(ids.isEmpty())return emptyList()
        val start=(ids.indexOf(after)+1).coerceAtLeast(0)%ids.size
        return (0 until minOf(limit,ids.size)).map { ids[(start+it)%ids.size] }
    }
}
