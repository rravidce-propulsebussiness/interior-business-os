package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** A request receipt confirms the original order request, never a supplier's
 * later acceptance, rejection, payment or delivery. */
internal object ProjectMarketplaceRequestCommands {
    fun marked(row:JSONObject)=row.has("projectMarketplaceRequest")
    fun marketplace(row:JSONObject)=row.optString("kind")=="site" && row.optJSONObject("input")?.optString("operation")=="marketplace_request"
    fun validateValues(values:JSONObject) {
        require(values.keys().asSequence().toSet()==setOf("offer"))
        if(!values.isNull("offer"))ProjectMarketplaceRequestSources.offer(values.getJSONObject("offer"))
    }
    fun selected(values:JSONObject):ProjectMarketplaceRequestSources.Offer? {
        validateValues(values);return if(values.isNull("offer"))null else ProjectMarketplaceRequestSources.offer(values.getJSONObject("offer"))
    }
    fun derive(target:ProjectMarketplaceRequestSources.Target,values:JSONObject):JSONObject {
        ProjectMarketplaceRequestSources.target(target.json());val offer=requireNotNull(selected(values))
        require(ProjectMarketplaceRequestSources.compatible(target,offer)) {"Choose a compatible current supplier offer. The original quote remains saved."}
        return JSONObject().put("operation","marketplace_request").put("projectId",target.projectId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun target(input:JSONObject):ProjectMarketplaceRequestSources.Target {
        require(input.optString("operation")=="marketplace_request")
        return ProjectMarketplaceRequestSources.selected(input.getString("projectId"),input.getJSONObject("target"))
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(input.keys().asSequence().toSet()==setOf("operation","projectId","target","values"))
        EditorRecovery.fingerprint(derive(target(input),input.getJSONObject("values")))==EditorRecovery.fingerprint(input)
    }.getOrDefault(false)
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(valid(input) && ProjectMarketplaceRequestSources.uuid(submission))
        val target=target(input);val offer=requireNotNull(selected(input.getJSONObject("values")))
        result.keys().asSequence().toSet()==setOf("ok","operation","projectId","materialId","orderId","submissionId","target","offer","total","status") &&
            result.opt("ok")==true && result.optString("operation")=="marketplace_request" && result.optString("projectId")==target.projectId &&
            result.optString("materialId")==target.materialId && result.optString("submissionId")==submission && ProjectMarketplaceRequestSources.uuid(result.optString("orderId")) &&
            EditorRecovery.fingerprint(result.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()) &&
            EditorRecovery.fingerprint(result.getJSONObject("offer"))==EditorRecovery.fingerprint(offer.json()) &&
            result.opt("total")==ProjectMarketplaceRequestSources.total(target.quantity,offer.price) && result.optString("status")=="requested"
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && ProjectMarketplaceRequestSources.uuid(owner.substringBefore(':')) && ProjectMarketplaceRequestSources.uuid(owner.substringAfter(':')) &&
            valid(input) && ProjectMarketplaceRequestSources.uuid(submission))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"project-marketplace-request-receipt" else "project-marketplace-request")
            .put("input",JSONObject(input.toString())).put("submissionId",submission)
    }
    fun same(a:ProjectMarketplaceRequestSources.Target,b:ProjectMarketplaceRequestSources.Target)=a.projectId==b.projectId && a.materialId==b.materialId
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:ProjectMarketplaceRequestSources.Target,exclude:String?=null):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null)
        val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length())
        var pending=false;var acknowledged=-1L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(marked(row))require(marketplace(row) && valid(row.getJSONObject("input")))
            if(row.optString("kind")!="site")continue
            val input=row.optJSONObject("input")?:continue;val phase=row.optString("state")
            if(marketplace(row) && !ProjectMarketplaceRequestSources.uuid(input.optString("projectId"))) {if(phase!="done")pending=true;continue}
            if(input.optString("projectId")!=target.projectId)continue
            if(phase in setOf("sending","review"))pending=true
            if(!marketplace(row))continue
            val other=runCatching {target(input)}.getOrNull()
            if(other==null) {if(phase!="done")pending=true;continue}
            if(!same(target,other))continue
            if(phase!="done")pending=true
            else if(marked(row)) {
                require(receipt(input,row.getString("key"),row.getJSONObject("receipt")))
                if(other.context==target.context)acknowledged=maxOf(acknowledged,other.version)
            }
        }
        return Evidence(pending,acknowledged)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val before=old[row.getString("key")]
            if(marked(row) || marketplace(row) || before?.let(::marked)==true || before?.let(::marketplace)==true)
                require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {"Supplier requests use their dedicated original review and receipt controls."}
        }
        val merged=ProjectStageLifecycleCommands.merge(prior,incoming,allows,bundled)
        val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if((marked(row) || marketplace(row)) && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
