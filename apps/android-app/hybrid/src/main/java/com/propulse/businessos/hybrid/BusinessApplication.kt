package com.propulse.businessos.hybrid

import android.app.Application
import com.google.firebase.FirebaseApp
import com.google.firebase.FirebaseOptions

class BusinessApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        val appId = getString(R.string.fcm_android_app_id)
        val project = getString(R.string.fcm_android_project_id)
        val sender = getString(R.string.fcm_android_sender_id)
        val key = getString(R.string.fcm_android_api_key)
        if (listOf(appId, project, sender, key).all { it.isNotBlank() } && FirebaseApp.getApps(this).isEmpty()) {
            FirebaseApp.initializeApp(this, FirebaseOptions.Builder()
                .setApplicationId(appId).setProjectId(project)
                .setGcmSenderId(sender).setApiKey(key).build())
        }
        BusinessMessagingService.createChannels(this)
    }
}
