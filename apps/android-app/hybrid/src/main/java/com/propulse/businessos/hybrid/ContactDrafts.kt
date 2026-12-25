package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import org.json.JSONArray
import org.json.JSONObject
import java.util.UUID

/** A contact form is editable text, never a pending business command. Its
 * mounted token cannot be renewed by reading another form's current state. */
internal object ContactDrafts {
    private val hash=Regex("[0-9a-f]{64}")
    private val fields=mapOf("clientName" to 200,"phone" to 40,"email" to 254,"location" to 200,
        "plotSize" to 200,"projectType" to 80,"notes" to 1000)
    fun exists(store:JSONObject)=store.has("contactDraft") && !store.isNull("contactDraft")
    fun token(key:String,store:JSONObject)=LocalWork.digest(key+"\u0000contact\u0000"+store.optString("contactEpoch","legacy")+
        "\u0000"+EditorRecovery.fingerprint(store.opt("contactDraft")))
    fun rotate(store:JSONObject):JSONObject=store.put("contactEpoch",UUID.randomUUID().toString())
    fun valid(draft:JSONObject):Boolean=runCatching {
        require(draft.toString().toByteArray().size<=65536 && NativeCallUiPolicy.validConnection(draft.getString("key")))
        require(draft.keys().asSequence().toSet()==setOf("key","leadId","industryKey","data"))
        val lead=draft.getString("leadId")
        require(lead.isEmpty() || NativeCallUiPolicy.validConnection(lead))
        require(draft.getString("industryKey").length<=80)
        val data=draft.getJSONObject("data")
        require(data.keys().asSequence().toSet()==fields.keys && fields.all { (name,limit) ->
            data.opt(name) is String && data.getString(name).length<=limit
        })
        true
    }.getOrDefault(false)

    fun allowed(draft:JSONObject,owner:String,now:Long,quotation:JSONObject,member:(String)->Boolean,
                leadGrant:(String)->JSONObject,historical:Boolean):Boolean=runCatching {
        if(!valid(draft))return false
        fun fresh(value:JSONObject,name:String):Boolean {
            val duration=value.optLong("leaseMs",OfflineGrant.DAY)
            return value.optString("mobileScope")==owner && hash.matches(value.optString("version")) &&
                duration<=OfflineGrant.duration(name,Long.MAX_VALUE) && OfflineGrant.valid(value.optLong("verified"),duration,now)
        }
        if(!fresh(quotation,"quotations"))return false
        val options=quotation.getJSONObject("options")
        val industry=draft.getString("industryKey")
        val industries=options.optJSONArray("industries")?:JSONArray()
        if(industry.isNotEmpty() && (0 until industries.length()).none { industries.getJSONObject(it).optString("key")==industry })return false
        val lead=draft.getString("leadId")
        if(lead.isEmpty())return !historical || options.opt("canPrepareWithoutLead")==true
        val leads=options.optJSONArray("leads")?:return false
        if(!member(lead) || (0 until leads.length()).none { leads.getJSONObject(it).optString("id")==lead })return false
        if(!historical)return true
        val name=LeadWorkspaces.PREFIX+lead
        val grant=leadGrant(lead)
        fresh(grant,name) && LeadWorkspaces.permits(grant,Uri.parse("/dashboard/crm/leads/$lead"),owner) &&
            grant.optJSONObject("leadAccess")?.optJSONObject("permissions")?.opt("quote")==true
    }.getOrDefault(false)

    fun allowed(c:Context,owner:String,menu:String,draft:JSONObject,historical:Boolean=false):Boolean=runCatching {
        val base="editor:$owner:$menu:quotation-options"
        if(base!=QuotationRuntime.key(c) || owner!=ChatFiles.scope(c) || !EditorAccess.policy(c,owner,menu).contact())return false
        val saved=LocalWork.read(c,base)
        val lead=draft.optString("leadId")
        if(lead.isNotEmpty())LeadQuotation.attach(c,base,owner,saved.getJSONObject("options"),lead)
        val yes=allowed(draft,owner,System.currentTimeMillis(),saved,
            {!historical && !ModuleRuntime.enabled(c) || LeadWorkspaces.member(c,base,owner,it)},
            {LocalWork.header(c,"$base:module:${LeadWorkspaces.PREFIX}$it")},historical)
        yes && base==QuotationRuntime.key(c) && owner==ChatFiles.scope(c)
    }.getOrDefault(false)

