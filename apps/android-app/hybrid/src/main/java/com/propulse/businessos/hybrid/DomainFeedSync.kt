package com.propulse.businessos.hybrid

import android.content.Context
import android.webkit.CookieManager
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import kotlin.math.min

/**
 * Persistent encrypted cursor & delta tracker for GET /api/mobile/changes.
 * Uses LocalWork AES-GCM envelopes scoped by owner (no WorkspaceDb version bump,
 * preserving full rollback compatibility). Respects Sync ON/OFF via caller's
 * current() predicate and never advances a cursor after an uncertain/denied fetch.
 */
internal object DomainFeedSync {
    private const val MAX_PAGES_PER_DOMAIN = 5
    private const val MAX_PENDING_IDS = 10_000
    private const val BASE_BACKOFF_MS = 1_000L
    private const val MAX_BACKOFF_MS = 300_000L
    private val orderedDomains = listOf("lead", "quotation", "customer", "project", "invoice", "payment")

    fun storageKey(owner: String): String = "domain-feed:$owner"

    fun backoffMs(attempt: Int, baseMs: Long = BASE_BACKOFF_MS, maxMs: Long = MAX_BACKOFF_MS): Long {
        val safe = attempt.coerceIn(0, 20)
        val factor = 1L shl safe
        return min(maxMs, baseMs.saturatingMul(factor)).coerceAtLeast(baseMs)
    }

    private fun Long.saturatingMul(other: Long): Long =
        if (this == 0L || other == 0L) 0L
        else if (this > Long.MAX_VALUE / other) Long.MAX_VALUE
        else this * other

    fun emptyDomainState(domain: String): JSONObject = JSONObject()
        .put("domain", domain)
        .put("afterRevision", "0")
        .put("generation", JSONObject.NULL)
        .put("resyncRequired", false)
        .put("attempts", 0)
        .put("nextRetryAt", 0L)
        .put("upserts", JSONArray())
        .put("deletes", JSONArray())

    fun cursorOf(entry: JSONObject, domain: String): DomainFeedCursor.Cursor {
        val after = entry.optString("afterRevision", "0").ifEmpty { "0" }
        val gen = if (entry.isNull("generation")) null else entry.optString("generation").ifEmpty { null }
        return DomainFeedCursor.Cursor(domain, after, gen)
    }

    private fun toSet(array: JSONArray?): LinkedHashSet<String> {
        val out = linkedSetOf<String>()
        if (array != null) {
            for (i in 0 until array.length()) {
                val id = array.optString(i)
                if (id.isNotEmpty()) out.add(id)
            }
        }
        return out
    }

    private fun toJsonArray(values: Collection<String>): JSONArray {
        val out = JSONArray()
        for (id in values) out.put(id)
        return out
    }

    data class ApplyOutcome(val state: JSONObject, val hasMore: Boolean, val resync: Boolean)

    /**
     * Pure state transition used by both runtime refresh and unit tests.
     * Merges pending upserts/deletes so latest action wins per recordId.
     * Bounds memory by setting resyncRequired if pending IDs exceed MAX_PENDING_IDS.
     */
    fun applyPage(prior: JSONObject, domain: String, response: JSONObject, owner: String): ApplyOutcome {
        val entry = if (prior.length() == 0) emptyDomainState(domain) else JSONObject(prior.toString())
        val step = DomainFeedCursor.apply(cursorOf(entry, domain), response, owner)
        if (step.resync) {
            val reset = emptyDomainState(domain).put("resyncRequired", true)
            return ApplyOutcome(reset, hasMore = false, resync = true)
        }
        val upserts = toSet(entry.optJSONArray("upserts"))
        val deletes = toSet(entry.optJSONArray("deletes"))
        for (id in step.upserts) {
            deletes.remove(id)
            upserts.add(id)
        }
        for (id in step.deletes) {
            upserts.remove(id)
            deletes.add(id)
        }
        if (upserts.size + deletes.size > MAX_PENDING_IDS) {
            val reset = emptyDomainState(domain).put("resyncRequired", true)
            return ApplyOutcome(reset, hasMore = false, resync = true)
        }
        val next = JSONObject()
            .put("domain", domain)
            .put("afterRevision", step.cursor.afterRevision)
            .put("generation", step.cursor.generation ?: JSONObject.NULL)
            .put("resyncRequired", entry.optBoolean("resyncRequired", false))
            .put("attempts", 0)
            .put("nextRetryAt", 0L)
            .put("upserts", toJsonArray(upserts))
            .put("deletes", toJsonArray(deletes))
        return ApplyOutcome(next, hasMore = step.hasMore, resync = false)
    }

