package com.propulse.businessos.hybrid

import org.json.JSONObject
import java.math.BigDecimal
import kotlin.math.abs

/**
 * Pure command/receipt/envelope validator for Priority 5 project commercial
 * actions (`project-commercial` / `project-commercial-receipt` kinds on
 * /api/mobile/editor): advance waiver, advance proforma invoice preparation,
 * and saved quotation-to-lead linking.
 */
internal object ProjectCommercialCommands {
    val actions = setOf("advance_waive", "advance_proforma", "quote_link")

    private fun validUtf8(value: String): Boolean =
        value.indexOf('\u0000') < 0 && Charsets.UTF_8.newEncoder().canEncode(value)

    private fun validPercent(value: Any?): Boolean {
        if (value !is Number || value is Boolean) return false
        val d = value.toDouble()
        if (!d.isFinite() || d < 0.01 || d > 100.0) return false
        return abs(d * 100.0 - Math.rint(d * 100.0)) < 1e-6 &&
            runCatching { BigDecimal.valueOf(d).stripTrailingZeros().scale() <= 2 }.getOrDefault(false)
    }

    fun valid(command: JSONObject): Boolean = runCatching {
        require(command.keys().asSequence().toSet() == setOf("projectId", "action", "input"))
        require(NativeCallUiPolicy.validConnection(command.optString("projectId")))
        val action = command.optString("action")
        require(action in actions)
        val input = command.getJSONObject("input")
        val keys = input.keys().asSequence().toSet()
        when (action) {
            "advance_waive" -> {
                require(keys == setOf("reason"))
                val reason = input.getString("reason")
                require(validUtf8(reason) && reason.trim().codePointCount(0, reason.trim().length) in 10..1000)
            }
            "advance_proforma" -> {
                require(keys == setOf("percent"))
                require(validPercent(input.opt("percent")))
            }
            "quote_link" -> {
                require(keys == setOf("lead_id", "quotation_id", "source_project_id"))
                require(NativeCallUiPolicy.validConnection(input.optString("lead_id")))
                require(NativeCallUiPolicy.validConnection(input.optString("quotation_id")))
                require(NativeCallUiPolicy.validConnection(input.optString("source_project_id")))
            }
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
            .put("kind", if (receiptOnly) "project-commercial-receipt" else "project-commercial")
            .put("input", JSONObject(command.toString()))
            .put("submissionId", submissionId)
    }

    fun receipt(command: JSONObject, submissionId: String, result: JSONObject): Boolean = runCatching {
        require(valid(command) && NativeCallUiPolicy.validConnection(submissionId))
        require(result.opt("ok") == true)
        val action = command.getString("action")
        require(result.optString("projectId") == command.getString("projectId"))
        require(result.optString("action") == action)
        require(result.optString("submissionId") == submissionId)
        val payload = result.getJSONObject("receipt")
        require(payload.optString("action") == action)
        val input = command.getJSONObject("input")
        when (action) {
            "advance_waive" -> {
                require(NativeCallUiPolicy.validConnection(payload.optString("contract_id")))
                require(payload.opt("waived") is Int && payload.getInt("waived") >= 0)
            }
            "advance_proforma" -> {
                require(NativeCallUiPolicy.validConnection(payload.optString("invoice_id")))
            }
            "quote_link" -> {
                require(payload.optString("lead_id") == input.getString("lead_id"))
                require(payload.optString("quotation_id") == input.getString("quotation_id"))
                require(payload.optString("source_project_id") == input.getString("source_project_id"))
            }
        }
        true
    }.getOrDefault(false)
}
