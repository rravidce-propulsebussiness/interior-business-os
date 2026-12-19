package com.propulse.businessos.hybrid

import android.app.Application
import com.google.firebase.FirebaseApp

class BusinessApplication : Application() {
    override fun onCreate() {
        super.onCreate()
        if (FirebaseApp.getApps(this).isEmpty()) {
            FirebaseApp.initializeApp(this)
        }
        BusinessMessagingService.createChannels(this)
    }
}
