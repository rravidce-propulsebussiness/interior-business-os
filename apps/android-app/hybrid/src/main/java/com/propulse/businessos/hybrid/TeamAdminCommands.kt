package com.propulse.businessos.hybrid

import org.json.JSONObject

/**
 * Pure command/receipt/envelope validator for Priority 4 team administration
 * operations (`team-admin` / `team-admin-receipt` kinds on /api/mobile/editor).
 * One-time invitation code creation is intentionally excluded so plaintext
 * invite codes are never persisted in local queues or server receipt rows.
 */
internal object TeamAdminCommands {
    private val roleKeyPattern = Regex("^[a-z][a-z0-9_]*$")
    private val membershipStatuses = setOf("active", "suspended", "revoked")
    val actions = setOf(
        "invite_member",
        "set_membership_status",
        "set_member_role",
        "save_role",
        "invitation_revoke",
        "invitation_resend"
    )

    private fun validUtf8(value: String): Boolean =
        value.indexOf('\u0000') < 0 && Charsets.UTF_8.newEncoder().canEncode(value)

    private fun validOptionalUuid(obj: JSONObject, key: String): Boolean =
        !obj.has(key) || (obj.opt(key) is String && NativeCallUiPolicy.validConnection(obj.getString(key)))

    fun valid(command: JSONObject): Boolean = runCatching {
        require(command.keys().asSequence().toSet() == setOf("action", "input"))
        val action = command.optString("action")
        require(action in actions)
        val input = command.getJSONObject("input")
        val keys = input.keys().asSequence().toSet()
        when (action) {
            "invite_member" -> {
                require(keys == setOf("user_id") || keys == setOf("user_id", "branch_id"))
                require(NativeCallUiPolicy.validConnection(input.optString("user_id")))
                require(validOptionalUuid(input, "branch_id"))
            }
            "set_membership_status" -> {
                require(keys == setOf("membership_id", "status"))
                require(NativeCallUiPolicy.validConnection(input.optString("membership_id")))
                require(input.optString("status") in membershipStatuses)
            }
            "set_member_role" -> {
                require(keys.containsAll(setOf("membership_id", "role_id")))
                require(keys.all { it in setOf("membership_id", "role_id", "branch_id", "remove") })
                require(NativeCallUiPolicy.validConnection(input.optString("membership_id")))
                require(NativeCallUiPolicy.validConnection(input.optString("role_id")))
                require(validOptionalUuid(input, "branch_id"))
                if (input.has("remove")) require(input.opt("remove") is Boolean)
            }
            "save_role" -> {
                require(keys.containsAll(setOf("key", "name", "permissions")))
                require(keys.all { it in setOf("id", "key", "name", "permissions") })
                require(validOptionalUuid(input, "id"))
                require(input.opt("key") is String && roleKeyPattern.matches(input.getString("key")))
                require(input.opt("name") is String)
                val name = input.getString("name")
                require(validUtf8(name) && name.trim().length in 1..100)
                val perms = input.getJSONArray("permissions")
                require(perms.length() <= 200)
                for (i in 0 until perms.length()) {
                    val item = perms.opt(i)
                    require(item is String && item.length in 1..80 && validUtf8(item))
                }
            }
            "invitation_revoke", "invitation_resend" -> {
                require(keys == setOf("invitation_id"))
                require(NativeCallUiPolicy.validConnection(input.optString("invitation_id")))
            }
            else -> return false
        }
        true
    }.getOrDefault(false)

    fun envelope(owner: String, command: JSONObject, submissionId: String, receiptOnly: Boolean): JSONObject {
        require(
            owner.length == 73 &&
                NativeCallUiPolicy.validConnection(owner.substringBefore(':')) &&
                NativeCallUiPolicy.validConnection(owner.substringAfter(':')) &&
                valid(command) &&
                NativeCallUiPolicy.validConnection(submissionId)
        )
        return JSONObject()
            .put("owner", owner)
            .put("kind", if (receiptOnly) "team-admin-receipt" else "team-admin")
            .put("input", JSONObject(command.toString()))
            .put("submissionId", submissionId)
    }

    fun receipt(command: JSONObject, submissionId: String, result: JSONObject): Boolean = runCatching {
        require(valid(command) && NativeCallUiPolicy.validConnection(submissionId))
        require(result.opt("ok") == true)
        val action = command.getString("action")
        require(result.optString("action") == action)
        require(result.optString("submissionId") == submissionId)
        val payload = result.getJSONObject("receipt")
        require(payload.optString("action") == action)
        val input = command.getJSONObject("input")
        when (action) {
            "invite_member", "save_role" -> {
                require(NativeCallUiPolicy.validConnection(payload.optString("id")))
            }
            "set_membership_status" -> {
                require(payload.optString("membership_id") == input.getString("membership_id"))
                require(payload.optString("status") == input.getString("status"))
            }
            "set_member_role" -> {
                require(payload.optString("membership_id") == input.getString("membership_id"))
                require(payload.optString("role_id") == input.getString("role_id"))
                require(payload.opt("remove") == input.optBoolean("remove", false))
            }
            "invitation_revoke", "invitation_resend" -> {
                require(payload.optString("invitation_id") == input.getString("invitation_id"))
            }
        }
        true
    }.getOrDefault(false)
}
