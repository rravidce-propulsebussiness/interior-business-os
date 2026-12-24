package com.propulse.businessos.hybrid

import android.app.job.JobInfo
import android.app.job.JobParameters
import android.app.job.JobScheduler
import android.app.job.JobService
import android.content.ComponentName
import android.content.Context
import android.net.Uri
import android.os.SystemClock
import java.util.concurrent.atomic.AtomicBoolean

/** Foreground and scheduled work use the same serial uploader. The database
 * authorizes each write, including retries, using the current signed-in user. */
internal object HybridSync {
    const val JOB = 7286
    private val running = AtomicBoolean(false)
    @Volatile private var lastStart = -60000L

    fun schedule(c: Context) {
        val jobs = c.getSystemService(JobScheduler::class.java)
        if (jobs.getPendingJob(JOB) != null) return
        jobs.schedule(JobInfo.Builder(JOB, ComponentName(c, WorkspaceRefreshJob::class.java))
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPeriodic(30 * 60 * 1000L)
            .setPersisted(true)
            .build())
    }

    // A validated Wi-Fi/mobile transition may produce several callbacks.
    fun refresh(c: Context, page: Uri, agent: String, reconnect: Boolean,
                active: () -> Boolean = { true }, priority:Uri=page, done: (Boolean) -> Unit = {}) {
        val now = SystemClock.elapsedRealtime()
        if (!SavedWebsite.connected(c) || LocalWork.session(c).isEmpty() ||
            (!reconnect && now - lastStart < 45000L) || !running.compareAndSet(false, true)) {
            done(false)
            return
        }
        lastStart = now
        val app = c.applicationContext
        val session = LocalWork.session(app)
        Edits.network.execute {
            val owner = ChatFiles.scope(app)
            fun current() = active() && session == LocalWork.session(app) &&
                owner == ChatFiles.scope(app) && PhoneSync.enabled(app, owner)
            var handedOff = false
            try {
                if (!current()) return@execute
                val retry = runCatching { Edits.drain(app, ::current) }.getOrDefault(true)
                val documents = runCatching { DocumentSync.drain(app, ::current) }.getOrDefault(true)
                if ((retry || documents) && current()) runCatching { Edits.schedule(app) }
                if (!current()) return@execute
                AndroidAlertRegistration.ensureRegistered(app)
                PhoneBook.refresh(app)
                ReplyPump.kick(app)
                SavedWebsite.update(app, page, agent, ::current) { changed ->
                    runCatching { QuotationRuntime.refresh(app, ::current) }
                    runCatching { ModuleRuntime.refresh(app, ::current, priority) }
                    runCatching { DomainFeedSync.refresh(app, ::current) }
                    running.set(false)
                    done(changed)
                }
                handedOff = true
            } finally {
                if (!handedOff) {
                    running.set(false)
                    done(false)
                }
            }
        }
    }
}

class WorkspaceRefreshJob : JobService() {
    @Volatile private var current: JobParameters? = null
    override fun onStopJob(params: JobParameters): Boolean {
        current = null
        return false
    }
    override fun onStartJob(params: JobParameters): Boolean {
        current = params
        val page = Uri.parse(getString(R.string.business_os_origin) + "/dashboard")
        val agent = android.webkit.WebSettings.getDefaultUserAgent(this)
        HybridSync.refresh(applicationContext, page, agent, false, { current === params }) {
            android.os.Handler(mainLooper).post {
                if (current === params) {
                    current = null
                    jobFinished(params, false)
                }
            }
        }
        return true
    }
}
