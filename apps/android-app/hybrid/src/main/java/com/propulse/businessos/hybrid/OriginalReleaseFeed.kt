package com.propulse.businessos.hybrid

import java.net.URI
import org.json.JSONArray
import org.json.JSONTokener

/** A complete, bounded inventory is required before reporting the Original app up to date. */
internal object OriginalReleaseFeed {
    const val PAGE_SIZE = 100
    const val MAX_PAGES = 20
    const val PAGE_BYTES = 2L * 1024 * 1024
    private const val TOTAL_BYTES = 8L * 1024 * 1024
    private const val REPOSITORY_PATH = "/repos/rravidce-propulsebussiness/interior-business-os/releases"
    // GitHub also uses the immutable repository ID in its pagination links.
    private const val REPOSITORY_ID_PATH = "/repositories/1401769151/releases"
    private const val API = "https://api.github.com"

    data class Page(val body: String, val link: String? = null)

    fun request(page: Int): String {
        require(page in 1..MAX_PAGES)
        return "$API$REPOSITORY_PATH?per_page=$PAGE_SIZE&page=$page"
    }

    // Only locally constructed requests enter the API transport. Link URLs are
    // validated below, but are never themselves followed by the downloader.
    fun isRequest(value: String): Boolean = (1..MAX_PAGES).any { request(it) == value }

    fun read(fetch: (String) -> Page): JSONArray {
        val result = JSONArray()
        val ids = mutableSetOf<Long>()
        val tags = mutableSetOf<String>()
        var bytes = 0L
        var last: Int? = null
        var expectedRows = false
        for (number in 1..MAX_PAGES) {
            val page = fetch(request(number))
            val size = page.body.toByteArray(Charsets.UTF_8).size.toLong()
            bytes += size
            require(size in 1..PAGE_BYTES && bytes <= TOTAL_BYTES) { "Release inventory exceeds limits" }
            val reader = JSONTokener(page.body)
            val rows = reader.nextValue() as? JSONArray ?: error("Invalid release inventory")
            require(reader.nextClean() == '\u0000' && rows.length() <= PAGE_SIZE) { "Invalid release page" }
            require(!expectedRows || rows.length() > 0) { "Incomplete release inventory" }
            val links = links(page.link)
            links["first"]?.let { require(it == 1) }
            links["prev"]?.let { require(number > 1 && it == number - 1) }
            links["next"]?.let { require(it == number + 1 && rows.length() > 0) }
            links["last"]?.let {
                require(it in number..MAX_PAGES && (last == null || last == it)) { "Changing release inventory" }
                last = it
            }
            last?.let {
                require(number <= it && (links["next"] != null) == (number < it)) { "Incomplete release inventory" }
            }
            for (index in 0 until rows.length()) {
                val row = rows.getJSONObject(index)
                val id = row.get("id")
                require(id is Number && Regex("[1-9][0-9]*").matches(id.toString())) { "Invalid release identity" }
                val value = id.toString().toLongOrNull() ?: error("Invalid release identity")
                val tag = row.get("tag_name")
                require(tag is String && tag.isNotBlank() && row.get("draft") is Boolean &&
                    row.get("prerelease") is Boolean) { "Invalid release metadata" }
                require(ids.add(value) && tags.add(tag)) { "Repeated release in changing inventory" }
                result.put(row)
            }
            expectedRows = links["next"] != null
            // A full page without a last/next link needs one more read. Never
            // silently accept a truncated header or the traversal limit.
            val more = expectedRows || (rows.length() == PAGE_SIZE && last == null)
            if (!more) return result
        }
        error("Incomplete release inventory")
    }

    private fun links(header: String?): Map<String, Int> {
        if (header == null) return emptyMap()
        require(header.isNotBlank() && header.length <= 8192) { "Invalid release pagination" }
        val result = mutableMapOf<String, Int>()
        val parts = header.split(',')
        require(parts.size in 1..4)
        val pattern = Regex("<([^<>]+)>\\s*;\\s*rel=\"(first|prev|next|last)\"")
        for (part in parts) {
            val match = pattern.matchEntire(part.trim()) ?: error("Invalid release pagination")
            val relation = match.groupValues[2]
            require(!result.containsKey(relation)) { "Repeated release pagination" }
            val uri = URI(match.groupValues[1])
            require(uri.scheme == "https" && uri.host == "api.github.com" && uri.port in listOf(-1, 443) &&
                uri.rawUserInfo == null && uri.rawFragment == null &&
                uri.rawPath in listOf(REPOSITORY_PATH, REPOSITORY_ID_PATH)) { "Invalid release pagination source" }
            val query = requireNotNull(uri.rawQuery).split('&').map { it.split('=') }
            require(query.size == 2 && query.all { it.size == 2 } &&
                query.map { it[0] }.toSet() == setOf("page", "per_page")) { "Invalid release pagination query" }
            val values = query.associate { it[0] to it[1] }
            require(values["per_page"] == PAGE_SIZE.toString())
            val number = requireNotNull(values["page"])
            require(Regex("[1-9][0-9]*").matches(number))
            result[relation] = number.toIntOrNull() ?: error("Invalid release page number")
        }
        return result
    }
}
