package com.propulse.businessos.hybrid

import java.io.IOException
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = android.app.Application::class)
class OriginalReleaseFeedTest {
    private fun row(id: Long, code: Int? = null): JSONObject = JSONObject()
        .put("id", id).put("tag_name", if(code == null) "business-os-android-$id" else "business-os-native-$code")
        .put("draft", false).put("prerelease", false)
        .put("assets", JSONArray().apply {
            if(code != null) put(JSONObject().put("name", "Business-OS-Native-1.0.$code-Update.apk")
                .put("state", "uploaded").put("size", 10).put("digest", "sha256:" + "b".repeat(64)))
        })

    private fun rows(vararg values: JSONObject): JSONArray = JSONArray().apply { values.forEach { put(it) } }
    private fun page(rows: JSONArray, link: String? = null) = OriginalReleaseFeed.Page(rows.toString(), link)
    private fun link(number: Int, relation: String = "next") =
        "<${OriginalReleaseFeed.request(number)}>; rel=\"$relation\""
    private fun full(start: Long = 1L) = JSONArray().apply {
        for (id in start until start + OriginalReleaseFeed.PAGE_SIZE) put(row(id))
    }

    @Test fun originalAndHighestVersionCanAppearAfterNewerStablePages() {
        val first = full().put(0, row(1, 40))
        val pages = listOf(page(first, link(2) + ", " + link(3, "last")),
            page(rows(row(101, 38), row(102, 52)),
                "<https://api.github.com/repositories/1401769151/releases?page=3&per_page=100>; rel=\"next\", " +
                    link(1, "prev") + ", " + link(1, "first") + ", " + link(3, "last")),
            page(rows(row(103, 48), row(104, 70)), link(2, "prev") + ", " + link(1, "first")))
        val requested = mutableListOf<String>()
        val inventory = OriginalReleaseFeed.read { url -> requested.add(url); pages[requested.size - 1] }
        val release = requireNotNull(StableRelease.originalRelease(inventory))
        assertEquals(70L, release.code)
        assertTrue(release.original)
        assertEquals(104, inventory.length())
        assertEquals((1..3).map { OriginalReleaseFeed.request(it) }, requested)
    }

    @Test fun completeInventoryMayContainNoPublishedOriginalRelease() {
        var requests = 0
        val result = OriginalReleaseFeed.read {
            requests++
            page(rows(row(1), row(2, 80).put("draft", true), row(3, 81).put("prerelease", true)))
        }
        assertNull(StableRelease.originalRelease(result))
        assertEquals(1, requests)
        assertEquals(0, OriginalReleaseFeed.read { page(JSONArray()) }.length())
    }

    @Test fun fullHeaderlessPageNeedsAnotherRequestBeforeItIsComplete() {
        var requests = 0
        val result = OriginalReleaseFeed.read {
            requests++
            page(if(requests == 1) full().put(0, row(1, 38)) else JSONArray())
        }
        assertEquals(2, requests)
        assertEquals(38L, requireNotNull(StableRelease.originalRelease(result)).code)
    }

    @Test fun missingPromisedPageAndMissingNextLinkCannotReturnEarlierCandidate() {
        assertThrows(Exception::class.java) {
            OriginalReleaseFeed.read { page(rows(row(1, 40)), link(2, "last")) }
        }
        var requests = 0
        assertThrows(Exception::class.java) {
            OriginalReleaseFeed.read {
                requests++
                if(requests == 1) page(rows(row(1, 40)), link(2) + ", " + link(2, "last"))
                else page(JSONArray())
            }
        }
        assertEquals(2, requests)
    }

    @Test fun laterRequestFailurePropagatesWithoutReturningEarlierCandidate() {
        val failure = IOException("Interrupted release inventory")
        var requests = 0
        val thrown = assertThrows(IOException::class.java) {
            OriginalReleaseFeed.read {
                requests++
                if(requests == 2) throw failure
                page(rows(row(1, 40)), link(2))
            }
        }
        assertSame(failure, thrown)
        assertEquals(2, requests)
    }

    @Test fun malformedAndRepeatedLinksNeverBecomeNetworkRequests() {
        val next = OriginalReleaseFeed.request(2)
        val bad = listOf("", "not a link", link(1), link(3), link(2) + ", " + link(2),
            "<$next>; rel=\"next last\"", "<$next>; rel=\"unknown\"",
            "<$next>; rel=\"next\",", "<$next>; rel=\"next\"; extra=\"value\"",
            "<${next.replace("https:", "http:")}>; rel=\"next\"",
            "<${next.replace("api.github.com", "api.github.com.evil.invalid")}>; rel=\"next\"",
            "<${next.replace("api.github.com", "user@api.github.com")}>; rel=\"next\"",
            "<${next.replace("api.github.com", "api.github.com:8443")}>; rel=\"next\"",
            "<${next.replace("interior-business-os", "another-repository")}>; rel=\"next\"",
            "<${next.replace("per_page=100", "per_page=30")}>; rel=\"next\"",
            "<$next&page=2>; rel=\"next\"", "<$next#fragment>; rel=\"next\"",
            "<${next.replace("page=2", "page=02")}>; rel=\"next\"",
            "<https://api.github.com/repositories/999/releases?per_page=100&page=2>; rel=\"next\"")
        for (header in bad) {
            var requests = 0
            assertThrows("Accepted: $header", Exception::class.java) {
                OriginalReleaseFeed.read { requests++; page(rows(row(1, 40)), header) }
            }
            assertEquals("Requested beyond malformed pagination: $header", 1, requests)
        }
    }

