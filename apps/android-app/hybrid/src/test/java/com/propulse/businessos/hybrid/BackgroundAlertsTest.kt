package com.propulse.businessos.hybrid

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.app.job.JobScheduler
import android.content.Context
import android.webkit.CookieManager
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class BackgroundAlertsTest {
    private val context get() = RuntimeEnvironment.getApplication()
    private val manager get() = context.getSystemService(NotificationManager::class.java)
    private val jobs get() = context.getSystemService(JobScheduler::class.java)
    private val prefs get() = context.getSharedPreferences("alerts", Context.MODE_PRIVATE)
    private val owner = "00000000-0000-4000-8000-000000000001:00000000-0000-4000-8000-000000000002"
    private val line = "00000000-0000-4000-8000-000000000003"
    private val cookie = "session=first"

    @Before fun setup() {
        shadowOf(context).grantPermissions(Manifest.permission.POST_NOTIFICATIONS)
        shadowOf(manager).setNotificationsEnabled(true)
        BusinessMessagingService.createChannels(context)
        prefs.edit().clear().commit()
        jobs.cancelAll()
        CookieManager.getInstance().removeAllCookies(null)
        CookieManager.getInstance().setCookie(context.getString(R.string.business_os_origin), cookie)
        ChatFiles.bind(context, owner)
        assertTrue(PhoneSync.set(context, owner, true))
    }

    private fun confirm() {
        AndroidAlertRegistration(context, "notification_enable")
            .accept("original", JSONObject().put("subscribed", true))
    }

    private fun reply(status: Int = 200) = AndroidAlertRegistration.HttpReply(status,
        if (status == 200) JSONObject().put("mobileScope", owner).put("subscribed", true).toString() else "{}",
        emptyList())

    @Test fun rotationRepairsAnExistingSubscriptionWithoutAnActivity() {
        confirm()
        AndroidAlertRegistration.tokenChanged(context, "renewed")
        val job = jobs.getPendingJob(AlertRegistrationJob.JOB)
        assertNotNull(job)
        assertTrue(job!!.isPersisted)
        assertNotNull(job.requiredNetwork)
        assertTrue(job.extras.isEmpty)
        assertFalse(prefs.contains("registered_token"))
        val registration = AndroidAlertRegistration(context, "notification_status")
        assertTrue(AlertRegistrationJob.complete(context, registration, "renewed", cookie, reply(503)))
        assertTrue(AlertRegistrationJob.eligible(context))
        assertFalse(AlertRegistrationJob.complete(context, registration, "renewed", cookie, reply()))
        assertTrue(registration.saved().getBoolean("subscribed"))
        assertEquals("renewed", prefs.getString("registered_token", null))
        assertFalse(AlertRegistrationJob.eligible(context))
    }

    @Test fun aTokenAloneCannotOptInOrCrossCompanies() {
        AndroidAlertRegistration.tokenChanged(context, "new")
        assertNull(jobs.getPendingJob(AlertRegistrationJob.JOB))
        confirm()
        AndroidAlertRegistration.tokenChanged(context, "original")
        assertNull(jobs.getPendingJob(AlertRegistrationJob.JOB))
        val other = owner.take(37) + line
        ChatFiles.bind(context, other)
        assertTrue(PhoneSync.set(context, other, true))
        AndroidAlertRegistration.tokenChanged(context, "renewed")
        assertNull(jobs.getPendingJob(AlertRegistrationJob.JOB))
        assertFalse(AndroidAlertRegistration.hasPending(context))
    }

    @Test fun pausedSyncBlockedPermissionAndSignOutPreventBackgroundSubscription() {
        val registration = AndroidAlertRegistration(context, "notification_enable")
        registration.deferred()
        assertTrue(AlertRegistrationJob.eligible(context))
        assertTrue(PhoneSync.set(context, owner, false))
        assertFalse(AlertRegistrationJob.eligible(context))
        assertTrue(PhoneSync.set(context, owner, true))
        shadowOf(manager).setNotificationsEnabled(false)
        assertFalse(AlertRegistrationJob.eligible(context))
        shadowOf(manager).setNotificationsEnabled(true)
        prefs.edit().clear().putBoolean("asked", true).commit()
        assertFalse(AlertRegistrationJob.complete(context, registration, "new", cookie, reply()))
        assertFalse(prefs.getBoolean("enabled", false))
    }

    @Test fun expiredSessionDoesNotLoopOrAcceptAnOldSuccess() {
        val registration = AndroidAlertRegistration(context, "notification_enable")
        registration.deferred()
        assertFalse(AlertRegistrationJob.complete(context, registration, "new", cookie, reply(401)))
        assertFalse(AndroidAlertRegistration.hasPending(context))
        registration.queueRetry()
        CookieManager.getInstance().setCookie(context.getString(R.string.business_os_origin), "session=next")
        assertFalse(AlertRegistrationJob.complete(context, registration, "new", cookie, reply()))
        assertFalse(prefs.getBoolean("enabled", false))
    }

    private fun payload(kind: String) = mapOf("kind" to kind, "eventId" to "test-event",
        "expires" to (System.currentTimeMillis() + 50_000L).toString(),
        "path" to ("/dashboard/whatsapp?tab=" + (if (kind == "message") "chats" else "calling") +
            "&connectionId=$line&call=test-event"))

    @Test fun aSlowCallPreviewStillPostsAnActionableRingAndRemoteStopCancelsIt() {
        confirm()
        val service = Robolectric.buildService(BusinessMessagingService::class.java).create().get()
        val gate = CountDownLatch(1)
        try {
            service.deliver(payload("call"), false) { _, _, _ ->
                gate.await(10, TimeUnit.SECONDS)
                JSONObject().put("title", "Late caller")
            }
            val notification = shadowOf(manager).getNotification("test-event".hashCode())
            assertEquals(Notification.CATEGORY_CALL, notification.category)
            assertTrue(notification.flags and Notification.FLAG_INSISTENT != 0)
            assertTrue(notification.actions.size >= 2)
            assertFalse(notification.extras.getCharSequence(Notification.EXTRA_TITLE).toString().contains("Late caller"))
            service.deliver(payload("stop"), false) { _, _, _ -> error("No preview for stop") }
            assertNull(shadowOf(manager).getNotification("test-event".hashCode()))
        } finally { gate.countDown() }
    }

    @Test fun highPriorityCallIsVisibleWithoutAServiceAndAnswerSilencesIt() {
        confirm()
        val service = Robolectric.buildService(BusinessMessagingService::class.java).create().get()
        val id = "test-event".hashCode()
        service.deliver(payload("call"), true) { _, _, _ -> JSONObject().put("title", "Caller") }
        assertTrue(BusinessMessagingService.ringing(context, id))
        assertTrue(CallNotificationSettings.backgroundStatus(context).contains("Last incoming call alert received"))
        val first = shadowOf(manager).getNotification(id)
        service.deliver(payload("call"), true) { _, _, _ -> JSONObject() }
        assertSame(first, shadowOf(manager).getNotification(id))
        IncomingCallActivity.silence(context, "test-event")
        assertFalse(BusinessMessagingService.ringing(context, id))
    }

    @Test fun coldStartRestoresOnlyAnAllowedSectionForTheSameAccount() {
        DashboardResume.remember(context, "/dashboard/whatsapp/private-conversation")
        assertEquals("/dashboard/whatsapp", DashboardResume.section(context))
        val other = owner.take(37) + line
        ChatFiles.bind(context, other)
        assertEquals("/dashboard", DashboardResume.section(context))
        DashboardResume.remember(context, "/dashboard/projects-unsafe")
        assertEquals("/dashboard", DashboardResume.section(context))
        DashboardResume.remember(context, "/dashboard/crm/leads/123")
        assertEquals("/dashboard/crm/leads", DashboardResume.section(context))
        CookieManager.getInstance().removeAllCookies(null)
        assertEquals("/dashboard", DashboardResume.section(context))
    }

    @Test fun messageWithoutPreviewStillOpensInboxAndPausedSyncSuppressesAlerts() {
        confirm()
        val service = Robolectric.buildService(BusinessMessagingService::class.java).create().get()
        service.deliver(payload("message"), true) { _, _, _ -> throw java.io.IOException() }
        val id = "test-event".hashCode()
        val notification = shadowOf(manager).getNotification(id)
        assertEquals(Notification.CATEGORY_MESSAGE, notification.category)
        assertEquals("New WhatsApp message", notification.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertNotNull(notification.contentIntent)
        manager.cancel(id)
        assertTrue(PhoneSync.set(context, owner, false))
        service.deliver(payload("message"), true) { _, _, _ -> JSONObject() }
        assertNull(shadowOf(manager).getNotification(id))
    }

    @Test fun lockedIdlePhonePostsBothAlertsWithoutAnActivityAndRedactsThePreview() {
        confirm()
        val lock = context.getSystemService(android.app.KeyguardManager::class.java)
        val power = context.getSystemService(android.os.PowerManager::class.java)
        shadowOf(lock).setKeyguardLocked(true)
        shadowOf(power).setIsDeviceIdleMode(true)
        assertTrue(lock.isKeyguardLocked && power.isDeviceIdleMode)
        val service = Robolectric.buildService(BusinessMessagingService::class.java).create().get()
        service.deliver(payload("call"), true) { _, _, _ -> JSONObject().put("title", "Private caller") }
        val message = payload("message") + ("eventId" to "second-event")
        service.deliver(message, true) { _, _, _ -> JSONObject().put("body", "Private text") }
        val call = shadowOf(manager).getNotification("test-event".hashCode())
        val chat = shadowOf(manager).getNotification("second-event".hashCode())
        assertTrue(call.flags and Notification.FLAG_INSISTENT != 0)
        assertTrue(call.actions.size >= 2)
        assertEquals(Notification.CATEGORY_MESSAGE, chat.category)
        assertNotNull(chat.contentIntent)
        assertEquals("Incoming WhatsApp call", call.publicVersion.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertEquals("New WhatsApp message", chat.publicVersion.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
        assertNull(chat.publicVersion.extras.getCharSequence(Notification.EXTRA_TEXT))
        service.deliver(payload("stop"), true) { _, _, _ -> error("Unexpected lookup") }
        assertNull(shadowOf(manager).getNotification("test-event".hashCode()))
        assertNotNull(shadowOf(manager).getNotification("second-event".hashCode()))
    }
}
