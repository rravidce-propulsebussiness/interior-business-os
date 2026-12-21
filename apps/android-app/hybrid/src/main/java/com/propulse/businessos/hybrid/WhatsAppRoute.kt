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

    /** Consume the chat hint once, including on a reused ACTION_MAIN intent.
     * Rebuild the path from validated identifiers rather than loading raw extras. */
    fun takeMessage(intent: Intent): String? {
        val target = BusinessMessagingService.safeNotificationPath(
            intent.getStringExtra("notification_path")) ?: return null
        val uri = Uri.parse(target)
        if (uri.getQueryParameter("tab") != "chats") return null
        intent.removeExtra("notification_path")
        // A notification may select only its inbox and optional contact. Never
        // propagate redirects or ambiguous, repeated selectors to the WebView.
        val allowed = setOf("tab", "connectionId", "waId", "contactId")
        if (uri.fragment != null || uri.queryParameterNames.any {
                it !in allowed || uri.getQueryParameters(it).size != 1
            }) return null
        return path(uri.getQueryParameter("connectionId").orEmpty(),
            uri.getQueryParameter("waId").orEmpty(), uri.getQueryParameter("contactId").orEmpty())
    }

    fun open(context: Context, connection: String, recipient: String = "", contactId: String = ""): Intent? {
        val target = path(connection, recipient, contactId) ?: return null
        return Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
            .putExtra("return_to_inbox", true)
            .putExtra("notification_path", target)
    }
}
