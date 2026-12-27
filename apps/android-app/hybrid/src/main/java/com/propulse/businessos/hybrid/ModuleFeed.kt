package com.propulse.businessos.hybrid

import org.json.JSONObject

/** A server checkpoint is opaque. The phone binds it to the stored module and
 * commits it with the exact records/authority; a probe never advances it. */
internal object ModuleFeed {
    private val revision=Regex("[0-9a-f]{64}")
    fun checkpoint(value:JSONObject):String? {
        if(!value.has("checkpoint"))return null
        val token=value.opt("checkpoint")
        require(token is String && token.isNotEmpty() && token.length<=4096 && token.toByteArray(Charsets.UTF_8).size<=4096) {"Invalid workspace checkpoint"}
        return token
    }
    fun request(body:JSONObject,prior:JSONObject,owner:String,name:String,version:String):JSONObject {
        val result=JSONObject(body.toString())
        if(ProjectWorkspaces.id(name)!=null && revision.matches(version) && prior.optString("version")==version &&
            prior.optString("mobileScope")==owner && prior.optString("module")==name)checkpoint(prior)?.let {result.put("checkpoint",it)}
        return result
    }
    fun retired(response:JSONObject,prior:JSONObject,owner:String,name:String):Boolean {
        if(!response.has("retired"))return false
        require(ProjectWorkspaces.id(name)!=null && response.opt("retired")==true &&
            response.keys().asSequence().toSet()==setOf("mobileScope","module","retired") &&
            response.optString("mobileScope")==owner && response.optString("module")==name &&
            prior.optString("mobileScope")==owner && prior.optString("module")==name &&
            revision.matches(prior.optString("version")) && checkpoint(prior)!=null) {"Unbound workspace retirement"}
        return true
    }
    fun validate(response:JSONObject,owner:String,name:String,priorVersion:String) {
        require(response.optString("mobileScope")==owner && revision.matches(response.optString("version")) && !response.has("retired"))
        val token=checkpoint(response)
        require(token==null || ProjectWorkspaces.id(name)!=null)
        // A changed-only probe has no applicable records or renewed authority.
        require(!response.has("changed") && !response.has("blocks"))
        if(response.has("feedReset")) {
            require(response.opt("feedReset")==true && ProjectWorkspaces.id(name)!=null && response.optJSONObject("options")!=null &&
                !response.has("batches") && !response.has("changes") && !response.has("removed")) {"A feed reset requires a complete snapshot"}
        }
        val options=response.optJSONObject("options")
        if(options!=null)require(options.optString("module")==name && options.optJSONObject("props")!=null && options.optJSONObject("shell")!=null)
        else require(response.getString("version")==priorVersion && !response.has("batches") && !response.has("changes") && !response.has("removed"))
    }
    fun unchanged(response:JSONObject,version:String)=response.optString("version")==version && !response.has("feedReset") && !response.has("options")
    fun same(expected:JSONObject,actual:JSONObject)=listOf("version","mobileScope","module","verified","leaseMs","checkpoint").all {actual.opt(it)==expected.opt(it)}
    fun acceptCheckpoint(data:JSONObject,response:JSONObject) {
        val next=checkpoint(response)
        if(next==null)data.remove("checkpoint") else data.put("checkpoint",next)
    }
}
