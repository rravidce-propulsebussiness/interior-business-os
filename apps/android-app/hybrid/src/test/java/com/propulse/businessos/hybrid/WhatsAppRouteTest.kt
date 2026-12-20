package com.propulse.businessos.hybrid

import android.app.Application
import android.content.Intent
import android.net.Uri
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.Robolectric
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.Shadows.shadowOf
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [34], application = Application::class)
class WhatsAppRouteTest {
    private val context get() = RuntimeEnvironment.getApplication()
    private val connection = "11111111-1111-4111-8111-111111111111"
    private val contact = "22222222-2222-4222-8222-222222222222"
    private val recipient = "919999990001"

    @Test fun `an old message notification opens its thread in the existing workspace`() {
        val old = Intent(context, NativeChatsActivity::class.java)
            .putExtra("connection", connection).putExtra("recipient", recipient)
        val activity = Robolectric.buildActivity(NativeChatsActivity::class.java, old).create().get()
        val next = shadowOf(activity).nextStartedActivity
        assertEquals(MainActivity::class.java.name, next.component?.className)
        val route = Uri.parse(next.getStringExtra("notification_path"))
        assertEquals("/dashboard/whatsapp", route.path)
        assertEquals(connection, route.getQueryParameter("connectionId"))
        assertEquals(recipient, route.getQueryParameter("waId"))
        assertEquals("chats", route.getQueryParameter("tab"))
        assertTrue(next.getBooleanExtra("return_to_inbox", false))
        assertTrue(activity.isFinishing)
    }

    @Test fun `a legacy workspace shortcut opens the same inbox without another activity screen`() {
        val old = Intent(context, NativeChatsActivity::class.java).putExtra("connection", connection)
        val activity = Robolectric.buildActivity(NativeChatsActivity::class.java, old).create().get()
        val next = shadowOf(activity).nextStartedActivity
        val route = Uri.parse(next.getStringExtra("notification_path"))
        assertEquals(MainActivity::class.java.name, next.component?.className)
        assertEquals(connection, route.getQueryParameter("connectionId"))
        assertNull(route.getQueryParameter("waId"))
        assertTrue(activity.isFinishing)
    }

    @Test fun `invalid legacy connection cannot select a workspace or external address`() {
        val old = Intent(context, NativeChatsActivity::class.java)
            .putExtra("connection", "https://other.invalid/?connectionId=$connection")
        val activity = Robolectric.buildActivity(NativeChatsActivity::class.java, old).create().get()
        assertNull(shadowOf(activity).nextStartedActivity)
        assertTrue(activity.isFinishing)
    }

    @Test fun `message notification keeps both contact selectors and reuses the existing app`() {
        val next = WhatsAppRoute.open(context, connection, recipient, contact)!!
        assertEquals(MainActivity::class.java.name, next.component?.className)
        assertTrue(next.flags and Intent.FLAG_ACTIVITY_CLEAR_TOP != 0)
        assertTrue(next.flags and Intent.FLAG_ACTIVITY_SINGLE_TOP != 0)
        val path = next.getStringExtra("notification_path")!!
        assertEquals(path, BusinessMessagingService.safeNotificationPath(path))
        val route = Uri.parse(path)
        assertEquals(recipient, route.getQueryParameter("waId"))
        assertEquals(contact, route.getQueryParameter("contactId"))
    }

    @Test fun `untrusted optional values cannot add route parameters`() {
        val route = Uri.parse(WhatsAppRoute.path(connection, "$recipient&tab=calling", "$contact#other"))
        assertEquals(setOf("tab", "connectionId"), route.queryParameterNames)
        assertEquals("chats", route.getQueryParameter("tab"))
        assertNull(WhatsAppRoute.open(context, "invalid", recipient))
    }
}
