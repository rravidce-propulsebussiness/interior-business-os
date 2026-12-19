package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class ProviderCallbackTest {
    private val origin = "https://sghomesinterior.in"
    private val address = "$origin${ProviderCallback.PATH}?code=abc-123"
    private val started = 1_000_000L

    @Test fun acceptsTheExactHttpsCallbackForAnActivePkceAttempt() {
        assertEquals("abc-123", ProviderCallback.code(origin, address, started, started))
        assertEquals("abc-123", ProviderCallback.code(origin, address, started, started + 600_000))
        assertEquals("abc-123", ProviderCallback.code(origin,
            "https://SGHOMESINTERIOR.IN:443${ProviderCallback.PATH}?code=abc-123", started, started))
    }

    @Test fun rejectsCallbacksWithoutAPendingAttemptOrAfterExpiry() {
        assertNull(ProviderCallback.code(origin, address, 0, started))
        assertNull(ProviderCallback.code(origin, address, started, started - 1))
        assertNull(ProviderCallback.code(origin, address, started, started + 600_001))
        assertFalse(ProviderCallback.isPending(Long.MAX_VALUE, Long.MIN_VALUE))
        // MainActivity removes the pending timestamp after consuming either
        // delivery channel, so a second delivery cannot exchange a code.
        assertNotNull(ProviderCallback.code(origin, address, started, started + 1))
        assertNull(ProviderCallback.code(origin, address, 0, started + 2))
    }

    @Test fun rejectsOtherOriginsAndAmbiguousPaths() {
        for (invalid in listOf(
            address.replace("https:", "http:"),
            address.replace("sghomesinterior.in", "sghomesinterior.in.evil.test"),
            address.replace("sghomesinterior.in", "user@sghomesinterior.in"),
            address.replace("sghomesinterior.in", "sghomesinterior.in:8443"),
            address.replace("/callback?", "/callback/?"),
            address.replace("/auth/android", "/auth/other/../android"),
            address.replace("/auth/android", "/auth%2Fandroid"),
            "businessos://auth/android/callback?code=abc-123",
            "not a uri",
        )) {
            assertFalse(invalid, ProviderCallback.isCallback(origin, invalid))
            assertNull(invalid, ProviderCallback.code(origin, invalid, started, started))
        }
    }

    @Test fun rejectsTokensDuplicateCodesAndCallerSuppliedAudience() {
        for (query in listOf(
            "code=abc&code=def",
            "code=abc&access_token=secret",
            "code=abc&refresh_token=secret",
            "code=abc&audience=client",
            "code=abc#access_token=secret",
            "code=abc#",
            "co%64e=abc",
            "code=",
            "code=abc%0Adef",
            "code=abc+def",
            "error=access_denied",
            "code=%ZZ",
            "code=" + "x".repeat(1025),
        )) assertNull(query, ProviderCallback.code(origin,
            "$origin${ProviderCallback.PATH}?$query", started, started))
    }
}
