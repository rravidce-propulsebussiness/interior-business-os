package com.propulse.businessos.hybrid

import android.Manifest
import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.app.job.JobScheduler
import android.content.Context
import android.content.Intent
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

    @Test fun verifiedRefreshRetainsNativeRegistrationAndUnverifiedDenialDoesNotRevoke() {
        confirm()
        val previous = LocalWork.session(context)
        CookieManager.getInstance().setCookie(context.getString(R.string.business_os_origin), "session=refreshed")
        ChatFiles.bind(context, owner)
        val current = LocalWork.session(context)
        assertNull(AndroidAlertRegistration.incomingOwner(context))
        AndroidAlertRegistration.advanceVerifiedSession(context, owner, previous, current)
        assertEquals(owner, AndroidAlertRegistration.incomingOwner(context))
        val registration = AndroidAlertRegistration(context, "notification_status")
        assertTrue(registration.response(403, "<html>Denied</html>").getBoolean("retryable"))
        assertEquals(owner, AndroidAlertRegistration.incomingOwner(context))
    }

    @Test fun registrationRepairRunsWithoutAnActivityAndRespectsOptOut() {
        AndroidAlertRegistration.ensureRegistered(context)
        assertTrue(AndroidAlertRegistration.hasPending(context))
        assertNotNull(jobs.getPendingJob(AlertRegistrationJob.JOB))
        AndroidAlertRegistration.revoke(context, LocalWork.session(context))
        AndroidAlertRegistration.ensureRegistered(context)
        assertFalse(AndroidAlertRegistration.hasPending(context))
        assertNull(jobs.getPendingJob(AlertRegistrationJob.JOB))
    }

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

    @Test fun launcherMessageTapOpensTheInboxOnlyOnceAndCannotRedirect() {
        val intent = Intent(Intent.ACTION_MAIN).putExtra("notification_path",
            "/dashboard/whatsapp?tab=chats&connectionId=$line")
        assertEquals(WhatsAppRoute.path(line), WhatsAppRoute.takeMessage(intent))
        assertNull(WhatsAppRoute.takeMessage(intent))
        assertNull(WhatsAppRoute.takeMessage(Intent(Intent.ACTION_MAIN)))
        for (extra in listOf("redirect=https://other.invalid", "redirect=https%3A%2F%2Fother.invalid", "connectionId=$line")) {
            val unexpected = Intent(Intent.ACTION_MAIN).putExtra("notification_path",
                "/dashboard/whatsapp?tab=chats&connectionId=$line&$extra")
            assertNull(WhatsAppRoute.takeMessage(unexpected))
        }
        val external = Intent().putExtra("notification_path", "https://other.invalid/dashboard/whatsapp?tab=chats")
        assertNull(WhatsAppRoute.takeMessage(external))
        val call = Intent().putExtra("notification_path", "/dashboard/whatsapp?tab=calling&connectionId=$line")
        assertNull(WhatsAppRoute.takeMessage(call))
        assertTrue(call.hasExtra("notification_path"))
    }

    @Test fun resumingSyncRestoresOnlyTheSamePreviouslySubscribedWorkspace() {
        assertFalse(AndroidAlertRegistration.mayResume(context, owner))
        confirm()
        assertTrue(PhoneSync.set(context, owner, false))
        assertTrue(AndroidAlertRegistration.mayResume(context, owner))
        prefs.edit().clear().putString("resume_scope", owner).commit()
        assertFalse(AndroidAlertRegistration.resumeAfterSync(context, owner))
        val other = owner.take(37) + line
        ChatFiles.bind(context, other)
        assertTrue(PhoneSync.set(context, other, true))
        assertFalse(AndroidAlertRegistration.resumeAfterSync(context, other))
        assertFalse(AndroidAlertRegistration.hasPending(context))
        ChatFiles.bind(context, owner)
        assertTrue(PhoneSync.set(context, owner, true))
        assertTrue(AndroidAlertRegistration.resumeAfterSync(context, owner))
        assertTrue(AndroidAlertRegistration.hasPending(context))
        assertFalse(AndroidAlertRegistration.resumeAfterSync(context, owner))
    }

    @Test fun dataOnlyMessageRequiresAConfirmedRegistrationEvenOnALockedPhone() {
        val keyguard = context.getSystemService(android.app.KeyguardManager::class.java)
        shadowOf(keyguard).setKeyguardLocked(true)
        shadowOf(keyguard).setInRestrictedInputMode(true)
        val service = Robolectric.buildService(BusinessMessagingService::class.java).create().get()
        val id = "test-event".hashCode()
        service.deliver(payload("message"), true) { _, _, _ -> error("Unexpected preview") }
        assertNull(shadowOf(manager).getNotification(id))
        confirm()
        CookieManager.getInstance().removeAllCookies(null)
        service.deliver(payload("message"), true) { _, _, _ -> error("No private preview without a session") }
        val alert = shadowOf(manager).getNotification(id)
        assertNotNull(alert)
        assertEquals(BusinessMessagingService.MESSAGES, alert.channelId)
        assertEquals("New WhatsApp message", alert.extras.getCharSequence(Notification.EXTRA_TITLE).toString())
    }

    @Test fun revokingCurrentRegistrationStopsAlertsAndRejectsLateRegistration() {
        confirm()
        val registration = AndroidAlertRegistration(context, "notification_status")
        val session = LocalWork.session(context)
        val service = Robolectric.buildService(BusinessMessagingService::class.java).create().get()
        service.deliver(payload("message"), true) { _, _, _ -> JSONObject() }
        val id = "test-event".hashCode()
        assertNotNull(shadowOf(manager).getNotification(id))
        AndroidAlertRegistration.revoke(context, session)
        assertNull(shadowOf(manager).getNotification(id))
        assertNull(AndroidAlertRegistration.incomingOwner(context))
        assertTrue(registration.accept("late", JSONObject().put("subscribed", true)).has("error"))
        service.deliver(payload("call"), true) { _, _, _ -> error("Unexpected preview") }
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

    @Test fun lockedColdCallUsesNoWebSessionAndOffersAnswerAndDecline() {
        confirm()
        val lock = context.getSystemService(android.app.KeyguardManager::class.java)
        val power = context.getSystemService(android.os.PowerManager::class.java)
        shadowOf(lock).setKeyguardLocked(true)
        shadowOf(power).setIsDeviceIdleMode(true)
        CookieManager.getInstance().removeAllCookies(null)
        assertEquals("", ChatFiles.scope(context))
        assertEquals(owner, AndroidAlertRegistration.incomingOwner(context))
        val service = Robolectric.buildService(BusinessMessagingService::class.java).create().get()
        var lookups = 0
        val call = payload("call")
        service.deliver(call, true) { _, _, _ -> lookups++; JSONObject() }
        assertEquals(0, lookups)
        val id = "test-event".hashCode()
        val ring = shadowOf(manager).getNotification(id)
        assertEquals(BusinessMessagingService.CALLS, ring.channelId)
        assertTrue(ring.flags and Notification.FLAG_INSISTENT != 0)
        val actions = ring.publicVersion.actions.associate { it.title.toString() to shadowOf(it.actionIntent).savedIntent }
        val answer = checkNotNull(actions["Answer"])
        assertEquals(IncomingCallActivity::class.java.name, answer.component?.className)
        assertEquals("answer", answer.action)
        assertEquals(call["path"], answer.getStringExtra("path"))
        assertEquals("decline", actions["Decline"]?.action)
        assertTrue(answer.getLongExtra("expires", 0L) > System.currentTimeMillis())
        assertTrue(runCatching { NativeCallApi(context, line, owner).get("ice") }.exceptionOrNull() is NativeCallApi.Failure)
        service.deliver(payload("stop"), true) { _, _, _ -> error("No stop lookup") }
        service.deliver(call, true) { _, _, _ -> error("Late duplicate") }
        assertNull(shadowOf(manager).getNotification(id))
    }

    @Test fun coldRingRequiresSameOwnerOptInAndValidOffer() {
        val service = Robolectric.buildService(BusinessMessagingService::class.java).create().get()
        val id = "test-event".hashCode()
        fun suppressed(data: Map<String, String> = payload("call")) {
            service.deliver(data, true) { _, _, _ -> error("No lookup") }
            assertNull(shadowOf(manager).getNotification(id))
        }
        suppressed()
        confirm()
        suppressed(payload("call") + ("expires" to "1"))
        suppressed(payload("call") + ("path" to "/dashboard/whatsapp?tab=chats&connectionId=$line&call=test-event"))
        assertTrue(PhoneSync.set(context, owner, false))
        suppressed()
        assertTrue(PhoneSync.set(context, owner, true))
        val other = owner.take(37) + line
        ChatFiles.bind(context, other)
        assertTrue(PhoneSync.set(context, other, true))
        suppressed()
        assertNull(AndroidAlertRegistration.incomingOwner(context))
        prefs.edit().clear().commit()
        suppressed()
    }
}
