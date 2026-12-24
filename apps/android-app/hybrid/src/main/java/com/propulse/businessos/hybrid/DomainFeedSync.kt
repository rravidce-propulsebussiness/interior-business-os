package com.propulse.businessos.hybrid

import android.content.Context
import android.webkit.CookieManager
import org.json.JSONArray
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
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
    private val lock = Any()
    private val orderedDomains = listOf("lead", "quotation", "customer", "project", "invoice", "payment")
    private val moduleDomains = mapOf(
        "leads" to listOf("lead"),
        "quotations" to listOf("quotation"),
        "projects" to listOf("customer", "project"),
        "finance" to listOf("invoice"),
        "payments" to listOf("payment")
    )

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

    private fun sha256Hex(value: String): String {
        val bytes = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        val out = StringBuilder(bytes.size * 2)
        for (b in bytes) {
            val v = b.toInt() and 0xff
            out.append("0123456789abcdef"[v ushr 4])
            out.append("0123456789abcdef"[v and 0x0f])
        }
        return out.toString()
    }

    fun pendingUpsertIds(root: JSONObject, domain: String): List<String> =
        root.optJSONObject("domains")?.optJSONObject(domain)?.optJSONArray("upserts")?.let(::toSet)?.toList().orEmpty()

    fun pendingDeleteIds(root: JSONObject, domain: String): List<String> =
        root.optJSONObject("domains")?.optJSONObject(domain)?.optJSONArray("deletes")?.let(::toSet)?.toList().orEmpty()

    /**
     * Returns a deterministic token when any domain feeding [module] has pending
     * upserts, deletes, or a resync flag; returns null when already caught up.
     */
    fun pendingTokenForModule(root: JSONObject, module: String): String? {
        val mapped = moduleDomains[module] ?: return null
        val domains = root.optJSONObject("domains") ?: return null
        var dirty = false
        val parts = StringBuilder()
        for (domain in mapped) {
            val entry = domains.optJSONObject(domain) ?: continue
            val resync = entry.optBoolean("resyncRequired", false)
            val upserts = toSet(entry.optJSONArray("upserts")).sorted()
            val deletes = toSet(entry.optJSONArray("deletes")).sorted()
            if (resync || upserts.isNotEmpty() || deletes.isNotEmpty()) dirty = true
            parts.append(domain)
                .append('|').append(entry.optString("afterRevision", "0"))
                .append('|').append(if (entry.isNull("generation")) "" else entry.optString("generation"))
                .append('|').append(if (resync) "1" else "0")
                .append('|').append(upserts.joinToString(","))
                .append('|').append(deletes.joinToString(","))
                .append('\n')
        }
        return if (dirty) sha256Hex(parts.toString()) else null
    }

    /**
     * Pure acknowledgement step: clears pending deltas/resync flags for [module]
     * only if the current token still matches [expected], so newer deltas fetched
     * concurrently are never discarded. Cursors and backoff state are preserved.
     */
    fun acknowledgeModule(root: JSONObject, module: String, expected: String): JSONObject? {
        val mapped = moduleDomains[module] ?: return null
        if (pendingTokenForModule(root, module) != expected) return null
        val next = JSONObject(root.toString())
        val domains = next.optJSONObject("domains") ?: return null
        for (domain in mapped) {
            val entry = domains.optJSONObject(domain) ?: continue
            entry.put("resyncRequired", false)
            entry.put("upserts", JSONArray())
            entry.put("deletes", JSONArray())
        }
        return next
    }

    fun snapshot(c: Context, owner: String): JSONObject = synchronized(lock) { readRoot(c, owner) }

    fun acknowledgeModule(c: Context, owner: String, module: String, expected: String?) {
        if (expected == null || owner.length != 73) return
        synchronized(lock) {
            val current = readRoot(c, owner)
            val next = acknowledgeModule(current, module, expected) ?: return
            saveRoot(c, owner, next)
        }
    }

    fun refresh(c: Context, current: () -> Boolean, nowMs: Long = System.currentTimeMillis()) {
        val owner = ChatFiles.scope(c)
        if (owner.length != 73 || !current()) return
        val origin = c.getString(R.string.business_os_origin).trimEnd('/')
        val cookie = CookieManager.getInstance().getCookie("$origin/api/mobile/changes").orEmpty()
        if (cookie.isBlank()) return
        for (domain in orderedDomains) {
            if (!current()) break
            var entry = synchronized(lock) {
                readRoot(c, owner).getJSONObject("domains").optJSONObject(domain) ?: emptyDomainState(domain)
            }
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
                    synchronized(lock) {
                        val root = readRoot(c, owner)
                        val latest = root.getJSONObject("domains").optJSONObject(domain) ?: emptyDomainState(domain)
                        val failed = recordFailure(latest, domain, nowMs)
                        root.getJSONObject("domains").put(domain, failed)
                        if (current()) saveRoot(c, owner, root)
                    }
                    break
                }
                val parsed = runCatching { JSONObject(body) }.getOrNull()
                if (parsed == null) {
                    synchronized(lock) {
                        val root = readRoot(c, owner)
                        val latest = root.getJSONObject("domains").optJSONObject(domain) ?: emptyDomainState(domain)
                        val failed = recordFailure(latest, domain, nowMs)
                        root.getJSONObject("domains").put(domain, failed)
                        if (current()) saveRoot(c, owner, root)
                    }
                    break
                }
                val outcome = synchronized(lock) {
                    val root = readRoot(c, owner)
                    val latest = root.getJSONObject("domains").optJSONObject(domain) ?: emptyDomainState(domain)
                    val applied = runCatching { applyPage(latest, domain, parsed, owner) }.getOrNull()
                    if (applied == null) {
                        val failed = recordFailure(latest, domain, nowMs)
                        root.getJSONObject("domains").put(domain, failed)
                        if (current()) saveRoot(c, owner, root)
                        null
                    } else {
                        root.getJSONObject("domains").put(domain, applied.state)
                        if (current()) saveRoot(c, owner, root)
                        applied
                    }
                }
                if (outcome == null) break
                entry = outcome.state
                if (!outcome.hasMore || outcome.resync) break
                pages++
            }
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
