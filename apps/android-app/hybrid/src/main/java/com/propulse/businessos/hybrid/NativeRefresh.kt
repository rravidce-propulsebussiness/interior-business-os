package com.propulse.businessos.hybrid

import android.content.Context
import java.util.concurrent.Executors
import java.util.concurrent.ConcurrentHashMap

/** Serialize authorized module downloads without blocking the edit queue. */
internal object NativeRefresh {
    private val executor = Executors.newSingleThreadExecutor()
    private val running = ConcurrentHashMap.newKeySet<String>()
    fun schedule(app: Context, owner: String, menu: String) {
        val session = LocalWork.session(app)
        val key = "$owner:$menu:$session"
        if(!running.add(key)) return
        executor.execute {
            try {
                fun valid() = session == LocalWork.session(app) && owner == ChatFiles.scope(app) &&
                    PhoneSync.enabled(app, owner) &&
                    app.getSharedPreferences("mobile_identity",Context.MODE_PRIVATE).getString("menu",null) == menu
                if(valid()) runCatching { ModuleRuntime.refresh(app, ::valid) }
                if(valid()) runCatching { QuotationRuntime.refresh(app, ::valid) }
            } finally { running.remove(key) }
        }
    }
}
