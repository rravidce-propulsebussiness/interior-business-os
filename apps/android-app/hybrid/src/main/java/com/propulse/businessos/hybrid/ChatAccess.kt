package com.propulse.businessos.hybrid

import android.content.Context
import org.json.JSONArray

/** The server supplies the accessible connected numbers on each workspace sync.
 * Never grant offline access merely because the device still has old messages. */
internal object ChatAccess {
    private const val TTL = 86400000L
    private fun identity(c:Context) = c.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE)

    fun replace(c:Context,scope:String,lines:JSONArray) {
        if (scope.length!=73 || scope!=ChatFiles.scope(c)) return
        val grants = (0 until lines.length()).mapNotNull {
            val line=lines.optJSONObject(it)?.optString("connection") ?: return@mapNotNull null
            if (NativeCallUiPolicy.validConnection(line)) LocalWork.digest("$scope:$line") else null
        }.toSet()
        val retired=identity(c).getStringSet("chat_grants",emptySet()).orEmpty()-grants
        identity(c).edit().putStringSet("chat_grants",grants)
            .putLong("chat_verified",System.currentTimeMillis()).apply()
        if(retired.isNotEmpty()){
            ChatFiles.sweepPreviews(c,true)
            OfflineGrant.invalidated?.invoke("whatsapp")
        }
    }

    fun allowed(c:Context,scope:String,line:String):Boolean {
        if (scope.length!=73 || !NativeCallUiPolicy.validConnection(line) || scope!=ChatFiles.scope(c)) return false
        val prefs=identity(c)
        return OfflineGrant.valid(prefs.getLong("chat_verified",0L),TTL,System.currentTimeMillis()) &&
            LocalWork.digest("$scope:$line") in prefs.getStringSet("chat_grants",emptySet()).orEmpty()
    }

    fun matches(scope:String,key:String):Boolean {
        if(scope.length!=73) return false
        val line=key.takeLast(36)
        return NativeCallUiPolicy.validConnection(line) &&
            JSONArray().put(scope.substringAfter(':')).put(scope.substringBefore(':')).toString()+line==key
    }
}