    fun recordFailure(prior: JSONObject, domain: String, nowMs: Long): JSONObject {
        val entry = if (prior.length() == 0) emptyDomainState(domain) else JSONObject(prior.toString())
        val nextAttempt = (entry.optInt("attempts", 0) + 1).coerceAtMost(20)
        entry.put("attempts", nextAttempt)
        entry.put("nextRetryAt", nowMs + backoffMs(nextAttempt))
        return entry
    }

    private fun readRoot(c: Context, owner: String): JSONObject {
        val raw = runCatching { LocalWork.read(c, storageKey(owner)) }.getOrNull() ?: JSONObject()
        return if (raw.optString("owner") == owner && raw.optJSONObject("domains") != null) {
            raw
        } else {
            JSONObject().put("owner", owner).put("domains", JSONObject())
        }
    }

    private fun saveRoot(c: Context, owner: String, root: JSONObject) {
        LocalWork.save(c, storageKey(owner), root)
    }

    fun snapshot(c: Context, owner: String): JSONObject = readRoot(c, owner)

    fun refresh(c: Context, current: () -> Boolean, nowMs: Long = System.currentTimeMillis()) {
        val owner = ChatFiles.scope(c)
        if (owner.length != 73 || !current()) return
        val origin = c.getString(R.string.business_os_origin).trimEnd('/')
        val cookie = CookieManager.getInstance().getCookie("$origin/api/mobile/changes").orEmpty()
        if (cookie.isBlank()) return
        val root = readRoot(c, owner)
        val domains = root.getJSONObject("domains")
        var dirty = false
        for (domain in orderedDomains) {
            if (!current()) break
            var entry = domains.optJSONObject(domain) ?: emptyDomainState(domain)
            if (entry.optLong("nextRetryAt", 0L) > nowMs) continue
            var pages = 0
            while (pages < MAX_PAGES_PER_DOMAIN && current()) {
                val url = origin + DomainFeedCursor.query(cursorOf(entry, domain), 200)
                val (status, body) = fetch(url, owner, cookie)
                if (!current()) break
                if (status == 401 || status == 403) {
                    return
                }
                if (status !in 200..299 || body == null) {
                    entry = recordFailure(entry, domain, nowMs)
                    domains.put(domain, entry)
                    dirty = true
                    break
                }
                val parsed = runCatching { JSONObject(body) }.getOrNull()
                if (parsed == null) {
                    entry = recordFailure(entry, domain, nowMs)
                    domains.put(domain, entry)
                    dirty = true
                    break
                }
                val outcome = runCatching { applyPage(entry, domain, parsed, owner) }.getOrNull()
                if (outcome == null) {
                    entry = recordFailure(entry, domain, nowMs)
                    domains.put(domain, entry)
                    dirty = true
                    break
                }
                entry = outcome.state
                domains.put(domain, entry)
                dirty = true
                if (!outcome.hasMore || outcome.resync) break
                pages++
            }
        }
        if (dirty && current()) {
            saveRoot(c, owner, root)
        }
    }

    private fun fetch(endpoint: String, owner: String, cookie: String): Pair<Int, String?> {
        var connection: HttpURLConnection? = null
        return try {
            connection = (URL(endpoint).openConnection() as HttpURLConnection).apply {
                requestMethod = "GET"
                connectTimeout = 10_000
                readTimeout = 15_000
                useCaches = false
                setRequestProperty("Accept", "application/json")
                setRequestProperty("X-Workspace-Scope", owner)
                setRequestProperty("Cookie", cookie)
            }
            val code = connection.responseCode
            val stream = if (code in 200..299) connection.inputStream else null
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() }
            code to text
        } catch (_: Exception) {
            0 to null
        } finally {
            connection?.disconnect()
        }
    }
}
