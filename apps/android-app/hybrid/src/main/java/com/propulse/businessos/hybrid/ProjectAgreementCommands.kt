package com.propulse.businessos.hybrid

import org.json.JSONObject

/**
 * Pure command/receipt/envelope validator for Priority 5 signed agreement and
 * owner exception decisions (`project-agreement` / `project-agreement-receipt`
 * kinds on /api/mobile/editor).
 */
internal object ProjectAgreementCommands {
    private fun validUtf8(value: String): Boolean =
        value.indexOf('\u0000') < 0 && Charsets.UTF_8.newEncoder().canEncode(value)

    fun valid(input: JSONObject): Boolean = runCatching {
        require(input.keys().asSequence().toSet() == setOf("operation", "projectId", "target", "values"))
        val op = input.optString("operation")
        require(op in setOf("agreement", "exception"))
        require(NativeCallUiPolicy.validConnection(input.optString("projectId")))
        val target = input.getJSONObject("target")
        require(target.keys().asSequence().toSet() == setOf("contractId"))
        require(NativeCallUiPolicy.validConnection(target.optString("contractId")))
        val values = input.getJSONObject("values")
        val keys = values.keys().asSequence().toSet()
        when (op) {
            "agreement" -> {
                require(keys == setOf("media_id", "note"))
                require(NativeCallUiPolicy.validConnection(values.optString("media_id")))
                val note = values.getString("note")
                require(validUtf8(note) && note.trim().codePointCount(0, note.trim().length) in 12..3000)
            }
            "exception" -> {
                require(keys == setOf("reason", "reference") || keys == setOf("reason", "reference", "media_id"))
                val reason = values.getString("reason")
                val reference = values.getString("reference")
                require(validUtf8(reason) && validUtf8(reference))
                require(reason.trim().codePointCount(0, reason.trim().length) in 30..3000)
                require(reference.trim().codePointCount(0, reference.trim().length) in 8..1000)
                if ("media_id" in keys) {
                    val media = values.getString("media_id").trim()
                    require(media.isEmpty() || NativeCallUiPolicy.validConnection(media))
                }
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
            .put("kind", if (receiptOnly) "project-agreement-receipt" else "project-agreement")
            .put("input", JSONObject(input.toString()))
            .put("submissionId", submissionId)
    }

    fun receipt(input: JSONObject, submissionId: String, result: JSONObject): Boolean = runCatching {
        require(valid(input) && NativeCallUiPolicy.validConnection(submissionId))
        require(result.opt("ok") == true)
        require(result.optString("operation") == input.getString("operation"))
        require(result.optString("projectId") == input.getString("projectId"))
        require(result.optString("contractId") == input.getJSONObject("target").getString("contractId"))
        require(result.optString("submissionId") == submissionId)
        require(NativeCallUiPolicy.validConnection(result.optString("eventId")))
        if (result.has("uploaded")) require(result.opt("uploaded") is Boolean)
        if (result.has("mediaId")) require(NativeCallUiPolicy.validConnection(result.optString("mediaId")))
        require(result.opt("message") is String)
        true
    }.getOrDefault(false)
}
