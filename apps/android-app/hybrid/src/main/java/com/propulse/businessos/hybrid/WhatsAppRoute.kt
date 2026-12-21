package com.propulse.businessos.hybrid

import android.content.Context
import android.content.Intent
import android.net.Uri

/** One destination for the tab, old shortcuts and message notifications. */
internal object WhatsAppRoute {
    fun path(connection: String, recipient: String = "", contactId: String = ""): String? {
        if (!NativeCallUiPolicy.validConnection(connection)) return null
        return Uri.Builder().path("/dashboard/whatsapp")
            .appendQueryParameter("tab", "chats")
            .appendQueryParameter("connectionId", connection)
            .apply {
                if (NativeCallUiPolicy.validNumber(recipient)) appendQueryParameter("waId", recipient)
                if (NativeCallUiPolicy.validConnection(contactId)) appendQueryParameter("contactId", contactId)
            }.build().toString()
    }

    fun open(context: Context, connection: String, recipient: String = "", contactId: String = ""): Intent? {
        val target = path(connection, recipient, contactId) ?: return null
        return Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("return_to_inbox", true)
            .putExtra("notification_path", target)
    }
}
