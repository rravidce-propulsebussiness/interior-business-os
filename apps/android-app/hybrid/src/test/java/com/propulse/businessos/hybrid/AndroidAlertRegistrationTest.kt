package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Context
import android.webkit.CookieManager
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class AndroidAlertRegistrationTest {
    private val context get() = RuntimeEnvironment.getApplication()
    private val prefs get() = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
    private val firstScope = "00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002"
    private val secondScope = "00000000-0000-4000-8000-000000000003:00000000-0000-4000-8000-000000000002"

    @Before fun reset() {
        prefs.edit().clear().commit()
        context.getSharedPreferences("mobile_identity", Context.MODE_PRIVATE).edit().clear().commit()
        CookieManager.getInstance().removeAllCookies(null)
        CookieManager.getInstance().setCookie(context.getString(R.string.business_os_origin), "session=first")
        ChatFiles.bind(context, firstScope)
    }

    private fun confirmed(): AndroidAlertRegistration {
        val registration = AndroidAlertRegistration(context, "notification_enable")
        assertTrue(registration.accept("confirmed-device-token", JSONObject().put("subscribed", true)).getBoolean("subscribed"))
        return registration
    }

    @Test fun temporaryTransportFailurePreservesConfirmedSubscription() {
        val registration = confirmed()
        val result = registration.deferred()
        assertTrue(result.getBoolean("subscribed"))
        assertTrue(result.getBoolean("registrationPending"))
        assertTrue(result.getBoolean("retryable"))
        assertFalse(result.has("error"))
        assertEquals("confirmed-device-token", prefs.getString("registered_token", null))
    }

    @Test fun anOldUnboundRecordIsNotClaimedAsConfirmedForThisSession() {
        prefs.edit().putBoolean("enabled", true).putString("registered_token", "old-token").commit()
        val result = AndroidAlertRegistration(context, "notification_prepare").deferred()
        assertFalse(result.getBoolean("subscribed"))
        assertTrue(result.getBoolean("registrationPending"))
        assertFalse(result.has("error"))
        assertEquals("subscribe", AndroidAlertRegistration(context, "notification_status").operation)
    }

    @Test fun blankOrMalformedScopesNeverCountAsConfirmedRegistration() {
        for (scope in listOf("", "unbound", "x".repeat(73))) {
            assertFalse(AndroidAlertRegistration.trustedSavedRegistration(
                true, "device-token", "session", scope, "session", scope,
            ))
        }
        assertTrue(AndroidAlertRegistration.trustedSavedRegistration(
            true, "device-token", "session", firstScope, "session", firstScope,
        ))
    }

    @Test fun firstOfflineSetupStaysPendingWithoutInventingServerRegistration() {
        val result = AndroidAlertRegistration(context, "notification_prepare").deferred()
        assertFalse(result.getBoolean("subscribed"))
        assertFalse(prefs.getBoolean("enabled", false))
        assertTrue(AndroidAlertRegistration.hasPending(context))
        assertEquals("subscribe", AndroidAlertRegistration(context, "notification_status").operation)
    }

    @Test fun aCompanyChangeCannotReuseConfirmationOrCommitAnOldReply() {
        val registration = confirmed()
        ChatFiles.bind(context, secondScope)
        assertFalse(registration.saved().getBoolean("subscribed"))
        assertFalse(AndroidAlertRegistration(context, "notification_status").saved().getBoolean("subscribed"))
        assertTrue(registration.accept("old-reply", JSONObject().put("subscribed", true)).has("error"))
        assertEquals("confirmed-device-token", prefs.getString("registered_token", null))
    }

    @Test fun firstSyncMayBindTheSameSessionWhileTheTokenIsBeingPrepared() {
        context.getSharedPreferences("mobile_identity", Context.MODE_PRIVATE).edit().clear().commit()
        val registration = AndroidAlertRegistration(context, "notification_prepare")
        ChatFiles.bind(context, firstScope)
        assertTrue(registration.current())
        assertTrue(registration.accept("confirmed-device-token", JSONObject().put("subscribed", true)).getBoolean("subscribed"))
        assertEquals(firstScope, prefs.getString("registered_scope", null))
        assertTrue(registration.saved().getBoolean("subscribed"))
    }

    @Test fun aSessionChangeRejectsAnInflightRegistration() {
        val registration = confirmed()
        CookieManager.getInstance().setCookie(context.getString(R.string.business_os_origin), "session=second")
        ChatFiles.bind(context, firstScope)
        assertFalse(registration.current())
        assertTrue(registration.accept("old-reply", JSONObject().put("subscribed", true)).has("error"))
    }

    @Test fun localDisableCannotBeUndoneByAnInflightSuccess() {
        val registration = confirmed()
        prefs.edit().clear().putBoolean("asked", true).commit()
        assertTrue(registration.accept("late-reply", JSONObject().put("subscribed", true)).has("error"))
        assertFalse(prefs.getBoolean("enabled", false))
    }

    @Test fun serverConfigurationFailureIsNotTreatedAsOffline() {
        val registration = confirmed()
        val result = registration.response(503, "{\"configured\":false,\"subscribed\":false}")
        assertEquals("Notifications are not configured on the server.", result.getString("error"))
        assertFalse(registration.saved().getBoolean("subscribed"))
        assertFalse(result.optBoolean("registrationPending"))
    }

    @Test fun genuineAuthorizationFailureInvalidatesSavedConfirmation() {
        for (status in listOf(401, 403)) {
            val registration = confirmed()
            val result = registration.response(status, "{\"message\":\"Sign in again.\"}")
            assertTrue(result.getString("error").contains("Sign in again"))
            assertFalse(registration.saved().getBoolean("subscribed"))
            assertFalse(prefs.getBoolean("enabled", false))
            assertFalse(registration.current())
        }
    }

    @Test fun retryableServerAndRateLimitFailuresKeepConfirmedState() {
        for (status in listOf(408, 429, 500, 502, 503, 504)) {
            val result = confirmed().response(status, "")
            assertTrue(result.getBoolean("subscribed"))
            assertTrue(result.getBoolean("registrationPending"))
            assertFalse(result.has("error"))
        }
        assertFalse(AndroidAlertRegistration.retryableStatus(400))
        assertFalse(AndroidAlertRegistration.retryableStatus(401))
        assertFalse(AndroidAlertRegistration.retryableStatus(403))
    }

    @Test fun disablingOfflineDoesNotQueueAReplacementSubscription() {
        confirmed()
        val result = AndroidAlertRegistration(context, "notification_disable").deferred()
        assertFalse(result.getBoolean("subscribed"))
        assertFalse(result.optBoolean("registrationPending"))
        assertFalse(result.has("error"))
    }

    @Test fun authenticatedRegistrationRefreshAdvancesItsCookieAndWorkspaceLease() {
        val registration = confirmed()
        val endpoint = context.getString(R.string.business_os_origin) + "/api/whatsapp/calling/android-push"
        val original = CookieManager.getInstance().getCookie(endpoint)
        val before = LocalWork.session(context)
        val body = JSONObject().put("configured", true).put("subscribed", true).put("mobileScope", firstScope)
        val response = registration.response(200, body.toString(), original,
            listOf("session=refreshed; Path=/; HttpOnly; Secure"))
        assertFalse(response.has("error"))
        assertNotEquals(before, LocalWork.session(context))
        assertEquals(firstScope, ChatFiles.scope(context))
        assertTrue(registration.current())
        assertTrue(registration.accept("refreshed-device-token", response).getBoolean("subscribed"))
        assertEquals(LocalWork.session(context), prefs.getString("registered_session", null))
        assertTrue(registration.saved().getBoolean("subscribed"))
    }

    @Test fun aLateRegistrationResponseCannotReplaceANewerLoginCookie() {
        val registration = confirmed()
        val endpoint = context.getString(R.string.business_os_origin) + "/api/whatsapp/calling/android-push"
        val original = CookieManager.getInstance().getCookie(endpoint)
        CookieManager.getInstance().setCookie(endpoint, "session=another-user; Path=/")
        ChatFiles.bind(context, secondScope)
        val currentCookie = CookieManager.getInstance().getCookie(endpoint)
        val currentSession = LocalWork.session(context)
        val response = registration.response(200,
            JSONObject().put("subscribed", true).put("mobileScope", firstScope).toString(), original,
            listOf("session=old-user-refreshed; Path=/; HttpOnly; Secure"))
        assertTrue(response.has("error"))
        assertEquals(currentCookie, CookieManager.getInstance().getCookie(endpoint))
        assertEquals(currentSession, LocalWork.session(context))
        assertEquals(secondScope, ChatFiles.scope(context))
    }

    @Test fun aConflictingCompanyResponseCannotApplyItsRefreshCookie() {
        val registration = confirmed()
        val endpoint = context.getString(R.string.business_os_origin) + "/api/whatsapp/calling/android-push"
        val original = CookieManager.getInstance().getCookie(endpoint)
        val response = registration.response(200,
            JSONObject().put("subscribed", true).put("mobileScope", secondScope).toString(), original,
            listOf("session=other-company; Path=/; HttpOnly; Secure"))
        assertTrue(response.has("error"))
        assertEquals(original, CookieManager.getInstance().getCookie(endpoint))
        assertEquals(firstScope, ChatFiles.scope(context))
    }

    @Test fun legacyAndMalformedResponsesNeverAdoptUnverifiedCookies() {
        val registration = confirmed()
        val endpoint = context.getString(R.string.business_os_origin) + "/api/whatsapp/calling/android-push"
        val original = CookieManager.getInstance().getCookie(endpoint)
        val update = listOf("session=unverified; Path=/; HttpOnly; Secure")
        val legacy = registration.response(200, "{\"subscribed\":true}", original, update)
        assertFalse(legacy.has("error"))
        assertEquals(original, CookieManager.getInstance().getCookie(endpoint))
        val malformed = registration.response(200, "{\"subscribed\":true,\"mobileScope\":\"invalid\"}", original, update)
        assertTrue(malformed.has("error"))
        assertEquals(original, CookieManager.getInstance().getCookie(endpoint))
        val unavailable = registration.response(503, "{\"configured\":false,\"subscribed\":false}", original, update)
        assertEquals("Notifications are not configured on the server.", unavailable.getString("error"))
        assertEquals(original, CookieManager.getInstance().getCookie(endpoint))
    }
}
