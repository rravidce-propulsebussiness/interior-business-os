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
