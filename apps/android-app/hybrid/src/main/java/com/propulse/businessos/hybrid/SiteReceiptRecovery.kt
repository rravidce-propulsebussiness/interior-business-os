package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject

/** Reconcile interrupted generic site sends through read-only receipts.
 * A round receipt cannot establish that a separately uploaded photo arrived.
 */
internal object SiteReceiptRecovery {
    fun ready(row: JSONObject): Boolean {
        if (row.opt("kind") != "site" || row.optString("state") !in setOf("sending", "review") ||
            row.has("recovery") || row.has("projectCuring") ||
            row.has("projectMaterialRequest") || !NativeCallUiPolicy.validConnection(row.optString("key"))
        ) return false
        val input = row.optJSONObject("input") ?: return false
        if (input.has("localPreparation")) return false
        if (ReviewedProjectRole.marked(row) || ReviewedProjectRole.supported(row))
            return ReviewedProjectRole.receiptReady(row)
        if (row.has("file")) {
            val file = row.optJSONObject("file") ?: return false
            if (input.opt("operation") != "curing" || file.opt("sha256") !is String ||
                !Regex("[0-9a-f]{64}").matches(file.getString("sha256"))) return false
        }
        return when (input.optString("operation")) {
            "materials" -> ProjectMaterialRequestCommands.valid(input)
            "curing", "plan" -> ProjectCuringCommands.valid(input)
            else -> false
        }
    }

    fun lookup(owner: String, row: JSONObject): JSONObject {
        require(ready(row))
        val input = row.getJSONObject("input")
        val key = row.getString("key")
        val envelope = when(input.getString("operation")) {
            "role","remove_role" -> ProjectRoleCommands.envelope(owner,input,key,true)
            "materials" -> ProjectMaterialRequestCommands.envelope(owner,input,key,true)
            else -> ProjectCuringCommands.envelope(owner,input,key,true)
        }
        row.optJSONObject("file")?.let { envelope.put("photoSha256", it.getString("sha256")) }
        return envelope
    }

    fun match(rows: JSONArray, original: JSONObject): JSONObject? {
        val saved = (0 until rows.length()).map { rows.getJSONObject(it) }
            .singleOrNull { it.opt("key") == original.opt("key") } ?: return null
        return saved.takeIf {
            ready(it) && EditorRecovery.fingerprint(it) == EditorRecovery.fingerprint(original)
        }
    }

    fun apply(rows: JSONArray, original: JSONObject, result: JSONObject): Boolean {
        val saved = match(rows, original) ?: return false
        val input = saved.getJSONObject("input")
        val key = saved.getString("key")
        val receipt = if (saved.has("file")) {
            if (result.opt("photoSha256") != saved.getJSONObject("file").getString("sha256")) return false
            JSONObject(result.toString()).also { it.remove("photoSha256") }
        } else result
        val confirmed = when(input.getString("operation")) {
            "role","remove_role" -> ProjectRoleCommands.receipt(input,key,receipt)
            "materials" -> ProjectMaterialRequestCommands.receipt(input,key,receipt)
            else -> ProjectCuringCommands.receipt(input,key,receipt)
        }
        if (!confirmed || !DocumentSync.siteAcknowledged(saved, result)) return false
        DocumentSync.resolve(saved, result)
        saved.remove("error")
        return saved.opt("state") == "done"
    }
}
