package com.propulse.businessos.hybrid

import org.json.JSONObject

/**
 * Pure command/receipt/envelope validator for Priority 5 construction project
 * role assign/deactivate operations (`project-role` / `project-role-receipt`
 * kinds on /api/mobile/editor).
 */
internal object ProjectRoleCommands {
    val roles = setOf(
        "project_director", "project_manager", "architect", "structural_engineer",
        "site_engineer", "supervisor", "quality_inspector", "watchman",
        "procurement", "storekeeper", "electrical_engineer", "plumbing_engineer",
        "mep_engineer", "quantity_surveyor", "accounts_officer", "contractor"
    )

    fun valid(input: JSONObject): Boolean = runCatching {
        require(input.keys().asSequence().toSet() == setOf("operation", "projectId", "target", "values"))
        val op = input.optString("operation")
        require(op in setOf("role", "remove_role"))
        require(NativeCallUiPolicy.validConnection(input.optString("projectId")))
        val target = input.getJSONObject("target")
        val values = input.getJSONObject("values")
        when (op) {
            "role" -> {
                require(target.length() == 0)
                require(values.keys().asSequence().toSet() == setOf("user_id", "role"))
                require(NativeCallUiPolicy.validConnection(values.optString("user_id")))
                require(values.optString("role") in roles)
            }
            "remove_role" -> {
                require(values.length() == 0)
                require(target.keys().asSequence().toSet() == setOf("id", "version"))
                require(NativeCallUiPolicy.validConnection(target.optString("id")))
                val version = target.opt("version")
                require(version is Int && version > 0)
            }
        }
        true
    }.getOrDefault(false)

    fun envelope(owner: String, input: JSONObject, submissionId: String, receiptOnly: Boolean): JSONObject {
        require(
            owner.length == 73 &&
                NativeCallUiPolicy.validConnection(owner.substringBefore(':')) &&
                NativeCallUiPolicy.validConnection(owner.substringAfter(':')) &&
                valid(input) &&
                NativeCallUiPolicy.validConnection(submissionId)
        )
        return JSONObject()
            .put("owner", owner)
            .put("kind", if (receiptOnly) "project-role-receipt" else "project-role")
            .put("input", JSONObject(input.toString()))
            .put("submissionId", submissionId)
    }

    fun receipt(input: JSONObject, submissionId: String, result: JSONObject): Boolean = runCatching {
        require(valid(input) && NativeCallUiPolicy.validConnection(submissionId))
        require(result.opt("ok") == true)
        require(result.optString("operation") == input.getString("operation"))
        require(result.optString("projectId") == input.getString("projectId"))
        require(result.optString("submissionId") == submissionId)
        require(NativeCallUiPolicy.validConnection(result.optString("id")))
        if(input.getString("operation")=="remove_role")require(result.optString("id")==input.getJSONObject("target").getString("id"))
        require(result.opt("message") is String)
        true
    }.getOrDefault(false)
}
