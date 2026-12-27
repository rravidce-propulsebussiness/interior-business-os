package com.propulse.businessos.hybrid

import java.net.HttpCookie
import org.json.JSONObject

/** An authenticated same-request refresh may retain the verified phone scope.
 * A concurrent login or organization switch must never inherit cached identity. */
internal object NativeSessionBinding {
    private val uuid="[0-9a-fA-F]{8}-(?:[0-9a-fA-F]{4}-){3}[0-9a-fA-F]{12}"
    private val scopePattern=Regex("$uuid:$uuid")
    fun scope(path:String,result:JSONObject):String? {
        val key=when(path) {
            "/api/mobile/workspace", "/api/mobile/sync" -> "scope"
            "/api/mobile/modules", "/api/mobile/quotation-options", "/api/mobile/lead-alerts", "/api/mobile/history", "/api/whatsapp/inbox", "/api/whatsapp/calling", "/api/whatsapp/calling/android-push" -> "mobileScope"
            else -> return null
        }
        return result.optString(key).takeIf { scopePattern.matches(it) }
    }
    private fun jar(value:String):Map<String,String> = value.split(';').mapNotNull {
        val item=it.trim()
        val split=item.indexOf('=')
        if(split<=0)null else item.substring(0,split) to item.substring(split+1)
    }.toMap()
    fun matches(original:String,updates:List<String>,current:String):Boolean = runCatching {
        if(original.isBlank() || current.isBlank())return false
        val expected=jar(original).toMutableMap()
        for(value in updates) {
            for(cookie in HttpCookie.parse(value)) {
                if(cookie.hasExpired())expected.remove(cookie.name)
                else expected[cookie.name]=cookie.value
            }
        }
        expected==jar(current)
    }.getOrDefault(false)
}
