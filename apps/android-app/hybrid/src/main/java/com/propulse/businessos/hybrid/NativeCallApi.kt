package com.propulse.businessos.hybrid

import android.content.Context
import android.net.Uri
import android.webkit.CookieManager
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL

/** All signaling uses the authenticated, fixed-origin Business OS API. */
internal class NativeCallApi(context: Context, private val connectionId: String) {
    private val origin = context.getString(R.string.business_os_origin)
    private val endpoint = origin + "/api/whatsapp/calling"

    class Failure(val status: Int, message: String) : Exception(message)

    fun get(action: String): JSONObject {
        val target = Uri.parse(endpoint).buildUpon()
            .appendQueryParameter("connectionId", connectionId)
            .appendQueryParameter("action", action).build().toString()
        return request(target, null)
    }

    fun post(action: String, vararg params: Pair<String, String>): JSONObject {
        val data = JSONObject().put("action", action).put("connectionId", connectionId)
        params.forEach { (key, value) -> data.put(key, value) }
        return request(endpoint, data)
    }

    private fun request(target: String, data: JSONObject?): JSONObject {
        val cookies = CookieManager.getInstance()
        val session = cookies.getCookie(endpoint)
        if (session.isNullOrBlank()) throw Failure(401, "Sign in again")
        val connection = URL(target).openConnection() as HttpURLConnection
        try {
            connection.instanceFollowRedirects = false
            connection.connectTimeout = 12000
            connection.readTimeout = 20000
            connection.setRequestProperty("Cookie", session)
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("Origin", origin)
            if (data != null) {
                connection.requestMethod = "POST"
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.outputStream.use { it.write(data.toString().toByteArray(Charsets.UTF_8)) }
            }
            val status = connection.responseCode
            val input = if (status in 200..299) connection.inputStream else connection.errorStream
            // The trusted server may refresh the existing session cookie.
            connection.headerFields.entries
                .filter { it.key?.equals("Set-Cookie", true) == true }
                .flatMap { it.value }
                .forEach { value -> cookies.setCookie(endpoint, value) }
            val result = runCatching { JSONObject(input?.bufferedReader()?.use { it.readText() } ?: "{}") }.getOrDefault(JSONObject())
            if (status !in 200..299) {
                val safe = result.optString("message").take(180).ifBlank { "Calling request failed ($status)" }
                throw Failure(status, safe)
            }
            return result
        } finally { connection.disconnect() }
    }
}
