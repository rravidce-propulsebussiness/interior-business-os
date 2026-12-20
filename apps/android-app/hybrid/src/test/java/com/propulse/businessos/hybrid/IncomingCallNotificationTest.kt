package com.propulse.businessos.hybrid

import android.app.Application
import android.app.Notification
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioManager
import android.os.Looper
import androidx.core.app.NotificationCompat
import java.time.Duration
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config
import org.robolectric.annotation.LooperMode

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
@LooperMode(LooperMode.Mode.PAUSED)
class IncomingCallNotificationTest {
    private val context get() = RuntimeEnvironment.getApplication()
    private val manager get() = context.getSystemService(NotificationManager::class.java)
    private val alertId = 8123
    private fun pending(action: String) = PendingIntent.getActivity(context, action.hashCode(),
        Intent(context, IncomingCallActivity::class.java).setAction(action), PendingIntent.FLAG_IMMUTABLE)
    private fun builder() = NotificationCompat.Builder(context, BusinessMessagingService.CALLS)
        .setSmallIcon(R.drawable.ic_launcher).setContentTitle("Test caller").setContentText("Incoming WhatsApp call")
    private fun alert(fullScreen: Boolean = true, remaining: Long = 60_000L) =
        BusinessMessagingService.buildIncomingAlert(builder(), "Test caller", pending("open"),
            pending("decline"), pending("answer"), remaining, fullScreen)
    private fun delivery(notification: Notification, expires: Long = System.currentTimeMillis() + 60_000L) =
        Intent(context, IncomingRingService::class.java).putExtra("alert", alertId)
            .putExtra("expires", expires).putExtra("notification", notification)

    @Before fun prepare() {
        context.getSharedPreferences("alerts", Context.MODE_PRIVATE).edit().clear().putBoolean("enabled", true).commit()
        context.getSharedPreferences("ended_calls", Context.MODE_PRIVATE).edit().clear().commit()
        BusinessMessagingService.createChannels(context)
    }

    @After fun cleanup() {
        IncomingRingService.stop()
        shadowOf(Looper.getMainLooper()).idle()
        manager.cancelAll()
    }

    @Test fun `incoming alert retains full screen and actions without suppressive grouping`() {
        // Reproduces the old failure using the actual AndroidX builder, then checks
        // the production construction against Android's notification fields.
        val silent = builder().setSilent(true).build()
        assertEquals(NotificationCompat.GROUP_KEY_SILENT, silent.group)
        assertEquals(Notification.GROUP_ALERT_SUMMARY, silent.groupAlertBehavior)

        val notification = alert()
        assertNull(notification.group)
        assertEquals(Notification.GROUP_ALERT_ALL, notification.groupAlertBehavior)
        assertEquals(pending("open"), notification.fullScreenIntent)
        assertEquals(pending("open"), notification.contentIntent)
        assertEquals(Notification.CATEGORY_CALL, notification.category)
        assertEquals(Notification.PRIORITY_HIGH, notification.priority)
        assertTrue(notification.flags and Notification.FLAG_INSISTENT != 0)
        assertTrue(notification.flags and Notification.FLAG_ONGOING_EVENT != 0)
        assertTrue(notification.actions.any { it.actionIntent == pending("answer") })
        assertTrue(notification.actions.any { it.actionIntent == pending("decline") })
        assertEquals("android.app.Notification\$CallStyle", notification.extras.getString(Notification.EXTRA_TEMPLATE))
    }

    @Test fun `denied full screen access keeps a visible actionable notification`() {
        val notification = alert(fullScreen = false)
        assertNull(notification.fullScreenIntent)
        assertNull(notification.group)
        assertEquals(Notification.GROUP_ALERT_ALL, notification.groupAlertBehavior)
        assertEquals(pending("open"), notification.contentIntent)
        assertEquals(listOf("Decline", "Answer"), notification.actions.map { it.title.toString() })
        assertEquals(listOf(pending("decline"), pending("answer")), notification.actions.map { it.actionIntent })
        assertTrue(notification.flags and Notification.FLAG_INSISTENT != 0)
    }

    @Test fun `fallback timeout never exceeds the incoming offer limit`() {
        assertEquals(17_000L, alert(remaining = 17_000L).timeoutAfter)
        assertEquals(60_000L, alert(remaining = 300_000L).timeoutAfter)
    }

