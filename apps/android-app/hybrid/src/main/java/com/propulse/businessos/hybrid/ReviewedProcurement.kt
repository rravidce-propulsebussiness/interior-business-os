package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Only an unchanged draft explicitly reviewed while connected may enter
 * the native procurement queue. Legacy raw pending entries are not replayed.
 * The canonical server action authorizes every actual write. */
internal object ReviewedProcurement {
    private const val marker="reviewedProcurement"
    private val operations=setOf("order_amount","material_permission")
    private val money=Regex("[0-9]+(?:[.][0-9]{1,2})?")
    private fun keys(value:JSONObject)=value.keys().asSequence().toSet()
    private fun list(rows:JSONArray)=(0 until rows.length()).map {rows.getJSONObject(it)}
    fun marked(row:JSONObject)=row.has(marker)
    private fun supported(row:JSONObject)=row.optString("kind")=="site" &&
        row.optJSONObject("input")?.optString("operation") in operations

    fun valid(row:JSONObject):Boolean=runCatching {
        require(supported(row) && !row.has("file") &&
            NativeCallUiPolicy.validConnection(row.getString("key")))
        val input=row.getJSONObject("input")
        require(keys(input)==setOf("projectId","operation","values","target") &&
            NativeCallUiPolicy.validConnection(input.getString("projectId")) &&
            input.getJSONObject("target").length()==0)
        val values=input.getJSONObject("values")
        when(input.getString("operation")) {
            "order_amount" -> {
                require(keys(values)==setOf("material_id","order_amount") &&
                    NativeCallUiPolicy.validConnection(values.getString("material_id")))
                val amount=(values.opt("order_amount") as? String ?: error("Invalid amount")).trim()
                require(money.matches(amount) &&
                    (amount.toDoubleOrNull() ?: Double.POSITIVE_INFINITY)<=100000000)
            }
            "material_permission" -> require(keys(values)==setOf("user_id","allowed") &&
                NativeCallUiPolicy.validConnection(values.getString("user_id")) &&
                values.opt("allowed") in setOf("true","false"))
            else -> error("Unknown reviewed operation")
        }
        true
    }.getOrDefault(false)

    private fun digest(row:JSONObject)=EditorRecovery.fingerprint(JSONObject()
        .put("key",row.getString("key")).put("input",row.getJSONObject("input")))

    private fun approved(row:JSONObject)=
        !row.has("recovery") && valid(row) && row.optString(marker)==digest(row)

    fun ready(row:JSONObject)=row.optString("state")=="pending" && approved(row)
    fun dispatchable(row:JSONObject,claim:String)=row.optString("state")=="sending" &&
        NativeCallUiPolicy.validConnection(claim) && row.optString("claim")==claim && approved(row)

    /** A renderer cannot create a native approval marker, alter an approved
     * payload, remove a pending claim or rearm an uncertain submission. */
    fun admit(prior:JSONArray,next:JSONArray,bundled:Boolean,connected:(JSONObject)->Boolean) {
        val old=list(prior).associateBy {it.getString("key")}
        val proposed=list(next).associateBy {it.getString("key")}
        for(before in old.values.filter(::marked)) {
            val after=proposed[before.getString("key")]
            if(after==null)require(before.optString("state") in setOf("review","done")) {
                "A submitted procurement operation remains retained."
            }
            else require(EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(after)) {
                "Review the original procurement operation. Its saved submission cannot be changed."
            }
        }
        for(row in proposed.values) {
            val before=old[row.getString("key")]
            if(marked(row)) {
                require(before!=null && marked(before)) {"Review the original saved draft first."}
                continue
            }
            if(!bundled || !supported(row))continue
            if(before!=null && before.optString("state")!="draft" &&
                row.optString("state")=="draft")error("Review the earlier procurement outcome before starting again.")
            if(row.optString("state")!="pending")continue
            // Earlier unmarked pending copies remain saved, never dispatched.
            if(before!=null && before.optString("state")=="pending" &&
                EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row))continue
            require(before!=null && before.optString("state")=="draft" &&
                valid(row) && !row.has("recovery") && !before.has("recovery") &&
                EditorRecovery.fingerprint(JSONObject(before.toString()).put("state","pending"))==
                    EditorRecovery.fingerprint(row)) {
                "Review the exact saved procurement draft with Sync connected."
            }
            // Evaluate the stricter marked-row grant, not the generic site
            // directory permission, before persisting a native approval.
            val approved=JSONObject(row.toString()).put(marker,digest(row))
            require(connected(approved)) {"Current project access and Sync are required."}
            row.put(marker,approved.getString(marker))
        }
    }
}