    @Test fun changingLastPageOrIncorrectPreviousPageFailsDiscovery() {
        for (header in listOf(link(2, "prev"), link(3, "last"), link(1, "last"), link(2))) {
            var requests = 0
            assertThrows(Exception::class.java) {
                OriginalReleaseFeed.read {
                    requests++
                    if(requests == 1) page(rows(row(1, 40)), link(2) + ", " + link(2, "last"))
                    else page(rows(row(2, 41)), header)
                }
            }
            assertEquals(2, requests)
        }
    }

    @Test fun repeatedIdentitiesAndTagsFailEvenWhenTheBodyChanges() {
        for (repeated in listOf(row(1, 41), row(2, 40))) {
            var requests = 0
            assertThrows(Exception::class.java) {
                OriginalReleaseFeed.read {
                    requests++
                    if(requests == 1) page(rows(row(1, 40)), link(2)) else page(rows(repeated))
                }
            }
            assertEquals(2, requests)
        }
        assertThrows(Exception::class.java) {
            OriginalReleaseFeed.read { page(rows(row(1), row(1))) }
        }
    }

    @Test fun malformedTruncatedAndTrailingResponsesFailDiscovery() {
        val invalid = listOf("{}", "[", "[{\"id\":1}", "[] trailing", "[null]", "[1]",
            rows(row(1).put("id", 1.5)).toString(), rows(row(1).put("id", "1")).toString(),
            rows(row(1).put("id", 0)).toString(), rows(row(1).put("id", "999999999999999999999")).toString(),
            rows(row(1).put("tag_name", " ")).toString(), rows(row(1).put("tag_name", 1)).toString(),
            rows(row(1).put("draft", "false")).toString(), rows(row(1).put("prerelease", JSONObject.NULL)).toString(),
            full().put(row(1000)).toString())
        for (body in invalid) assertThrows("Accepted malformed inventory: $body", Exception::class.java) {
            OriginalReleaseFeed.read { OriginalReleaseFeed.Page(body) }
        }
    }

    @Test fun limitsAreFailuresRatherThanPartialSuccess() {
        var requests = 0
        assertThrows(Exception::class.java) {
            OriginalReleaseFeed.read {
                requests++
                page(full(1L + (requests - 1) * OriginalReleaseFeed.PAGE_SIZE))
            }
        }
        assertEquals(OriginalReleaseFeed.MAX_PAGES, requests)
        assertThrows(Exception::class.java) {
            OriginalReleaseFeed.read { page(rows(row(1, 40)), link(2) +
                ", <https://api.github.com/repositories/1401769151/releases?per_page=100&page=21>; rel=\"last\"") }
        }
        assertThrows(Exception::class.java) {
            OriginalReleaseFeed.read { OriginalReleaseFeed.Page(" ".repeat(OriginalReleaseFeed.PAGE_BYTES.toInt() + 1)) }
        }
        requests = 0
        val padding = "x".repeat(OriginalReleaseFeed.PAGE_BYTES.toInt() - 1024)
        assertThrows(Exception::class.java) {
            OriginalReleaseFeed.read {
                requests++
                page(rows(row(requests.toLong(), 40 + requests).put("body", padding)),
                    link(requests + 1) + ", " + link(6, "last"))
            }
        }
        assertEquals(5, requests)
    }

    @Test fun fullFinalPageWithVerifiedLastPageDoesNotRequireAnExtraRead() {
        var requests = 0
        val result = OriginalReleaseFeed.read {
            requests++
            page(full(1L + (requests - 1) * OriginalReleaseFeed.PAGE_SIZE),
                if(requests == 1) link(2) + ", " + link(2, "last") else link(1, "prev"))
        }
        assertEquals(2, requests)
        assertEquals(200, result.length())
    }

    @Test fun laterHighestReleaseStillRequiresValidAssetMetadata() {
        var requests = 0
        val invalid = row(2, 41).apply { getJSONArray("assets").getJSONObject(0).put("digest", "invalid") }
        assertThrows(Exception::class.java) {
            StableRelease.originalRelease(OriginalReleaseFeed.read {
                requests++
                if(requests == 1) page(rows(row(1, 40)), link(2)) else page(rows(invalid))
            })
        }
        assertEquals(2, requests)
    }

    @Test fun onlyGeneratedPageUrlsEnterTheApiTransport() {
        for (number in 1..OriginalReleaseFeed.MAX_PAGES) assertTrue(OriginalReleaseFeed.isRequest(OriginalReleaseFeed.request(number)))
        assertFalse(OriginalReleaseFeed.isRequest(OriginalReleaseFeed.request(1) + "&extra=true"))
        assertFalse(OriginalReleaseFeed.isRequest("https://api.github.com/repos/rravidce-propulsebussiness/interior-business-os/releases?per_page=30"))
        assertFalse(OriginalReleaseFeed.isRequest(OriginalReleaseFeed.request(1).replace("page=1", "page=0")))
        assertFalse(OriginalReleaseFeed.isRequest(OriginalReleaseFeed.request(1).replace("page=1", "page=21")))
        assertThrows(Exception::class.java) { OriginalReleaseFeed.request(0) }
        assertThrows(Exception::class.java) { OriginalReleaseFeed.request(OriginalReleaseFeed.MAX_PAGES + 1) }
    }
}
