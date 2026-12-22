package com.propulse.businessos.hybrid

import android.Manifest
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import androidx.core.app.NotificationCompat
import org.json.JSONArray
import org.json.JSONObject

/** FCM only requests a refresh. Never accept a customer, path or count from it. */
internal object LeadAlerts {
    const val CHANNEL = "business_os_leads"
    const val PATH = "/dashboard/crm/leads"
    private const val ID = 7342

    fun take(c: Context, intent: Intent): String? {
        val token = intent.getStringExtra("open_lead_list") ?: return null
        intent.removeExtra("open_lead_list")
        val scope = ChatFiles.scope(c)
        return PATH.takeIf { scope.isNotEmpty() && token == LocalWork.digest(scope) }
    }

    fun unseen(ids: List<String>, known: Set<String>) = ids.distinct().count {
        NativeCallUiPolicy.validConnection(it) && it !in known
    }

    @Synchronized fun check(c: Context, wake: Boolean) {
        val owner = AndroidAlertRegistration.incomingOwner(c) ?: return
        if (ChatFiles.scope(c) != owner || !SavedWebsite.connected(c)) return
        val manager = c.getSystemService(NotificationManager::class.java)
        if (!manager.areNotificationsEnabled() ||
            manager.getNotificationChannel(CHANNEL)?.importance == NotificationManager.IMPORTANCE_NONE) return
        if (Build.VERSION.SDK_INT >= 33 &&
            c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) return
        val key = "lead-alerts:$owner"
        val saved = LocalWork.read(c,key)
        val now = System.currentTimeMillis()
        // Baseline at first sync; a push can arrive before the initial scan.
        val since = saved.optLong("now", if (wake) now - 300000L else now)
        val result = NativeCallApi(c,"").leadAlerts(owner, (since-30000L).coerceAtLeast(1))
        if (result.optString("mobileScope") != owner || owner != ChatFiles.scope(c) ||
            AndroidAlertRegistration.incomingOwner(c) != owner) return
        val ids = result.getJSONArray("ids")
        val seen = saved.optJSONArray("seen") ?: JSONArray()
        val known = (0 until seen.length()).map { seen.getString(it) }.toSet()
        val current = (0 until ids.length()).map { ids.getString(it) }
        val count = unseen(current,known)
        if (count > 0 && (wake || saved.has("now"))) {
            val intent = Intent(c, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP)
                .putExtra("open_lead_list", LocalWork.digest(owner))
            val tap = PendingIntent.getActivity(c,ID,intent,PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE)
            val alert = NotificationCompat.Builder(c,CHANNEL)
                .setSmallIcon(R.drawable.ic_launcher)
                .setContentTitle(if (count == 1) "New lead arrived" else if (count > 100) "New leads arrived" else "$count new leads arrived")
                .setContentText("Open Business OS to view Leads.")
                .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE)
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setContentIntent(tap).setAutoCancel(true).build()
            manager.notify(CHANNEL,ID,alert)
        }
        LocalWork.save(c,key,JSONObject().put("now",result.getLong("now"))
            .put("seen",JSONArray((current + known).distinct().take(250))))
    }
}