    @Test fun `foreground service posts the same unsilenced notification and expiry removes it`() {
        val service = Robolectric.buildService(IncomingRingService::class.java).create().get()
        val notification = alert(remaining = 2_000L)
        service.onStartCommand(delivery(notification, System.currentTimeMillis() + 2_000L), 0, 1)
        assertSame(notification, shadowOf(service).lastForegroundNotification)
        assertSame(notification, shadowOf(manager).getNotification(alertId))
        assertNull(shadowOf(manager).getNotification(alertId).group)
        assertEquals(pending("open"), shadowOf(manager).getNotification(alertId).fullScreenIntent)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(2_001L))
        assertNull(shadowOf(manager).getNotification(alertId))
        assertTrue(shadowOf(service).isStoppedBySelf)
        service.onDestroy()
    }

    @Test fun `stopped or expired calls cannot start ringing after a delayed service delivery`() {
        val service = Robolectric.buildService(IncomingRingService::class.java).create().get()
        val notification = alert()
        context.getSharedPreferences("ended_calls", Context.MODE_PRIVATE).edit()
            .putLong(alertId.toString(), System.currentTimeMillis() + 120_000L).commit()
        service.onStartCommand(delivery(notification), 0, 1)
        assertNull(shadowOf(service).lastForegroundNotification)
        assertNull(shadowOf(manager).getNotification(alertId))
        context.getSharedPreferences("ended_calls", Context.MODE_PRIVATE).edit().clear().commit()
        service.onStartCommand(delivery(notification, System.currentTimeMillis() - 1), 0, 2)
        assertNull(shadowOf(service).lastForegroundNotification)
        assertNull(shadowOf(manager).getNotification(alertId))
        service.onDestroy()
    }

    @Test fun `answer or remote stop cancels the ringing notification`() {
        val service = Robolectric.buildService(IncomingRingService::class.java).create().get()
        service.onStartCommand(delivery(alert()), 0, 1)
        assertNotNull(shadowOf(manager).getNotification(alertId))
        IncomingRingService.stop(alertId)
        shadowOf(Looper.getMainLooper()).idle()
        assertNull(shadowOf(manager).getNotification(alertId))
        assertTrue(shadowOf(service).isStoppedBySelf)
        service.onDestroy()
    }

    @Test fun `duplicate delivery cannot silence or extend the current offer`() {
        val service = Robolectric.buildService(IncomingRingService::class.java).create().get()
        val original = alert(remaining = 2_000L)
        service.onStartCommand(delivery(original, System.currentTimeMillis() + 2_000L), 0, 1)
        service.onStartCommand(delivery(alert()), 0, 2)
        assertSame(original, shadowOf(service).lastForegroundNotification)
        shadowOf(Looper.getMainLooper()).idleFor(Duration.ofMillis(2_001L))
        assertNull(shadowOf(manager).getNotification(alertId))
        service.onDestroy()
    }

    @Test fun `an expired different offer cannot stop the currently ringing call`() {
        val service = Robolectric.buildService(IncomingRingService::class.java).create().get()
        val original = alert()
        service.onStartCommand(delivery(original), 0, 1)
        val stale = delivery(alert(), System.currentTimeMillis() - 1).putExtra("alert", alertId + 1)
        service.onStartCommand(stale, 0, 2)
        assertSame(original, shadowOf(service).lastForegroundNotification)
        assertNotNull(shadowOf(manager).getNotification(alertId))
        assertFalse(shadowOf(service).isStoppedBySelf)
        service.onDestroy()
    }

    @Test fun `silent and vibrate modes preserve call presentation for Android to decide sound`() {
        val audio = context.getSystemService(AudioManager::class.java)
        for (mode in listOf(AudioManager.RINGER_MODE_SILENT, AudioManager.RINGER_MODE_VIBRATE)) {
            audio.ringerMode = mode
            assertTrue(IncomingRingService.available(context, alertId, System.currentTimeMillis() + 60_000L))
        }
        context.getSharedPreferences("alerts", Context.MODE_PRIVATE).edit().putBoolean("enabled", false).commit()
        assertFalse(IncomingRingService.available(context, alertId, System.currentTimeMillis() + 60_000L))
    }
}
