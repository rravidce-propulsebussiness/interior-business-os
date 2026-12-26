package com.propulse.businessos.hybrid

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate

/**
 * Pure command/receipt/merge validator for Priority 6 work-item material
 * requests. Matches `/api/mobile/editor` kinds `project-material-request` and
 * `project-material-request-receipt`, and prevents silent drops or duplicate
 * replays of uncertain legacy entries.
 */
internal object ProjectMaterialRequestCommands {
    private val isoDate = Regex("^\\d{4}-\\d{2}-\\d{2}$")
    private val quantityPattern = Regex("^\\d{1,9}(\\.\\d{1,3})?$")
    val units = setOf(
        "bags", "kg", "tonnes", "litres", "nos", "sqft",
        "sqm", "cft", "cum", "yards", "metres", "feet"
    )
    private val itemKeys = setOf("item", "quantity", "unit", "required_date", "boq_item_id", "notes")

    fun marked(row: JSONObject): Boolean = row.has("projectMaterialRequest")
    fun materialRequest(row: JSONObject): Boolean =
        row.optString("kind") == "site" &&
            row.optJSONObject("input")?.optString("operation") == "materials"

    private fun validUtf8(value: String): Boolean =
        value.indexOf('\u0000') < 0 && Charsets.UTF_8.newEncoder().canEncode(value)

    private fun validDate(value: String): Boolean =
        isoDate.matches(value) && runCatching { LocalDate.parse(value) }.isSuccess

    fun validItemsJson(raw: String): Boolean = runCatching {
        require(raw.isNotEmpty() && raw.length <= 64000 && validUtf8(raw))
        val items = JSONArray(raw)
        require(items.length() in 1..12)
        for (i in 0 until items.length()) {
            val row = items.getJSONObject(i)
            val keys = row.keys().asSequence().toSet()
            require(keys.all { it in itemKeys })
            val itemName = if (row.has("item")) row.getString("item").trim() else ""
            val boqId = if (row.has("boq_item_id") && !row.isNull("boq_item_id")) {
                row.getString("boq_item_id")
            } else {
                ""
            }
            require(validUtf8(itemName) && itemName.length <= 200)
            if (boqId.isNotEmpty()) {
                require(NativeCallUiPolicy.validConnection(boqId))
            }
            require(boqId.isNotEmpty() || itemName.length >= 2)
            val qty = row.getString("quantity").trim()
            require(quantityPattern.matches(qty))
            val unit = row.getString("unit")
            require(unit in units)
            val requiredDate = row.getString("required_date")
            require(validDate(requiredDate))
            val notes = if (row.has("notes")) row.getString("notes") else ""
            require(validUtf8(notes) && notes.length <= 3000)
        }
        true
    }.getOrDefault(false)

    fun valid(input: JSONObject): Boolean = runCatching {
        require(input.keys().asSequence().toSet() == setOf("operation", "projectId", "target", "values"))
        require(input.optString("operation") == "materials")
        require(NativeCallUiPolicy.validConnection(input.optString("projectId")))
        val target = input.getJSONObject("target")
        require(target.keys().asSequence().toSet() == setOf("stageId", "index"))
        require(NativeCallUiPolicy.validConnection(target.optString("stageId")))
        val rawIndex = target.opt("index")
        require(rawIndex is Int && rawIndex in 0..1199)
        val values = input.getJSONObject("values")
        require(values.keys().asSequence().toSet() == setOf("items"))
        val items = values.get("items")
        require(items is String && validItemsJson(items))
        true
    }.getOrDefault(false)

    fun receipt(input: JSONObject, submissionId: String, result: JSONObject): Boolean = runCatching {
        require(valid(input) && NativeCallUiPolicy.validConnection(submissionId))
        val keys = result.keys().asSequence().toSet()
        val base = setOf("ok", "operation", "projectId", "stageId", "index", "submissionId", "message")
        require(keys == base || keys == base + "materialIds")
        require(result.opt("ok") == true)
        require(result.optString("operation") == "materials")
        val target = input.getJSONObject("target")
        require(result.optString("projectId") == input.getString("projectId"))
        require(result.optString("stageId") == target.getString("stageId"))
        require(result.opt("index") == target.getInt("index"))
        require(result.optString("submissionId") == submissionId)
        if (result.has("materialIds")) {
            val ids = result.getJSONArray("materialIds")
            require(ids.length() in 1..12)
            for (i in 0 until ids.length()) {
                require(NativeCallUiPolicy.validConnection(ids.getString(i)))
            }
        }
        require(result.opt("message") is String)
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
            .put("kind", if (receiptOnly) "project-material-request-receipt" else "project-material-request")
            .put("input", JSONObject(input.toString()))
            .put("submissionId", submissionId)
    }

    /**
     * Prevents generic queue writes from mutating marked material requests,
     * introducing unmarked material requests in bundled mode, or rearming
     * uncertain legacy requests for duplicate replay.
     */
    fun guard(prior: JSONArray, incoming: JSONArray, bundled: Boolean): Set<String> {
        val old = (0 until prior.length()).map { prior.getJSONObject(it) }.associateBy { it.getString("key") }
        for (i in 0 until incoming.length()) {
            val row = incoming.getJSONObject(i)
            val before = old[row.getString("key")]
            if (marked(row) || before?.let(::marked) == true) {
                require(before != null && EditorRecovery.fingerprint(before) == EditorRecovery.fingerprint(row)) {
                    "Saved material requests use their dedicated entry and receipt controls."
                }
            }
            if (bundled && before?.let(::materialRequest) == true && !marked(before) &&
                EditorRecovery.fingerprint(before) != EditorRecovery.fingerprint(row)
            ) {
                val from = before.optString("state")
                val to = row.optString("state")
                if (from in setOf("sending", "review")) {
                    require(
                        to == from || (from == "sending" && to in setOf("pending", "review", "done"))
                    ) {
                        "An earlier material request cannot be rearmed. Its original details remain saved for review."
                    }
                    if (to != "done") {
                        require(
                            materialRequest(row) &&
                                EditorRecovery.fingerprint(before.getJSONObject("input")) ==
                                EditorRecovery.fingerprint(row.optJSONObject("input"))
                        ) {
                            "An earlier queued material request keeps its original target and items until confirmation."
                        }
                    }
                }
            }
        }
        return old.values
            .filter { (marked(it) || materialRequest(it)) && it.optString("state") != "done" }
            .map { it.getString("key") }
            .toSet()
    }
}
