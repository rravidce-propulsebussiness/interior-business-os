package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test
import java.io.ByteArrayInputStream
import java.util.Base64

class NativeGoogleSignInPolicyTest {
    private val clientId = "123456789012-exampleclient.apps.googleusercontent.com"

    @Test fun onlyGoogleUsesNativeAndExplicitBrowserRetryIsPreserved() {
        assertTrue(NativeGoogleSignInPolicy.shouldTryNative("google", false))
        assertFalse(NativeGoogleSignInPolicy.shouldTryNative("google", true))
        assertFalse(NativeGoogleSignInPolicy.shouldTryNative("propulse", false))
    }

    @Test fun credentialHintClearsOnceAfterBusinessOrClientSessionEnds() {
        val navigation = NativeGoogleSignInPolicy.SessionNavigation()
        assertFalse(navigation.finished("/login"))
        assertFalse(navigation.finished("/client/login"))
        assertFalse(navigation.finished("/dashboard/company/team"))
        assertTrue(navigation.finished("/login"))
        assertFalse(navigation.finished("/login"))
        assertFalse(navigation.finished("/client"))
        assertTrue(navigation.finished("/client/login/"))
        assertFalse(navigation.finished("/client/login"))
    }

    @Test fun absentOrDisabledEndpointPreservesTheExistingBrowserFlow() {
        for (status in listOf(404, 405)) assertSame(NativeGoogleSignInPolicy.Configuration.Disabled,
            NativeGoogleSignInPolicy.configuration(status, null, null))
        assertSame(NativeGoogleSignInPolicy.Configuration.Disabled,
            NativeGoogleSignInPolicy.configuration(200, false, null))
        assertEquals(NativeGoogleSignInPolicy.Configuration.Enabled(clientId),
            NativeGoogleSignInPolicy.configuration(200, true, clientId))
    }

    @Test fun serverErrorsAndMalformedConfigurationCannotSilentlySelectTheBrowser() {
        rejects { NativeGoogleSignInPolicy.configuration(503, false, null) }
        rejects { NativeGoogleSignInPolicy.configuration(302, false, null) }
        rejects { NativeGoogleSignInPolicy.configuration(200, "false", null) }
        rejects { NativeGoogleSignInPolicy.configuration(200, true, null) }
        rejects { NativeGoogleSignInPolicy.configuration(200, true, "https://other.example") }
        rejects { NativeGoogleSignInPolicy.configuration(200, true, "$clientId.other.example") }
    }

    @Test fun endpointCanOnlyUseABareHttpsOrigin() {
        assertEquals("https://example.com/auth/android/google", NativeGoogleSignInPolicy.endpoint("https://example.com"))
        for (origin in listOf("http://example.com", "https://user@example.com", "https://example.com:444",
            "https://example.com/other", "https://example.com?next=other", "https://example.com#other")) {
            rejects { NativeGoogleSignInPolicy.endpoint(origin) }
        }
    }

    @Test fun nonceHas256RandomBitsAndGoogleReceivesLowercaseSha256() {
        val nonce = NativeGoogleSignInPolicy.newNonce()
        assertEquals(43, nonce.length)
        assertEquals(32, Base64.getUrlDecoder().decode(nonce).size)
        assertTrue(nonce.matches(Regex("[A-Za-z0-9_-]+")))
        assertNotEquals(nonce, NativeGoogleSignInPolicy.newNonce())
        assertEquals("ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
            NativeGoogleSignInPolicy.sha256Hex("abc"))
    }

    @Test fun exchangeRejectsUnboundedOrMalformedValuesBeforeSendingSecrets() {
        val nonce = "a".repeat(43)
        NativeGoogleSignInPolicy.requireExchangeInput("header.payload.signature", nonce, "business")
        NativeGoogleSignInPolicy.requireExchangeInput("header.payload.signature", nonce, "client")
        rejects { NativeGoogleSignInPolicy.requireExchangeInput("a.b." + "c".repeat(8189), nonce, "business") }
        rejects { NativeGoogleSignInPolicy.requireExchangeInput("not-a-token", nonce, "business") }
        rejects { NativeGoogleSignInPolicy.requireExchangeInput("a.b.c", "short", "business") }
        rejects { NativeGoogleSignInPolicy.requireExchangeInput("a.b.c", nonce, "admin") }
    }

    @Test fun completionCannotNavigateToAnotherOriginOrAnArbitraryPath() {
        assertEquals("/dashboard", NativeGoogleSignInPolicy.destination("/dashboard"))
        assertEquals("/client", NativeGoogleSignInPolicy.destination("/client"))
        for (destination in listOf(null, "//other.example", "https://example.com/dashboard", "/dashboard?token=secret",
            "/auth/callback", "/client/../admin")) rejects { NativeGoogleSignInPolicy.destination(destination) }
    }

    @Test fun responseBoundIsEnforcedWhenContentLengthIsMissing() {
        val max = NativeGoogleSignInPolicy.MAX_RESPONSE_BYTES
        assertEquals(max, NativeGoogleSignInPolicy.readResponse(ByteArrayInputStream(ByteArray(max) { 65 })).length)
        rejects { NativeGoogleSignInPolicy.readResponse(ByteArrayInputStream(ByteArray(max + 1) { 65 })) }
    }

    private fun rejects(block: () -> Unit) {
        try {
            block()
            fail("Expected invalid input to be rejected")
        } catch (_: IllegalArgumentException) {
            // Expected: no credential/session data should be accepted.
        }
    }
}
