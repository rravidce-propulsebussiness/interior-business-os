package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import java.time.Instant
import java.time.LocalDate
import java.time.temporal.ChronoUnit

/**
 * Pure command/receipt/merge validator for Priority 6 curing rounds and curing
 * schedule plans. Matches the distinct `/api/mobile/editor` kinds
 * `project-curing` and `project-curing-receipt` and keeps accepted receipts
 * immutable and raw drafts protected from generic writes or duplicate replay.
 */
internal object ProjectCuringCommands {
    private val isoDate = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val roundTime = Regex("^([01]\\d|2[0-3]):[0-5]\\d$")
    private val nonNegativeInt = Regex("^(0|[1-9]\\d{0,3})$")
    private val graceInt = Regex("^([1-9]\\d{1,2})$")

    fun marked(row: JSONObject): Boolean = row.has("projectCuring")
    fun curing(row: JSONObject): Boolean =
        row.optString("kind") == "site" &&
            row.optJSONObject("input")?.optString("operation") in setOf("curing", "plan")

    private fun validUtf8(value: String): Boolean =
        value.indexOf('\u0000') < 0 && Charsets.UTF_8.newEncoder().canEncode(value)

    private fun validDate(value: String): Boolean =
        isoDate.matches(value) && runCatching { LocalDate.parse(value) }.isSuccess

    private fun validDateTimeWithOffset(value: String): Boolean = runCatching {
        Instant.parse(value)
    }.isSuccess || runCatching {
        java.time.OffsetDateTime.parse(value)
    }.isSuccess

    private fun validRound(input: JSONObject): Boolean = runCatching {
        require(input.keys().asSequence().toSet() == setOf("operation", "projectId", "target", "values"))
        require(input.optString("operation") == "curing")
        require(NativeCallUiPolicy.validConnection(input.optString("projectId")))
        require(input.getJSONObject("target").length() == 0)
        val values = input.getJSONObject("values")
        require(values.keys().asSequence().toSet() == setOf("plan_id", "round_at", "remarks"))
        require(NativeCallUiPolicy.validConnection(values.optString("plan_id")))
        require(values.opt("round_at") is String && validDateTimeWithOffset(values.getString("round_at")))
        val remarks = values.getString("remarks")
        require(validUtf8(remarks))
        val trimmed = remarks.trim()
        require(trimmed.codePointCount(0, trimmed.length) in 3..1000)
        true
    }.getOrDefault(false)

    private fun validPlan(input: JSONObject): Boolean = runCatching {
        require(input.keys().asSequence().toSet() == setOf("operation", "projectId", "target", "values"))
        require(input.optString("operation") == "plan")
        require(NativeCallUiPolicy.validConnection(input.optString("projectId")))
        require(input.getJSONObject("target").length() == 0)
        val values = input.getJSONObject("values")
        val requiredKeys = setOf("stage_id", "title", "spec_reference", "starts_on", "ends_on", "grace_minutes", "round_times")
        val actualKeys = values.keys().asSequence().toSet()
        require(actualKeys == requiredKeys || actualKeys == requiredKeys + "activity_index")
        require(NativeCallUiPolicy.validConnection(values.optString("stage_id")))
        if ("activity_index" in actualKeys) {
            val rawIndex = values.getString("activity_index")
            require(rawIndex.isEmpty() || (nonNegativeInt.matches(rawIndex) && rawIndex.toInt() in 0..1199))
        }
        val title = values.getString("title")
        val spec = values.getString("spec_reference")
        require(validUtf8(title) && validUtf8(spec))
        require(title.trim().codePointCount(0, title.trim().length) in 3..160)
        require(spec.trim().codePointCount(0, spec.trim().length) in 3..300)
        val startsOn = values.getString("starts_on")
        val endsOn = values.getString("ends_on")
        require(validDate(startsOn) && validDate(endsOn))
        val startDate = LocalDate.parse(startsOn)
        val endDate = LocalDate.parse(endsOn)
        require(!endDate.isBefore(startDate) && ChronoUnit.DAYS.between(startDate, endDate) <= 120L)
        val grace = values.getString("grace_minutes")
        require(graceInt.matches(grace) && grace.toInt() in 10..720)
        val timesRaw = values.getString("round_times").trim()
        require(timesRaw.isNotEmpty() && timesRaw.length <= 200)
        val times = timesRaw.split(Regex("[\\s,]+")).filter { it.isNotEmpty() }
        require(times.size in 1..12 && times.all { roundTime.matches(it) })
        true
    }.getOrDefault(false)

    fun valid(input: JSONObject): Boolean = when (input.optString("operation")) {
        "curing" -> validRound(input)
        "plan" -> validPlan(input)
        else -> false
    }

    fun receipt(input: JSONObject, submissionId: String, result: JSONObject): Boolean {
        if (!valid(input) || !NativeCallUiPolicy.validConnection(submissionId)) return false
        val op = input.getString("operation")
        val keys = result.keys().asSequence().toSet()
        val baseKeys = setOf("ok", "operation", "projectId", "submissionId", "id", "message")
        val allowedKeys = if (op == "curing") setOf(baseKeys, baseKeys + "late") else setOf(baseKeys)
        if (keys !in allowedKeys) return false
        if (result.opt("ok") != true) return false
        if (result.optString("operation") != op) return false
        if (result.optString("projectId") != input.getString("projectId")) return false
        if (result.optString("submissionId") != submissionId) return false
        if (!NativeCallUiPolicy.validConnection(result.optString("id"))) return false
        if (result.has("late") && result.opt("late") !is Boolean) return false
        return result.opt("message") is String
    }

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
            .put("kind", if (receiptOnly) "project-curing-receipt" else "project-curing")
            .put("input", JSONObject(input.toString()))
            .put("submissionId", submissionId)
    }

    /**
     * Prevents generic queue writes from mutating marked curing entries,
     * introducing unmarked curing entries in bundled mode, or rearming
     * uncertain legacy curing submissions for duplicate replay.
     */
    fun guard(prior: JSONArray, incoming: JSONArray, bundled: Boolean): Set<String> {
        val old = (0 until prior.length()).map { prior.getJSONObject(it) }.associateBy { it.getString("key") }
        for (i in 0 until incoming.length()) {
            val row = incoming.getJSONObject(i)
            val before = old[row.getString("key")]
            if (marked(row) || before?.let(::marked) == true) {
                require(before != null && EditorRecovery.fingerprint(before) == EditorRecovery.fingerprint(row)) {
                    "Saved curing entries use their dedicated entry and receipt controls."
                }
            }
            if (bundled && before?.let(::curing) == true && !marked(before) &&
                EditorRecovery.fingerprint(before) != EditorRecovery.fingerprint(row)
            ) {
                val from = before.optString("state")
                val to = row.optString("state")
                if (from in setOf("sending", "review")) {
                    require(
                        to == from || (from == "sending" && to in setOf("pending", "review", "done"))
                    ) {
                        "An earlier curing entry cannot be rearmed. Its original text remains saved for review."
                    }
                    if (to != "done") {
                        require(
                            curing(row) &&
                                EditorRecovery.fingerprint(before.getJSONObject("input")) ==
                                EditorRecovery.fingerprint(row.optJSONObject("input"))
                        ) {
                            "An earlier queued curing entry keeps its original project and details until confirmation."
                        }
                    }
                }
            }
        }
        return old.values
            .filter { (marked(it) || curing(it)) && it.optString("state") != "done" }
            .map { it.getString("key") }
            .toSet()
    }
}
