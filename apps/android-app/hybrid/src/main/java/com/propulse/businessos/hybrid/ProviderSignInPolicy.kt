package com.propulse.businessos.hybrid

/** Auth Tab returns directly to the Activity after the browser verifies the
 * HTTPS association. Only the legacy browser flow needs Android to route an
 * App Link, so its device setting must not gate a supported Auth Tab. */
internal object ProviderSignInPolicy {
    sealed class Route {
        data class AuthTab(val browserPackage: String) : Route()
        object CustomTab : Route()
        object AppLinksRequired : Route()
    }

    /**
     * The isolated QA APK is deliberately signed with an ephemeral debug key.
     * It is not registered as a Google Android OAuth client, so reuse the
     * existing production Google/Supabase *web* OAuth flow instead of starting
     * Android Credential Manager. Never change the original or stable app.
     */
    fun usesBrowserGoogleForIsolatedQa(packageName: String, provider: String): Boolean =
        packageName in setOf("com.propulse.businessos.stable.test", "com.propulse.businessos.stable.qa", "com.propulse.businessos.stable.qa41") && provider == "google"

    /** Handle trusted login taps even when WebView omits gesture metadata. */
    fun shouldLaunchFromWebView(
        hasGesture: Boolean,
        fromTrustedLoginScreen: Boolean,
        isRedirect: Boolean,
    ): Boolean = !isRedirect && (hasGesture || fromTrustedLoginScreen)

    fun choose(
        preferredBrowser: String?,
        installedProviders: List<String>,
        forceBrowser: Boolean,
        supportsAuthTab: (String) -> Boolean,
        legacyLinksAllowed: () -> Boolean,
    ): Route {
        if (!forceBrowser) {
            val providers = (listOfNotNull(preferredBrowser) + installedProviders).distinct()
            providers.firstOrNull { it.isNotBlank() && supportsAuthTab(it) }?.let {
                return Route.AuthTab(it)
            }
        }
        return if (legacyLinksAllowed()) Route.CustomTab else Route.AppLinksRequired
    }
}
