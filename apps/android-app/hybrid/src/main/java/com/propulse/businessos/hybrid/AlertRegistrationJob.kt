package com.propulse.businessos.hybrid

import android.app.NotificationManager
import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.os.Handler
import android.os.Looper
import android.webkit.CookieManager
import com.google.android.gms.tasks.Tasks
import com.google.firebase.messaging.FirebaseMessaging
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Repair a dropped foreground registration or rotated FCM token without an open WebView.
 * The job contains no credentials. Resolve the latest token and session at execution. */
class AlertRegistrationJob : JobService() {
    @Volatile private var active: JobParameters? = null

    override fun onStartJob(params: JobParameters): Boolean {
        active = params
        val app = applicationContext
        worker.execute {
            val registration = runCatching {
                if (active !== params || !eligible(app)) return@runCatching null
                AndroidAlertRegistration(app, "notification_status")
            }.getOrNull()
            val result = runCatching {
                if (registration == null || registration.operation != "subscribe") return@runCatching null
                val token = Tasks.await(FirebaseMessaging.getInstance().token, 20, TimeUnit.SECONDS)
                val endpoint = app.getString(R.string.business_os_origin) + "/api/whatsapp/calling/android-push"
                val cookie = CookieManager.getInstance().getCookie(endpoint).orEmpty()
                if (active !== params || !eligible(app) || !registration.current()) return@runCatching null
                Triple(token, cookie, registration.post(token, cookie))
            }
            Handler(Looper.getMainLooper()).post {
                if (active !== params) return@post
                val retry = runCatching {
                    if (registration == null || !registration.current() || !eligible(app)) false
                    else if (result.isFailure) true
                    else result.getOrNull()?.let { (token, cookie, reply) ->
                        complete(app, registration, token, cookie, reply)
                    } ?: false
                }.getOrDefault(true)
                active = null
                jobFinished(params, retry)
            }
        }
        return true
    }

    override fun onStopJob(params: JobParameters): Boolean {
        if (active === params) active = null
        return true
    }

    companion object {
        internal const val JOB = 7287
        private val worker = Executors.newSingleThreadExecutor()

        internal fun eligible(c: Context) = AndroidAlertRegistration.hasPending(c) &&
            PhoneSync.enabled(c) && c.getSystemService(NotificationManager::class.java).areNotificationsEnabled()

        internal fun scheduleIfPending(c: Context) {
            if (!eligible(c)) return
            val jobs = c.getSystemService(JobScheduler::class.java)
            if (jobs.getPendingJob(JOB) != null) return
            // Give foreground setup a chance to finish first. A successful foreground
            // response clears the pending flag so the job can exit without network I/O.
            jobs.schedule(JobInfo.Builder(JOB, ComponentName(c, AlertRegistrationJob::class.java))
                .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
                .setMinimumLatency(30_000L)
                .setBackoffCriteria(30_000L, JobInfo.BACKOFF_POLICY_EXPONENTIAL)
                .setPersisted(true).build())
        }

        internal fun cancel(c: Context) = c.getSystemService(JobScheduler::class.java).cancel(JOB)

        internal fun complete(c: Context, registration: AndroidAlertRegistration, token: String,
                              cookie: String, reply: AndroidAlertRegistration.HttpReply): Boolean {
            if (!eligible(c) || !registration.current() || registration.operation != "subscribe") return false
            val response = registration.response(reply.status, reply.body, cookie, reply.cookies)
            if (response.optBoolean("retryable")) return true
            if (!response.optBoolean("subscribed") || response.optString("mobileScope") != ChatFiles.scope(c)) {
                registration.clearPending()
                return false
            }
            registration.accept(token, response)
            return false
        }
    }
}