    fun projection(c:Context,owner:String,menu:String,store:JSONObject):JSONObject {
        val draft=store.optJSONObject("contactDraft")
        val visible=draft!=null && allowed(c,owner,menu,draft,store.optBoolean("contactRecovered"))
        return JSONObject().put("contactToken",token("editor:$owner:$menu",store))
            .put("contactDraft",if(visible)draft else JSONObject.NULL).put("contactBlocked",exists(store) && !visible)
    }

    fun write(key:String,store:JSONObject,draft:JSONObject,expected:String):JSONObject {
        require(expected==token(key,store)) { "This contact form changed. Reopen it before saving; the earlier copy is retained." }
        require(valid(draft)) { "Check the contact draft fields." }
        require(!exists(store) || store.optJSONObject("contactDraft")?.optString("key")==draft.getString("key")) {
            "Another contact draft is saved. Recover or reopen it before replacing it."
        }
        require(!collides(store,draft.getString("key"))) { "This contact draft already has a saved quotation operation." }
        return rotate(JSONObject(store.toString()).put("contactDraft",JSONObject(draft.toString())))
    }

    fun writable(store:JSONObject,draft:JSONObject,allowed:(JSONObject,Boolean)->Boolean):Boolean {
        val historical=store.optBoolean("contactRecovered")
        // A still-mounted form may not replace newly hidden text by changing
        // its selected lead. That original slot must remain recoverable.
        if(exists(store)) {
            val prior=store.optJSONObject("contactDraft")?:return false
            if(!allowed(prior,historical))return false
        }
        return allowed(draft,historical)
    }

    fun consume(store:JSONObject,rows:JSONArray,created:JSONObject?) {
        val draft=store.optJSONObject("contactDraft")
        val key=draft?.optString("key")
        val matches=if(key.isNullOrEmpty())emptyList() else
            (0 until rows.length()).map {rows.getJSONObject(it)}.filter {it.optString("key")==key}
        if(matches.isEmpty()) {
            require(created==null)
            return
        }
        require(matches.size==1 && created!=null &&
            EditorRecovery.fingerprint(created)==EditorRecovery.fingerprint(draft) &&
            matches.single().optString("kind")=="quote") {
            "This contact draft can only be used by its current quotation form. Both copies remain saved."
        }
        store.remove("contactDraft")
        store.remove("contactRecovered")
        rotate(store)
    }

    fun collides(store:JSONObject,key:String):Boolean {
        val rows=store.optJSONArray("rows")?:return false
        return (0 until rows.length()).any {rows.getJSONObject(it).optString("key")==key}
    }

    fun creation(key:String,store:JSONObject,row:JSONObject,expected:String):JSONObject {
        require(expected==token(key,store)) { "This contact form changed. Reopen it before creating a quotation." }
        val draft=store.getJSONObject("contactDraft")
        require(valid(draft) && row.getString("key")==draft.getString("key") && row.getString("kind")=="quote" &&
            row.optString("state") in setOf("draft","pending") && !row.has("recovery") && !row.has("remote") && !row.has("file"))
        val input=row.getJSONObject("input")
        val lead=draft.getString("leadId")
        require(fields.keys.all {input.opt(it)==draft.getJSONObject("data").get(it)} &&
            input.keys().asSequence().all {it in fields || it in setOf("leadId","industryKey","currency")} &&
            (if(lead.isNotEmpty())input.optString("leadId")==lead else input.isNull("leadId") &&
                draft.getString("industryKey").isNotEmpty() && input.optString("industryKey")==draft.getString("industryKey")))
        return draft
    }
}
