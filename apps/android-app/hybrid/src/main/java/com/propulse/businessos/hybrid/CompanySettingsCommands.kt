package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Dedicated settings commands never inherit a generic record/workflow write
 * grant. Uncertain commands recover only their original immutable receipt. */
internal object CompanySettingsCommands {
    private fun fields(value:JSONObject)=CompanySettingsValues.fields(value)
    fun marked(row:JSONObject)=row.has("companySettings")
    fun operation(row:JSONObject)=row.optJSONObject("input")?.optString("operation")=="settings_save"
    fun settings(row:JSONObject)=row.optString("kind")=="record" && operation(row)
    fun legacy(row:JSONObject)=row.optString("kind")=="workflow" || row.optString("kind")=="record" && row.optJSONObject("input")?.optString("section")=="branding"
    fun genericAllowed(row:JSONObject,bundled:Boolean)=!marked(row) && !operation(row) && (!bundled || !legacy(row))
    fun validateValues(section:String,values:JSONObject,historical:Boolean=false)=CompanySettingsValues.raw(section,values,historical)
    fun derive(target:CompanySettingsSources.Target,values:JSONObject):JSONObject {
        CompanySettingsSources.target(target.json());require(target.version<=CompanySettingsSources.MAX_WRITE_VERSION);CompanySettingsValues.canonical(target.section,values)
        if(target.section=="workflow" && target.key!="workflow:__new__")require(values.getString("industryKey")==target.key.removePrefix("workflow:"))
        return JSONObject().put("operation","settings_save").put("organizationId",target.organizationId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun target(input:JSONObject):CompanySettingsSources.Target {
        require(input.optString("operation")=="settings_save");return CompanySettingsSources.selected(input.getString("organizationId"),input.getJSONObject("target"))
    }
    fun valid(input:JSONObject):Boolean=runCatching {
        require(fields(input)==setOf("operation","organizationId","target","values"));derive(target(input),input.getJSONObject("values"));true
    }.getOrDefault(false)
    fun original(target:CompanySettingsSources.Target,values:JSONObject):JSONObject {
        CompanySettingsSources.target(target.json());require(target.version<=CompanySettingsSources.MAX_WRITE_VERSION)
        CompanySettingsValues.raw(target.section,values,historical=true)
        fun scalar(value:Any?):Boolean=when(value) {
            is String->ProjectStageQcSources.unicode(value)
            is JSONObject->value.keys().asSequence().all {scalar(value.get(it))}
            is JSONArray->(0 until value.length()).all {scalar(value.get(it))}
            else->true
        }
        require(scalar(values))
        if(target.section=="workflow")require(Regex("[a-z][a-z0-9-]{0,59}").matches(values.getString("industryKey")) && values.getJSONArray("rows").length()>0 &&
            (target.key=="workflow:__new__" || values.getString("industryKey")==target.key.removePrefix("workflow:")))
        return JSONObject().put("operation","settings_save").put("organizationId",target.organizationId).put("target",target.publicJson()).put("values",JSONObject(values.toString()))
    }
    fun original(input:JSONObject):Boolean=runCatching {
        require(fields(input)==setOf("operation","organizationId","target","values"));original(target(input),input.getJSONObject("values"));true
    }.getOrDefault(false)
    fun receipt(input:JSONObject,submission:String,result:JSONObject):Boolean=runCatching {
        require(original(input) && CompanySettingsSources.uuid(submission));val target=target(input);val values=input.getJSONObject("values");val saved=result.getJSONObject("result")
        fields(result)==setOf("ok","operation","organizationId","submissionId","target","values","result") && result.opt("ok")==true &&
            result.optString("operation")=="settings_save" && result.optString("organizationId")==target.organizationId && result.optString("submissionId")==submission &&
            EditorRecovery.fingerprint(result.getJSONObject("target"))==EditorRecovery.fingerprint(target.publicJson()) &&
            EditorRecovery.fingerprint(result.getJSONObject("values"))==EditorRecovery.fingerprint(values) &&
            fields(saved)==setOf("saved","recordId","version") && saved.opt("saved")==true && CompanySettingsSources.version(saved.opt("version")) && saved.getLong("version")==target.version+1 &&
            saved.optString("recordId")==if(target.section=="invoice_template")values.getString("templateId") else target.recordId
    }.getOrDefault(false)
    fun envelope(owner:String,input:JSONObject,submission:String,receiptOnly:Boolean):JSONObject {
        require(owner.length==73 && CompanySettingsSources.uuid(owner.substringBefore(':')) && CompanySettingsSources.uuid(owner.substringAfter(':')) && (if(receiptOnly)original(input) else valid(input)) &&
            target(input).organizationId==owner.substringAfter(':') && CompanySettingsSources.uuid(submission))
        return JSONObject().put("owner",owner).put("kind",if(receiptOnly)"company-settings-receipt" else "company-settings").put("input",JSONObject(input.toString())).put("submissionId",submission)
    }
    fun same(a:CompanySettingsSources.Target,b:CompanySettingsSources.Target)=a.organizationId==b.organizationId && a.key==b.key
    data class Evidence(val pending:Boolean=false,val acknowledgedVersion:Long=-1)
    fun evidence(queue:JSONObject,target:CompanySettingsSources.Target,exclude:String?=null):Evidence {
        require(!queue.has("rows") || queue.optJSONArray("rows")!=null);val rows=queue.optJSONArray("rows")?:JSONArray();require(rows.length()<=250)
        require((0 until rows.length()).map {rows.getJSONObject(it).getString("key")}.distinct().size==rows.length());var pending=false;var acknowledged=-1L
        for(i in 0 until rows.length()) {
            val row=rows.getJSONObject(i);if(row.optString("key")==exclude)continue
            if(marked(row))require(settings(row) && original(row.getJSONObject("input")))
            if(!settings(row))continue
            val other=runCatching {target(row.getJSONObject("input"))}.getOrNull();val phase=row.optString("state")
            if(other==null) {if(phase!="done")pending=true;continue}
            if(!same(target,other))continue
            if(phase!="done")pending=true else if(marked(row)) {
                require(receipt(row.getJSONObject("input"),row.getString("key"),row.getJSONObject("receipt")))
                if(other.context==target.context)acknowledged=maxOf(acknowledged,other.version)
            }
        }
        return Evidence(pending,acknowledged)
    }
    fun merge(prior:JSONArray,incoming:JSONArray,allows:(JSONObject)->Boolean,bundled:Boolean):JSONArray {
        val old=(0 until prior.length()).map {prior.getJSONObject(it)}.associateBy {it.getString("key")}
        for(i in 0 until incoming.length()) {
            val row=incoming.getJSONObject(i);val before=old[row.getString("key")]
            if(marked(row) || operation(row) || bundled && legacy(row) || before?.let {marked(it) || operation(it) || bundled && legacy(it)}==true)
                require(before!=null && EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row)) {"Settings use their dedicated original review and receipt controls."}
        }
        val merged=ProjectMaterialTransitionCommands.merge(prior,incoming,allows,bundled);val ids=(0 until merged.length()).map {merged.getJSONObject(it).getString("key")}.toSet()
        for(row in old.values)if((marked(row) || operation(row) || bundled && legacy(row)) && row.optString("state")!="done" && row.getString("key") !in ids)merged.put(row)
        require(merged.length()<=250);return merged
    }
}
