package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/**
 * Project-role commands require explicit review of a durably saved draft.
 * The renderer cannot create a native approval, alter a dispatched original,
 * or turn an uncertain result into a new submission.
 */
internal object ReviewedProjectRole {
    private const val MARKER="reviewedProjectRole"
    fun supported(row:JSONObject)=row.optString("kind")=="site" &&
        row.optJSONObject("input")?.optString("operation") in setOf("role","remove_role")
    fun marked(row:JSONObject)=row.has(MARKER)
    fun valid(row:JSONObject)=runCatching {
        supported(row) && !row.has("file") && !row.has("recovery") &&
            NativeCallUiPolicy.validConnection(row.optString("key")) &&
            ProjectRoleCommands.valid(row.getJSONObject("input"))
    }.getOrDefault(false)
    private fun digest(row:JSONObject)=EditorRecovery.fingerprint(JSONObject()
        .put("key",row.getString("key")).put("input",row.getJSONObject("input")))
    private fun approved(row:JSONObject)=valid(row) && row.optString(MARKER)==digest(row)
    fun ready(row:JSONObject)=row.optString("state")=="pending" && approved(row)
    fun dispatchable(row:JSONObject)=row.optString("state")=="sending" && approved(row) &&
        NativeCallUiPolicy.validConnection(row.optString("claim"))
    fun receiptReady(row:JSONObject)=row.optString("state") in setOf("sending","review") && approved(row)
    private fun list(rows:JSONArray)=(0 until rows.length()).map {rows.getJSONObject(it)}
    fun admit(prior:JSONArray,next:JSONArray,bundled:Boolean,connected:(JSONObject)->Boolean) {
        val old=list(prior).associateBy {it.getString("key")}
        val proposed=list(next).associateBy {it.getString("key")}
        for(before in old.values.filter(::marked)) {
            val after=proposed[before.getString("key")]
            if(after==null)require(before.optString("state")=="done") {
                "A submitted project-role change remains retained for receipt review."
            }
            else require(EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(after)) {
                "The original project-role submission cannot be changed."
            }
        }
        for(row in proposed.values) {
            val before=old[row.getString("key")]
            if(marked(row)) {
                require(before!=null && marked(before)) {"Review the saved project-role draft first."}
                continue
            }
            if(!bundled || !supported(row))continue
            if(before!=null && before.optString("state")!="draft" && row.optString("state")=="draft")
                error("Review the earlier project-role outcome before starting again.")
            if(row.optString("state")!="pending")continue
            // Preserve an older unsupported pending copy without dispatching it.
            if(before?.optString("state")=="pending" &&
                EditorRecovery.fingerprint(before)==EditorRecovery.fingerprint(row))continue
            require(before!=null && before.optString("state")=="draft" && valid(row) && valid(before) &&
                EditorRecovery.fingerprint(JSONObject(before.toString()).put("state","pending"))==
                    EditorRecovery.fingerprint(row)) {"Review the exact saved project-role draft."}
            val project=row.getJSONObject("input").getString("projectId")
            require(proposed.values.none {other ->
                other.optString("key")!=row.optString("key") && supported(other) &&
                    other.optString("state") in setOf("pending","sending","review") &&
                    other.getJSONObject("input").optString("projectId")==project
            }) {"A previous project-role change needs confirmation."}
            val checked=JSONObject(row.toString()).put(MARKER,digest(row))
            require(connected(checked)) {"Current project team authority and connected Sync are required."}
            row.put(MARKER,checked.getString(MARKER))
        }
    }
}
