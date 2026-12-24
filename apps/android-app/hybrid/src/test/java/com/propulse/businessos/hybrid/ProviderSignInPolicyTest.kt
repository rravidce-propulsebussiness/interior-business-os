package com.propulse.businessos.hybrid

import org.junit.Assert.*
import org.junit.Test

class ProviderSignInPolicyTest {
    @Test fun isolatedQaGoogleReusesExistingWebOAuthWithoutChangingReleaseSignIn() {
        assertTrue(ProviderSignInPolicy.usesBrowserGoogleForIsolatedQa(
            "com.propulse.businessos.stable.test", "google"))
        assertTrue(ProviderSignInPolicy.usesBrowserGoogleForIsolatedQa(
            "com.propulse.businessos.stable.qa", "google"))
        assertTrue(ProviderSignInPolicy.usesBrowserGoogleForIsolatedQa(
            "com.propulse.businessos.stable.qa41", "google"))
        assertFalse(ProviderSignInPolicy.usesBrowserGoogleForIsolatedQa(
            "com.propulse.businessos.stable.qa41", "propulse"))
        assertFalse(ProviderSignInPolicy.usesBrowserGoogleForIsolatedQa(
            "com.propulse.businessos.stable.qa", "propulse"))
        for (pkg in listOf("com.propulse.businessos", "com.propulse.businessos.stable",
            "com.propulse.businessos.validation", "com.propulse.businessos.test")) {
            assertFalse(ProviderSignInPolicy.usesBrowserGoogleForIsolatedQa(pkg, "google"))
        }
        assertFalse(ProviderSignInPolicy.usesBrowserGoogleForIsolatedQa(
            "com.propulse.businessos.stable.test", "propulse"))
    }

    @Test fun legitimateWebViewLoginDoesNotRequireGestureMetadata() {
        assertTrue(ProviderSignInPolicy.shouldLaunchFromWebView(
            hasGesture = false, fromTrustedLoginScreen = true, isRedirect = false))
        assertTrue(ProviderSignInPolicy.shouldLaunchFromWebView(
            hasGesture = true, fromTrustedLoginScreen = false, isRedirect = false))
        assertFalse(ProviderSignInPolicy.shouldLaunchFromWebView(
            hasGesture = false, fromTrustedLoginScreen = false, isRedirect = false))
        assertFalse(ProviderSignInPolicy.shouldLaunchFromWebView(
            hasGesture = true, fromTrustedLoginScreen = true, isRedirect = true))
    }

    @Test fun capableAuthTabStartsWithoutOsLinkHandling() {
        var queriedLinks = false
        val route = ProviderSignInPolicy.choose("browser.auth", emptyList(), false,
            supportsAuthTab = { true },
            legacyLinksAllowed = { queriedLinks = true; false })
        assertEquals(ProviderSignInPolicy.Route.AuthTab("browser.auth"), route)
        assertFalse("Auth Tab must not depend on the OS supported-links setting", queriedLinks)
    }

    @Test fun findsACapableInstalledBrowserWhenTheDefaultIsUnsupported() {
        val route = ProviderSignInPolicy.choose("browser.legacy", listOf("browser.legacy", "browser.auth"), false,
            supportsAuthTab = { it == "browser.auth" },
            legacyLinksAllowed = { false })
        assertEquals(ProviderSignInPolicy.Route.AuthTab("browser.auth"), route)
    }

    @Test fun prefersTheDefaultWhenItSupportsAuthTab() {
        val route = ProviderSignInPolicy.choose("browser.default", listOf("browser.other"), false,
            supportsAuthTab = { true },
            legacyLinksAllowed = { false })
        assertEquals(ProviderSignInPolicy.Route.AuthTab("browser.default"), route)
    }

    @Test fun legacyBrowserStillRequiresSupportedLinks() {
        fun choose(links: Boolean) = ProviderSignInPolicy.choose("browser.legacy", emptyList(), false,
            supportsAuthTab = { false }, legacyLinksAllowed = { links })
        assertSame(ProviderSignInPolicy.Route.AppLinksRequired, choose(false))
        assertSame(ProviderSignInPolicy.Route.CustomTab, choose(true))
    }

    @Test fun explicitBrowserRetryCannotSkipTheLegacyLinkCheck() {
        var queriedAuthTab = false
        fun choose(links: Boolean) = ProviderSignInPolicy.choose("browser.auth", listOf("browser.auth"), true,
            supportsAuthTab = { queriedAuthTab = true; true },
            legacyLinksAllowed = { links })
        assertSame(ProviderSignInPolicy.Route.AppLinksRequired, choose(false))
        assertSame(ProviderSignInPolicy.Route.CustomTab, choose(true))
        assertFalse("An explicit browser retry must stay on the legacy path", queriedAuthTab)
    }

    @Test fun missingProvidersDoNotPretendAuthTabIsAvailable() {
        val route = ProviderSignInPolicy.choose(null, emptyList(), false,
            supportsAuthTab = { error("No browser should be probed") },
            legacyLinksAllowed = { false })
        assertSame(ProviderSignInPolicy.Route.AppLinksRequired, route)
    }
}
